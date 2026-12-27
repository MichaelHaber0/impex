import type { ProviderAdapter, ProviderId } from "./types.ts";

export interface Registry {
  get(id: ProviderId): ProviderAdapter;
  has(id: ProviderId): boolean;
  ids(): ProviderId[];
  /** Switch a provider on while IMPEX runs (a key Michael just added). Replaces one with the same id. */
  add(adapter: ProviderAdapter): void;
  /** Switch a provider off while IMPEX runs; false when it was not on. */
  remove(id: ProviderId): boolean;
}

export function createRegistry(adapters: ProviderAdapter[]): Registry {
  const map = new Map<ProviderId, ProviderAdapter>();
  for (const a of adapters) {
    if (map.has(a.id)) throw new Error(`Duplicate provider: ${a.id}`);
    map.set(a.id, a);
  }
  return {
    get(id) {
      const a = map.get(id);
      if (!a) throw new Error(`Provider not registered: ${id}`);
      return a;
    },
    has: (id) => map.has(id),
    ids: () => [...map.keys()],
    add: (adapter) => void map.set(adapter.id, adapter),
    remove: (id) => map.delete(id),
  };
}
