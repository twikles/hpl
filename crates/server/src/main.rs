use std::sync::{Arc, RwLock};

use hpl_server::admin;
use hpl_server::config::Config;
use hpl_server::crawler::crawler::{CrawlCounters, Crawler};
use hpl_server::db::Repo;
use hpl_server::ddragon::DDragon;
use hpl_server::http::{router_with, AppDeps, StatsService};
use hpl_server::live::LiveService;
use hpl_server::player::backfill::run_backfill;
use hpl_server::player::early::run_early_fill;
use hpl_server::player::service::{run_lp_refresher, PlayerService};
use hpl_server::pros::Roster;
use hpl_server::riot::client::RiotClient;
use hpl_server::riot::rate_limiter::{Priority, RateLimiter};
use hpl_server::season::{run_importer, Season, SeasonSettings};
use hpl_server::serve::{serve as serve_http, HEADER_TIMEOUT};
use hpl_server::shutdown::run_bounded;
use hpl_shared::{CrawlerStatus, Region};
use tokio::task::JoinHandle;
use tokio_util::sync::CancellationToken;
use tracing::Instrument;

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
    // No lock: the running server reads the devices at each request.
    if let admin::Command::Device(action) = &cmd {
        let done = Repo::open(&cfg.db_path)
            .map_err(|e| format!("Impossible d'ouvrir la base {} : {e}", cfg.db_path))
            .and_then(|repo| admin::device(&repo, action));
        return match done {
            Ok(lines) => {
                lines.iter().for_each(|l| println!("{l}"));
                0
            }
            Err(e) => {
                eprintln!("{e}");
                1
            }
        };
    }
    // All opened (and locked for a full purge) before anything is erased: a deletion that only
    // reached one region must not look done.
    let mut repos = Vec::new();
    for path in admin::databases(&cfg) {
        let lock = match admin::needs_server_stopped(&cmd).then(|| admin::lock_db(&path)) {
            None => None,
            Some(Ok(l)) => Some(l),
            Some(Err(e)) => {
                eprintln!("{e}");
                return 1;
            }
        };
        match Repo::open(&path) {
            Ok(repo) => repos.push((path, repo, lock)),
            Err(e) => {
                eprintln!("Impossible d'ouvrir la base {path} : {e}");
                return 1;
            }
        }
    }
    let backup_dir = std::path::PathBuf::from(&cfg.backup_dir);
    let done = match cmd {
        admin::Command::Invite { .. } | admin::Command::Device(_) => return 0,
        admin::Command::PurgeAll => repos.iter().try_for_each(|(path, repo, _)| {
            repo.purge_all().map_err(|e| format!("{path} : {e}"))?;
            println!("{path} : toutes les données issues de Riot sont supprimées.");
            // The data is gone: a failed VACUUM only leaves the file big.
            if let Err(e) = repo.vacuum() {
                eprintln!("Avertissement : la base n'a pas été compactée ({e}).");
            }
            Ok(())
        }),
        admin::Command::Forget(target) => {
            // Account-v1 answers for every region from the main routing.
            let riot = RiotClient::new(&cfg, Arc::new(RateLimiter::new(cfg.rate_limits.clone())))
                .with_priority(Priority::Interactive);
            match admin::resolve(&target, &riot).await {
                Ok(puuid) => repos.iter().try_for_each(|(path, repo, _)| {
                    let r = admin::forget(repo, &puuid)?;
                    println!(
                        "{path} : {} partie(s) résumée(s), {} relevé(s) de LP, {} suivi(s), {} file du crawler, {} ligne(s) et {} nom(s) de classement supprimés. Le joueur est mis sur la liste d'exclusion.",
                        r.summaries,
                        r.lp_snapshots,
                        r.tracked,
                        r.crawl_queue,
                        r.ladder_entries,
                        r.ladder_names
                    );
                    Ok(())
                }),
                Err(e) => Err(e),
            }
        }
    };
    // An erasure reaches the copies too; the server soon makes a new one.
    let done = done.and_then(|()| {
        repos.iter().try_for_each(|(path, _, _)| {
            let n = hpl_server::ops::backup::delete_all(path, &backup_dir)
                .map_err(|e| format!("sauvegardes de {path} non supprimées : {e}"))?;
            println!("{path} : {n} sauvegarde(s) supprimée(s).");
            Ok(())
        })
    });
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
    hpl_server::mem::limit_arenas();
    let rt = match tokio::runtime::Runtime::new() {
        Ok(rt) => rt,
        Err(e) => {
            eprintln!("Impossible de démarrer le serveur : {e}");
            std::process::exit(1);
        }
    };
    run_bounded(rt, serve(), EXIT_GRACE);
}

/// Everything one region needs: its database, its own Riot limiter (quotas are
/// counted per region), its services and its background tasks.
fn start_region(
    cfg: Config,
    repo: Arc<Repo>,
    ddragon: Arc<DDragon>,
    roster: Arc<Roster>,
    cancel: &CancellationToken,
) -> (AppDeps, Vec<JoinHandle<()>>) {
    let span = tracing::Span::current();
    let spawn = |task| tokio::spawn(Instrument::instrument(task, span.clone()));
    let stats = Arc::new(StatsService::new(
        repo.clone(),
        ddragon.clone(),
        cfg.min_games,
    ));
    // One limiter for the key in this region: players' requests (interactive)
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
    let mut tasks = vec![spawn(Box::pin(run_lp_refresher(
        RiotClient::new(&cfg, limiter.clone()),
        repo.clone(),
        cfg.summary_keep_days,
        cancel.clone(),
    )) as Task)];
    tasks.push(spawn(Box::pin(run_backfill(
        RiotClient::new(&cfg, limiter.clone()),
        repo.clone(),
        cancel.clone(),
    ))));
    // Timelines behind the after-game mission, at background priority.
    tasks.push(spawn(Box::pin(run_early_fill(
        RiotClient::new(&cfg, limiter.clone()),
        players.early_fill(),
        cancel.clone(),
    ))));
    let mut crawl_counters = Arc::new(CrawlCounters::default());
    let crawler_status = if cfg.crawler_enabled {
        tasks.push(spawn(Box::pin(hpl_server::ladder::run_ladder_refresher(
            RiotClient::new(&cfg, limiter.clone()),
            repo.clone(),
            cancel.clone(),
        ))));
        let riot = RiotClient::new(&cfg, limiter.clone());
        let crawler = Crawler::new(riot, repo.clone(), ddragon.clone(), cfg.clone());
        let status = crawler.status_handle();
        crawl_counters = crawler.counters_handle();
        tasks.push(spawn(Box::pin(crawler.run(cancel.clone()))));
        // Pro players' games: a fixed small share of this region's budget.
        if cfg.pro_builds_enabled {
            tasks.push(spawn(Box::pin(hpl_server::pros::run(
                RiotClient::new(&cfg, limiter.clone()),
                repo.clone(),
                roster,
                Region::parse(&cfg.platform).unwrap_or_default(),
                cancel.clone(),
            ))));
        }
        status
    } else {
        tracing::info!("crawler désactivé");
        Arc::new(RwLock::new(CrawlerStatus::Idle))
    };

    let live = Arc::new(
        LiveService::new(
            RiotClient::new(&cfg, limiter.clone()).with_priority(Priority::Interactive),
        )
        // Friend-list checks are automatic: they wait behind the players.
        .with_background(RiotClient::new(&cfg, limiter.clone())),
    );
    let season = Arc::new(Season::new(
        repo.clone(),
        SeasonSettings {
            start_s: cfg.season_start_s,
            next_s: cfg.season_next_s,
            max_players: cfg.season_max_players,
            max_games: cfg.season_max_games,
        },
    ));
    // Bulk priority: players' requests go first, and the crawler keeps most
    // of the background share while the import runs.
    tasks.push(spawn(Box::pin(run_importer(
        RiotClient::new(&cfg, limiter.clone()).with_priority(Priority::Bulk),
        season.clone(),
        cancel.clone(),
    ))));
    let health = Arc::new(hpl_server::ops::RegionHealth::default());
    tasks.push(spawn(Box::pin(hpl_server::ops::run(
        hpl_server::ops::Watch {
            health: health.clone(),
            limiter: limiter.clone(),
            counters: crawl_counters.clone(),
            collecting: cfg.crawler_enabled,
            db: cfg.db_path.clone(),
            backup_dir: cfg.backup_dir.clone().into(),
            backup_keep: cfg.backup_keep,
        },
        cancel.clone(),
    ))));
    let deps = AppDeps {
        health,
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
    };
    (deps, tasks)
}

type Task = std::pin::Pin<Box<dyn std::future::Future<Output = ()> + Send>>;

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
    let cancel = CancellationToken::new();
    let (bind, port) = (cfg.bind, cfg.port);
    if cfg.access_keys.is_empty() && !cfg.open_access && !bind.is_loopback() {
        tracing::warn!("aucune clé d'accès (ACCESS_KEYS) : qui atteint le port {port} est servi");
    }
    // Korea is optional: if its database cannot be used, EUW still starts.
    let korea_cfg = cfg.korea();
    let roster = Arc::new(Roster::embedded(cfg.pro_candidates));
    let reports_dir = cfg.reports_dir.clone();
    let (euw, mut tasks) = start_region(cfg, repo, ddragon.clone(), roster.clone(), &cancel);
    // One report folder for both regions.
    tasks.push(tokio::spawn(hpl_server::reports::run_purge(
        reports_dir,
        cancel.clone(),
    )));
    let korea = korea_cfg.and_then(|kr| {
        let lock = admin::lock_db(&kr.db_path);
        let opened = lock.and_then(|lock| {
            let repo = Repo::open(&kr.db_path).map_err(|e| e.to_string())?;
            Ok((repo, lock))
        });
        match opened {
            Ok((repo, lock)) => {
                let _region = tracing::info_span!("region", name = "kr").entered();
                tracing::info!("Corée servie, base {}", kr.db_path);
                let (deps, more) =
                    start_region(kr, Arc::new(repo), ddragon.clone(), roster.clone(), &cancel);
                tasks.extend(more);
                Some((deps, lock))
            }
            Err(e) => {
                tracing::error!("Corée non servie, base {} inutilisable : {e}", kr.db_path);
                None
            }
        }
    });
    // Held, like the main lock, until the end.
    let (korea, _korea_lock) = korea.map_or((None, None), |(deps, lock)| (Some(deps), lock));
    let app = router_with(euw, korea);
    let listener = match tokio::net::TcpListener::bind((bind, port)).await {
        Ok(l) => l,
        Err(e) => {
            eprintln!("Impossible d'écouter sur le port {port} : {e}");
            std::process::exit(1);
        }
    };
    tracing::info!("HPL serveur à l'écoute sur {bind}, port {port}");

    let token = cancel.clone();
    let server = serve_http(listener, app, HEADER_TIMEOUT, async move {
        shutdown_signal().await;
        tracing::info!("arrêt demandé");
        token.cancel();
    });
    // Arrêt borné : une requête ou une tâche qui attend Riot ne doit pas
    // retenir le redémarrage jusqu'à ce que systemd tue le service.
    let drain = async {
        server.await;
        cancel.cancel();
        for task in tasks {
            let _ = task.await;
        }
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
