// Capability self-check (ADR-0074): what IMPEX can do right now, what is set up, and what it would need from
// Michael for the rest, read from its real configuration (never guessed, never a key's value). For "what can you
// do?", "why can't you ...?" and "what do you need from me?".
import { z } from "zod";
import type { Tool } from "../registry.ts";

export interface CapabilityFacts {
  groups: Array<{ name: string; description: string; tools: number }>;
  tools: number;
  connections: Array<{ name: string; status: string }>;
  has: {
    gmail: boolean; telegram: boolean; sms: boolean; groq: boolean; openai: boolean;
    elevenlabs: boolean; calendarFeed: boolean; pcControl: boolean; dive: boolean; browser: boolean; selfEdit: boolean; publicServer: boolean; publishing: boolean; whatsapp: boolean;
  };
}

/** Things Michael may ask for that need something only he can provide. */
const NEEDS: Array<{ area: string; ready: (f: CapabilityFacts) => boolean; need: string }> = [
  { area: "Email (read, send, watch, triggers)", ready: (f) => f.has.gmail, need: "Gmail access: open Settings, Connectors, Google Account, Connect and sign in with Google (or say \"connect my Gmail\")." },
  { area: "Texts to your phone (SMS)", ready: (f) => f.has.sms, need: "A Twilio account (TWILIO_* keys)." },
  { area: "Telegram chats with IMPEX", ready: (f) => f.has.telegram, need: "A Telegram bot token (TELEGRAM_BOT_TOKEN)." },
  { area: "WhatsApp", ready: (f) => f.has.whatsapp, need: "Verified zero-cost messaging through the public WhatsApp service." },
  { area: "Controlling the PC (apps, files, mouse, keyboard)", ready: (f) => f.has.pcControl, need: "IMPEX running on the PC (it starts at log-in)." },
  { area: "IMPEX Dive, live voice control of the computer with drawings on the screen, like ChatGPT's Skydive (Ctrl+Shift+Space, or \"Open Dive\" on the IMPEX icon by the clock or in the Mac's menu bar)", ready: (f) => f.has.dive, need: "The IMPEX window open on the Windows PC or the Mac; there: Ctrl+Shift+Space (a Mac first wants IMPEX switched on under Accessibility and Screen Recording). A phone cannot do it: Apple lets no app see or press other apps." },
  { area: "Putting websites online", ready: (f) => f.has.publishing, need: "The Oracle server link (IMPEX_SYNC_HOST and IMPEX_SYNC_KEY on the PC)." },
  { area: "Payments, invoices, accounting, bank data", ready: () => false, need: "Michael connects a service himself (Stripe, PayPal or QuickBooks) with connect_service and signs in; IMPEX never handles card or bank numbers or moves money." },
  { area: "Lifelike AI video of a scene (drawn clips and GIFs work now)", ready: () => false, need: "An outside video model with credits (Higgsfield's sign-in exists but has no usable credits)." },
  { area: "Smart-home devices (lights, plugs)", ready: () => false, need: "A hub with an API (Home Assistant, SmartThings or similar) connected by Michael." },
  { area: "Alexa", ready: () => false, need: "The Alexa skill set up in Amazon's developer console (its own session has the steps)." },
];

export function capabilityReport(f: CapabilityFacts, focus?: string): string {
  const lines: string[] = [];
  const signIn = f.connections.filter((c) => c.status !== "connected");
  if (focus) {
    const words = focus.toLowerCase().split(/\W+/).filter((w) => w.length > 2);
    const hit = (s: string) => words.some((w) => s.toLowerCase().includes(w));
    const groups = f.groups.filter((g) => hit(`${g.name} ${g.description}`));
    const needs = NEEDS.filter((n) => hit(`${n.area} ${n.need}`));
    lines.push(`About "${focus}":`);
    if (groups.length) lines.push(...groups.map((g) => `- I can: ${g.description} (${g.tools} tools, group ${g.name}).`));
    for (const n of needs) lines.push(n.ready(f) ? `- Set up: ${n.area}.` : `- Not yet: ${n.area}. Needed: ${n.need}`);
    if (!groups.length && !needs.length) lines.push("- Nothing in my tools matches that directly. I may still do it with the browser, code and shell, or build a tool for it (create_tool, or self-edit with tests).");
    return lines.join("\n");
  }
  lines.push(`I have ${f.tools} tools in ${f.groups.length} groups, plus the always-on basics (web, memory, time, notifications):`);
  lines.push(...f.groups.map((g) => `- ${g.name}: ${g.description} (${g.tools})`));
  const on = f.connections.filter((c) => c.status === "connected").map((c) => c.name);
  lines.push("", `Connected services: ${on.length ? on.join(", ") : "none"}.${signIn.length ? ` Waiting for Michael's sign-in: ${signIn.map((c) => c.name).join(", ")}.` : ""}`);
  lines.push("", "Needs something only Michael can provide:");
  for (const n of NEEDS) if (!n.ready(f)) lines.push(`- ${n.area}: ${n.need}`);
  lines.push("", "Anything else digital: I can usually do it with the browser, code, files and shell, or build a new tool for it and test it.");
  return lines.join("\n");
}

/** Parts of the answer that need more than the setup facts: the tools that fit a need, and what past tasks showed (ADR-0250, ADR-0252). */
export interface CapabilityExtras {
  /** The closest tools for a need and the route when none fits: use one, connect a service, or build an adapter. */
  find?: (need: string) => string;
  /** What the strategy ledger measured, when the question is about models, teams, cost or how long a task takes. */
  strategy?: (about: string) => string | undefined;
}

const STRATEGY_WORDS = /\b(strateg\w*|which model|best model|models?|team|specialists?|how long|estimate|how much (?:will|does|would)|cost|reliab\w*|works? best)\b/i;

export function capabilitiesTool(facts: () => CapabilityFacts, extras: CapabilityExtras = {}): Tool<{ about?: string | undefined }> {
  return {
    name: "capabilities",
    description: "What you can do right now, what is set up, and what you would need from Michael for the rest, from your real setup (never a key's value). Use it for \"what can you do?\", \"why can't you ...?\" and \"what do you need from me?\"; `about` narrows it to one thing, lists the closest tools for a job, and says what to do when none fits.",
    risk: "read_only",
    input: z.object({ about: z.string().max(200).optional().describe("One thing to ask about, e.g. \"payments\", \"email\", \"video\".") }).strict(),
    async run(i) {
      const base = capabilityReport(facts(), i.about);
      if (!i.about) return base;
      const parts = [base];
      const found = extras.find?.(i.about);
      if (found) parts.push(found);
      const measured = STRATEGY_WORDS.test(i.about) ? extras.strategy?.(i.about) : undefined;
      if (measured) parts.push(measured);
      return parts.join("\n\n");
    },
  };
}
