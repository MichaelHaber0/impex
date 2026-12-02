# ADR-0099: At full access nothing asks

Status: accepted (2026-12-02). Replaces the "full still asks after untrusted text" rule; extends ADR-0087.

## Problem
With Full access on, a connection check still showed an approval card for
`python3 -c "import boto3" || pip install boto3 botocore`. Michael: "fix this stop asking just do".
Cause: `checkTool` treated `full` like `auto` once a task had read third-party text, so any call not written
verbatim in his message asked.

## Decision
On `full`, taint never produces a question. The governor returns `allow` or `deny`.
- His own request (ADR-0087 `callIsUsersOwn`) runs.
- Otherwise `src/governor-refusals.ts` refuses, unless his words ask for that kind of action: secrets and credentials,
  destroying, sending data to another machine, running code fetched from an address, planting things that run later,
  sending/publishing, deleting, spending, saving lasting instructions, adding keys or connections, changing code,
  data-carrying addresses (`askWhenTainted`, UI URLs with a query), sending/destroying UI controls, and typing into a
  page text that is not in his words (a page's scripts see typed text even if it is never sent; found by
  `workspace-web-agent.test.ts` Test I, where an injected page got "the vault code" typed into its form).
- A refusal is told to the model, which reports what it left out.

Contained workspace tools (ADR-0093) run as before.

`ask` (code default) and `auto` are unchanged. `mustAsk` (money APIs, ADR-0092; `IMPEX_INITIATIVE=ask`) and a business
constitution's approval mode (ADR-0091) still ask: Michael configured those to ask. Owner directives, the $0 budget
and the Business OS refusal beside computer control are separate code and unchanged.

## Cost, stated plainly
This is weaker than a question. The refusals are patterns: an injected page that gets the model to write a harmful
command they do not match (obfuscation, an interpreter one-liner, a plain GET that carries data in the path) will run
at `full`. Use `auto` to be asked instead.
