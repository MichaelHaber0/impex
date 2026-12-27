// Moved to src/shared/local-time.ts, which imports only from src/shared: the public line needs clock times too, and may not import
// the owner's scheduler (ADR-0345).
export * from "../shared/local-time.ts";
