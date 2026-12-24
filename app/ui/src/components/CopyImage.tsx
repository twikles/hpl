import { useEffect, useState } from "react";
import { copyCard, type ImageCard } from "../copy-image";
import { t } from "../i18n";
import { useAction } from "../ui/action";

const SHOWN_MS = 2_500;

/** « Copier en image » : la carte n'est composée qu'au clic. */
export default function CopyImage({ card }: { card(): ImageCard }) {
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), SHOWN_MS);
    return () => clearTimeout(timer);
  }, [state]);
  const copy = useAction(async () => {
    try {
      await copyCard(card());
      setState("done");
    } catch (err) {
      console.error("copy_image", err);
      setState("failed");
    }
  });
  return (
    <button type="button" className="seg copy-image" aria-busy={copy.busy || undefined} onClick={() => copy.run()}>
      {t(state === "done" ? "image.copied" : state === "failed" ? "image.failed" : "image.copy")}
    </button>
  );
}
