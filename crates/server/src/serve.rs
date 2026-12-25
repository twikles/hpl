//! The HTTP server itself. `axum::serve` never gives up on a request whose
//! headers do not arrive, so half-sent requests would pile up until no file
//! descriptor is left.

use std::future::Future;
use std::time::Duration;

use axum::Router;
use hyper::server::conn::http1;
use hyper_util::rt::{TokioIo, TokioTimer};
use hyper_util::server::graceful::GracefulShutdown;
use hyper_util::service::TowerToHyperService;
use tokio::net::TcpListener;

/// Longest wait for a request's headers, also the life of an idle connection.
/// Above the 90 s that relays and the app keep theirs, so they close first.
pub const HEADER_TIMEOUT: Duration = Duration::from_secs(100);
const ACCEPT_PAUSE: Duration = Duration::from_secs(1);

/// Serves `app` until `shutdown` resolves, then lets the running requests end.
pub async fn serve(
    listener: TcpListener,
    app: Router,
    header_timeout: Duration,
    shutdown: impl Future<Output = ()> + Send,
) {
    let mut http = http1::Builder::new();
    http.timer(TokioTimer::new())
        .header_read_timeout(header_timeout);
    let running = GracefulShutdown::new();
    let mut shutdown = std::pin::pin!(shutdown);
    loop {
        let accepted = tokio::select! {
            accepted = listener.accept() => accepted,
            () = &mut shutdown => break,
        };
        let socket = match accepted {
            Ok((socket, _)) => socket,
            Err(e) => {
                // Out of file descriptors, mostly: wait for some to close.
                tracing::error!("connexion refusée : {e}");
                tokio::time::sleep(ACCEPT_PAUSE).await;
                continue;
            }
        };
        let service = TowerToHyperService::new(app.clone());
        let connection = running.watch(http.serve_connection(TokioIo::new(socket), service));
        tokio::spawn(async move {
            // A client that leaves or stalls is not an event worth a line.
            if let Err(e) = connection.await {
                tracing::debug!("connexion HTTP : {e}");
            }
        });
    }
    drop(listener);
    running.shutdown().await;
}

#[cfg(test)]
mod tests {
    use super::*;
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    use tokio::net::TcpStream;
    use tokio::sync::oneshot;

    async fn started(
        limit: Duration,
    ) -> (
        std::net::SocketAddr,
        oneshot::Sender<()>,
        tokio::task::JoinHandle<()>,
    ) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let app = Router::new().route("/health", axum::routing::get(|| async { "ok" }));
        let (stop, stopped) = oneshot::channel::<()>();
        let task = tokio::spawn(serve(listener, app, limit, async {
            let _ = stopped.await;
        }));
        (addr, stop, task)
    }

    /// What the server sends until it closes the connection.
    async fn until_closed(addr: std::net::SocketAddr, request: &str) -> Option<String> {
        let mut socket = TcpStream::connect(addr).await.unwrap();
        socket.write_all(request.as_bytes()).await.unwrap();
        let mut answer = Vec::new();
        let read = socket.read_to_end(&mut answer);
        tokio::time::timeout(Duration::from_secs(3), read)
            .await
            .ok()
            .map(|_| String::from_utf8_lossy(&answer).into_owned())
    }

    #[tokio::test]
    async fn a_request_whose_headers_never_end_is_dropped() {
        let (addr, _stop, _task) = started(Duration::from_millis(200)).await;
        let cut = until_closed(addr, "GET /health HTTP/1.1\r\nHost: x\r\n").await;
        assert!(cut.is_some(), "connection still open");
    }

    #[tokio::test]
    async fn a_whole_request_is_answered_and_the_server_stops() {
        let (addr, stop, task) = started(Duration::from_secs(5)).await;
        let request = "GET /health HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n";
        let answer = until_closed(addr, request).await.unwrap();
        assert!(answer.starts_with("HTTP/1.1 200"), "{answer}");
        // An idle connection does not hold the stop back.
        let _idle = TcpStream::connect(addr).await.unwrap();
        stop.send(()).unwrap();
        let ended = tokio::time::timeout(Duration::from_secs(3), task).await;
        assert!(ended.is_ok(), "server did not stop");
    }
}
