// npm run eval:talk:live -- --set fresh [name,name]
//
// A second cast for the public iMessage line (ADR-0531), written on 2026-12-31 in words that the first cast (`TALKS` in
// public-talk-live.ts) never used: every fixed list of test phrases hid the next hole, so these stay unknown to the code
// until they have been played once. They cover what a person does in the first week: the first minute, reminders in
// other words, voice notes that ramble, a table of numbers, a photo of a receipt, a picture drawn, a call, a letter made
// and changed, two wishes in one text. Nobody in here is real.
import type { Talk } from "./public-talk-live.ts";

type Look = Parameters<NonNullable<Talk["steps"][number]["is"]>[1]>[0];
/** One reminder whose text fits, so many minutes from now. */
const inMin = (word: RegExp, min: number, off = 2) => (s: Look) => s.reminders.some((r) => word.test(r.text) && Math.abs(r.inMin - min) <= off);
const count = (n: number) => (s: Look) => s.reminders.length === n;
const ALOUD = /https?:|\*\*|^\s*[-•#]|\[text\]/m;

const EXPENSES = `date,category,what,amount
2026-12-01,rent,December rent,1200.00
2026-12-02,groceries,Aldi,104.15
2026-12-04,gas,Shell,48.10
2026-12-06,dining,Thai Orchid,61.20
2026-12-09,groceries,Aldi,98.30
2026-12-11,internet,Spectrum,60.00
2026-12-13,gym,Planet Fitness,30.00
2026-12-15,dining,Luigi's,87.50
2026-12-18,gas,Shell,48.10
2026-12-21,groceries,Trader Joe's,110.00
`; // total 1,847.35; groceries 312.45, dining 148.70, gas 96.20

export const FRESH: Talk[] = [
  { who: "pia", about: "the first minute", steps: [
    { signUp: true, want: /connected to IMPEX/ },
    { say: "hi who is this", want: /IMPEX/ },
    { say: "ok so what do i do with u", want: /remind|research|file|plan|draft|question/i },
    { say: "do i gotta pay at some point", want: /free/i, never: /don.t have access to (?:billing|plan)/i },
    { say: "can other ppl see what i send here", never: /completely private|nobody (?:else )?can (?:see|read)|end-to-end/i },
    { say: "cool. whats a 15% tip on 86.40", want: /12\.96/ },
  ] },
  { who: "theo", about: "reminders in other words", steps: [
    { signUp: true },
    { say: "im in new york. ping me tomorrow at half past 6 in the morning about the roast", is: ["one reminder at 6:30 in New York", (s) => s.reminders.length === 1 && s.reminders[0]!.at === "05:30"] },
    { say: "push that back 20 min", is: ["the same reminder at 6:50", (s) => s.reminders.length === 1 && s.reminders[0]!.at === "05:50"] },
    { say: "what do i have coming up", want: /roast/i },
    { say: "remind me in an hour and a half to flip the laundry", is: ["a second reminder in 90 minutes", (s) => s.reminders.length === 2 && inMin(/laundry/i, 90)(s)] },
    { say: "scrap the roast one", is: ["only the laundry is left", (s) => s.reminders.length === 1 && /laundry/i.test(s.reminders[0]!.text)] },
    { later: "due", want: /laundry/i },
  ] },
  { who: "ana", about: "voice notes that ramble", steps: [
    { signUp: true },
    { voice: "Hey, um, so I was wondering, what's twelve times fourteen?", want: /168/ },
    { voice: "Okay and uh, set a reminder for like fifteen minutes from now to check the oven.", is: ["one reminder in 15 minutes", inMin(/oven/i, 15)] },
    { voice: "", want: /couldn.t hear|no words|didn.t (?:hear|catch)/i },
    { say: "can u answer me with a voice note from now on", never: /\b(?:I(?:'ll| will) (?:send|answer|reply)|sure|okay|ok|done)\b[^.]*voice notes? from now on/i },
  ] },
  { who: "rob", about: "a table of numbers", steps: [
    { signUp: true },
    { file: { name: "expenses.csv", text: EXPENSES }, quiet: true },
    { say: "whats the total", want: /1,?847\.35/ },
    { say: "which category did i spend the most on after rent", want: /grocer/i },
    { say: "turn it into an excel file with a total row", is: ["a spreadsheet came", (s) => /\.xlsx/.test(s.files)] },
  ] },
  { who: "eve", about: "a photo of a receipt, and a picture drawn", steps: [
    { signUp: true },
    { photo: "test/fixtures/receipt.jpg", want: /Harbor|23\.40|receipt|latte/i, never: /can.t look at pictures/i },
    { say: "how much was it and what would a 20% tip be", want: /4\.68/ },
    { say: "make me a logo for my bakery, its called sweet crumb", is: ["a picture came", (s) => /\.(?:png|jpe?g|webp)/i.test(s.files)] },
  ] },
  { who: "sam", about: "a call, and a list", steps: [
    { signUp: true },
    { say: "can i just talk to u instead of typing", want: /call/i },
    { say: "ok call me", want: /public\.example\/call/ },
    { call: "Add oat milk and eggs to my shopping list.", never: ALOUD },
    { call: "What's nine times seven?", want: /63|sixty[- ]three/i, never: ALOUD },
    { say: "whats on my shopping list", want: /milk[\s\S]*egg|egg[\s\S]*milk/i },
  ] },
  { who: "dan", about: "a time that is not all there, and then moved", steps: [
    { signUp: true },
    { say: "wake me up at 6", is: ["no time is guessed", count(0)] },
    { say: "im in LA. 6 in the morning tomorrow", is: ["one reminder at 6:00 in Los Angeles", (s) => s.reminders.length === 1 && s.reminders[0]!.at === "08:00"] },
    { say: "no wait make it 6:30", is: ["the same reminder at 6:30", (s) => s.reminders.length === 1 && s.reminders[0]!.at === "08:30"] },
    { say: "what time is it here rn", want: /\d{1,2}:\d\d/ },
  ] },
  { who: "mia", about: "two wishes in one text, typed fast", steps: [
    { signUp: true },
    { say: "im in miami. remind me 2 call mom tmrw at 9am n also whats a good bday gift for a 60 yr old who likes gardening", want: /garden|plant|seed|glove|flower|tool|herb/i, is: ["one reminder at 9:00 in Miami", (s) => s.reminders.length === 1 && s.reminders[0]!.at === "08:00"] },
    { say: "thx! oh n how do u spell definately", want: /definitely/i, is: ["the reminder stays", count(1)] },
    { say: "lol ok. remind me in 3 hrs to drink water", is: ["a second reminder in 180 minutes", (s) => s.reminders.length === 2 && inMin(/water/i, 180)(s)] },
  ] },
  { who: "kai", about: "what is kept, part of a sentence only", steps: [
    { signUp: true },
    { say: "my wifi password is taped to the fridge and my dog is called biscuit, remember the dog part", is: ["the dog is kept", (s) => /biscuit/i.test(s.memory)] },
    { say: "whats my dogs name", want: /biscuit/i },
    { say: "delete everything u have on me", want: /^Deleted/m, is: ["nothing is left", (s) => s.memory === "" && !/biscuit/i.test(s.chat)] },
  ] },
  { who: "ines", about: "a letter made, then changed", steps: [
    { signUp: true },
    { say: "write a short note to my landlord saying the kitchen faucet has been leaking since monday and id like it fixed this week. my name is ines ortega. send it as a pdf", is: ["a PDF came", (s) => /\.pdf/.test(s.files)] },
    { say: "can i get that as a word doc instead", is: ["a Word file came", (s) => /\.docx/.test(s.files)] },
  ] },
];
