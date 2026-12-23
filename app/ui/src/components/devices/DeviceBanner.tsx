import { useCallback, useEffect, useRef, useState } from "react";
import { useBridge } from "../../bridge";
import type { DeviceState } from "../../generated/DeviceState";
import { t } from "../../i18n";

const WHEN_BLOCKED = 30_000;
const OTHERWISE = 5 * 60_000;

const blocked = (s: DeviceState | null) => s?.gate === "enforce" && s.status !== "approved";

/** Visible seulement quand le serveur refuse ce PC : pourquoi, et quoi faire. */
export default function DeviceBanner({ onApproved }: { onApproved(): void }) {
  const bridge = useBridge();
  const [state, setState] = useState<DeviceState | null>(null);
  const wasBlocked = useRef(false);
  const approved = useRef(onApproved);
  approved.current = onApproved;

  const check = useCallback(() => {
    bridge
      .getDeviceState()
      .then((s) => {
        if (wasBlocked.current && !blocked(s)) approved.current();
        wasBlocked.current = blocked(s);
        setState(s);
      })
      // Serveur antérieur ou injoignable : les écrans le disent déjà.
      .catch(() => {});
  }, [bridge]);

  useEffect(check, [check]);
  useEffect(() => {
    const timer = setInterval(check, blocked(state) ? WHEN_BLOCKED : OTHERWISE);
    return () => clearInterval(timer);
  }, [check, state]);

  if (!state || !blocked(state)) return null;
  const why =
    state.status === "revoked" ? t("devices.revoked") : state.status === "pending" ? t("devices.pending") : t("devices.full");
  return (
    <div className="device-banner" role="alert">
      <span>{why}</span>
      <span>{t("devices.code", { code: state.code })}</span>
      <button type="button" className="st-btn" onClick={check}>
        {t("devices.check")}
      </button>
    </div>
  );
}
