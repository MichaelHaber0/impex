// Image generation with no key or account (ADR-0035): Pollinations' open image endpoint. The prompt is sent to
// that public service; the picture is saved in IMPEX's workspace and shown to models that can see.
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { Tool } from "../registry.ts";

export function imageTools(workspace: string): Tool<any>[] {
  const input = z.object({
    prompt: z.string().min(3).max(800).describe("What to draw, in detail."),
    width: z.number().int().min(256).max(1536).optional(),
    height: z.number().int().min(256).max(1536).optional(),
  }).strict();
  const generate: Tool<z.infer<typeof input>> = {
    name: "generate_image",
    description: "Create a picture from a description (free, no key) and save it as a file in IMPEX's workspace. Returns where it is.",
    risk: "reversible",
    group: "world",
    input,
    async run(i, ctx) {
      const url = `https://image.pollinations.ai/prompt/${encodeURIComponent(i.prompt)}?width=${i.width ?? 1024}&height=${i.height ?? 1024}&nologo=true`;
      const res = await ctx.fetch(url, { signal: AbortSignal.any([ctx.signal, AbortSignal.timeout(120_000)]) });
      if (!res.ok) throw new Error(`The image service answered HTTP ${res.status}.`);
      const type = res.headers.get("content-type") ?? "image/jpeg";
      if (!type.startsWith("image/")) throw new Error("The image service did not return a picture.");
      const data = Buffer.from(await res.arrayBuffer());
      const dir = path.join(workspace, "images");
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(dir, `${new Date(ctx.now()).toISOString().replace(/[:.]/g, "-")}.${type.includes("png") ? "png" : "jpg"}`);
      fs.writeFileSync(file, data);
      const mediaType = type.includes("png") ? "image/png" : "image/jpeg";
      return { text: `Saved the picture to ${file}. Open it with open_app to show Michael.`, images: [{ mediaType, data: data.toString("base64") }] };
    },
  };
  return [generate];
}
