import { WeatherData } from '../types';
import DataQualityBadge from './DataQualityBadge';

interface Props {
  weather: WeatherData;
  altitudeM: number;
  editable?: boolean;
  onChange?: (w: Partial<WeatherData>) => void;
}

export default function WeatherPanel({ weather, altitudeM, editable, onChange }: Props) {
  const set = (k: keyof WeatherData, v: number | boolean) => {
    if (!onChange) return;
    onChange({ [k]: v } as Partial<WeatherData>);
  };

  return (
    <div className="card space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-200">Clima y estadio</h3>
        <DataQualityBadge meta={weather.meta} />
      </div>

      <div className="grid grid-cols-2 gap-3 text-sm">
        <Field
          label="Temperatura (°C)"
          value={weather.temperatureC}
          editable={editable}
          onChange={(v) => set('temperatureC', v)}
        />
        <Field
          label="Viento (km/h)"
          value={weather.windSpeedKph}
          editable={editable}
          onChange={(v) => set('windSpeedKph', v)}
        />
        <Field
          label="Ráfagas (km/h)"
          value={weather.windGustKph}
          editable={editable}
          onChange={(v) => set('windGustKph', v)}
        />
        <Field
          label="Precipitación (mm)"
          value={weather.precipitationMm}
          editable={editable}
          onChange={(v) => set('precipitationMm', v)}
        />
      </div>

      <div className="flex items-center justify-between text-xs text-slate-400 pt-2 border-t border-slate-800">
        <span>Altitud: {altitudeM} m</span>
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={weather.isDome}
            disabled={!editable}
            onChange={(e) => set('isDome', e.target.checked)}
            className="accent-accent"
          />
          Recinto techado
        </label>
      </div>
    </div>
  );
}

function Field({
  label, value, editable, onChange,
}: { label: string; value: number; editable?: boolean; onChange: (v: number) => void }) {
  return (
    <div>
      <label className="block text-xs text-slate-500 mb-1">{label}</label>
      {editable ? (
        <input
          type="number"
          step="0.1"
          value={value}
          onChange={(e) => onChange(Number(e.target.value))}
          className="w-full bg-bg-hover rounded px-2 py-1 text-sm border border-slate-700 focus:border-accent outline-none"
        />
      ) : (
        <div className="text-sm font-mono">{value.toFixed(1)}</div>
      )}
    </div>
  );
}