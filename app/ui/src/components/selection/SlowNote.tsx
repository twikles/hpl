import { useEffect, useState } from "react";
import { t } from "../../i18n";

/** Au-delà, une attente est dite, dans le bloc qui attend. */
const SLOW_MS = 10_000;

export function useSlow(waiting: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    if (!waiting) return;
    const timer = setTimeout(() => setSlow(true), SLOW_MS);
    return () => clearTimeout(timer);
  }, [waiting]);
  return slow && waiting;
}

export default function SlowNote({ text, alert = false, onRetry }: { text: string; alert?: boolean; onRetry(): void }) {
  return (
    <div className="sx-cnote">
      <p role={alert ? "alert" : "status"}>{text}</p>
      <button type="button" className="seg" onClick={onRetry}>
        {t("common.retry")}
      </button>
    </div>
  );
}
