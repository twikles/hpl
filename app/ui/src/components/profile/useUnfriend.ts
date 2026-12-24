import { useBridge } from "../../bridge";
import type { Friend } from "../../generated/Friend";
import { t } from "../../i18n";
import { useToast } from "../../ui/Toasts";
import { forgetSnapshot, readSnapshot, writeSnapshot } from "../home/friends-data";

type Who = Pick<Friend, "puuid" | "riotId" | "profileIconId">;

/** Retirer un ami, avec « Annuler » : la même fiche est remise, rang et dernière partie
 *  compris. L'échec du retrait revient à l'appelant, qui l'affiche à sa place. */
export function useUnfriend(onList: (list: Friend[]) => void) {
  const bridge = useBridge();
  const toast = useToast();
  return async ({ puuid, riotId, profileIconId }: Who) => {
    const list = await bridge.removeFriend(puuid);
    const snapshot = readSnapshot(puuid);
    forgetSnapshot(puuid);
    onList(list);
    const name = riotId.gameName;
    let undone = false;
    toast({
      kind: "info",
      text: t("friends.removedToast", { name }),
      action: {
        label: t("friends.undo"),
        run() {
          if (undone) return;
          undone = true;
          bridge.addFriend(puuid, riotId, profileIconId).then(
            (restored) => {
              if (snapshot) writeSnapshot(puuid, snapshot);
              onList(restored);
            },
            (err: unknown) => {
              console.error("friend undo", err);
              toast({ kind: "error", text: t("friends.undoFailed", { name }) });
            },
          );
        },
      },
    });
  };
}
