// The shortcut tools on Michael's own line (ADR-0384): a finished one becomes a private download, handed to whichever chat he asked
// in; one he sends is read from the folder the chat saved it in.
import fs from "node:fs";
import path from "node:path";
import { MAX_ATTACHMENT_BYTES } from "../photon/attachments.ts";
import { storeArtifact } from "../tools/builtin/artifacts.ts";
import { shortcutTools } from "./tools.ts";

export function ownerShortcutTools(o: { dataDir: string; workspace: string; signer: string; zone: () => string; fetch?: typeof globalThis.fetch }) {
  const inbox = path.join(o.dataDir, "photon-files"); // "<uuid>-<name>"
  /** Newest first: the same name may have been sent twice. */
  const sent = (name: string) => (fs.existsSync(inbox) ? fs.readdirSync(inbox) : []).filter((f) => f === name || f.slice(37) === name)
    .map((f) => path.join(inbox, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return shortcutTools({
    ...(o.fetch ? { fetch: o.fetch } : {}),
    signer: () => (o.signer === "off" ? undefined : o.signer),
    zone: o.zone,
    deliver(name, bytes) {
      const kept = storeArtifact(o.dataDir, { name, bytes, contentType: "application/octet-stream", tenant: "owner" });
      return { text: `[${name}](${kept.path})`, artifact: { name, path: kept.path } };
    },
    // The path the chat showed, a file in the workspace, or only the name he used for it.
    open(name) {
      const file = [path.resolve(name), path.resolve(o.workspace, name), ...sent(path.basename(name.replaceAll("\\", "/")))]
        .find((f) => { const s = fs.statSync(f, { throwIfNoEntry: false }); return s?.isFile() && s.size <= MAX_ATTACHMENT_BYTES; });
      return file ? fs.readFileSync(file) : undefined;
    },
  });
}
