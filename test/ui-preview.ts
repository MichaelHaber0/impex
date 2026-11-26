// A throwaway IMPEX with fake models, for looking at the web app in a browser: node test/ui-preview.ts [port]
import { startHttpServer } from "../src/http/server.ts";
import { testApp } from "./unit/helpers.ts";
const TOKEN = "p".repeat(32);
const srv = await startHttpServer(testApp({}).app, { token: TOKEN, port: Number(process.argv[2]) || 7799 });
console.log(`http://127.0.0.1:${srv.port}/#token=${TOKEN}`);
