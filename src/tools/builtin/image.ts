// Image generation runs on the always-on server; the chat interface attaches the resulting workspace file.
import fs from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { Tool } from "../registry.ts";

export function imageTools(workspace: string, options: { getApiKey?: () => string | undefined } = {}): Tool<any>[] {
  const input = z.object({
    prompt: z.string().min(3).max(800).describe("What to draw, in detail."),
    width: z.number().int().min(256).max(1536).optional(),
    height: z.number().int().min(256).max(1536).optional(),
    model: z.string().min(1).max(120).optional().describe("Pollinations image model, e.g. tongyi-mai/z-image-turbo. Defaults to that low-cost model."),
  }).strict();
  const generate: Tool<z.infer<typeof input>> = {
    name: "generate_image",
    description: "Generate an image with Pollinations on the always-on server and save it in the server workspace. The result is automatically attached to the requesting Telegram chat. Uses the Pollinations API key from the encrypted vault (secret name pollinations-api-key) or POLLINATIONS_API_KEY; never pass a key in the prompt. Defaults to the low-cost tongyi-mai/z-image-turbo model.",
    risk: "reversible",
    group: "world",
    input,
    async run(i, ctx) {
      const key = options.getApiKey?.()?.trim();
      if (!key) throw new Error("Pollinations needs an API key. In a private Telegram chat, unlock the vault and send /key pollinations <api key>; or set POLLINATIONS_API_KEY on the always-on server.");
      const url = new URL(`https://gen.pollinations.ai/image/${encodeURIComponent(i.prompt)}`);
      url.searchParams.set("model", i.model ?? "tongyi-mai/z-image-turbo");
      url.searchParams.set("width", String(i.width ?? 1024));
      url.searchParams.set("height", String(i.height ?? 1024));
      const res = await ctx.fetch(url, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(120_000)]) });
      if (!res.ok) throw new Error(`Pollinations image generation failed (HTTP ${res.status}). Check the API key, model access and balance.`);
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
