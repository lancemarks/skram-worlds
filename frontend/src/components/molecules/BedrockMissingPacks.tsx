import { FC, useId } from "react";
import { TriangleAlert } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/hooks/useLanguage";
import type { MissingPack } from "@/services/worlds/bedrock-worlds.service";

export const MissingPacksMark: FC<{ title: string; onOpen: () => void }> = ({ title, onOpen }) => {
  const { t } = useLanguage();
  return (
    <Button type="button" variant="outline" onClick={onOpen} aria-label={`${t("bedrockWorldMissing")}: ${title}`} className="min-h-11 w-full text-base text-gray-100">
      <TriangleAlert aria-hidden="true" className="h-5 w-5" />
      {t("bedrockWorldMissing")}
    </Button>
  );
};

export const MissingPacksDialog: FC<{ world: { title: string; packs: MissingPack[] } | null; onClose: () => void }> = ({ world, onClose }) => {
  const { t } = useLanguage();
  // names the pack list; on a span, since the title's own id labels the dialog
  const titleId = useId();
  return (
    <AlertDialog open={world !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="max-h-[85vh] overflow-y-auto bg-gray-900 border-gray-700">
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words text-gray-100 font-minecraft">
            <span id={titleId}>{world && t("bedrockWorldMissingTitle").replace("{name}", world.title)}</span>
          </AlertDialogTitle>
          <AlertDialogDescription className="text-base text-gray-300">{t("bedrockWorldMissingDesc")}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul aria-labelledby={titleId} className="list-disc space-y-3 pl-5 text-base text-gray-100 break-words [overflow-wrap:anywhere]">
          {world?.packs.map(({ name, ids }) => (
            <li key={ids[0]}>
              {name ?? ids[0]}
              {name && (
                <ul className="mt-1 space-y-1 text-sm text-gray-400">
                  {ids.map((id) => (
                    <li key={id}>
                      <code>{id}</code>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t("close")}</AlertDialogCancel>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
};
