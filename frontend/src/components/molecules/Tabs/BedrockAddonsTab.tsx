"use client";

import axios from "axios";
import { ChangeEvent, FC, useCallback, useEffect, useState } from "react";
import Image from "next/image";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useLanguage } from "@/lib/hooks/useLanguage";
import { mcToast } from "@/lib/utils/minecraft-toast";
import {
  BedrockAddon,
  BedrockAddonSearchItem,
  bedrockAddonsService,
} from "@/services/bedrock-addons/bedrock-addons.service";
import { ChevronLeft, ChevronRight, Download, ExternalLink, FileArchive, Loader2, Package, Search, Upload, X } from "lucide-react";
import { BedrockAddonItem, normalizeAddonText } from "./BedrockAddonItem";

interface BedrockAddonsTabProps {
  serverId: string;
  refreshToken?: number;
}

const SEARCH_PAGE_SIZE = 8;
const BEDROCK_ADDONS_DOCS_URL = "https://minepanel.ketbome.com/mods-plugins#bedrock-addons";

export const BedrockAddonsTab: FC<BedrockAddonsTabProps> = ({ serverId, refreshToken = 0 }) => {
  const { t } = useLanguage();
  const [addons, setAddons] = useState<BedrockAddon[]>([]);
  // What the last answer was about; `chosenWorld` stays empty until a person picks one, which means the live one.
  const [shown, setShown] = useState({ world: "", live: "", worlds: [] as string[], readable: true });
  const [chosenWorld, setChosenWorld] = useState<string>();
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [searchQuery, setSearchQuery] = useState("");
  const [searchResults, setSearchResults] = useState<BedrockAddonSearchItem[]>([]);
  const [searchIndex, setSearchIndex] = useState(0);
  const [searchTotalCount, setSearchTotalCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [searching, setSearching] = useState(false);
  const [actionId, setActionId] = useState<string | null>(null);
  const [blockingMessage, setBlockingMessage] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<{ addon: BedrockAddon; usedIn: string[] } | null>(null);

  const isBusy = blockingMessage !== null;

  const canGoPrevious = searchIndex > 0;
  const canGoNext = searchIndex + SEARCH_PAGE_SIZE < searchTotalCount;

  const selectedFileName = selectedFile ? normalizeAddonText(selectedFile.name) : null;

  const getErrorMessage = useCallback((error: unknown, fallback: string) => {
    if (axios.isAxiosError(error)) {
      const message = error.response?.data?.message ?? error.response?.data?.error;
      if (Array.isArray(message)) {
        return message.join("\n");
      }
      if (typeof message === "string" && message.trim()) {
        return message;
      }
    }

    if (error instanceof Error && error.message.trim()) {
      return error.message;
    }

    return fallback;
  }, []);

  const loadAddons = useCallback(async (options?: { silent?: boolean }) => {
    if (!options?.silent) {
      setLoading(true);
    }

    try {
      const response = await bedrockAddonsService.list(serverId, chosenWorld);
      setAddons(response.addons);
      setShown({ world: response.world, live: response.levelName, worlds: response.worlds, readable: response.readable });
    } catch (error) {
      console.error("Error loading Bedrock addons:", error);
      mcToast.error(getErrorMessage(error, t("bedrockAddonsLoadError")));
    } finally {
      if (!options?.silent) {
        setLoading(false);
      }
    }
  }, [chosenWorld, getErrorMessage, serverId, t]);

  useEffect(() => {
    loadAddons();
  }, [loadAddons, refreshToken]);

  const runSearch = async (nextIndex = 0) => {
    setSearching(true);
    try {
      const response = await bedrockAddonsService.searchCurseForge(serverId, {
        q: searchQuery.trim() || undefined,
        pageSize: SEARCH_PAGE_SIZE,
        index: nextIndex,
      });
      setSearchResults(response.data);
      setSearchIndex(response.pagination.index);
      setSearchTotalCount(response.pagination.totalCount);
    } catch (error) {
      console.error("Error searching Bedrock addons:", error);
      mcToast.error(getErrorMessage(error, t("bedrockAddonsActionError")));
    } finally {
      setSearching(false);
    }
  };

  const handleFileChange = (event: ChangeEvent<HTMLInputElement>) => {
    setSelectedFile(event.target.files?.[0] || null);
  };

  const handleUpload = async () => {
    if (!selectedFile) {
      mcToast.error(t("bedrockAddonsNoFileSelected"));
      return;
    }

    setUploading(true);
    setBlockingMessage(t("bedrockAddonsProcessingUpload"));
    try {
      await bedrockAddonsService.upload(serverId, selectedFile);
      setSelectedFile(null);
      const fileInput = document.getElementById("bedrock-addon-upload") as HTMLInputElement | null;
      if (fileInput) {
        fileInput.value = "";
      }
      await loadAddons({ silent: true });
      mcToast.success(t("bedrockAddonsUploadSuccess"));
    } catch (error) {
      console.error("Error uploading Bedrock addon:", error);
      mcToast.error(getErrorMessage(error, t("bedrockAddonsActionError")));
    } finally {
      setUploading(false);
      setBlockingMessage(null);
    }
  };

  const handleImport = async (result: BedrockAddonSearchItem) => {
    setActionId(`import-${result.projectId}`);
    setBlockingMessage(t("bedrockAddonsProcessingImport"));
    try {
      await bedrockAddonsService.importCurseForge(serverId, {
        projectId: result.projectId,
        fileId: result.fileId,
      });
      await loadAddons({ silent: true });
      mcToast.success(t("bedrockAddonsImportSuccess"));
    } catch (error) {
      console.error("Error importing Bedrock addon:", error);
      mcToast.error(getErrorMessage(error, t("bedrockAddonsActionError")));
    } finally {
      setActionId(null);
      setBlockingMessage(null);
    }
  };

  const handleToggle = async (addon: BedrockAddon, on: boolean) => {
    setActionId(addon.id);
    setBlockingMessage(t(on ? "bedrockAddonsProcessingEnable" : "bedrockAddonsProcessingDisable"));
    try {
      const { restartNeeded } = await bedrockAddonsService.setOn(serverId, addon.id, shown.world, on);
      await loadAddons({ silent: true });
      const done = t(on ? "bedrockAddonsTurnedOn" : "bedrockAddonsTurnedOff")
        .replace("{name}", normalizeAddonText(addon.name))
        .replace("{world}", shown.world);
      mcToast.success(restartNeeded ? `${done}. ${t("bedrockAddonsRestartNeeded")}` : done);
    } catch (error) {
      console.error("Error toggling Bedrock addon:", error);
      mcToast.error(getErrorMessage(error, t("bedrockAddonsActionError")));
    } finally {
      setActionId(null);
      setBlockingMessage(null);
    }
  };

  const handleDelete = async ({ addon, usedIn }: { addon: BedrockAddon; usedIn: string[] }) => {
    setPendingDelete(null);
    setActionId(`delete-${addon.id}`);
    setBlockingMessage(t("bedrockAddonsProcessingDelete"));
    try {
      // Confirmed only for worlds the person has been shown; otherwise the server names them and we ask again.
      const result = await bedrockAddonsService.remove(serverId, addon.id, usedIn);
      if (!result.success) {
        setPendingDelete({ addon, usedIn: result.usedIn });
        return;
      }
      await loadAddons({ silent: true });
      mcToast.success(t("bedrockAddonsDeleteSuccess"));
    } catch (error) {
      const more = axios.isAxiosError(error) && error.response?.status === 409 ? error.response.data?.usedIn : undefined;
      if (more) {
        setPendingDelete({ addon, usedIn: more });
        return;
      }
      console.error("Error deleting Bedrock addon:", error);
      mcToast.error(getErrorMessage(error, t("bedrockAddonsActionError")));
    } finally {
      setActionId(null);
      setBlockingMessage(null);
    }
  };

  return (
    <Card className="relative overflow-hidden bg-gray-900/60 border-gray-700/50 shadow-lg" aria-busy={isBusy}>
      {isBusy ? (
        <div className="absolute inset-0 z-20 flex items-center justify-center bg-gray-950/72 backdrop-blur-sm">
          <div className="mx-4 w-full max-w-md rounded-2xl border border-emerald-500/25 bg-gray-900/95 p-5 text-center shadow-[0_24px_60px_rgba(0,0,0,0.45)]">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full border border-emerald-500/30 bg-emerald-950/40 text-emerald-300">
              <Loader2 className="h-6 w-6 animate-spin" />
            </div>
            <p className="font-minecraft text-lg text-emerald-300">{t("bedrockAddonsProcessingTitle")}</p>
            <p className="mt-2 text-sm text-gray-200">{blockingMessage}</p>
            <p className="mt-2 text-xs leading-relaxed text-gray-400">{t("bedrockAddonsProcessingHint")}</p>
          </div>
        </div>
      ) : null}
      <CardHeader className="pb-3">
        <CardTitle className="text-xl text-green-400 font-minecraft flex items-center gap-2">
          <Package className="h-6 w-6" />
          {t("addons")}
        </CardTitle>
        <CardDescription className="text-gray-300">{t("bedrockAddonsDescription")}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <div className="rounded-xl border border-emerald-900/40 bg-linear-to-r from-gray-900/90 via-gray-800/75 to-gray-900/90 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.02)]">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="outline" className="border-emerald-500/40 bg-emerald-950/40 px-2.5 py-1 text-xs font-minecraft uppercase tracking-[0.08em] text-emerald-300">
                Bedrock
              </Badge>
              <Label htmlFor="bedrock-addons-world" className="text-sm text-gray-300">{t("bedrockAddonsWorld")}</Label>
              <Select value={shown.world} onValueChange={setChosenWorld} disabled={isBusy || shown.worlds.length === 0}>
                <SelectTrigger id="bedrock-addons-world" className="h-11 min-w-48 border-gray-700/80 bg-gray-900/70 text-gray-100">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {shown.worlds.map((world) => (
                    <SelectItem key={world} value={world}>
                      {world === shown.live ? `${world} (${t("bedrockWorldLive")})` : world}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <Button asChild variant="minepanelOutline" className="font-minecraft text-xs text-emerald-300 hover:text-emerald-200">
              <a href={BEDROCK_ADDONS_DOCS_URL} target="_blank" rel="noreferrer noopener">
                <ExternalLink className="h-4 w-4" />
                {t("bedrockAddonsDocsLink")}
              </a>
            </Button>
          </div>
          <p className="mt-2 text-xs leading-relaxed text-gray-400">{t("bedrockAddonsLibraryPath")}</p>
        </div>

        <div className="grid gap-4 lg:grid-cols-2">
          <div className="space-y-4 rounded-xl border border-gray-700/60 bg-gray-800/35 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.02)]">
            <h3 className="text-sm font-minecraft text-green-400">{t("bedrockAddonsSourceTitle")}</h3>
            <div className="space-y-3">
              <input
                id="bedrock-addon-upload"
                type="file"
                accept=".mcaddon,.mcpack,.zip"
                onChange={handleFileChange}
                className="hidden"
              />
              <div className="rounded-xl border border-gray-700/70 bg-gray-900/60 p-3">
                <div className="flex items-start gap-3">
                  <div className="mt-0.5 rounded-lg border border-cyan-500/30 bg-cyan-950/30 p-2 text-cyan-300">
                    <FileArchive className="h-4 w-4" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-minecraft uppercase tracking-[0.08em] text-gray-400">{t("bedrockAddonsFileLabel")}</p>
                    <p className="mt-1 truncate text-sm text-gray-100">
                      {selectedFileName || t("bedrockAddonsSupportedFiles")}
                    </p>
                    <p className="mt-1 text-xs text-gray-500">{t("bedrockAddonsFileHint")}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <Button asChild variant="minepanelOutline" className="flex-1 font-minecraft">
                    <label htmlFor="bedrock-addon-upload" className={`cursor-pointer ${isBusy ? "pointer-events-none opacity-60" : ""}`}>
                      <FileArchive className="h-4 w-4" />
                      {t("bedrockAddonsSelectFile")}
                    </label>
                  </Button>
                  <Button type="button" variant="minepanel" onClick={handleUpload} disabled={!selectedFile || uploading || isBusy} className="flex-1 font-minecraft">
                    {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
                    {t("upload")}
                  </Button>
                </div>
              </div>
            </div>

            <div className="space-y-3 border-t border-gray-700/60 pt-3">
              <div className="flex gap-2">
                <div className="relative flex-1">
                  <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
                  <Input aria-label={t("bedrockAddonsSearchPlaceholder")}
                    value={searchQuery}
                    onChange={(event) => setSearchQuery(event.target.value)}
                    onKeyDown={(event) => event.key === "Enter" && runSearch(0)}
                    placeholder={t("bedrockAddonsSearchPlaceholder")}
                    disabled={isBusy}
                    className={`h-11 rounded-xl border-gray-700/80 bg-gray-900/70 pl-9 text-gray-100 shadow-[inset_0_1px_0_rgba(255,255,255,0.02)] ${searchQuery ? "pr-9" : ""}`}
                  />
                  {searchQuery ? (
                    <button
                      type="button"
                      aria-label={t("bedrockAddonsClearSearch")}
                      disabled={isBusy}
                      onClick={() => {
                        setSearchQuery("");
                        setSearchResults([]);
                        setSearchIndex(0);
                        setSearchTotalCount(0);
                      }}
                      className="absolute right-3 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-gray-400 transition-colors hover:text-emerald-300 disabled:opacity-50"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  ) : null}
                </div>
                <Button type="button" variant="minepanelOutline" onClick={() => runSearch(0)} disabled={searching || isBusy} className="h-11 px-4 font-minecraft text-cyan-300 hover:border-cyan-500/60 hover:bg-cyan-950/30 hover:text-cyan-200">
                  {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
                  <span className="hidden sm:inline">{t("search")}</span>
                </Button>
              </div>

              <div className="space-y-2 max-h-80 overflow-y-auto rounded-xl border border-gray-700/60 bg-gray-900/30 p-2">
                {searchResults.length === 0 ? (
                  <p className="text-sm text-gray-400 px-2 py-3">{searching ? t("loading") : t("bedrockAddonsNoAddonResults")}</p>
                ) : (
                  searchResults.map((result) => (
                    <div key={result.projectId} className="rounded-xl border border-gray-700/70 bg-linear-to-br from-gray-800/55 to-gray-900/40 p-3 transition-colors hover:border-cyan-500/30">
                      <div className="flex items-start justify-between gap-3">
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-2">
                            {result.iconUrl ? <Image src={result.iconUrl} alt={result.name} width={20} height={20} className="rounded" /> : null}
                            <p className="truncate text-sm font-medium text-gray-100">{normalizeAddonText(result.name)}</p>
                          </div>
                          <p className="text-xs text-gray-400 mt-1 line-clamp-2">{result.summary || t("noDescription")}</p>
                          {result.fileName ? <p className="text-xs text-gray-500 mt-2">{result.fileName}</p> : null}
                        </div>
                        <Button
                          type="button"
                          size="sm"
                          variant="minepanelOutline"
                          onClick={() => handleImport(result)}
                          disabled={!result.importable || actionId === `import-${result.projectId}` || isBusy}
                          className="h-9 rounded-lg border-cyan-500/40 bg-cyan-950/25 px-3 font-minecraft text-cyan-300 hover:border-cyan-400/60 hover:bg-cyan-900/30 hover:text-cyan-100"
                        >
                          {actionId === `import-${result.projectId}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                          {t("bedrockAddonsImportButton")}
                        </Button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="flex items-center justify-end gap-2">
                <Button type="button" variant="minepanelOutline" disabled={!canGoPrevious || searching || isBusy} onClick={() => runSearch(Math.max(searchIndex - SEARCH_PAGE_SIZE, 0))} className="font-minecraft text-gray-200">
                  <ChevronLeft className="h-4 w-4" />
                  {t("previous")}
                </Button>
                <Button type="button" variant="minepanelOutline" disabled={!canGoNext || searching || isBusy} onClick={() => runSearch(searchIndex + SEARCH_PAGE_SIZE)} className="font-minecraft text-gray-200">
                  {t("next")}
                  <ChevronRight className="h-4 w-4" />
                </Button>
              </div>
            </div>
          </div>

          <div className="space-y-3 rounded-xl border border-gray-700/60 bg-gray-800/35 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.02)]">
            <h3 className="text-sm font-minecraft text-green-400">{t("bedrockAddonsInstalledTitle")}</h3>
            {loading ? (
              <div className="py-10 flex items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-emerald-400" />
              </div>
            ) : addons.length === 0 ? (
              <p className="text-sm text-gray-400">{t("bedrockAddonsEmpty")}</p>
            ) : (
              <div className="space-y-3 max-h-[32rem] overflow-y-auto pr-1">
                {shown.readable ? null : (
                  <p role="alert" className="rounded-lg border border-amber-500/40 bg-amber-950/25 px-3 py-2 text-sm text-amber-200">{t("bedrockAddonsUnreadable")}</p>
                )}
                {addons.map((addon) => (
                  <BedrockAddonItem
                    key={addon.id}
                    addon={addon}
                    disabled={isBusy}
                    locked={!shown.readable}
                    actionId={actionId}
                    onToggle={handleToggle}
                    onRequestDelete={(item) => setPendingDelete({ addon: item, usedIn: item.removedFrom })}
                  />
                ))}
              </div>
            )}
          </div>
        </div>
      </CardContent>

      <AlertDialog open={pendingDelete !== null} onOpenChange={(open) => !open && setPendingDelete(null)}>
        <AlertDialogContent className="bg-gray-900 border-gray-700">
          <AlertDialogHeader>
            <AlertDialogTitle className="text-red-400 font-minecraft">{t("deleteConfirmTitle")}</AlertDialogTitle>
            <AlertDialogDescription className="text-gray-300">
              {pendingDelete ? `${t("deleteConfirmMessage")} ${normalizeAddonText(pendingDelete.addon.name)}?` : null}
              <span className="mt-2 block text-sm text-gray-400">{t("bedrockAddonsDeleteConfirmDesc")}</span>
              {pendingDelete?.usedIn.length ? (
                <span className="mt-2 block text-sm text-amber-200">{t("bedrockAddonsDeleteUsedIn").replace("{worlds}", pendingDelete.usedIn.join(", "))}</span>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel className="bg-gray-700 hover:bg-gray-600 text-gray-200 border-gray-600">{t("cancel")}</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => pendingDelete && handleDelete(pendingDelete)}
              className="bg-red-700 hover:bg-red-800 text-white border-red-900/50 font-minecraft"
            >
              {t("delete")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </Card>
  );
};
