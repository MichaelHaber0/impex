// The public service's entry. It holds nothing but what must come first: withMemorySettings may begin the process again, and with the
// service's own files imported here they would all be loaded, and their types taken off, twice: 2.7 s
// instead of 1.5 s to the first answer on one fast core, many times that on the small server (E-2094).
import { withMemorySettings } from "../shared/room.ts";

process.umask(0o077);
withMemorySettings(process.env, (text) => console.error(`WARNING: ${text}`));
await import("./service.ts");
