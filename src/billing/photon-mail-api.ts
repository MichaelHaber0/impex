// The Photon SDK calls of the mail module (ADR-0178) behind the narrow `PhotonMailApi` interface, with a transport allow-list:
// only the listed routes of api.photon.codes, no redirects, short timeouts. Everything the mail module does not need (voice, polls,
// reactions, phone lines, other projects) is refused before a request leaves the process.
import { Photon, PhotonError } from "@photon-ai/api";
import { PhotonApiError, type PhotonMailApi } from "./photon-mail.ts";

const P = "/v1/projects/pho_prj_[\\w-]+";
const ROUTES: readonly { method: string; path: RegExp }[] = [
  { method: "POST", path: new RegExp(`^${P}/users$`) },
  { method: "POST", path: new RegExp(`^${P}/spaces$`) },
  { method: "POST", path: new RegExp(`^${P}/messages$`) },
  { method: "GET", path: new RegExp(`^${P}/messages/pho_[\\w-]+$`) },
  { method: "POST", path: new RegExp(`^${P}/attachments$`) },
  { method: "GET", path: new RegExp(`^${P}/attachments/pho_[\\w-]+(?:/content)?$`) },
  { method: "GET", path: new RegExp(`^${P}/platforms/email/sending-policy$`) },
  { method: "GET", path: new RegExp(`^${P}/platforms/resources$`) },
  { method: "DELETE", path: new RegExp(`^${P}/platforms/resources/[\\w-]+$`) },
  { method: "GET", path: new RegExp(`^${P}/billing/usage$`) },
  { method: "GET", path: /^\/v1\/organizations\/pho_org_[\w-]+\/billing\/credit$/ },
];

export function photonMailRequestAllowed(method: string, url: string): boolean {
  let parsed: URL;
  try { parsed = new URL(url); } catch { return false; }
  if (parsed.origin !== "https://api.photon.codes") return false;
  return ROUTES.some((r) => r.method === method.toUpperCase() && r.path.test(parsed.pathname));
}

const wrap = (e: unknown): never => {
  const status = typeof (e as { status?: unknown })?.status === "number" ? (e as { status: number }).status : 0;
  const code = typeof (e as { code?: unknown })?.code === "string" ? (e as { code: string }).code : undefined;
  if (e instanceof PhotonApiError) throw e;
  throw status ? new PhotonApiError(status, code) : e;
};

export interface PhotonMailApiOptions { apiKey: string; projectId: string; organizationId?: string; fetch?: typeof fetch; timeoutMs?: number }

export function photonMailApi(o: PhotonMailApiOptions): PhotonMailApi {
  const request = o.fetch ?? globalThis.fetch;
  const client = new Photon({
    baseUrl: "https://api.photon.codes",
    headers: { Authorization: `Bearer ${o.apiKey}`, "Photon-Version": "2026-07-01" },
    retry: false,
    timeoutMs: o.timeoutMs ?? 20_000,
    fetch: async (resource, init) => {
      const req = new Request(resource, init);
      if (!photonMailRequestAllowed(req.method, req.url)) throw Object.assign(new Error("This Photon request is not allowed."), { refused: true });
      return request(req, { redirect: "error" });
    },
  });
  const id = o.projectId;
  const call = async <T>(work: () => Promise<T>): Promise<T> => { try { return await work(); } catch (e) { return wrap(e); } };
  return {
    user: (handle) => call(async () => ({ id: String((await client.projects.createOrGetUser({ path: { id }, body: { handle, platform: "email" } })).id) })),
    space: (participantIds) => call(async () => ({ id: String((await client.projects.createOrGetSpace({ path: { id }, body: { participantIds, platform: "email" } })).id) })),
    upload: (bytes, name, type, key) => call(async () => ({
      id: String((await client.projects.uploadAttachment({ path: { id }, headers: { idempotencyKey: key }, body: new File([new Uint8Array(bytes)], name, { type }) })).id),
    })),
    send: (body, key) => call(async () => {
      const r = await client.projects.sendMessage({ path: { id }, headers: { idempotencyKey: key }, body: body as never });
      const failure = (r as { failure?: { code?: unknown } }).failure;
      return { id: String(r.id), status: String(r.status), ...(typeof failure?.code === "string" ? { failureCode: failure.code } : {}) };
    }),
    message: (messageId) => call(async () => {
      const r = await client.projects.getMessage({ path: { id, messageId } });
      if (!r) throw new PhotonApiError(404);
      const failure = (r as { failure?: { code?: unknown } }).failure;
      const acceptance = (r as { acceptance?: { confirmedRecipientCount?: unknown } }).acceptance;
      return {
        id: String(r.id), status: String(r.status), ...(typeof failure?.code === "string" ? { failureCode: failure.code } : {}),
        ...(typeof acceptance?.confirmedRecipientCount === "number" ? { confirmedRecipients: acceptance.confirmedRecipientCount } : {}),
      };
    }),
    attachment: (attachmentId, maxBytes) => call(async () => {
      const info = await client.projects.getAttachment({ path: { id, attachmentId } });
      if (info.sizeBytes > maxBytes) return "too-large" as const;
      const file = await client.projects.downloadAttachment({ path: { id, attachmentId } });
      const bytes = Buffer.from(await file.arrayBuffer());
      if (bytes.length > maxBytes) return "too-large" as const;
      return { bytes, name: info.filename ?? "attachment", type: info.contentType };
    }),
    policy: () => call(async () => {
      const r = await client.projects.platforms.getEmailSendingPolicies({ path: { projectId: id } });
      return { paused: r.project.paused, organizationPaused: r.organization.paused, recipientsPer24Hours: r.organization.recipientsPer24Hours, recipientsPerMinute: r.organization.recipientsPerMinute };
    }),
    // The SDK pinned here (0.10.0) predates this route, which the live API has (GET /v1/projects/{id}/billing/usage, needs project:read_usage).
    usage: () => call(async () => {
      const response = await request(new Request(`https://api.photon.codes/v1/projects/${encodeURIComponent(id)}/billing/usage`, {
        headers: { Authorization: `Bearer ${o.apiKey}`, "Photon-Version": "2026-07-01" }, signal: AbortSignal.timeout(o.timeoutMs ?? 20_000),
      }), { redirect: "error" });
      if (!response.ok) throw new PhotonApiError(response.status);
      const body = (await response.json()) as { usage?: { usageCents?: unknown }[] };
      return { cents: (body.usage ?? []).reduce((n: number, u) => n + (typeof u.usageCents === "number" && Number.isFinite(u.usageCents) ? u.usageCents : 0), 0) };
    }),
    credit: () => o.organizationId ? call(async () => ({ cents: (await client.organizations.billing.getOrganizationCredit({ path: { organizationId: o.organizationId! } })).balanceCents })) : Promise.resolve(undefined),
    domain: (domain) => call(async () => {
      const page = await client.projects.platforms.listResources({ path: { projectId: id }, query: { type: "email_domain", state: "active" } });
      const hit = page.resources.find((r) => String((r.detail as { domain?: unknown }).domain ?? "").toLowerCase() === domain);
      return hit ? { resourceId: hit.id, healthy: (hit.detail as { healthy?: unknown }).healthy === true } : undefined;
    }),
    releaseDomain: (resourceId) => call(async () => { await client.projects.platforms.releaseResource({ path: { projectId: id, resourceId } }); }),
  };
}

export { PhotonError };
