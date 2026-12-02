// Small HTTP helpers shared by the public server and the platform API.
import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import type { z } from "zod";

export const COOKIE = "__Host-impex";
const tokenPattern = /^[\w-]{43}$/;

export class HttpError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export async function readBody(req: IncomingMessage, max: number): Promise<Buffer> {
  if (Number(req.headers["content-length"]) > max) { req.resume(); throw new HttpError(413, "Request is too large."); }
  return new Promise((resolve, reject) => {
    let length = 0;
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => {
      length += chunk.length;
      if (length <= max) chunks.push(chunk);
      else reject(new HttpError(413, "Request is too large."));
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

export function json(buffer: Buffer): unknown {
  try { return JSON.parse(buffer.toString("utf8")); } catch { throw new HttpError(400, "Invalid request."); }
}

export async function input<T>(req: IncomingMessage, schema: z.ZodType<T>): Promise<T> {
  if (req.headers["content-type"]?.split(";")[0] !== "application/json") throw new HttpError(415, "Expected JSON.");
  const result = schema.safeParse(json(await readBody(req, 16_384)));
  if (!result.success) throw new HttpError(400, "Check the information you entered.");
  return result.data;
}

export function send(res: ServerResponse, status: number, body: unknown) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
  res.end(JSON.stringify(body));
}

export function cookie(token: string, maxAge: number, name = COOKIE) {
  return `${name}=${token}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=${maxAge}`;
}

export function sessionToken(req: IncomingMessage, name = COOKIE) {
  const token = req.headers.cookie?.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${name}=`))?.slice(name.length + 1);
  return token && tokenPattern.test(token) ? token : undefined;
}

export function equal(a: string, b: string) {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

