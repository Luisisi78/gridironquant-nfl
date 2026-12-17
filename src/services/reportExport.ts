import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';
import type { PredictionReport } from '../types/prediction';
import { fetchEventSummary } from './espnService';

// Reporte ultracompacto en texto plano para pegar/subir a una IA.
// Sin decoración, claves cortas, números redondeados: un partido completo
// (ensemble + modelos + bajas + props) ocupa ~2-3 KB (~600 tokens aprox.).
export interface MarketLine {
  /** Spread del local, convención americana: negativo = favorito local. */
  spreadHome?: number;
  total?: number;
  provider?: string;
}

export interface GameReport {
  report: PredictionReport;
  market: MarketLine | null;
}

// ESPN summary pickcenter (DraftKings): `spread` ya viene firmado respecto
// al local (verificado 2026-12-17: SF@LAC +10 local no favorito,
// CHI@BUF -3 local favorito) y `overUnder` es el total.
export async function fetchMarketLine(eventId: string): Promise<MarketLine | null> {
  try {
    const { data } = await fetchEventSummary(eventId);
    const p = Array.isArray(data?.pickcenter) ? data.pickcenter[0] : null;
    if (!p) return null;
    const spreadHome = Number.isFinite(p.spread) ? p.spread : undefined;
    const total = Number.isFinite(p.overUnder) ? p.overUnder : undefined;
    if (spreadHome === undefined && total === undefined) return null;
    return { spreadHome, total, provider: p.provider?.name };
  } catch {
    return null;
  }
}

const r1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const r0 = (n: number) => String(Math.round(n));
const pct = (n: number) => String(Math.round(n * 100));
// "Christian McCaffrey" -> "C.McCaffrey"
const shortName = (name: string) => {
  const parts = name.trim().split(/\s+/);
  return parts.length < 2 ? name : `${parts[0][0]}.${parts.slice(1).join('')}`;
};
const statusCode = (s: string) =>
  s === 'OUT' ? 'O' : s === 'DOUBTFUL' ? 'D' : s === 'QUESTIONABLE' ? 'Q' : '';

// Avisos de degradación del motor, en código corto para no inflar el archivo.
function flags(r: PredictionReport): string {
  const notes = (r.notes ?? []).join(' ');
  const out: string[] = [];
  if (r.injuriesOk === false) out.push('SIN-DATOS-LESIONES');
  if (/ONNX no ejecutado|ONNX excluido|manifest\.json no disponible/.test(notes)) out.push('ONNX-FALLBACK');
  if (/GQ-CAVM-DB no disponible/.test(notes)) out.push('CAVM-NA');
  if (/Elo base 1500|Elo queda en 1500/.test(notes)) out.push('ELO-1500');
  if (/Clima no disponible/.test(notes)) out.push('SIN-CLIMA');
  if (/ridge|Ridge/.test(notes) && /degradación|no disponible/.test(notes)) out.push('TOTAL-SIN-CALIBRAR');
  return out.length ? ' ' + out.join(' ') : '';
}

export function buildReport(games: GameReport[], generatedAt = new Date()): string {
  const lines: string[] = [
    `GQNFL1 ${generatedAt.toISOString().slice(0, 10)}`,
    '#pred=pts visita-local ensemble+adj;pH=%gana local;marg=local-visita;tot=total;fs/ft=spread/total justo;mkt=spreadLocal/total mercado;pct10/50/90=percentiles margen;adj=pts bajas local/visita',
    '#M modelo pts visita-local pH% (gq_cavm_db=challenger, %features en vivo, no entra al ensemble);bajas O=out D=doubtful Q=questionable',
    '#P equipo jugador pos ydsPase ydsTierra ydsRec recepciones acarreos td% (p50,experimental,no calibrado vs cuotas;-=no aplica)',
  ];
  for (const g of games) {
    const r = g.report;
    const m = r.match;
    const e = r.ensemble;
    const sim = r.simulation;
    const mkt = g.market && (g.market.spreadHome !== undefined || g.market.total !== undefined)
      ? `${g.market.spreadHome !== undefined ? r1(g.market.spreadHome) : '-'}/${g.market.total !== undefined ? r1(g.market.total) : '-'}`
      : '-';
    lines.push(
      `${m.away.abbreviation}@${m.home.abbreviation} ${m.date.slice(0, 16)}${m.neutralSite ? ' N' : ''} pred${r1(e.awayPoints)}-${r1(e.homePoints)} pH${pct(e.homeWinProb)} marg${r1(e.margin)} tot${r1(e.total)} fs${r1(sim.fairSpread)} ft${r1(sim.fairTotal)} mkt${mkt} pct${r0(sim.marginPercentiles.p10)}/${r0(sim.marginPercentiles.p50)}/${r0(sim.marginPercentiles.p90)} adj${r1(r.injuryAdjHome ?? 0)}/${r1(r.injuryAdjAway ?? 0)}${flags(r)}`,
    );
    if (r.teamModels.length) {
      lines.push('M ' + r.teamModels
        .map((t) => `${t.model.replace(/\s+/g, '')} ${r1(t.awayPoints)}-${r1(t.homePoints)} ${pct(t.homeWinProb)}`)
        .join(';'));
    }
    if (r.yardMatchup) {
      const y = r.yardMatchup;
      lines.push(
        `yds ${m.away.abbreviation} pase${r0(y.away.expectedPassYds)} tierra${r0(y.away.expectedRushYds)} tot${r0(y.away.expectedTotalYds)} | ${m.home.abbreviation} pase${r0(y.home.expectedPassYds)} tierra${r0(y.home.expectedRushYds)} tot${r0(y.home.expectedTotalYds)} (informativo,no entra al motor)`,
      );
    }
    const bajas = [m.away.abbreviation, m.home.abbreviation]
      .map((abbr) => {
        const list = (r.injuries ?? [])
          .filter((i) => i.teamAbbr === abbr)
          .map((i) => `${shortName(i.name)}:${statusCode(i.status)}`);
        return list.length ? `${abbr} ${list.join(',')}` : '';
      })
      .filter(Boolean);
    if (bajas.length) lines.push(`bajas ${bajas.join(' | ')}`);
    const abbrById: Record<string, string> = {
      [m.home.id]: m.home.abbreviation,
      [m.away.id]: m.away.abbreviation,
    };
    const props = [...r.playerProjections]
      .sort((a, b) => b.tdProb - a.tdProb);
    for (const p of props) {
      const f = (d?: { p50: number }) => (d ? r0(d.p50) : '-');
      lines.push(
        `P ${abbrById[p.teamId] ?? '?'} ${shortName(p.name)} ${p.position} ${f(p.passYards)} ${f(p.rushYards)} ${f(p.recYards)} ${f(p.receptions)} ${f(p.carries)} ${pct(p.tdProb)}`,
      );
    }
  }
  return lines.join('\n') + '\n';
}

export type ReportDelivery = 'share' | 'download' | 'clipboard';

// Android (Capacitor): escribe el .txt en caché y abre la hoja de compartir
// (guardar en Archivos, enviar a la IA, etc.). El WebView de Android no
// soporta descargas Blob ni Web Share, por eso los plugins Filesystem+Share.
// Web/escritorio: descarga Blob clásica. Último recurso: portapapeles.
export async function deliverReport(filename: string, text: string): Promise<ReportDelivery> {
  if (Capacitor.isNativePlatform()) {
    const { uri } = await Filesystem.writeFile({
      path: filename, data: text, directory: Directory.Cache, encoding: Encoding.UTF8,
    });
    await Share.share({ title: filename, files: [uri] });
    return 'share';
  }
  try {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 5000);
    return 'download';
  } catch {
    await navigator.clipboard.writeText(text);
    return 'clipboard';
  }
}

export const reportFilename = (label: string) =>
  `gridironquant-${label}-${new Date().toISOString().slice(0, 10)}.txt`;
