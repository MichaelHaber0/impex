// A slow tool server must not hold the whole assistant down (QA 2026-12-20, E-1045): with the shipped impex.mcp.json and a
// network that stalls `npx`, the HTTP API, Telegram, email and the schedulers all waited up to 90 s for the browser server,
// and the self-restart helper (which waits 90 s for /health) could judge good new code dead and roll it back.

/** How long start-up waits for the tool servers before IMPEX starts anyway; the rest keep connecting in the background. */
export const MCP_BOOT_WAIT_MS = 15_000;

/** The promise's value, or `undefined` once `ms` have passed without it settling (the promise itself keeps running). */
export async function settleWithin<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<undefined>((resolve) => { timer = setTimeout(() => resolve(undefined), ms); timer.unref(); });
  try { return await Promise.race([work, late]); } finally { clearTimeout(timer); }
}
