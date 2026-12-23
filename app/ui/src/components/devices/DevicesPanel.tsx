import { useEffect, useState } from "react";
import { useBridge } from "../../bridge";
import type { DeviceEntry } from "../../generated/DeviceEntry";
import type { DeviceList } from "../../generated/DeviceList";
import type { DeviceState } from "../../generated/DeviceState";
import type { DeviceStatus } from "../../generated/DeviceStatus";
import { t } from "../../i18n";

const STATUS: Record<DeviceStatus, string> = {
  pending: t("devices.statusPending"),
  approved: t("devices.statusApproved"),
  revoked: t("devices.statusRevoked"),
};

/** Le code de ce PC ; pour l'appareil administrateur, tous les appareils. */
export default function DevicesPanel() {
  const bridge = useBridge();
  const [state, setState] = useState<DeviceState | null>(null);
  const [list, setList] = useState<DeviceList | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let alive = true;
    bridge
      .getDeviceState()
      .then(async (s) => {
        if (!alive) return;
        setState(s);
        if (!s.admin) return;
        const all = await bridge.getDevices();
        if (alive) setList(all);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [bridge]);

  const set = (d: DeviceEntry, approve: boolean) => {
    setBusy(true);
    setFailed(false);
    bridge
      .setDeviceApproval(d.code, approve)
      .then(setList)
      .catch(() => setFailed(true))
      .finally(() => setBusy(false));
  };

  if (!state) return <p className="st-note">{failed ? t("devices.unavailable") : ""}</p>;

  return (
    <>
      <p className="st-note">
        {t("devices.code", { code: state.code })}
        {state.gate === "off" && !state.admin && ` · ${t("devices.off")}`}
      </p>
      {list && (
        <>
          <ul className="device-list" aria-label={t("devices.label")}>
            {list.devices.map((d) => (
              <li key={d.code}>
                <span>{d.name || t("devices.unnamed")}</span>
                <span className="mono">{d.code}</span>
                <span>{d.admin ? t("devices.admin") : STATUS[d.status]}</span>
                <span className="device-actions">
                  {!d.admin && d.status !== "approved" && (
                    <button type="button" className="st-btn primary" disabled={busy} aria-label={t("devices.approveName", { name: d.name })} onClick={() => set(d, true)}>
                      {t("devices.approve")}
                    </button>
                  )}
                  {!d.admin && d.status !== "revoked" && (
                    <button type="button" className="st-btn danger" disabled={busy} aria-label={t("devices.revokeName", { name: d.name })} onClick={() => set(d, false)}>
                      {t("devices.revoke")}
                    </button>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {list.oldAppRequests > 0 && <p className="st-note">{t("devices.oldApps", { count: list.oldAppRequests })}</p>}
        </>
      )}
      <p className="st-note warn" role="status">
        {failed ? t("devices.unavailable") : ""}
      </p>
    </>
  );
}
