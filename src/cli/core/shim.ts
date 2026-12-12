/**
 * 无头引导：Asoar 的业务逻辑放在 src/model 与 src/export，本身不依赖 React。
 * 这里只补 Window 上的计时器与 localStorage（store 的自动保存会用到），
 * 不伪造 document——textMetrics 对“无 DOM”本来就有估算兜底。
 */
export function installHeadlessShim(): void {
  const g = globalThis as unknown as Record<string, unknown>;
  if (typeof g.window === 'undefined') g.window = globalThis;
  if (typeof g.localStorage === 'undefined') {
    const mem = new Map<string, string>();
    g.localStorage = {
      getItem: (k: string) => (mem.has(k) ? mem.get(k) : null),
      setItem: (k: string, v: string) => void mem.set(k, String(v)),
      removeItem: (k: string) => void mem.delete(k),
      clear: () => mem.clear(),
      key: (i: number) => Array.from(mem.keys())[i] ?? null,
      get length() {
        return mem.size;
      },
    };
  }
}
