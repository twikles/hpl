import type { ReactNode } from "react";
import { t } from "../../i18n";
import Dialog, { useLeave } from "./Dialog";
import type { Note, NoteIcon } from "./news";
import "./whats-new.css";

/** Un petit dessin par nouveauté : on comprend avant de lire. */
const ICONS: Record<NoteIcon, ReactNode> = {
  opponent: (
    <>
      <path d="M4 7h11M12 4l3 3-3 3M16 13H5M8 10l-3 3 3 3" />
    </>
  ),
  builds: (
    <>
      <rect x="3" y="3.5" width="3.4" height="3.4" rx="1" />
      <rect x="3" y="8.3" width="3.4" height="3.4" rx="1" />
      <rect x="3" y="13.1" width="3.4" height="3.4" rx="1" />
      <path d="M9.5 5.2H17M9.5 10H17M9.5 14.8H17" />
    </>
  ),
  other: <path d="M10 3v14M3 10h14" />,
};

export default function WhatsNew({ notes, onClose }: { notes: Note[]; onClose(): void }) {
  const { closing, leave } = useLeave();
  const close = () => leave(onClose);
  return (
    <Dialog title={t("news.title")} closing={closing} onDismiss={close}>
      <span className="wn-version">{notes[0]!.version}</span>
      <ul className="wn-list">
        {notes
          .flatMap((n) => n.lines)
          .slice(0, 3)
          .map(({ icon, text }) => (
            <li key={text}>
              <span className="wn-icon" aria-hidden="true">
                <svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
                  {ICONS[icon]}
                </svg>
              </span>
              {t(text)}
            </li>
          ))}
      </ul>
      <button type="button" className="wn-close" onClick={close}>
        {t("news.close")}
      </button>
    </Dialog>
  );
}
