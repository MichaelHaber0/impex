import type { MemoryItem } from "./store.ts";

export const MEMORY_EMBEDDING_MODEL = "qwen3-embedding:0.6b";

/** Only send long-term memory to an Ollama server on this machine. */
export function localEmbeddingUrl(baseUrl: string): string | undefined {
  const url = URL.parse(baseUrl);
  if (!url) return;
  if (!["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) || url.username || url.password || url.search || url.hash) return;
  if (!/^https?:$/.test(url.protocol) || !/\/v1\/?$/.test(url.pathname)) return;
  url.pathname = url.pathname.replace(/\/v1\/?$/, "/api/embed");
  return url.href;
}

export function createSemanticRecall(url: string, fetchFn: typeof fetch = fetch) {
  const cache = new Map<string, { text: string; vector: number[] }>();
  return async (query: string, items: MemoryItem[], signal: AbortSignal): Promise<MemoryItem[]> => {
    const recent = [...items].reverse().sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 150);
    if (!recent.length) return [];
    const ids = new Set(recent.map((item) => item.id));
    for (const id of cache.keys()) if (!ids.has(id)) cache.delete(id);
    const found = new Map(recent.flatMap((item) => {
      const cached = cache.get(item.id);
      return cached?.text === item.text ? [[item.id, cached] as const] : [];
    }));
    const missing = recent.filter((item) => !found.has(item.id));
    const input = [`Instruct: Retrieve remembered information that answers the user's query.\nQuery: ${query.slice(0, 1000)}`, ...missing.map((item) => item.text)];
    const response = await fetchFn(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model: MEMORY_EMBEDDING_MODEL, input }),
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(8_000)]),
    });
    if (!response.ok) throw new Error(`Ollama embeddings returned HTTP ${response.status}.`);
    const { embeddings } = await response.json() as { embeddings?: unknown };
    if (!Array.isArray(embeddings) || embeddings.length !== input.length || !embeddings.every((v) => Array.isArray(v) && v.length === 1024 && v.every(Number.isFinite))) {
      throw new Error("Ollama embeddings returned invalid vectors.");
    }
    const [queryVector, ...vectors] = embeddings as number[][];
    const byId = new Map(missing.map((item, index) => [item.id, { text: item.text, vector: vectors[index]! }]));
    const scores = recent.map((item) => {
      const embedding = byId.get(item.id) ?? found.get(item.id)!;
      cache.set(item.id, embedding);
      return { item, score: cosine(queryVector!, embedding.vector) };
    });
    return scores.filter(({ score }) => score >= 0.48).sort((a, b) => b.score - a.score).slice(0, 10).map(({ item }) => item);
  };
}

function cosine(a: number[], b: number[]): number {
  let dot = 0;
  let aa = 0;
  let bb = 0;
  for (let index = 0; index < a.length; index++) {
    const x = a[index]!;
    const y = b[index]!;
    dot += x * y;
    aa += x * x;
    bb += y * y;
  }
  return dot / Math.sqrt(aa * bb);
}
