import net from "node:net";
import type { ImapConnect } from "../../src/observer/imap.ts";

export const PASSWORD = "app-pass-SECRET-9";

/** A tiny IMAP server in a function: records every command it receives so a test can prove what was (not) sent. */
export async function fakeImap(o: { rejectLogin?: boolean } = {}) {
  const received: string[] = [];
  const server = net.createServer((sock) => {
    sock.write("* OK IMAP ready\r\n");
    let pending = "";
    sock.on("data", (d) => {
      pending += d.toString("latin1");
      for (let i = pending.indexOf("\r\n"); i >= 0; i = pending.indexOf("\r\n")) {
        const line = pending.slice(0, i);
        pending = pending.slice(i + 2);
        received.push(line);
        const [tag, ...rest] = line.split(" ");
        const cmd = rest.join(" ");
        if (cmd.startsWith("LOGIN")) sock.write(o.rejectLogin ? `${tag} NO [AUTHENTICATIONFAILED] bad login ${PASSWORD}\r\n` : `${tag} OK logged in\r\n`);
        else if (cmd.startsWith("EXAMINE")) sock.write(`* 3 EXISTS\r\n* OK [READ-ONLY]\r\n${tag} OK [READ-ONLY] examined\r\n`);
        else if (cmd.startsWith("UID SEARCH")) sock.write(`* SEARCH 11 12 13\r\n${tag} OK searched\r\n`);
        else if (cmd.startsWith("UID FETCH") && cmd.includes("HEADER.FIELDS")) {
          const h = (uid: number, subject: string, flags: string) => {
            const hdr = `From: Teacher <t@school.test>\r\nSubject: ${subject}\r\nDate: Mon, 14 Dec 2026 09:00:00 +0000\r\n\r\n`;
            return `* ${uid - 10} FETCH (UID ${uid} FLAGS (${flags}) BODY[HEADER.FIELDS (FROM SUBJECT DATE)] {${Buffer.byteLength(hdr)}}\r\n${hdr})\r\n`;
          };
          sock.write(`${h(12, "=?UTF-8?B?Q2Fmw6k=?= menu", "\\Seen")}${h(13, "Quiz moved", "")}${tag} OK fetched\r\n`);
        } else if (cmd.startsWith("UID FETCH")) {
          const body = "Hello=20class,\r\nthe quiz is on =\r\nFriday.\r\n";
          sock.write(`* 3 FETCH (UID 13 BODY[TEXT]<0> {${Buffer.byteLength(body)}}\r\n${body})\r\n${tag} OK fetched\r\n`);
        } else if (cmd === "LOGOUT") { sock.write(`* BYE\r\n${tag} OK bye\r\n`); sock.end(); }
        else sock.write(`${tag} BAD unexpected\r\n`);
      }
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const port = (server.address() as net.AddressInfo).port;
  const connect: ImapConnect = (_host, _port) => new Promise((resolve, reject) => { const s = net.connect(port, "127.0.0.1", () => resolve(s)); s.once("error", reject); });
  return { received, connect, close: () => new Promise<void>((r) => server.close(() => r())) };
}

