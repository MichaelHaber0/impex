// Electron, the desktop pet: the desktop_pet tool and how IMPEX's start-up wires it in (PC only).
import { z } from "zod";
import type { Tool, ToolRegistry } from "../tools/registry.ts";
import { startPet, type Pet, type PetDeps } from "./launcher.ts";

export const PET_GROUP = "pet";
export const PET_DESCRIPTION = "Electron, the desktop pet that walks along the bottom of Michael's PC screen: bring it back, put it away, or check on it.";

const input = z.object({ action: z.enum(["show", "hide", "status"]).describe('"show" brings Electron back on screen ("bring back electron"), "hide" puts it away, "status" says whether it is out.') }).strict();

export function petTool(pet: Pet): Tool<z.infer<typeof input>> {
  return {
    name: "desktop_pet",
    description: "Electron, Michael's desktop pet on the PC screen. show: bring it back (after he removed it with right click > Remove pet); hide: put it away; status: is it out. The choice is remembered across restarts.",
    // Only shows or hides a little window on Michael's own screen, so it never needs approval.
    risk: "read_only",
    group: PET_GROUP,
    input,
    async run({ action }) {
      return action === "show" ? pet.show() : action === "hide" ? pet.hide() : pet.status();
    },
  };
}

interface PetHost {
  tools: Pick<ToolRegistry, "add" | "describeGroup">;
  onClose(fn: () => void): void;
  config: { dataDir: string };
  logger: { info(event: string, detail?: Record<string, unknown>): void };
}

export interface WirePetOptions extends Partial<Omit<PetDeps, "dataDir" | "platform">> {
  platform: NodeJS.Platform;
  /** IMPEX's local web server, which answers the pet's speech bubble. */
  port?: number;
  token?: string;
  /** What shows that IMPEX's own part speaks (http/who.ts). */
  headers?: Record<string, string>;
  fetch?: typeof globalThis.fetch;
}

/** Called once IMPEX runs. PC only: starts the pet (unless removed), adds desktop_pet, stops the pet with IMPEX. */
export function wirePet(a: PetHost, o: WirePetOptions): Pet | undefined {
  if (o.platform !== "win32") return undefined;
  const doFetch = o.fetch ?? globalThis.fetch;
  let session: string | undefined; // the pet's conversation, as long as IMPEX runs
  const send = async (text: string): Promise<string> => {
    const res = await doFetch(`http://127.0.0.1:${o.port}/v1/messages`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${o.token}`, ...o.headers },
      body: JSON.stringify({ text, ...(session ? { session } : {}) }),
      signal: AbortSignal.timeout(180_000),
    });
    const data = (await res.json().catch(() => ({}))) as { session?: unknown; reply?: { text?: unknown }; error?: unknown };
    if (res.status === 404 && session) { session = undefined; return send(text); } // he deleted that conversation
    if (!res.ok) throw new Error(typeof data.error === "string" ? data.error : `HTTP ${res.status}`);
    if (typeof data.session === "string") session = data.session;
    return typeof data.reply?.text === "string" && data.reply.text.trim() ? data.reply.text : "(no reply)";
  };
  const ask = o.ask ?? (o.port !== undefined && o.token ? send : undefined);
  const pet = startPet({
    ...o, dataDir: a.config.dataDir, platform: o.platform,
    ...(ask ? { ask } : {}),
    log: o.log ?? ((event, detail) => a.logger.info(event, detail ?? {})),
  });
  if (!pet) return undefined;
  a.tools.add([petTool(pet)]);
  a.tools.describeGroup(PET_GROUP, PET_DESCRIPTION);
  a.onClose(() => pet.stop());
  return pet;
}
