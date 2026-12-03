// IMPEX needs Node 24 (type stripping, the stable permission model, a test runner that keeps its event loop alive while a
// test waits). On Node 22 the suite does not fail cleanly: 32 tests are cancelled with "Promise resolution is still
// pending but the event loop has already resolved" and 15 more fail, which reads as broken code. This turns that into
// one clear message before any test starts.
export const REQUIRED_NODE_MAJOR = 24;

/** The message to stop with, or undefined when this Node is new enough. */
export function nodeVersionProblem(version: string): string | undefined {
  const major = Number(version.replace(/^v/, "").split(".")[0]);
  if (Number.isInteger(major) && major >= REQUIRED_NODE_MAJOR) return undefined;
  return `IMPEX's tests need Node ${REQUIRED_NODE_MAJOR} or newer; this is Node ${version.replace(/^v/, "")}. ` +
    `Older Node cancels or fails many tests for reasons that have nothing to do with the code. ` +
    `On Linux run: bash scripts/codex-setup.sh && export PATH="$HOME/.local/node${REQUIRED_NODE_MAJOR}/bin:$PATH"`;
}
