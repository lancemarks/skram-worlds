import api from "../axios.service";

export type BedrockAddonSource = "upload" | "curseforge";
export type BedrockAddonPackKind = "behavior" | "resource";

export interface BedrockAddonPack {
  uuid: string;
  version: number[];
  kind: BedrockAddonPackKind;
  name: string;
  relativePath: string;
}

export interface BedrockAddon {
  id: string;
  name: string;
  source: BedrockAddonSource;
  fileName: string;
  // In the chosen world, and every world it is on in.
  on: boolean;
  usedIn: string[];
  // The worlds deleting it would change: not those that carry it inside.
  removedFrom: string[];
  // The chosen world carries this add-on itself (`same`), or another version of it (`other`): the switch is off limits.
  fromWorld?: "same" | "other";
  createdAt: string;
  downloadPath: string;
  packs: BedrockAddonPack[];
  providerProjectId?: string;
  providerFileId?: number;
}

export interface BedrockAddonsResponse {
  // The live world, the one asked about, and all of them with the live one first.
  levelName: string;
  world: string;
  worlds: string[];
  // False when that world's add-on lists cannot be read, so they cannot be changed.
  readable: boolean;
  addons: BedrockAddon[];
}

export interface BedrockAddonSearchItem {
  projectId: string;
  fileId?: number;
  name: string;
  slug: string;
  summary: string;
  iconUrl?: string;
  downloads?: number;
  fileName?: string;
  importable: boolean;
}

export interface BedrockAddonSearchResponse {
  data: BedrockAddonSearchItem[];
  pagination: {
    index: number;
    pageSize: number;
    resultCount: number;
    totalCount: number;
  };
}

export const bedrockAddonsService = {
  async list(serverId: string, world?: string): Promise<BedrockAddonsResponse> {
    const { data } = await api.get(`/bedrock-addons/${serverId}`, { params: { world } });
    return data;
  },

  async upload(serverId: string, file: File): Promise<void> {
    const formData = new FormData();
    formData.append("file", file);
    await api.post(`/bedrock-addons/${serverId}/upload`, formData, {
      headers: { "Content-Type": "multipart/form-data" },
    });
  },

  async searchCurseForge(serverId: string, params: { q?: string; pageSize?: number; index?: number }): Promise<BedrockAddonSearchResponse> {
    const { data } = await api.get(`/bedrock-addons/${serverId}/curseforge/search`, {
      params,
    });
    return data;
  },

  async importCurseForge(serverId: string, payload: { projectId: string; fileId?: number; enable?: boolean }): Promise<void> {
    await api.post(`/bedrock-addons/${serverId}/curseforge/import`, {
      projectId: payload.projectId,
      fileId: payload.fileId,
    }, {
      params: {
        enable: payload.enable ? "true" : "false",
      },
    });
  },

  async setOn(serverId: string, addonId: string, world: string, on: boolean): Promise<{ restartNeeded: boolean }> {
    const { data } = await api.post(`/bedrock-addons/${serverId}/${addonId}/${on ? "enable" : "disable"}`, { world });
    return data;
  },

  // `worlds` are those the person was told would lose it. If it would change any other, nothing is deleted and
  // the answer names them all: with `success: false`, or as a 409 when some had been shown.
  async remove(serverId: string, addonId: string, worlds: string[]): Promise<{ success: boolean; usedIn: string[] }> {
    const { data } = await api.delete(`/bedrock-addons/${serverId}/${addonId}`, { params: { confirm: worlds.length > 0, worlds }, paramsSerializer: { indexes: null } });
    return data;
  },
};
