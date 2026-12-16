import { httpGetJson } from './http';
import { cached } from './cache';
import { WeatherData } from '../types';
import { Stadium } from './stadiums';

interface OpenMeteoResponse {
  current: {
    temperature_2m: number;
    wind_speed_10m: number;
    wind_gusts_10m: number;
    precipitation: number;
  };
  hourly?: {
    time: string[];
    temperature_2m: number[];
    wind_speed_10m: number[];
    wind_gusts_10m: number[];
    precipitation: number[];
  };
}

export async function fetchWeatherForStadium(
  stadium: Stadium,
  kickoffIso: string,
  force = false
): Promise<WeatherData> {
  if (stadium.roof === 'dome') {
    return {
      temperatureC: 21,
      windSpeedKph: 0,
      windGustKph: 0,
      precipitationMm: 0,
      isDome: true,
      meta: { source: 'Recinto techado (constante)', updatedAt: new Date().toISOString(), status: 'verified' },
    };
  }

  const key = `weather:${stadium.teamAbbr}:${kickoffIso.slice(0, 13)}`;
  return cached(
    key,
    async () => {
      const url =
        `https://api.open-meteo.com/v1/forecast` +
        `?latitude=${stadium.latitude}&longitude=${stadium.longitude}` +
        `&hourly=temperature_2m,wind_speed_10m,wind_gusts_10m,precipitation` +
        `&current=temperature_2m,wind_speed_10m,wind_gusts_10m,precipitation` +
        `&temperature_unit=celsius&wind_speed_unit=kmh&precipitation_unit=mm` +
        `&forecast_days=7&timezone=UTC`;
      const data = await httpGetJson<OpenMeteoResponse>(url);
      const kickoff = new Date(kickoffIso);
      let temperatureC = data.current?.temperature_2m ?? NaN;
      let windSpeedKph = data.current?.wind_speed_10m ?? NaN;
      let windGustKph = data.current?.wind_gusts_10m ?? NaN;
      let precipitationMm = data.current?.precipitation ?? NaN;

      if (data.hourly) {
        const target = kickoff.toISOString().slice(0, 13);
        const idx = data.hourly.time.findIndex((t) => t.startsWith(target));
        if (idx >= 0) {
          temperatureC = data.hourly.temperature_2m[idx];
          windSpeedKph = data.hourly.wind_speed_10m[idx];
          windGustKph = data.hourly.wind_gusts_10m[idx];
          precipitationMm = data.hourly.precipitation[idx];
        }
      }

      const anyNaN = [temperatureC, windSpeedKph, windGustKph, precipitationMm].some((v) => Number.isNaN(v));
      return {
        temperatureC: Number.isNaN(temperatureC) ? 15 : temperatureC,
        windSpeedKph: Number.isNaN(windSpeedKph) ? 0 : windSpeedKph,
        windGustKph: Number.isNaN(windGustKph) ? 0 : windGustKph,
        precipitationMm: Number.isNaN(precipitationMm) ? 0 : precipitationMm,
        isDome: false,
        meta: { source: 'Open-Meteo', updatedAt: new Date().toISOString(), status: anyNaN ? 'imputed' : 'verified' },
      };
    },
    1000 * 60 * 60,
    force
  );
}