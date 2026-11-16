// Local notifications on this Windows PC (ADR-0020): a toast, and optionally the message read aloud, for when
// IMPEX has something to say and the chat window is closed (an open window shows and speaks it itself).
// PowerShell is injected like in the PC tools, so unit tests never start it.
import type { Logger } from "../shared/logger.ts";
import { powershell, psQuote, type PcExec } from "../tools/builtin/pc.ts";
import type { Channel } from "./notifier.ts";

const xmlEscape = (s: string) => s.replace(/[<>&'"]/g, (c) => ({ "<": "&lt;", ">": "&gt;", "&": "&amp;", "'": "&apos;", '"': "&quot;" })[c]!);
const flat = (s: string, n: number) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

// Toasts need an application identity Windows already knows; PowerShell's own is always registered.
const APP_ID = "{1AC14E77-02E7-4E5D-B744-2EB1AE5198B7}\\WindowsPowerShell\\v1.0\\powershell.exe";

export function toastScript(title: string, text: string): string {
  const xml = `<toast><visual><binding template="ToastGeneric"><text>${xmlEscape(flat(title, 80))}</text><text>${xmlEscape(flat(text, 300))}</text></binding></visual></toast>`;
  return (
    "[void][Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime];" +
    "[void][Windows.Data.Xml.Dom.XmlDocument, Windows.Data.Xml.Dom.XmlDocument, ContentType = WindowsRuntime];" +
    `$x = New-Object Windows.Data.Xml.Dom.XmlDocument; $x.LoadXml(${psQuote(xml)});` +
    `[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier(${psQuote(APP_ID)}).Show([Windows.UI.Notifications.ToastNotification]::new($x))`
  );
}

/** Markdown and links read badly aloud: keep the words. */
export function speakable(text: string, maxChars = 600): string {
  const plain = text
    .replace(/```[\s\S]*?```/g, " (code omitted) ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/https?:\/\/\S+/g, " (link) ")
    .replace(/^[#>\-*\s]+/gm, "")
    .replace(/[*_~|]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (plain.length <= maxChars) return plain;
  const cut = plain.slice(0, maxChars);
  const stop = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return `${stop > maxChars / 2 ? cut.slice(0, stop + 1) : cut} The rest is in the IMPEX window.`;
}

export function speakScript(text: string, voice?: string): string {
  return (
    "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer;" +
    (voice ? `try { $s.SelectVoice(${psQuote(voice)}) } catch {};` : "") +
    `$s.Speak(${psQuote(speakable(text))}); $s.Dispose()`
  );
}

export interface DesktopOptions {
  logger: Logger;
  exec?: PcExec;
  /** The chat window is open and polling: it shows and speaks the message itself. */
  windowOpen(): boolean;
  /** Michael's setting: read notifications aloud. */
  speak(): boolean;
}

export function desktopChannel(opts: DesktopOptions): Channel {
  const exec = opts.exec ?? powershell;
  const run = async (script: string, timeoutMs: number) => {
    const r = await exec(script, { signal: new AbortController().signal, timeoutMs });
    if (r.code !== 0) throw new Error((r.stderr || r.stdout || `exit code ${r.code}`).trim().slice(0, 300));
  };
  return {
    name: "desktop",
    priority: 80,
    kind: "local",
    async send(text, { title }) {
      if (opts.windowOpen()) return;
      await run(toastScript(title ?? "IMPEX", text), 20_000);
      // Speaking takes as long as the text; it must not hold up whoever is notifying.
      if (opts.speak()) void run(speakScript(text), 120_000).catch((e: unknown) => opts.logger.warn("speak_failed", { detail: e instanceof Error ? e.message.slice(0, 200) : String(e) }));
    },
  };
}
