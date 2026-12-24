import { t } from "../../i18n";
import Dialog, { useLeave } from "./Dialog";
import type { Note } from "./news";

export default function WhatsNew({ notes, onClose }: { notes: Note[]; onClose(): void }) {
  const { closing, leave } = useLeave();
  const close = () => leave(onClose);
  return (
    <Dialog title={t("news.title")} closing={closing} onDismiss={close}>
      <div className="fr-body">
        {notes.map((n) => (
          <section key={n.version}>
            <h3>{t("news.version", { version: n.version })}</h3>
            <ul className="fr-notes">
              {n.lines.map((line) => (
                <li key={line}>{t(line)}</li>
              ))}
            </ul>
          </section>
        ))}
      </div>
      <div className="fr-foot">
        <button type="button" className="st-btn primary" onClick={close}>
          {t("news.close")}
        </button>
      </div>
    </Dialog>
  );
}
