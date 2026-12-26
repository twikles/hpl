import type { ReactNode } from "react";
import { t } from "../../i18n";
import Dialog, { useLeave } from "./Dialog";
import type { Note, NoteIcon } from "./news";
import "./whats-new.css";

/** Un petit dessin par nouveauté : on comprend avant de lire. */
const ICONS: Record<NoteIcon, ReactNode> = {
  opponent: <path d="M4 7h11M12 4l3 3-3 3M16 13H5M8 10l-3 3 3 3" />,
  builds: (
    <>
      <rect x="3" y="3.5" width="3.4" height="3.4" rx="1" />
      <rect x="3" y="8.3" width="3.4" height="3.4" rx="1" />
      <rect x="3" y="13.1" width="3.4" height="3.4" rx="1" />
      <path d="M9.5 5.2H17M9.5 10H17M9.5 14.8H17" />
    </>
  ),
  duel: <path d="m3.8 16.200.8-3.300 8.900-8.900a1.500 1.500 0 0 1 2.100 0l.400.400a1.500 1.500 0 0 1 0 2.100L7.100 15.400zM11.700 5.800l2.500 2.500" />,
  rank: <path d="M10 2.800 16.200 5v4.700c0 3.700-2.500 6.300-6.200 7.500-3.700-1.200-6.200-3.800-6.200-7.500V5zM7.300 9.900l2 2 3.500-3.700" />,
  fix: <path d="M4 10.500l4 4 8-9" />,
  picture: <path d="M3 4h14v12H3zM3 13.500l4-4 3.500 3.500 2-2L17 15M13.500 7.500h.010" />,
  rename: <path d="M3.5 3.5h6l7 7-6 6-7-7zM6.8 6.8h.01" />,
  news: <path d="M10 2.8 11.9 8.1 17.2 10l-5.3 1.9L10 17.2l-1.9-5.3L2.8 10l5.3-1.9Z" />,
};

/** Au-delà, on ne lit plus ; les plus récentes d'abord. */
const LINES = 3;

export default function WhatsNew({ notes, onClose }: { notes: Note[]; onClose(): void }) {
  const { closing, leave } = useLeave();
  const close = () => leave(onClose);
  return (
    <Dialog title={t("news.title")} closing={closing} onDismiss={close}>
      <span className="wn-version">{notes[0]!.version}</span>
      <ul className="wn-list">
        {notes
          .flatMap((n) => n.lines)
          .slice(0, LINES)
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
