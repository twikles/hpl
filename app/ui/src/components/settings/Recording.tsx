import { useEffect, useState } from "react";
import type { Bridge } from "../../bridge";
import type { Recording } from "../../generated/Recording";
import type { RecordingState } from "../../generated/RecordingState";
import type { RecordingStatus } from "../../generated/RecordingStatus";
import { dateFormat, numberFormat, t } from "../../i18n";
import Select from "../Select";
import type { RowDef } from "./Rows";

const GB = 1_000_000_000;
const DEFAULT_MAX_GB = 20;
const CHOICES = [10, 20, 50, 100, 200];
const SHOWN = 10;
const CLIP_MINUTES = [1, 2, 3, 5];
/** Préréglages de qualité, dans l'ordre de `hpl_record::quality`. */
const QUALITIES = ["record.qualityAdvised", "record.qualityLight", "record.qualitySmooth", "record.qualityHigh"] as const;

const amount = numberFormat({ maximumFractionDigits: 1 });
const when = dateFormat({ dateStyle: "medium", timeStyle: "short" });
const size = (bytes: number) => t("record.gb", { n: amount.format(bytes / GB) });

const STATES: Record<RecordingState, string> = {
  off: t("record.off"),
  waiting: t("record.waiting"),
  recording: t("record.recording"),
  quota: t("record.quota"),
  disk_low: t("record.diskLow"),
  failed: t("record.failed"),
};

function Files({ files }: { files: Recording[] }) {
  if (files.length === 0) return <p className="st-note">{t("record.none")}</p>;
  const rest = files.length - SHOWN;
  return (
    <>
      <ul className="st-files">
        {files.slice(0, SHOWN).map((f) => (
          <li key={f.name}>
            <span className="st-file">{f.name}</span>
            <span>{when.format(f.modifiedMs)}</span>
            <span className="st-file-size">{size(f.bytes)}</span>
          </li>
        ))}
      </ul>
      {rest > 0 && <p className="st-note">{t(rest > 1 ? "record.moreMany" : "record.moreOne", { n: rest })}</p>}
    </>
  );
}

function Pick({ id, label, value, options, onChange }: { id: string; label: string; value: number; options: { value: number; label: string }[]; onChange(v: number): void }) {
  return <Select id={id} label={label} value={String(value)} onChange={(v) => onChange(Number(v))} options={options.map((o) => ({ value: String(o.value), label: o.label }))} />;
}

/** Clips, qualité et raccourcis. */
export function clipRows(s: { recordingClipMinutes: number; recordingQuality: number }, apply: (over: { recordingClipMinutes?: number; recordingQuality?: number }) => void): RowDef[] {
  return [
    {
      key: "recordingClipMinutes",
      label: t("record.clipLength"),
      help: t("record.clipHelp"),
      htmlFor: "record-clip",
      control: <Pick id="record-clip" label={t("record.clipLength")} value={s.recordingClipMinutes || 2} onChange={(v) => apply({ recordingClipMinutes: v })} options={CLIP_MINUTES.map((n) => ({ value: n, label: t("record.minutes", { n }) }))} />,
    },
    {
      key: "recordingQuality",
      label: t("record.quality"),
      help: t("record.qualityHelp"),
      htmlFor: "record-quality",
      control: <Pick id="record-quality" label={t("record.quality")} value={s.recordingQuality} onChange={(v) => apply({ recordingQuality: v })} options={QUALITIES.map((k, i) => ({ value: i, label: t(k) }))} />,
    },
  ];
}

/** Lignes de la carte « Enregistrement » (sous l'interrupteur) : limite, état, fichiers. */
export function useRecordingRows(bridge: Bridge, maxGb: number, onMax: (gb: number) => void): RowDef[] {
  const [status, setStatus] = useState<RecordingStatus | null>(null);
  const [files, setFiles] = useState<Recording[]>([]);
  const [openFailed, setOpenFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    // Un évènement reçu avant la réponse est plus récent qu'elle.
    let told = false;
    const list = () =>
      bridge
        .listRecordings()
        .then((f) => alive && setFiles(f))
        .catch((err: unknown) => console.error("list_recordings", err));
    const stop = bridge.onRecording((s) => {
      told = true;
      setStatus(s);
      void list();
    });
    bridge
      .getRecordingStatus()
      .then((s) => alive && !told && setStatus(s))
      .catch((err: unknown) => console.error("get_recording_status", err));
    void list();
    return () => {
      alive = false;
      stop();
    };
  }, [bridge]);

  const open = () => {
    setOpenFailed(false);
    bridge.openRecordingsFolder().catch((err: unknown) => {
      console.error("open_recordings_folder", err);
      setOpenFailed(true);
    });
  };

  const gb = maxGb || DEFAULT_MAX_GB;
  const choices = CHOICES.includes(gb) ? CHOICES : [...CHOICES, gb].sort((a, b) => a - b);

  return [
    {
      key: "recordingMaxGb",
      label: t("record.max"),
      help: t("record.maxHelp"),
      htmlFor: "record-max",
      control: (
        <Select
          id="record-max"
          label={t("record.max")}
          value={String(gb)}
          onChange={(v) => onMax(Number(v))}
          options={choices.map((n) => ({ value: String(n), label: size(n * GB) }))}
        />
      ),
    },
    {
      key: "recordingFiles",
      label: t("record.files"),
      // La limite vient des réglages : elle suit le menu sans attendre un évènement.
      keep: true,
      help: status ? t("record.used", { used: size(status.usedBytes), max: size(gb * GB) }) : undefined,
      control: (
        <button type="button" className="st-btn" onClick={open}>
          {t("record.open")}
        </button>
      ),
      below: (
        <>
          <p className={status && ["quota", "disk_low", "failed"].includes(status.state) ? "st-note warn" : "st-note"} role="status">
            {status && STATES[status.state]}
          </p>
          <p className="st-note warn" role="alert">
            {openFailed && t("record.openFailed")}
          </p>
          <Files files={files} />
        </>
      ),
    },
  ];
}
