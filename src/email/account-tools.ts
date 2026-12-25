// email_accounts (ADR-0085): list Michael's Gmail accounts, add one (Google sign-in that only he can complete),
// rename one, choose the default for reading, or remove one. Tokens never appear in anything this tool returns.
import { z } from "zod";
import type { Tool } from "../tools/registry.ts";
import { checkLabel, type MailAccounts } from "./accounts.ts";

export interface AccountToolDeps {
  accounts: MailAccounts;
  vaultState: () => "uninitialized" | "locked" | "unlocked";
  /** Starts Google's sign-in for a new account: undefined when no Gmail OAuth client is configured. */
  startSignIn?: (label: string) => Promise<{ url: string; done?: Promise<string> }>;
  /** done absent: the sign-in ends on IMPEX's callback page, which reports it itself. */
  /** A setup page that unlocks the vault and then continues with Google (when the vault is locked). */
  setupLink?: (label: string) => string | undefined;
  openUrl?: (url: string) => void | Promise<void>;
  /** Tells Michael how the sign-in ended (it finishes after this tool has returned). */
  report?: (text: string) => void;
  group?: string;
}

const input = z.object({
  action: z.enum(["list", "add", "rename", "default", "remove"]).describe("list the accounts; add one (Google sign-in); rename one; make one the default for reading; remove one"),
  label: z.string().min(1).max(200).optional().describe("The account's label (add: the new label, e.g. saunders or personal; rename/default/remove: which account)"),
  new_label: z.string().min(1).max(40).optional().describe("rename: the new label"),
}).strict();

export function emailAccountTools(d: AccountToolDeps): Tool<z.infer<typeof input>>[] {
  return [{
    name: "email_accounts",
    description: "Michael's Gmail accounts (e.g. personal, saunders). list shows each label and address; add starts Google's sign-in for one more account, which only Michael can complete in his browser; rename, default (the account email reads use when none is named) and remove manage them. Sending always names the account.",
    risk: "reversible",
    riskFor: (i) => (i.action === "list" ? "read_only" : i.action === "remove" ? "consequential" : "reversible"),
    ...(d.group ? { group: d.group } : {}),
    privateOutput: true, // his own addresses (E-93)
    input,
    async run({ action, label, new_label }) {
      const a = d.accounts;
      const need = () => { if (!label) throw new Error(`Give the account's label for ${action}.`); return label; };
      if (action === "list") {
        const all = a.list();
        const def = a.defaultLabel();
        const lines = all.map((x) => `- ${a.describe(x)}${x.label === def && all.length > 1 ? " [default for reading]" : ""}`);
        const note = d.vaultState() === "locked" ? "\nThe vault is locked, so accounts stored in it are not shown: unlock it to use them." : "";
        return all.length ? `Gmail accounts:\n${lines.join("\n")}${note}` : `No Gmail account is connected.${note}`;
      }
      if (action === "add") {
        const l = checkLabel(need());
        if (a.list().some((x) => x.label === l)) throw new Error(`There is already a Gmail account labelled ${l}.`);
        if (!d.startSignIn) throw new Error("No Google sign-in app is set up: connect Google Account first (it saves the OAuth client), or set IMPEX_GOOGLE_CLIENT_ID and IMPEX_GOOGLE_CLIENT_SECRET.");
        if (d.vaultState() !== "unlocked") {
          const link = d.setupLink?.(l);
          if (!link) throw new Error("The account's sign-in is kept in the encrypted vault, which is locked. Unlock it (Telegram: /vault unlock <passphrase>) and try again.");
          return `Michael must open this link, enter his IMPEX vault passphrase, then choose the Google account to connect as ${l} and allow access: ${link}`;
        }
        const { url, done } = await d.startSignIn(l);
        done?.then(
          (address) => d.report?.(`Gmail account ${l} <${address}> is connected. IMPEX can now read it and, with your approval, send from it.`),
          (e) => d.report?.(`Adding the Gmail account ${l} did not finish: ${e instanceof Error ? e.message : String(e)}`),
        );
        try { await d.openUrl?.(url); } catch { /* the link below still works */ }
        return `Google's sign-in is open in the browser. Michael must choose the Google account to connect as ${l} and allow access (within 5 minutes); IMPEX tells him when it is connected. If no browser tab opened: ${url}`;
      }
      if (action === "rename") {
        if (!new_label) throw new Error("Give new_label.");
        a.rename(need(), new_label);
        return `Renamed ${label} to ${checkLabel(new_label)}.`;
      }
      if (action === "default") {
        a.setDefault(need());
        return `${need().trim().toLowerCase()} is now the default account for reading email. Sending still always names the account.`;
      }
      const l = need().trim().toLowerCase();
      if (!a.remove(l)) throw new Error(`No Gmail account "${label}" stored in the vault.`);
      return `Removed the Gmail account ${l}: its sign-in is deleted from the vault. (To revoke it at Google too: myaccount.google.com/permissions.)`;
    },
  }];
}
