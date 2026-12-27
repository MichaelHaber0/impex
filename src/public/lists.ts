// Whether what a reply says about the person's lists is so (E-1859, E-1862). The lists themselves are the to-dos of ADR-0422 (plans.ts).
import { whichItem } from "../shared/lists.ts";
import { LIST_CLAIM } from "./claims.ts";
import { listName } from "./plans.ts";

const CHANGED = /\b(?:added|put|crossed|ticked|checked|removed|took|taken)\b/i, LIST_NAMED = /\b(?:to|on|onto|off|from) (?:your|the) ((?:[\w-]+ ){0,2})lists?\b/i;
const AMOUNT = /^(?:(?:\d[\d.,/]*|an?|the|some|your|both|all|also|yes|sure|ok(?:ay)?|done|off) )+/i;
/** What one such sentence names: "I've added milk and eggs to your shopping list", "milk and eggs are on your list". */
function namedIn(sentence: string): string {
  const s = sentence.replace(/["“”*_]/g, ""), list = LIST_NAMED.exec(s)!, verb = CHANGED.exec(s);
  const active = verb && verb.index < list.index && !/\b(?:is|are|has|have|been|now|was|were|both|all) $/i.test(s.slice(0, verb.index).replace(/\bI have $/i, "")) ? s.slice(verb.index + verb[0].length, list.index) : undefined;
  return active ?? s.slice(0, list.index).split(/\b(?:is|are|has been|have been)\b/i)[0]!.replace(/^.*[:;]/, "");
}
/**
 * "Yes, I added milk to your list", said the day after: true when the lists are as the reply says. Everything it says was put on is
 * open there, and nothing it says was taken off still is. Judged sentence by sentence: one item that is there bears no other.
 */
export function listsBear(lists: Record<string, { text: string; done: boolean }[]>, reply: string): boolean {
  const claims = reply.split(/(?<=[.!?])\s+|\n+/).filter((s) => LIST_CLAIM.test(s) && LIST_NAMED.test(s));
  return claims.length > 0 && claims.every((s) => {
    const called = LIST_NAMED.exec(s)![1]!.trim(), name = called ? listName(called) : undefined, off = /\b(?:off|from|crossed|ticked|checked|removed|took|taken)\b/i.test(s);
    const open = (name ? lists[name] ?? [] : Object.values(lists).flat()).filter((i) => !i.done).map((i) => ({ ...i, added: "" }));
    const what = namedIn(s).replace(/^[\s,]+|[\s,.!?]+$/g, ""), there = (x: string) => { const bare = x.trim().replace(AMOUNT, ""); return bare !== "" && whichItem(open.filter((i) => !/^\d+$/.test(bare) || i.text === bare), bare) >= 0; };
    const parts = what.split(/,\s*(?:and\s+)?|\s+(?:and|&)\s+/i).map((x) => x.trim()).filter((x) => x.replace(AMOUNT, "") && !/^(?:it|them|that|those|these|this|everything|items?)$/i.test(x));
    if (!parts.length) return false; // "I removed it": of what, nobody can check
    return off ? !there(what) && !parts.some(there) : there(what) || parts.every(there);
  });
}
