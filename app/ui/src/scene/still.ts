import { useSyncExternalStore } from "react";

const subscribe = (change: () => void) => {
  const observer = new MutationObserver(change);
  observer.observe(document.documentElement, { attributeFilter: ["data-motion"] });
  return () => observer.disconnect();
};

/** Animations réduites (système ou réglage) ou suspendues pendant une partie. */
export const useStill = () => useSyncExternalStore(subscribe, () => (document.documentElement.dataset.motion ?? "full") !== "full");
