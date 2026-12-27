// The other end of an IMPEX account: the accounts' service on theimpex (src/public/saved.ts). Only names, fingerprints and sealed bytes go there.
export class ServiceError extends Error {
  /** 0: it could not be reached. */
  readonly status: number;
  /** The accounts' service itself says that this computer is logged out. Any other 401 (a release from before the accounts answers one) is a service that is away. */
  readonly loggedOut: boolean;
  constructor(status: number, message: string, loggedOut = false) { super(message); this.status = status; this.loggedOut = loggedOut; }
}
export interface Way { auth: string; wrap: string }
export interface AccountService {
  /** Does the service that is there know accounts for the app? */
  ready(): Promise<boolean>;
  create(name: string, password: Way, recovery: Way): Promise<{ token: string; id: string }>;
  login(name: string, auth: string): Promise<{ token: string; id: string; wrap: string; rev: number }>;
  recover(name: string, auth: string): Promise<{ wrap: string }>;
  /** `auth`: of the password he has now, or of the recovery code. Every other computer has to log in again. */
  password(name: string, kind: "password" | "recovery", auth: string, next: Way): Promise<{ token: string; id: string; rev: number }>;
  recovery(name: string, auth: string, next: Way): Promise<void>;
  rev(token: string): Promise<number>;
  get(token: string): Promise<{ rev: number; bytes: Buffer } | undefined>;
  /** Saves on top of `rev`; "newer" when another computer has saved since. */
  put(token: string, rev: number, bytes: Buffer): Promise<number | "newer">;
  logout(token: string): Promise<void>;
  remove(token: string, auth: string): Promise<void>;
}

const TIMEOUT_MS = 30_000;
const AWAY = "IMPEX's account service can't be reached right now. Check the internet connection, or try again later.";

export function accountService(base: string, fetcher: typeof fetch = fetch): AccountService {
  const origin = new URL(base).origin;
  const ask = async (path: string, body: unknown, o: { token?: string; headers?: Record<string, string> } = {}): Promise<Response> => {
    let res: Response;
    try {
      res = await fetcher(`${origin}/api/saved/${path}`, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { origin, "content-type": Buffer.isBuffer(body) ? "application/octet-stream" : "application/json", ...(o.token ? { authorization: `Bearer ${o.token}` } : {}), ...o.headers },
        body: Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body),
      });
    } catch { throw new ServiceError(0, AWAY); }
    if (res.ok || res.status === 409) return res;
    const said = await res.json().catch(() => ({})) as { error?: unknown; accounts?: unknown };
    const foreign = res.status === 404 || (res.status === 401 && said.accounts !== true) || typeof said.error !== "string";
    throw new ServiceError(foreign ? 0 : res.status, foreign ? AWAY : String(said.error), !foreign && res.status === 401);
  };
  const json = async <T>(path: string, body: unknown, token?: string): Promise<T> => {
    const res = await ask(path, body, token ? { token } : {});
    const data = await res.json().catch(() => { throw new ServiceError(0, AWAY); }) as T & { error?: string };
    if (!res.ok) throw new ServiceError(res.status, data.error ?? AWAY);
    return data;
  };
  return {
    async ready() { try { return (await json<{ accounts?: unknown }>("hello", {})).accounts === true; } catch { return false; } },
    create: (name, password, recovery) => json("create", { name, password, recovery }),
    login: (name, auth) => json("login", { name, auth }),
    recover: (name, auth) => json("recover", { name, auth }),
    password: (name, kind, auth, next) => json("password", { name, kind, auth, next }),
    recovery: async (name, auth, next) => { await json("recovery", { name, auth, next }); },
    rev: async (token) => (await json<{ rev: number }>("rev", {}, token)).rev,
    async get(token) {
      const res = await ask("get", {}, { token });
      const rev = Number(res.headers.get("x-impex-rev"));
      if (res.status !== 200 || !Number.isSafeInteger(rev)) { await res.body?.cancel(); return undefined; }
      try { return { rev, bytes: Buffer.from(await res.arrayBuffer()) }; } catch { throw new ServiceError(0, AWAY); }
    },
    async put(token, rev, bytes) {
      const res = await ask("put", bytes, { token, headers: { "x-impex-rev": String(rev) } });
      const data = await res.json().catch(() => ({})) as { rev?: number };
      if (res.status === 409) return "newer";
      if (typeof data.rev !== "number") throw new ServiceError(0, AWAY);
      return data.rev;
    },
    logout: async (token) => { await json("logout", {}, token); },
    remove: async (token, auth) => { await json("delete", { auth }, token); },
  };
}
