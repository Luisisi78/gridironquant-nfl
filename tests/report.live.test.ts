import { readFileSync, writeFileSync } from 'node:fs';
import { fetchScoreboard } from '../src/services/espnService';
import { predictMatch } from '../src/engine/predictionEngine';
import { buildReport, fetchMarketLine } from '../src/services/reportExport';

// Manual con LIVE=1: genera el reporte real del próximo partido en /tmp.
// En Node, /models/* se sirve desde public/models/ con un shim de fetch.
describe.skipIf(!process.env.LIVE)('reporte IA NFL en vivo', () => {
  it('genera el .txt del próximo partido', async () => {
    // Preferences web usa window.localStorage; en Node se simula en memoria.
    const store = new Map<string, string>();
    (globalThis as any).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => void store.set(k, v),
        removeItem: (k: string) => void store.delete(k),
        key: (i: number) => [...store.keys()][i] ?? null,
        get length() { return store.size; },
      },
    };
    const realFetch = globalThis.fetch;
    globalThis.fetch = (async (input: any, init?: any) => {
      const url = String(input?.url ?? input);
      if (url.startsWith('/models/')) {
        const body = readFileSync(`public${url}`);
        return new Response(body, { status: 200 });
      }
      return realFetch(input, init);
    }) as typeof fetch;
    try {
      const matches = (await fetchScoreboard()).filter((m) => m.status === 'pre');
      expect(matches.length).toBeGreaterThan(0);
      const report = await predictMatch(matches[0]);
      const market = await fetchMarketLine(matches[0].eventId);
      const text = buildReport([{ report, market }]);
      writeFileSync('/tmp/gridironquant-reporte-ejemplo.txt', text);
      console.log(`unPartido=${text.length} chars ~${Math.round(text.length / 4)} tokens`);
      console.log(text);
    } finally {
      globalThis.fetch = realFetch;
    }
  }, 180000);
});
