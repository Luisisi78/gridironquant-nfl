import { DataMeta, DataStatus } from '../types';

export function makeMeta(source: string, status: DataStatus = 'verified'): DataMeta {
  return { source, updatedAt: new Date().toISOString(), status };
}

export function mergeMeta(a: DataMeta, b: DataMeta): DataMeta {
  return b.updatedAt > a.updatedAt ? b : a;
}

export function isStale(meta: DataMeta, maxAgeHours = 24): boolean {
  const age = (Date.now() - new Date(meta.updatedAt).getTime()) / 3600000;
  return age > maxAgeHours;
}

export function statusLabel(s: DataStatus): string {
  switch (s) {
    case 'verified': return 'Verificado';
    case 'imputed': return 'Imputado';
    case 'manual': return 'Manual';
    case 'stale': return 'Desactualizado';
    default: return 'Desconocido';
  }
}

export function statusColor(s: DataStatus): string {
  switch (s) {
    case 'verified': return 'bg-good/20 text-good';
    case 'imputed': return 'bg-warn/20 text-warn';
    case 'manual': return 'bg-accent/20 text-accent';
    case 'stale': return 'bg-bad/20 text-bad';
    default: return 'bg-slate-700 text-slate-300';
  }
}