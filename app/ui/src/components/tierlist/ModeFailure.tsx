import { t } from "../../i18n";
import { profileErrorText } from "../../profile-format";
import EmptyBox from "../page/EmptyBox";

export default function ModeFailure({ err, onRetry }: { err: unknown; onRetry(): void }) {
  return (
    <EmptyBox>
      <p role="alert">{err === "not_found" ? t("modes.oldServer") : profileErrorText(err)}</p>
      {err !== "not_found" && (
        <button type="button" className="seg wide" onClick={onRetry}>
          {t("common.retry")}
        </button>
      )}
    </EmptyBox>
  );
}
