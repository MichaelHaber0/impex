// What the two brains of IMPEX Dive have in common (ADR-0393): the live one (Google's free live model, live.ts) and the private one
// (text through IMPEX's own router, private.ts). The session talks to either in the same way.
export interface BrainCall { id: string; name: string; args: unknown }

/** What a brain tells the session. */
export interface BrainEvents {
  /** It listens now. `note`: something the user should know, for example that another model took over. `anew`: it remembers nothing of the talk so far;
   *  what comes back is told to it first, before anything the user said meanwhile. */
  ready(note?: string, anew?: boolean): void | Promise<string | undefined>;
  /** What the user said, as it is understood. `more`: add it to the words before. */
  heard(text: string, more: boolean): void;
  /** What it answers. `done`: the answer is complete. */
  said(text: string, done: boolean): void;
  /** Its voice: 24 kHz, 16 bit, one channel. */
  voice(pcm: Buffer): void;
  /** It wants something done; the answer goes back to it. */
  call(call: BrainCall): Promise<Record<string, unknown>>;
  /** It no longer wants what it asked for, or was interrupted by the user speaking. */
  cancelled(): void;
  thinking(on: boolean): void;
  /** It could not answer this time (the free allowance of the hour, no network), but is still there. */
  failed(why: string): void;
  /** Tokens the last answer cost (Google's own count). */
  used(tokens: number): void;
  /** It is over. `gone`: nothing this brain can do anything about (no quota, wrong key, no model). */
  ended(why: string, gone: boolean): void;
}

export interface Brain {
  readonly kind: "live" | "private";
  hear(pcm16k: Buffer): void;
  micOff(): void;
  see(jpeg: Buffer): void;
  /** Words the user typed, or a note from IMPEX itself. */
  tell(text: string, from?: "user" | "impex"): void;
  /** It answers nothing any more though the line is open: a new talk, told what counts (`ready` with `anew`). */
  renew?(): void;
  close(): void;
}

export interface BrainSetup {
  instructions: string;
  hands: boolean;
  /** "careful" thinks longer before it acts: the private brain itself, the live one with the tool `think`. */
  speed: "fast" | "careful";
}
