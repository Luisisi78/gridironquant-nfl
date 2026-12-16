import { DataMeta } from '../types';
import { statusColor, statusLabel } from '../services/dataQuality';

interface Props {
  meta: DataMeta;
  compact?: boolean;
}

export default function DataQualityBadge({ meta, compact = false }: Props) {
  const age = (Date.now() - new Date(meta.updatedAt).getTime()) / 3600000;
  const ageLabel =
    age < 1 ? 'hace <1h' :
    age < 24 ? `hace ${Math.round(age)}h` :
    `hace ${Math.round(age / 24)}d`;

  return (
    <span
      className={`inline-flex items-center gap-1 rounded px-2 py-0.5 text-xs font-medium ${statusColor(meta.status)}`}
      title={`${meta.source} • ${meta.updatedAt}`}
    >
      <span className="h-1.5 w-1.5 rounded-full bg-current" />
      {!compact && statusLabel(meta.status)}
      {!compact && <span className="opacity-60">· {ageLabel}</span>}
    </span>
  );
}