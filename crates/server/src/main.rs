use std::sync::{Arc, RwLock};

use hpl_server::admin;
use hpl_server::config::Config;
use hpl_server::crawler::crawler::{CrawlCounters, Crawler};
use hpl_server::db::Repo;
use hpl_server::ddragon::DDragon;
use hpl_server::http::{router, AppDeps, StatsService};
use hpl_server::live::LiveService;
use hpl_server::player::service::{run_lp_refresher, PlayerService};
use hpl_server::riot::client::RiotClient;
use hpl_server::riot::rate_limiter::{Priority, RateLimiter};
use hpl_server::season::{run_importer, Season, SeasonSettings};
use hpl_server::shutdown::run_bounded;
use hpl_shared::CrawlerStatus;
use tokio_util::sync::CancellationToken;

/// Resolves on ctrl-c or (unix) SIGTERM.
async fn shutdown_signal() {
    let ctrl_c = async {
        if tokio::signal::ctrl_c().await.is_err() {
            std::future::pending::<()>().await;
        }
    };
    #[cfg(unix)]
    let term = async {
        match tokio::signal::unix::signal(tokio::signal::unix::SignalKind::terminate()) {
            Ok(mut s) => {
                s.recv().await;
            }
            Err(_) => std::future::pending::<()>().await,
        }
    };
    #[cfg(not(unix))]
    let term = std::future::pending::<()>();
    tokio::select! {
        _ = ctrl_c => {},
        _ = term => {},
    }
}

/// Runs `forget` / `purge-all` against the database and returns the exit code.
async fn run_admin(cmd: Result<admin::Command, String>, cfg: Config) -> i32 {
    let cmd = match cmd {
        Ok(c) => c,
        Err(e) => {
            eprintln!("{e}");
            return 2;
        }
    };
    if let admin::Command::Invite { url, key } = &cmd {
        // No database involved: only prints the link (it holds the key, on
        // purpose); nothing is logged or written.
        return match admin::invite_link(url, *key, &cfg.access_keys) {
            Ok(link) => {
                println!("{link}");
                0
            }
            Err(e) => {
                eprintln!("{e}");
                1
            }
        };
    }
    let _lock = match admin::lock_db(&cfg.db_path) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("{e}");
            return 1;
        }
    };
    let repo = match Repo::open(&cfg.db_path) {
        Ok(r) => r,
        Err(e) => {
            eprintln!("Impossible d'ouvrir la base {} : {e}", cfg.db_path);
            return 1;
        }
    };
    let done = match cmd {
        admin::Command::Invite { .. } => return 0,
        admin::Command::PurgeAll => repo
            .purge_all()
            .map(|()| {
                println!("Toutes les données issues de Riot sont supprimées.");
                // The data is gone: a failed VACUUM only leaves the file big.
                if let Err(e) = repo.vacuum() {
                    eprintln!("Avertissement : la base n'a pas été compactée ({e}).");
                }
            })
            .map_err(|e| e.to_string()),
        admin::Command::Forget(target) => {
            let riot = RiotClient::new(&cfg, Arc::new(RateLimiter::new(cfg.rate_limits.clone())))
                .with_priority(Priority::Interactive);
            match admin::resolve(&target, &riot).await {
                Ok(puuid) => admin::forget(&repo, &puuid).map(|r| {
                    println!(
                        "Supprimé : {} partie(s) résumée(s), {} relevé(s) de LP, {} suivi(s), {} file du crawler, {} ligne(s) et {} nom(s) de classement. Le joueur est mis sur la liste d'exclusion.",
                        r.summaries,
                        r.lp_snapshots,
                        r.tracked,
                        r.crawl_queue,
                        r.ladder_entries,
                        r.ladder_names
                    )
                }),
                Err(e) => Err(e),
            }
        }
    };
    match done {
        Ok(()) => 0,
        Err(e) => {
            eprintln!("{e}");
            1
        }
    }
}

/// Left to tasks still running once the server has stopped.
const EXIT_GRACE: std::time::Duration = std::time::Duration::from_secs(1);

fn main() {
    let rt = match tokio::runtime::Runtime::new() {
        Ok(rt) => rt,
        Err(e) => {
            eprintln!("Impossible de démarrer le serveur : {e}");
            std::process::exit(1);
        }
    };
    run_bounded(rt, serve(), EXIT_GRACE);
}

async fn serve() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info")),
        )
        .init();

    let cfg = match Config::from_env() {
        Ok(c) => c,
        Err(e) => {
            eprintln!("Configuration invalide : {e}");
            std::process::exit(1);
        }
    };
    if let Some(cmd) = hpl_server::admin::parse(&std::env::args().skip(1).collect::<Vec<_>>()) {
        std::process::exit(run_admin(cmd, cfg).await);
    }
    tracing::info!("configuration : {cfg:?}");

    // Held for the whole run: `forget` / `purge-all` refuse to run meanwhile.
    let _db_lock = match admin::lock_db(&cfg.db_path) {
        Ok(l) => l,
        Err(e) => {
            eprintln!("{e}");
            std::process::exit(1);
        }
    };
    let repo = match Repo::open(&cfg.db_path) {
        Ok(r) => Arc::new(r),
        Err(e) => {
            eprintln!(
                "Impossible d'ouvrir la base {} : {e}. Vérifiez que le dossier de données existe et que \
                 son propriétaire est l'utilisateur du conteneur (sudo chown 10001:10001 data).",
                cfg.db_path
            );
            std::process::exit(1);
        }
    };
    let ddragon = Arc::new(DDragon::new(None));
    let stats = Arc::new(StatsService::new(
        repo.clone(),
        ddragon.clone(),
        cfg.min_games,
    ));

    let cancel = CancellationToken::new();
    // One limiter for the whole Riot key: players' requests (interactive)
    // go ahead of the crawler and of the LP refresh (background).
    let limiter = Arc::new(RateLimiter::new(cfg.rate_limits.clone()));
    let players = Arc::new(PlayerService::new(
        RiotClient::new(&cfg, limiter.clone()).with_priority(Priority::Interactive),
        repo.clone(),
    ));
    let rotation = Arc::new(hpl_server::rotation::RotationService::new(RiotClient::new(
        &cfg,
        limiter.clone(),
    )));
    let lp_task = tokio::spawn(run_lp_refresher(
        RiotClient::new(&cfg, limiter.clone()),
        repo.clone(),
        cfg.summary_keep_days,
        cancel.clone(),
    ));
    let ladder_task = cfg.crawler_enabled.then(|| {
        tokio::spawn(hpl_server::ladder::run_ladder_refresher(
            RiotClient::new(&cfg, limiter.clone()),
            repo.clone(),
            cancel.clone(),
        ))
    });
    let mut crawler_task = None;
    let mut crawl_counters = Arc::new(CrawlCounters::default());
    let crawler_status = if cfg.crawler_enabled {
        let riot = RiotClient::new(&cfg, limiter.clone());
        let crawler = Crawler::new(riot, repo.clone(), ddragon.clone(), cfg.clone());
        let status = crawler.status_handle();
        crawl_counters = crawler.counters_handle();
        crawler_task = Some(tokio::spawn(crawler.run(cancel.clone())));
        status
    } else {
        tracing::info!("crawler désactivé (CRAWLER_ENABLED=false)");
        Arc::new(RwLock::new(CrawlerStatus::Idle))
    };

    let live = Arc::new(
        LiveService::new(
            RiotClient::new(&cfg, limiter.clone()).with_priority(Priority::Interactive),
        )
        // Friend-list checks are automatic: they wait behind the players.
        .with_background(RiotClient::new(&cfg, limiter.clone()))
        .with_repo(repo.clone()),
    );
    let season = Arc::new(Season::new(
        repo.clone(),
        SeasonSettings {
            start_s: cfg.season_start_s,
            max_players: cfg.season_max_players,
            max_games: cfg.season_max_games,
        },
    ));
    // Bulk priority: players' requests go first, and the crawler keeps most
    // of the background share while the import runs.
    let season_task = tokio::spawn(run_importer(
        RiotClient::new(&cfg, limiter.clone()).with_priority(Priority::Bulk),
        season.clone(),
        cancel.clone(),
    ));
    let port = cfg.port;
    let app = router(AppDeps {
        stats,
        repo,
        ddragon,
        crawler_status,
        crawl_counters,
        limiter,
        cfg: Arc::new(cfg),
        players,
        rotation,
        live,
        season,
    });
    let listener = match tokio::net::TcpListener::bind(("0.0.0.0", port)).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("Impossible d'écouter sur le port {port} : {e}");
            std::process::exit(1);
        }
    };
    tracing::info!("HPL serveur à l'écoute sur 0.0.0.0:{port}");

    let token = cancel.clone();
    let server = axum::serve(listener, app).with_graceful_shutdown(async move {
        shutdown_signal().await;
        tracing::info!("arrêt demandé");
        token.cancel();
    });
    // Arrêt borné : une requête ou une tâche qui attend Riot ne doit pas
    // retenir le redémarrage jusqu'à ce que systemd tue le service.
    let drain = async {
        if let Err(e) = server.await {
            tracing::error!("erreur serveur HTTP : {e}");
        }
        cancel.cancel();
        if let Some(t) = crawler_task {
            let _ = t.await;
        }
        if let Some(t) = ladder_task {
            let _ = t.await;
        }
        let _ = lp_task.await;
        let _ = season_task.await;
    };
    let deadline = async {
        cancel.cancelled().await;
        tokio::time::sleep(std::time::Duration::from_secs(10)).await;
    };
    tokio::select! {
        () = drain => {}
        () = deadline => tracing::warn!("arrêt forcé après 10 s"),
    }
    tracing::info!("arrêt terminé");
}
