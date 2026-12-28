import type http from "node:http";
/** `fresh`: what happens when a fresh computer is asked for. */
export function createComputer(o?: { fresh?: () => void }): { server: http.Server; atRest(): boolean; close(): Promise<void> };
