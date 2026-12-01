// The public WhatsApp webhook handles signed account activation. This
// historical entry point must never start a second, unmetered listener.
console.error("Legacy IMPEX WhatsApp is disabled by the zero-cost policy.");
process.exitCode = 1;
