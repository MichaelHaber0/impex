// npm run changelog: docs/CHANGELOG.md from the git history, so IMPEX (also on the server, which has no history of its
// own) knows its latest updates (ADR-0078). Run before each deploy.
import path from "node:path";
import { writeChangelog } from "../self/status.ts";

const root = path.resolve(import.meta.dirname, "../..");
console.log(writeChangelog(root).split("\n").slice(4, 9).join("\n"));
