import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import fs from "node:fs";
import { renameRetry } from "../shared/fs-retry.ts";
import { removeOwn } from "../shared/own-files.ts";
import path from "node:path";
import type { Inbox, InboxItem } from "../notify/inbox.ts";
import type { ScheduleService } from "../scheduler/remote.ts";
import { reminderText } from "../scheduler/runner.ts";

const MAX_VISIBLE = 7;
const SENT_WINDOW = 24 * 60 * 60_000;
const KEY_PATTERN = /^Bearer impex_widget_[A-Za-z0-9_-]{43}$/;
const LEGACY_REMINDER = /^Scheduled: (?:Remind|Notify) Michael:/i;
const hash = (key: string) => createHash("sha256").update(key).digest();
const isSentReminder = (item: InboxItem) => item.kind === "result" &&
  (item.reminder === true || (!item.session && LEGACY_REMINDER.test(item.title ?? "")));

function rowText(text: string) {
  const words = text.replace(/\s+/g, " ").trim();
  return words.length > 180 ? `${Array.from(words).slice(0, 179).join("")}…` : words;
}

/** One revocable read-only pairing for the owner’s iPhone. Store only the digest on the server. */
export function createRemindersWidget(dataDir: string, schedules: ScheduleService, inbox: Inbox) {
  const file = path.join(dataDir, "reminders-widget.key");
  function readHash(): Buffer | undefined {
    try {
      const saved = fs.readFileSync(file, "utf8").trim();
      return /^[a-f0-9]{64}$/.test(saved) ? Buffer.from(saved, "hex") : undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
      return undefined;
    }
  }

  // Short reminders can fire before iOS refreshes. Keep them visible until handled or a day has passed.
  function recentlySent() {
    const cutoff = Date.now() - SENT_WINDOW;
    return inbox.after(0, 200).flatMap((item) => {
      if (item.reminderDone || !isSentReminder(item)) return [];
      const due = Date.parse(item.ts);
      const text = rowText(item.text);
      return text && due >= cutoff ? [{ id: item.id, text, due: new Date(due).toISOString() }] : [];
    }).sort((a, b) => b.due.localeCompare(a.due));
  }

  return {
    isPaired: () => Boolean(readHash()),
    pair() {
      const key = `impex_widget_${randomBytes(32).toString("base64url")}`;
      const temp = `${file}.${randomBytes(8).toString("hex")}.tmp`;
      fs.mkdirSync(dataDir, { recursive: true });
      fs.writeFileSync(temp, hash(key).toString("hex"), { flag: "wx", mode: 0o600 });
      try {
        renameRetry(temp, file);
      } finally {
        fs.rmSync(temp, { force: true });
      }
      return key;
    },
    revoke() {
      removeOwn(file);
    },
    accepts(authorization: string) {
      if (!KEY_PATTERN.test(authorization)) return false;
      const saved = readHash();
      return Boolean(saved && timingSafeEqual(saved, hash(authorization.slice(7))));
    },
    recentlySent,
    markDone(id: number) {
      const item = inbox.after(id - 1, 200).find((entry) => entry.id === id);
      return Boolean(item && isSentReminder(item) && inbox.markReminderDone(id));
    },
    async read() {
      const { jobs, server } = await schedules.jobs();
      if (server === "unreachable") throw new Error("Schedule server unreachable");
      const upcoming = jobs.flatMap((job) => {
        const text = rowText(reminderText(job) ?? "");
        const due = Date.parse(job.nextRunAt);
        return text && Number.isFinite(due) ? [{ text, due: new Date(due).toISOString() }] : [];
      }).sort((a, b) => a.due.localeCompare(b.due));
      const sent = recentlySent().map(({ text, due }) => ({ text, due, sent: true }));
      const reminders = [...upcoming, ...sent];
      return {
        total: reminders.length,
        reminders: reminders.slice(0, MAX_VISIBLE),
      };
    },
  };
}
