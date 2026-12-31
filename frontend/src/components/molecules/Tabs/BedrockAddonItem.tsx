"use client";

import { FC } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { useLanguage } from "@/lib/hooks/useLanguage";
import { BedrockAddon } from "@/services/bedrock-addons/bedrock-addons.service";
import { Loader2, Trash2 } from "lucide-react";

export const normalizeAddonText = (value: string) =>
  value
    .replace(/§./g, "")
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "")
    .replace(/\s+/g, " ")
    .trim();

interface BedrockAddonItemProps {
  addon: BedrockAddon;
  disabled: boolean;
  // The chosen world cannot be changed.
  locked: boolean;
  actionId: string | null;
  onToggle: (addon: BedrockAddon, on: boolean) => void;
  onRequestDelete: (addon: BedrockAddon) => void;
}

export const BedrockAddonItem: FC<BedrockAddonItemProps> = ({ addon, disabled, locked, actionId, onToggle, onRequestDelete }) => {
  const { t } = useLanguage();
  const name = normalizeAddonText(addon.name);

  return (
    <div role="group" aria-label={name} className="space-y-3 rounded-xl border border-gray-700/70 bg-linear-to-br from-gray-900/65 to-slate-950/45 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.02)] transition-colors hover:border-emerald-500/25">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 flex-wrap">
            <p className="text-sm font-medium text-gray-100">{name}</p>
            <Badge variant="outline" className="rounded-full border-cyan-500/40 bg-cyan-950/25 px-2.5 py-1 text-xs font-minecraft uppercase tracking-[0.12em] text-cyan-300">
              {addon.source === "curseforge" ? "CurseForge" : t("upload")}
            </Badge>
          </div>
          <p className="text-xs text-gray-500 mt-1">{addon.fileName}</p>
          <p className="text-xs text-gray-300 mt-1">
            {addon.usedIn.length ? t("bedrockAddonsUsedIn").replace("{worlds}", addon.usedIn.join(", ")) : t("bedrockAddonsUnused")}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span aria-hidden="true" className="text-sm font-minecraft text-gray-200">
            {addon.on ? t("bedrockAddonsOn") : t("bedrockAddonsOff")}
          </span>
          <Switch aria-label={name} checked={addon.on} disabled={disabled || locked || !!addon.fromWorld} onCheckedChange={(on) => onToggle(addon, on)} />
        </div>
      </div>

      {addon.fromWorld ? (
        <p className="text-sm text-amber-200">{t(addon.fromWorld === "same" ? "bedrockAddonsInWorld" : "bedrockAddonsInWorldOther")}</p>
      ) : null}

      <div className="space-y-2">
        <p className="text-xs uppercase tracking-wide text-gray-400">{t("bedrockAddonsDetectedPacks")}</p>
        <div className="flex flex-wrap gap-2">
          {addon.packs.map((pack) => (
            <Badge key={`${addon.id}-${pack.kind}-${pack.uuid}`} variant="outline" className="rounded-full border-gray-600/80 bg-gray-900/80 px-3 py-1 text-gray-200">
              {pack.kind === "behavior" ? "BP" : "RP"} · {normalizeAddonText(pack.name)}
            </Badge>
          ))}
        </div>
      </div>

      <div className="flex justify-end">
        <Button
          type="button"
          variant="minepanelDanger"
          onClick={() => onRequestDelete(addon)}
          disabled={actionId === `delete-${addon.id}` || disabled}
          className="font-minecraft"
        >
          {actionId === `delete-${addon.id}` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />}
          {t("delete")}
        </Button>
      </div>
    </div>
  );
};
