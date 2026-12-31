import { FC } from "react";
import { TriangleAlert } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/hooks/useLanguage";

export const MissingPacksMark: FC<{ title: string; onOpen: () => void }> = ({ title, onOpen }) => {
  const { t } = useLanguage();
  return (
    <Button type="button" variant="outline" onClick={onOpen} aria-label={`${t("bedrockWorldMissing")}: ${title}`} className="min-h-11 w-full text-base text-gray-100">
      <TriangleAlert aria-hidden="true" className="h-5 w-5" />
      {t("bedrockWorldMissing")}
    </Button>
  );
};

export const MissingPacksDialog: FC<{ world: { title: string; packs: string[] } | null; onClose: () => void }> = ({ world, onClose }) => {
  const { t } = useLanguage();
  return (
    <AlertDialog open={world !== null} onOpenChange={(open) => !open && onClose()}>
      <AlertDialogContent className="max-h-[85vh] overflow-y-auto bg-gray-900 border-gray-700">
        <AlertDialogHeader>
          <AlertDialogTitle className="break-words text-gray-100 font-minecraft">{world && t("bedrockWorldMissingTitle").replace("{name}", world.title)}</AlertDialogTitle>
          <AlertDialogDescription className="text-base text-gray-300">{t("bedrockWorldMissingDesc")}</AlertDialogDescription>
        </AlertDialogHeader>
        <ul className="list-disc space-y-1 pl-5 text-base text-gray-100">
          {world?.packs.map((pack) => (
            <li key={pack} className="break-words [overflow-wrap:anywhere]">
              {pack}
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
