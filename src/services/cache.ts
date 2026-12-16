import { Preferences } from '@capacitor/preferences';

interface CacheEntry<T> { value: T; ts: number; }

const MEMORY = new Map<string, CacheEntry<unknown>>();
const TTL_MS = 1000 * 60 * 60 * 6; // 6 horas

export async function cached<T>(
  key: string,
  fetcher: () => Promise<T>,
  ttlMs = TTL_MS,
  forceRefresh = false
): Promise<T> {
  const now = Date.now();

  if (!forceRefresh) {
    const mem = MEMORY.get(key) as CacheEntry<T> | undefined;
    if (mem && now - mem.ts < ttlMs) return mem.value;

    const persisted = await Preferences.get({ key: `cache:${key}` });
    if (persisted.value) {
      try {
        const parsed = JSON.parse(persisted.value) as CacheEntry<T>;
        if (now - parsed.ts < ttlMs) {
          MEMORY.set(key, parsed);
          return parsed.value;
        }
      } catch { /* ignore corrupt cache */ }
    }
  }

  const value = await fetcher();
  const entry: CacheEntry<T> = { value, ts: now };
  MEMORY.set(key, entry);
  await Preferences.set({ key: `cache:${key}`, value: JSON.stringify(entry) });
  return value;
}

export async function clearCache(): Promise<void> {
  MEMORY.clear();
  const all = await Preferences.keys();
  for (const k of all.keys) {
    if (k.startsWith('cache:')) await Preferences.remove({ key: k });
  }
}