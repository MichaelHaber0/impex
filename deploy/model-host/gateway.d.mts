import type http from "node:http";
export interface HostListEntry { name: string; sizeGB: number; license: string; verdict: string; tools?: boolean; keep?: boolean }
export interface GatewayOptions {
  key: string; models: HostListEntry[]; ollama?: string; computer?: string; stateFile?: string; freeBytes?: () => number;
  reserveGB?: number; beatMs?: number; settleMs?: number; queueMax?: number; context?: number; log?: (line: string) => void;
}
export function createGateway(o: GatewayOptions): { server: http.Server; stock(): Promise<void> };
