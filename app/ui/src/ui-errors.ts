/** Erreurs de l'interface au journal : chacune une fois, peu par lancement. */
const MOST = 10;

export function watchUiErrors(report: (message: string) => Promise<unknown>): () => void {
  const seen = new Set<string>();
  const tell = (message: string) => {
    if (!message || seen.has(message) || seen.size >= MOST) return;
    seen.add(message);
    // Rien à faire si le cœur ne répond pas : surtout pas une nouvelle erreur.
    report(message).catch(() => {});
  };
  const onError = (e: ErrorEvent) => tell(e.message);
  const onRejection = (e: Event) => tell(String((e as PromiseRejectionEvent).reason));
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}
