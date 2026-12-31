import { ChangeEvent, FC, useCallback, useEffect, useRef, useState } from "react";
import { isAxiosError } from "axios";
import { Download, Loader2, Play, Upload } from "lucide-react";
import { useWorldDownload } from "@/components/molecules/BedrockWorldDownload";
import { MissingPacksDialog, MissingPacksMark } from "@/components/molecules/BedrockMissingPacks";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { useLanguage } from "@/lib/hooks/useLanguage";
import { ServerConfig } from "@/lib/types/types";
import { mcToast } from "@/lib/utils/minecraft-toast";
import { BedrockWorld, bedrockWorldsService, MAX_WORLD_ARCHIVE_SIZE } from "@/services/worlds/bedrock-worlds.service";

interface BedrockWorldsTabProps {
  serverId: string;
  running: boolean;
  onSwitched: (stored: Partial<ServerConfig>) => void;
}

const titleOf = (world: BedrockWorld) => world.displayName || world.name;

export const BedrockWorldsTab: FC<BedrockWorldsTabProps> = ({ serverId, running, onSwitched }) => {
  const { t } = useLanguage();
  const [worlds, setWorlds] = useState<BedrockWorld[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState("");
  const [switching, setSwitching] = useState<string | null>(null);
  const [confirming, setConfirming] = useState<BedrockWorld | null>(null);
  const [missingIn, setMissingIn] = useState<BedrockWorld | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const download = useWorldDownload(serverId);

  const load = useCallback(async () => {
    setLoadFailed(false);
    try {
      setWorlds(await bedrockWorldsService.list(serverId));
    } catch (error) {
      console.error("Error loading worlds:", error);
      setLoadFailed(true);
    }
  }, [serverId]);

  useEffect(() => {
    load();
  }, [load]);

  const handleFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;

    setUploadError("");
    if (!/\.(mcworld|zip)$/i.test(file.name)) {
      setUploadError(t("bedrockWorldWrongType"));
      return;
    }
    if (file.size > MAX_WORLD_ARCHIVE_SIZE) {
      setUploadError(t("bedrockWorldTooBig"));
      return;
    }

    setProgress(0);
    try {
      const world = await bedrockWorldsService.import(serverId, file, setProgress);
      mcToast.success(t("bedrockWorldAdded").replace("{name}", titleOf(world)));
      if (world.missingPacks) setMissingIn(world);
      await load();
    } catch (error) {
      console.error("Error adding a world:", error);
      const reason = isAxiosError(error) ? error.response?.data?.message : undefined;
      setUploadError(typeof reason === "string" ? `${t("bedrockWorldAddError")} (${reason})` : t("bedrockWorldAddError"));
    } finally {
      setProgress(null);
    }
  };

  const play = async (world: BedrockWorld) => {
    setSwitching(world.name);
    try {
      const result = await bedrockWorldsService.select(serverId, world.levelName);
      // Keeps the server form in step, so a later save does not put the old world back.
      onSwitched({ worldLevelName: result.config.worldLevelName ?? world.levelName, worldSource: "", worldScope: "local", forceWorldCopy: false });

      const title = titleOf(world);
      if (result.restarted) mcToast.success(t("bedrockWorldSwitched").replace("{name}", title));
      else if (running) mcToast.error(t("bedrockWorldRestartError").replace("{name}", title));
      else mcToast.success(t("bedrockWorldPicked").replace("{name}", title));
      await load();
    } catch (error) {
      console.error("Error switching worlds:", error);
      mcToast.error(t("bedrockWorldSwitchError"));
    } finally {
      setSwitching(null);
    }
  };

  const busy = progress !== null || switching !== null;

  return (
    <Card className="bg-gray-900/60 border-gray-700/50 shadow-lg">
      <CardHeader className="pb-3">
        <CardTitle className="text-xl text-emerald-400 font-minecraft">{t("worlds")}</CardTitle>
        <CardDescription className="text-base text-gray-300">{t("bedrockWorldsDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {/* No `accept`: iPad Safari does not know .mcworld and would gray it out. */}
        <input ref={fileInput} type="file" className="hidden" onChange={handleFile} />
        <Button type="button" onClick={() => fileInput.current?.click()} disabled={busy} className="min-h-12 w-full sm:w-auto bg-emerald-400 hover:bg-emerald-300 text-gray-950 text-base">
          <Upload aria-hidden="true" className="h-5 w-5" />
          {t("bedrockWorldAdd")}
        </Button>

        {progress !== null && (
          <div className="space-y-2">
            <p role="status" className="text-sm text-gray-200">
              {t("bedrockWorldAdding")} {progress}%
            </p>
            <Progress value={progress} aria-label={t("bedrockWorldAdding")} className="h-3" />
          </div>
        )}

        {uploadError && (
          <p role="alert" className="rounded-md border border-red-700/60 bg-red-900/20 px-3 py-2 text-sm text-red-300">
            {uploadError}
          </p>
        )}

        {loadFailed ? (
          <div role="alert" className="space-y-2">
            <p className="text-sm text-red-300">{t("worldsLoadError")}</p>
            <Button type="button" variant="outline" onClick={load} className="min-h-11">
              {t("retry")}
            </Button>
          </div>
        ) : worlds === null ? (
          <p role="status" className="text-sm text-gray-400">
            {t("loading")}
          </p>
        ) : worlds.length === 0 ? (
          <p className="text-base text-gray-400">{t("bedrockWorldsEmpty")}</p>
        ) : (
          <ul className="grid gap-3 sm:grid-cols-2" aria-label={t("worlds")}>
            {worlds.map((world) => (
              <li
                key={world.name}
                aria-current={world.selected || undefined}
                className={`flex flex-col gap-3 rounded-md border-2 p-4 ${world.selected ? "border-emerald-500/70 bg-emerald-900/20" : "border-gray-700/60 bg-gray-800/40"}`}
              >
                <div className="min-w-0 flex-1">
                  <h3 className="break-words text-lg font-semibold text-gray-100">{titleOf(world)}</h3>
                  {world.displayName && world.displayName !== world.name && <p className="break-words text-xs text-gray-400">{world.name}</p>}
                </div>
                {world.missingPacks && <MissingPacksMark title={titleOf(world)} onOpen={() => setMissingIn(world)} />}
                {world.selected ? (
                  <Badge className="flex min-h-11 w-full justify-center text-base">{t("bedrockWorldLive")}</Badge>
                ) : (
                  <Button
                    type="button"
                    variant="outline"
                    disabled={busy}
                    onClick={() => (running ? setConfirming(world) : play(world))}
                    aria-label={`${t("bedrockWorldPlay")}: ${titleOf(world)}`}
                    className="min-h-11 w-full text-base text-gray-100"
                  >
                    {switching === world.name ? <Loader2 aria-hidden="true" className="h-5 w-5 animate-spin" /> : <Play aria-hidden="true" className="h-5 w-5" />}
                    {t("bedrockWorldPlay")}
                  </Button>
                )}
                <Button type="button" variant="outline" disabled={busy} onClick={() => download.start(world.name, titleOf(world))} aria-label={`${t("bedrockWorldDownload")}: ${titleOf(world)}`} className="min-h-11 w-full text-base text-gray-100">
                  <Download aria-hidden="true" className="h-5 w-5" />
                  {t("bedrockWorldDownload")}
                </Button>
              </li>
            ))}
          </ul>
        )}
      </CardContent>

      {download.dialog}

      <MissingPacksDialog world={missingIn?.missingPacks ? { title: titleOf(missingIn), packs: missingIn.missingPacks } : null} onClose={() => setMissingIn(null)} />

      <AlertDialog open={confirming !== null} onOpenChange={(open) => !open && setConfirming(null)}>
        <AlertDialogContent className="bg-gray-900 border-gray-700">
          <AlertDialogHeader>
            <AlertDialogTitle className="break-words text-gray-100 font-minecraft">{confirming && t("bedrockWorldSwitchTitle").replace("{name}", titleOf(confirming))}</AlertDialogTitle>
            <AlertDialogDescription className="text-base text-gray-300">{t("bedrockWorldSwitchDesc")}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="min-h-11">{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction onClick={() => confirming && play(confirming)} className="min-h-11 bg-emerald-400 hover:bg-emerald-300 text-gray-950">
              {t("bedrockWorldSwitch")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};
