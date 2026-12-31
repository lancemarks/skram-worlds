import { useEffect, useRef, useState } from "react";
import { isAxiosError } from "axios";
import { Loader2 } from "lucide-react";
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { useLanguage } from "@/lib/hooks/useLanguage";
import { bedrockWorldsService, WorldExport, WorldExportRefusal } from "@/services/worlds/bedrock-worlds.service";

const POLL_MS = 1500;
const POLL_RETRIES = 3;

const FAILURES = {
  players: "bedrockWorldDownloadPlaying",
  unknown: "bedrockWorldDownloadUnknown",
  starting: "bedrockWorldDownloadStarting",
  busy: "bedrockWorldDownloadBusy",
  confirm: "bedrockWorldDownloadFailed",
  error: "bedrockWorldDownloadFailed",
  lists: "bedrockWorldDownloadLists",
  big: "bedrockWorldDownloadTooBig",
} as const;

const TITLES = {
  preparing: "bedrockWorldDownloadPreparing",
  confirm: "bedrockWorldDownloadStopTitle",
  ready: "bedrockWorldDownloadReady",
  failed: "bedrockWorldDownloadFailed",
} as const;

interface Download {
  world: string;
  title: string;
  step: "preparing" | "confirm" | "ready" | "failed";
  job?: WorldExport;
  reason?: WorldExportRefusal;
  players?: string[];
  serverDown?: boolean;
}

export function useWorldDownload(serverId: string) {
  const { t } = useLanguage();
  const [download, setDownload] = useState<Download | null>(null);
  // Closing, or starting another, makes the answers of the one before stale.
  const current = useRef(0);

  useEffect(() => () => void current.current++, []);

  const close = () => {
    current.current++;
    setDownload(null);
  };

  const start = async (world: string, title: string, mayStop = false) => {
    const run = ++current.current;
    const show = (next: Omit<Download, "world" | "title">) => run === current.current && setDownload({ world, title, ...next });
    show({ step: "preparing" });
    try {
      let job = await bedrockWorldsService.createExport(serverId, world, mayStop);
      let misses = 0;
      while (job.state === "preparing") {
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        if (run !== current.current) return;
        try {
          job = await bedrockWorldsService.getExport(serverId, job.id);
          misses = 0;
        } catch (error) {
          if (++misses > POLL_RETRIES) throw error;
        }
      }
      if (job.state === "ready") show({ step: "ready", job, serverDown: job.serverDown });
      else show({ step: "failed", reason: job.reason, players: job.players, serverDown: job.serverDown });
    } catch (error) {
      console.error("Error downloading a world:", error);
      const refusal: Pick<WorldExport, "reason" | "players"> = (isAxiosError(error) && error.response?.data) || {};
      if (refusal.reason === "confirm") show({ step: "confirm" });
      else show({ step: "failed", reason: refusal.reason, players: refusal.players });
    }
  };

  const save = async () => {
    const { job, world, title } = download as Download;
    try {
      // Renews the session if need be, and finds out whether the file is still there.
      await bedrockWorldsService.getExport(serverId, job!.id);
      bedrockWorldsService.saveExport(serverId, job!.id);
      close();
    } catch (error) {
      console.error("Error saving a world:", error);
      setDownload({ world, title, step: "failed" });
    }
  };

  const named = (key: Parameters<typeof t>[0]) => t(key).replace("{name}", download?.title ?? "");

  const dialog = (
    <AlertDialog open={download !== null} onOpenChange={(open) => !open && close()}>
      <AlertDialogContent className="max-h-[85vh] overflow-y-auto bg-gray-900 border-gray-700">
        {download && (
          <>
            <AlertDialogHeader>
              <AlertDialogTitle className="break-words [overflow-wrap:anywhere] text-gray-100 font-minecraft">
                {named(TITLES[download.step])}
              </AlertDialogTitle>
              <AlertDialogDescription className="text-base text-gray-300">
                {download.step === "confirm" && t("bedrockWorldDownloadStopDesc")}
                {download.step === "ready" && t("bedrockWorldDownloadReadyDesc")}
                {download.step === "failed" && t(FAILURES[download.reason ?? "error"]).replace("{players}", download.players?.join(", ") ?? "")}
                {download.step === "preparing" && <Loader2 role="status" aria-label={named("bedrockWorldDownloadPreparing")} className="mx-auto block h-8 w-8 animate-spin" />}
              </AlertDialogDescription>
            </AlertDialogHeader>
            {download.serverDown && (
              <p role="alert" className="rounded-md border border-red-700/60 bg-red-900/20 px-3 py-2 text-base text-red-300">
                {t("bedrockWorldDownloadServerDown")}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel className="min-h-11">{download.step === "confirm" ? t("cancel") : t("close")}</AlertDialogCancel>
              {download.step === "confirm" && (
                <Button type="button" onClick={() => start(download.world, download.title, true)} className="min-h-11 bg-emerald-400 hover:bg-emerald-300 text-gray-950">
                  {t("bedrockWorldDownloadStop")}
                </Button>
              )}
              {download.step === "ready" && (
                <Button type="button" onClick={save} className="min-h-11 bg-emerald-400 hover:bg-emerald-300 text-gray-950">
                  {t("bedrockWorldDownloadSave")}
                </Button>
              )}
            </AlertDialogFooter>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
  );

  return { start, dialog };
}
