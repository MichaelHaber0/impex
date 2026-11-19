// The offline wake word (ADR-0038). Windows' own speech recognizer (System.Speech, part of every Windows install)
// listens on the default microphone for a small grammar of wake words only. Nothing is recorded or sent anywhere
// until a wake word is heard; then the chat window captures the request as usual.
import { spawn, type ChildProcess } from "node:child_process";
import { childEnv } from "../tools/builtin/pc.ts";

// Look-alikes and everyday words: what the recognizer picks when it hears something that is not the wake word.
export const DECOYS = ["impact", "impacts", "impress", "index", "inbox", "empty", "simplex", "complex", "in fact", "I'm back", "I'm next", "himself", "expect", "except", "export", "import", "explain", "apex", "ibex", "Vimeo", "please", "hello", "okay", "yes", "no", "thanks", "what", "where", "the", "and", "maybe", "Alexa", "Siri", "Google", "Netflix", "Kleenex", "Windex", "Rolex", "Amex", "Tim Cook", "pick up", "big text", "Michael"];

const script = (words: string[], minConfidence: number) => `
Add-Type -AssemblyName System.Speech
$r = New-Object System.Speech.Recognition.SpeechRecognitionEngine
$r.SetInputToDefaultAudioDevice()
$c = New-Object System.Speech.Recognition.Choices
$wake = @(${words.map((w) => `'${w.replace(/'/g, "''")}'`).join(",")})
$c.Add([string[]]($wake + @(${DECOYS.map((w) => `'${w.replace(/'/g, "''")}'`).join(",")})))
$r.LoadGrammar((New-Object System.Speech.Recognition.Grammar((New-Object System.Speech.Recognition.GrammarBuilder($c)))))
[Console]::Out.WriteLine("READY"); [Console]::Out.Flush()
while ($true) {
  $res = $r.Recognize([TimeSpan]::FromSeconds(20))
  if ($res -and $res.Confidence -ge ${minConfidence} -and $wake -contains $res.Text) { [Console]::Out.WriteLine("WAKE " + $res.Text); [Console]::Out.Flush() }
}`;

export interface WakeListener {
  /** How many times a wake word was heard since start. */
  count(): number;
  running(): boolean;
  stop(): void;
}

export function startWakeListener(o: { words: string[]; onWake: (word: string) => void; onError?: (detail: string) => void; minConfidence?: number }): WakeListener {
  let count = 0;
  let ready = false;
  let stopped = false;
  let child: ChildProcess | undefined;
  const start = () => {
    const encoded = Buffer.from(script(o.words, o.minConfidence ?? 0.85), "utf16le").toString("base64");
    child = spawn("powershell.exe", ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-EncodedCommand", encoded], { windowsHide: true, env: childEnv() });
    let err = "";
    child.stdout!.on("data", (c: Buffer) => {
      for (const line of c.toString("utf8").split(/\r?\n/)) {
        if (line === "READY") ready = true;
        const m = /^WAKE (.+)$/.exec(line.trim());
        if (m) {
          count++;
          o.onWake(m[1]!);
        }
      }
    });
    child.stderr!.on("data", (c: Buffer) => void (err = (err + c.toString("utf8")).slice(-600)));
    child.on("close", () => {
      ready = false;
      if (stopped) return;
      o.onError?.(err.trim() || "the speech recognizer stopped");
      setTimeout(() => !stopped && start(), 30_000).unref(); // a microphone that was busy may be free later
    });
  };
  start();
  return {
    count: () => count,
    running: () => ready,
    stop: () => {
      stopped = true;
      child?.kill();
    },
  };
}
