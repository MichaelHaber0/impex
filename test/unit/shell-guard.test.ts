// server_shell leaves IMPEX's own code to the self-edit tools (2026-11-21): two sed edits broke the phone app.
import { test } from "node:test";
import assert from "node:assert/strict";
import { editsOwnCode } from "../../src/bridge.ts";

test("writing into src/ or test/ through the shell is refused; reading and everything else is fine", () => {
  for (const cmd of [
    "sed -i '320,321d' src/http/web/app.js",
    "cd ~/impex && sed -i 's/a/b/' src/http/web/app.css",
    "sed -i.bak 's/x/y/' /home/ubuntu/impex/src/app.ts",
    "echo 'x' >> src/http/web/app.css",
    "cat > ~/impex/src/tools/builtin/new.ts <<'EOF'\nexport {}\nEOF",
    "printf x | tee src/http/web/index.html",
    "cp /tmp/app.js src/http/web/app.js",
    "rm -rf test/unit/foo.test.ts",
    "git checkout src/app.ts",
    "perl -pi -e 's/a/b/' src/orchestrator.ts",
    "python3 -c \"open('src/x.ts','w').write('1')\"",
  ]) assert.equal(editsOwnCode(cmd), true, cmd);
  for (const cmd of [
    "sed -n '310,330p' src/http/web/app.js",
    "node --check src/http/web/app.js",
    "grep -n toBottom src/http/web/app.js | head",
    "cat src/app.ts | wc -l",
    "df -h; free -m; uptime",
    "sudo -n systemctl restart impex",
    "tail -n 50 data/log.jsonl",
    "cp data/schedule.json /tmp/schedule.bak",
    "npm test 2>&1 | tail -5",
    "echo hi > /tmp/x.txt",
    // A project's own tests inside the workspace are not IMPEX's code (2026-11-26: this blocked an Ultra code build).
    "mkdir -p workspace/todo-cli/test && cat > workspace/todo-cli/test/todo.test.js <<'EOF'\nx\nEOF",
    "cd workspace/todo-cli && cp tmp.js test/todo.test.js",
    "cd ~/impex/workspace/expenses && rm -rf test/__pycache__",
  ]) assert.equal(editsOwnCode(cmd), false, cmd);
  // Moving into the workspace does not hide a write to IMPEX's own code by its full path.
  assert.equal(editsOwnCode("cd workspace/app && cp x.ts ~/impex/src/app.ts"), true);
});
