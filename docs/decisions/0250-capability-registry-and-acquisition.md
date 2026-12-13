# ADR-0250: One searchable capability registry, and a reviewed sandboxed adapter when nothing fits

2026-12-13. Status proposed. Directive sections 10 and 20F, acceptance test 5. Builds on the tool manifest (ADR-0210).

## Context
The tool manifest lists what is registered, but a mission that needed something nobody had registered either failed or
improvised. Nothing said which of the existing tools, connectors or MCP servers fit a need, what each costs, how risky it is,
or how reliable it has been.

## Decisions
1. `src/capabilities/registry.ts` is a view over the manifest, not a second registry: kind (built-in, self-written,
   adapter, MCP), operations, permission, risk, where it runs, cost, availability, security notes, observed reliability and
   alternatives. `capabilities about "<need>"` ranks usable first, free before paid, lower risk, lower failure rate.
2. `routeFor` gives one of four routes: use an existing capability, connect a service the owner already has a connector for,
   build a sandboxed adapter, or ask Michael. A strong match is never rebuilt.
3. `src/capabilities/adapters.ts` (hardened after an independent review that got attacks through the first review: `process.getBuiltinModule`, an alias of `process`, `import{x}from"node:http"`, comment-split dynamic import): an adapter is a small `node:` only script. It is statically reviewed (no packages,
   no `require`, dynamic import, `eval`, process tricks, raw sockets, CAPTCHA/anti-bot words, secret reads), tested once
   in a Node permission-model sandbox (no file write, no child process, reads only its own folder, a `fetch` that allows only
   declared public hosts and follows no redirects), then registered **restricted**: `consequential`, `noReplay`, asks every run
   unless the owner grants it, output marked untrusted, hash checked and reviewed again before each run, revocable. Building also asks Michael every time, because the test run executes the code. The review strips comments, allows only named parts of `process`, refuses `globalThis`, `Reflect`, `getBuiltinModule` and `.constructor`, and refuses code that contains its own expected test output; the prelude empties the environment to the arguments and removes `getBuiltinModule`, `binding`, `kill`.
4. A package an adapter would need is recorded as a request. Nothing is installed. Adapters exist only where self-written tools
   already exist (self-improve on a machine IMPEX controls).
5. Never bypass authentication, access restrictions or CAPTCHAs: the review refuses them and the route text says so.

## Not claimed
The Node permission model does not restrict sockets, so the network limit is a wrapped `fetch` plus static review, not a kernel boundary; a determined author may still find a path the review misses, which is why every build and every run asks. DNS is resolved once to check and again to connect (rebinding by a declared host is not prevented). The test proves the code runs and prints what the author said it would, not that it is right. The review is deterministic, there is no independent model
reviewer. Matching a need to a connector is word overlap and loose. Mocked tests plus a real child-process sandbox; no live service.
