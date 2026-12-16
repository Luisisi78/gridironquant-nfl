import { PlayerInfo } from '../types';

interface Props {
  players: PlayerInfo[];
  editable?: boolean;
  onChange?: (players: PlayerInfo[]) => void;
  onAdd?: () => void;
}

const STATUS_COLORS: Record<PlayerInfo['status'], string> = {
  ACTIVE: 'bg-good/20 text-good',
  QUESTIONABLE: 'bg-warn/20 text-warn',
  DOUBTFUL: 'bg-orange-500/20 text-orange-400',
  OUT: 'bg-bad/20 text-bad',
};

const POS_ORDER: Record<string, number> = { QB: 0, RB: 1, WR: 2, TE: 3, K: 4, DEF: 5, OTHER: 6 };

export default function PlayerList({ players, editable, onChange, onAdd }: Props) {
  const sorted = [...players].sort((a, b) => {
    const p = (POS_ORDER[a.position] ?? 99) - (POS_ORDER[b.position] ?? 99);
    return p !== 0 ? p : a.name.localeCompare(b.name);
  });

  const cycleStatus = (id: string) => {
    if (!editable || !onChange) return;
    const order: PlayerInfo['status'][] = ['ACTIVE', 'QUESTIONABLE', 'DOUBTFUL', 'OUT'];
    onChange(
      players.map((p) => {
        if (p.id !== id) return p;
        const idx = order.indexOf(p.status);
        return { ...p, status: order[(idx + 1) % order.length] };
      })
    );
  };

  return (
    <div className="space-y-2">
      {editable && onAdd && (
        <button className="btn-ghost w-full text-sm" onClick={onAdd}>
          + Añadir jugador manualmente
        </button>
      )}
      <div className="space-y-1 max-h-96 overflow-y-auto scrollbar-thin pr-1">
        {sorted.map((p) => (
          <div
            key={p.id}
            className="flex items-center justify-between gap-2 bg-bg-hover rounded-lg px-3 py-2"
          >
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-mono text-accent w-8">{p.position}</span>
                <span className="truncate text-sm">{p.name}</span>
              </div>
              <div className="flex gap-3 mt-0.5 text-xs text-slate-500">
                {p.snapShare !== undefined && <span>Snap {Math.round(p.snapShare * 100)}%</span>}
                {p.targetShare !== undefined && <span>Tgt {Math.round(p.targetShare * 100)}%</span>}
                {p.carryShare !== undefined && <span>Car {Math.round(p.carryShare * 100)}%</span>}
              </div>
            </div>
            <button
              onClick={() => cycleStatus(p.id)}
              disabled={!editable}
              className={`px-2 py-0.5 rounded text-xs font-medium ${STATUS_COLORS[p.status]} ${
                editable ? 'cursor-pointer' : 'cursor-default'
              }`}
            >
              {p.status === 'QUESTIONABLE' ? 'QUES' : p.status}
            </button>
          </div>
        ))}
        {sorted.length === 0 && (
          <div className="text-center text-slate-500 text-sm py-6">
            No hay jugadores cargados.
          </div>
        )}
      </div>
    </div>
  );
}