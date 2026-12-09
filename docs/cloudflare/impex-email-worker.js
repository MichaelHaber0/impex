// Reference Cloudflare Email Worker for IMPEX native email (ADR-0171). Not run by IMPEX; the owner pastes it into the
// Worker `impex-email`. Secrets IMPEX_EMAIL_ENDPOINT and IMPEX_EMAIL_SECRET live in the Worker's settings, never here.
//
// Contract with the inbound route:
//   2xx            stored durably (201 stored, 200 duplicate already stored) -> done
//   422 (unknown-recipient, mailbox-full, bad-message) and 413 (too-large) -> permanent: reject at SMTP time with setReject
//   anything else (401 wrong secret, 429, 5xx, network error) -> THROW, so Cloudflare answers a temporary 4xx and the
//   sending server retries later. Never swallow an error: that would lose the mail.
export default {
  async email(message, env) {
    const raw = await new Response(message.raw).arrayBuffer();
    let res;
    try {
      res = await fetch(env.IMPEX_EMAIL_ENDPOINT, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.IMPEX_EMAIL_SECRET}`,
          "Content-Type": "message/rfc822",
          "X-Email-From": encodeURIComponent(message.from),
          "X-Email-To": encodeURIComponent(message.to),
        },
        body: raw,
      });
    } catch (e) {
      throw new Error("impex endpoint unreachable");
    }
    if (res.ok) return;
    if (res.status === 422 || res.status === 413) {
      const why = res.headers.get("x-impex-result");
      message.setReject(res.status === 413 ? "Message too large" : why === "mailbox-full" ? "Mailbox full" : why === "bad-message" ? "Message refused" : "Unknown recipient");
      return;
    }
    throw new Error(`impex endpoint answered ${res.status}`);
  },
};
