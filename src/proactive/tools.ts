// "What else can you improve?" (ADR-0242): the model's handle on the opportunity engine. It looks at the real state (stalled
// and overdue missions, tasks that keep failing, waiting questions), scores each against what he has asked for, and lists
// what is worth his attention. It messages nobody (he is asking), changes nothing, and an item he says "stop" about is
// dismissed. Starting one of them is a separate act: he says "Continue." and the request is then his.
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import type { Engine } from "./engine.ts";
import { currentTaskOrigin } from "../brain/initiative.ts";
import { showsKept } from "../models/private-data.ts";

export const PROACTIVE_GROUP = "dashboard";

export function proactiveTools(engine: Engine, o: { enabled: () => boolean }): Tool<any>[] { // eslint-disable-line @typescript-eslint/no-explicit-any
  const input = z.object({ dismiss: z.string().min(1).max(30).optional().describe("The id of an item to drop because he said stop (\"stop monitoring that\"); leave out to list") }).strict();
  const t: Tool<z.infer<typeof input>> = {
    name: "improvements",
    description: "What is worth his attention right now: stalled or overdue missions, tasks that keep failing, questions waiting on him, each scored against what he has asked for. For \"what else can you improve?\", \"anything I should know?\". Lists only; nothing is started. With dismiss, drops one he does not want.",
    risk: "reversible",
    group: PROACTIVE_GROUP,
    input,
    async run({ dismiss }) {
      if (dismiss) {
        if (currentTaskOrigin()?.unattended) throw new Error(`Not changed: this run was started by ${currentTaskOrigin()!.unattended}, not by a message from Michael.`);
        const o2 = engine.dismiss(dismiss);
        showsKept(o2);
        return o2 ? `Dropped: ${o2.text}` : `No item ${dismiss}.`;
      }
      if (!o.enabled()) return "The proactive engine is off (IMPEX_PROACTIVE=off), so nothing is being watched for him beyond what he asked for.";
      const list = (await engine.scan()).slice(0, 8);
      const s = engine.stats();
      showsKept(...list);
      if (!list.length) return `Nothing stands out: every mission and task he has is on track. (${s.dropped} weak signals were set aside.)`;
      return [`${list.length} worth his attention (highest first):`, ...list.map((x) => `- ${x.id} [${x.decision}, ${x.score}] ${x.text}${x.action ? ` ${x.action}` : ""}`), "He can say \"Continue.\" to have me act on one, or \"stop monitoring that\" to drop it."].join("\n");
    },
  };
  return [t];
}
