// Image generation runs on the always-on server; the chat interface attaches the resulting workspace file.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Tool } from "../registry.ts";
import { textMayCarryOut } from "./exfil.ts";

/** Tests set retryScale to 0 so the free tier's wait does not slow them down. */
export const imageTiming = { retryScale: 1 };

export function imageTools(workspace: string, options: { getApiKey?: () => string | undefined; local?: { url: string; model: string } } = {}): Tool<any>[] {
  const input = z.object({
    prompt: z.string().min(3).max(800).describe("What to draw, in detail."),
    width: z.number().int().min(256).max(1536).optional(),
    height: z.number().int().min(256).max(1536).optional(),
    model: z.string().min(1).max(120).optional().describe(options.local ? "Model ID registered on the local image server. Omit to use its configured default." : "Pollinations image model, e.g. tongyi-mai/z-image-turbo. Available when a key is configured."),
  }).strict();
  const generate: Tool<z.infer<typeof input>> = {
    name: "generate_image",
    description: options.local
      ? "Generate an image using the configured local image server and attach it to the chat."
      : "Generate an image with Pollinations and attach it to the chat. The keyed service can use the Z-Image Turbo model. Never pass a key in the prompt.",
    risk: "reversible",
    // The prompt travels to a third-party service (a GET URL for the keyless one): after outside text, a prompt that
    // carries copied data is an exfiltration channel (E-440). A local image server keeps the prompt on this network.
    askWhenTainted: (i) => !options.local && textMayCarryOut(String((i as { prompt?: unknown })?.prompt ?? "")),
    repeatSafe: true, // a second try makes one more picture; a 503 leaves nothing to be unsure about (E-388)
    group: "world",
    input,
    async run(i, ctx) {
      const key = options.getApiKey?.()?.trim();
      const signal = () => AbortSignal.any([ctx.signal, AbortSignal.timeout(120_000)]);
      const save = (data: Buffer, type: string) => {
        const dir = path.join(workspace, "images");
        fs.mkdirSync(dir, { recursive: true });
        const extension = type.includes("png") ? "png" : type.includes("svg") ? "svg" : type.includes("webp") ? "webp" : "jpg";
        const file = path.join(dir, `${new Date(ctx.now()).toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.${extension}`);
        fs.writeFileSync(file, data);
        return { text: `Created the image file at ${file}. It will be attached to the requesting chat.` };
      };
      if (options.local) {
        const res = await ctx.fetch(options.local.url, {
          method: "POST", headers: { "content-type": "application/json" }, redirect: "error", signal: signal(),
          body: JSON.stringify({ model: i.model ?? options.local.model, prompt: i.prompt, size: `${i.width ?? 1024}x${i.height ?? 1024}`, n: 1, response_format: "b64_json" }),
        });
        if (!res.ok) throw new Error(`Local image generation failed (HTTP ${res.status}).`);
        const body = await res.json() as { data?: Array<{ b64_json?: string }> };
        const encoded = body.data?.[0]?.b64_json;
        if (!encoded || encoded.length > 24 * 1024 * 1024) throw new Error("The local image server must return a base64 PNG or JPEG.");
        const data = Buffer.from(encoded, "base64");
        if (data.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))) return save(data, "image/png");
        if (data.subarray(0, 3).equals(Buffer.from([255, 216, 255]))) return save(data, "image/jpeg");
        throw new Error("The local image server returned an unsupported image format.");
      }
      // Without a key (or when the keyed service refuses), Pollinations' free keyless endpoint still draws
      // (checked from the server 2026-11-26), so an image request never fails just for want of a key.
      const keyless = async () => {
        const u = new URL(`https://image.pollinations.ai/prompt/${encodeURIComponent(i.prompt)}`);
        u.searchParams.set("width", String(i.width ?? 1024));
        u.searchParams.set("height", String(i.height ?? 1024));
        u.searchParams.set("nologo", "true");
        const first = await ctx.fetch(u, { signal: signal() });
        if (first.ok || ![402, 429, 503].includes(first.status)) return first;
        // The free tier allows one image every 45 s per IP and is sometimes busy (503): wait once and retry.
        const said = Number(/Retry after (\d+)s/.exec(await first.text().catch(() => ""))?.[1]);
        const waitMs = Math.min(60_000, Number.isFinite(said) && said > 0 ? (said + 2) * 1000 : first.status === 503 ? 6_000 : 47_000);
        await new Promise<void>((resolve, reject) => {
          const t = setTimeout(resolve, imageTiming.retryScale * waitMs);
          ctx.signal.addEventListener("abort", () => { clearTimeout(t); reject(new Error("cancelled")); }, { once: true });
        });
        return ctx.fetch(u, { signal: signal() });
      };
      let res: Response;
      if (key) {
        const url = new URL(`https://gen.pollinations.ai/image/${encodeURIComponent(i.prompt)}`);
        url.searchParams.set("model", i.model ?? "tongyi-mai/z-image-turbo");
        url.searchParams.set("width", String(i.width ?? 1024));
        url.searchParams.set("height", String(i.height ?? 1024));
        res = await ctx.fetch(url, { headers: { authorization: `Bearer ${key}` }, signal: signal() });
        if (!i.model && !res.ok && res.status !== 400) res = await keyless();
      } else {
        if (i.model) throw new Error("A Pollinations key is needed to choose a specific image model.");
        res = await keyless();
      }
      if (!res.ok) throw new Error(`Pollinations image generation failed (HTTP ${res.status}). Try again in a minute, or a simpler prompt.`);
      const type = res.headers.get("content-type") ?? "image/jpeg";
      if (!type.startsWith("image/")) throw new Error("The image service did not return a picture.");
      return save(Buffer.from(await res.arrayBuffer()), type);
    },
  };
  return [generate];
}
