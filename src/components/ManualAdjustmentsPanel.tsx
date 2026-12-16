import { useState } from 'react';
import { MatchInfo, TeamStats, PlayerInfo, WeatherData } from '../types';
import { ManualAdjustments } from '../types/prediction';
import PlayerList from './PlayerList';
import WeatherPanel from './WeatherPanel';
import { getStadium } from '../services/stadiums';

interface Props {
  match: MatchInfo;
  homeStats: TeamStats;
  awayStats: TeamStats;
  weather: WeatherData;
  homePlayers: PlayerInfo[];
  awayPlayers: PlayerInfo[];
  adjustments: ManualAdjustments;
  onChange: (a: ManualAdjustments) => void;
}

const TEAM_STAT_FIELDS: { key: keyof TeamStats; label: string; step: number }[] = [
  { key: 'pointsFor', label: 'Puntos a favor', step: 1 },
  { key: 'pointsAgainst', label: 'Puntos en contra', step: 1 },
  { key: 'passYards', label: 'Yardas aéreas', step: 1 },
  { key: 'rushYards', label: 'Yardas terrestres', step: 1 },
  { key: 'yardsPerPlay', label: 'Yardas/jugada', step: 0.1 },
  { key: 'epaPerPlay', label: 'EPA/jugada', step: 0.01 },
  { key: 'successRate', label: 'Success Rate', step: 0.01 },
  { key: 'thirdDownConv', label: '3ª oportunidad', step: 0.01 },
  { key: 'redZoneTdRate', label: 'Zona roja TD%', step: 0.01 },
  { key: 'turnovers', label: 'Turnovers', step: 1 },
  { key: 'sackRate', label: 'Sack Rate', step: 0.005 },
  { key: 'restDays', label: 'Días de descanso', step: 1 },
];

export default function ManualAdjustmentsPanel({
  match, homeStats, awayStats, weather, homePlayers, awayPlayers, adjustments, onChange,
}: Props) {
  const [tab, setTab] = useState<'home' | 'away' | 'players' | 'weather'>('home');
  const stadium = getStadium(match.home.abbreviation);

  const updateStat = (side: 'home' | 'away', key: keyof TeamStats, value: number) => {
    const statsKey = side === 'home' ? 'homeStats' : 'awayStats';
    onChange({
      ...adjustments,
      [statsKey]: { ...(adjustments[statsKey] ?? {}), [key]: value },
    });
  };

  const setPlayers = (side: 'home' | 'away', players: PlayerInfo[]) => {
    const key = side === 'home' ? 'homePlayers' : 'awayPlayers';
    onChange({ ...adjustments, [key]: players });
  };

  return (
    <div className="space-y-3">
      <div className="flex gap-1 bg-bg-card rounded-lg p-1">
        {(['home', 'away', 'players', 'weather'] as const).map((t) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`flex-1 py-1.5 text-xs font-medium rounded ${
              tab === t ? 'bg-accent text-slate-900' : 'text-slate-400'
            }`}
          >
            {t === 'home' ? match.home.abbreviation : t === 'away' ? match.away.abbreviation :
             t === 'players' ? 'Jugadores' : 'Clima'}
          </button>
        ))}
      </div>

      {tab === 'home' && (
        <TeamStatsEditor
          side="home"
          stats={homeStats}
          overrides={adjustments.homeStats ?? {}}
          onChange={(k, v) => updateStat('home', k, v)}
        />
      )}
      {tab === 'away' && (
        <TeamStatsEditor
          side="away"
          stats={awayStats}
          overrides={adjustments.awayStats ?? {}}
          onChange={(k, v) => updateStat('away', k, v)}
        />
      )}

      {tab === 'players' && (
        <div className="space-y-4">
          <div>
            <h4 className="text-xs uppercase tracking-wide text-slate-500 mb-2">
              {match.home.abbreviation}
            </h4>
            <PlayerList
              players={adjustments.homePlayers ?? homePlayers}
              editable
              onChange={(p) => setPlayers('home', p)}
              onAdd={() => {
                const id = `manual-home-${Date.now()}`;
                setPlayers('home', [
                  ...(adjustments.homePlayers ?? homePlayers),
                  {
                    id, name: 'Jugador nuevo', position: 'WR',
                    teamId: match.home.id, status: 'ACTIVE', stats: {},
                    meta: { source: 'Manual', updatedAt: new Date().toISOString(), status: 'manual' },
                  },
                ]);
              }}
            />
          </div>
          <div>
            <h4 className="text-xs uppercase tracking-wide text-slate-500 mb-2">
              {match.away.abbreviation}
            </h4>
            <PlayerList
              players={adjustments.awayPlayers ?? awayPlayers}
              editable
              onChange={(p) => setPlayers('away', p)}
              onAdd={() => {
                const id = `manual-away-${Date.now()}`;
                setPlayers('away', [
                  ...(adjustments.awayPlayers ?? awayPlayers),
                  {
                    id, name: 'Jugador nuevo', position: 'WR',
                    teamId: match.away.id, status: 'ACTIVE', stats: {},
                    meta: { source: 'Manual', updatedAt: new Date().toISOString(), status: 'manual' },
                  },
                ]);
              }}
            />
          </div>
        </div>
      )}

      {tab === 'weather' && (
        <WeatherPanel
          weather={{ ...weather, ...(adjustments.weather ?? {}) } as WeatherData}
          altitudeM={stadium?.altitudeM ?? 0}
          editable
          onChange={(w) => onChange({
            ...adjustments,
            weather: { ...(adjustments.weather ?? {}), ...w, meta: {
              source: 'Manual', updatedAt: new Date().toISOString(), status: 'manual',
            } },
          })}
        />
      )}

      <p className="text-xs text-slate-500 italic pt-2 border-t border-slate-800">
        Los ajustes manuales afectan SOLO esta predicción. No se escriben en registros históricos.
      </p>
    </div>
  );
}

function TeamStatsEditor({
  side, stats, overrides, onChange,
}: {
  side: 'home' | 'away';
  stats: TeamStats;
  overrides: Partial<TeamStats>;
  onChange: (k: keyof TeamStats, v: number) => void;
}) {
  void side;
  return (
    <div className="card grid grid-cols-2 gap-2 max-h-80 overflow-y-auto scrollbar-thin">
      {TEAM_STAT_FIELDS.map(({ key, label, step }) => {
        const raw = (overrides[key] as number | undefined) ?? (stats[key] as number);
        return (
          <div key={String(key)}>
            <label className="block text-xs text-slate-500 mb-0.5">{label}</label>
            <input
              type="number"
              step={step}
              value={Number.isFinite(raw) ? raw : 0}
              onChange={(e) => onChange(key, Number(e.target.value))}
              className="w-full bg-bg-hover rounded px-2 py-1 text-sm border border-slate-700 focus:border-accent outline-none font-mono"
            />
          </div>
        );
      })}
    </div>
  );
}