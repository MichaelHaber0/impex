// Image generation runs on the always-on server; the chat interface attaches the resulting workspace file.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Tool } from "../registry.ts";

/** Tests set retryScale to 0 so the free tier's wait does not slow them down. */
export const imageTiming = { retryScale: 1 };

export function imageTools(workspace: string, options: { getApiKey?: () => string | undefined } = {}): Tool<any>[] {
  const input = z.object({
    prompt: z.string().min(3).max(800).describe("What to draw, in detail."),
    width: z.number().int().min(256).max(1536).optional(),
    height: z.number().int().min(256).max(1536).optional(),
    model: z.string().min(1).max(120).optional().describe("Pollinations image model, e.g. tongyi-mai/z-image-turbo. Defaults to that low-cost model."),
  }).strict();
  const generate: Tool<z.infer<typeof input>> = {
    name: "generate_image",
    description: "Generate an image with Pollinations on the always-on server and save it in the server workspace. The result is automatically attached to the requesting Telegram chat. Works without a key (free endpoint); with the Pollinations API key from the vault (pollinations-api-key) or POLLINATIONS_API_KEY it uses the keyed service. Never pass a key in the prompt.",
    risk: "reversible",
    group: "world",
    input,
    async run(i, ctx) {
      const key = options.getApiKey?.()?.trim();
      const signal = () => AbortSignal.any([ctx.signal, AbortSignal.timeout(120_000)]);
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
        if (!res.ok && res.status !== 400) res = await keyless();
      } else res = await keyless();
      if (!res.ok) throw new Error(`Pollinations image generation failed (HTTP ${res.status}). Try again in a minute, or a simpler prompt.`);
      const type = res.headers.get("content-type") ?? "image/jpeg";
      if (!type.startsWith("image/")) throw new Error("The image service did not return a picture.");
      const data = Buffer.from(await res.arrayBuffer());
      const dir = path.join(workspace, "images");
      fs.mkdirSync(dir, { recursive: true });
      const extension = type.includes("png") ? "png" : type.includes("svg") ? "svg" : type.includes("webp") ? "webp" : "jpg";
      const file = path.join(dir, `${new Date(ctx.now()).toISOString().replace(/[:.]/g, "-")}-${randomUUID().slice(0, 8)}.${extension}`);
      fs.writeFileSync(file, data);
      return { text: `Created the image file at ${file}. It will be attached to the requesting chat.` };
    },
  };
  return [generate];
}
