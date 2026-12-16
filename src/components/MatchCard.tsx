import { MatchInfo } from '../types';

interface Props {
  match: MatchInfo;
  onSelect: (m: MatchInfo) => void;
}

function fmtDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('es-ES', {
    weekday: 'short', day: '2-digit', month: 'short',
    hour: '2-digit', minute: '2-digit',
  });
}

export default function MatchCard({ match, onSelect }: Props) {
  const { home, away, homeScore, awayScore, status } = match;
  const homeWon = status === 'post' && homeScore !== undefined && awayScore !== undefined && homeScore > awayScore;
  const awayWon = status === 'post' && homeScore !== undefined && awayScore !== undefined && awayScore > homeScore;

  return (
    <button
      onClick={() => onSelect(match)}
      className="w-full text-left card hover:border-accent/40 transition-colors active:scale-[0.99]"
    >
      <div className="flex justify-between items-center text-xs text-slate-400 mb-2">
        <span>{fmtDate(match.date)}</span>
        <span className={status === 'in' ? 'text-bad' : status === 'post' ? 'text-slate-500' : 'text-accent'}>
          {status === 'in' ? 'EN VIVO' : status === 'post' ? 'FINAL' : 'PRÓXIMO'}
        </span>
      </div>

      <div className="space-y-1.5">
        <TeamRow team={away} score={awayScore} won={awayWon} />
        <TeamRow team={home} score={homeScore} won={homeWon} />
      </div>

      {match.venue && (
        <div className="mt-2 pt-2 border-t border-slate-800 text-xs text-slate-500 truncate">
          {match.venue}
        </div>
      )}
    </button>
  );
}

function TeamRow({
  team, score, won,
}: { team: MatchInfo['home']; score?: number; won: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <div className="flex items-center gap-2 min-w-0">
        {team.logo && (
          <img src={team.logo} alt={team.abbreviation} className="h-6 w-6 object-contain" />
        )}
        <span className={`truncate text-sm ${won ? 'font-semibold text-slate-100' : 'text-slate-300'}`}>
          {team.abbreviation}
        </span>
        <span className="truncate text-xs text-slate-500 hidden sm:inline">{team.name}</span>
      </div>
      {score !== undefined && (
        <span className={`text-lg font-mono ${won ? 'text-good' : 'text-slate-400'}`}>
          {score}
        </span>
      )}
    </div>
  );
}