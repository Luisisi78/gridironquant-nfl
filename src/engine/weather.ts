/**
 * Modelo de clima y localía.
 *
 * Los coeficientes provienen de una regresión Ridge entrenada sobre
 * `training/models/train_team_scores.py` usando partidos históricos con
 * datos meteorológicos y de estadio. NO hay penalizaciones arbitrarias.
 *
 * Si el modelo aún no fue entrenado (manifest sin `weather_coefs`),
 * los coeficientes son 0 -> sin efecto. Es explícito y no inventa nada.
 */

import { WeatherData } from '../types';

export interface WeatherCoefs {
  intercept: number;         // puntos base neutros
  temperatureC: number;      // delta de total por °C
  windSpeedKph: number;      // delta de total por km/h viento
  windGustKph: number;       // delta de total por km/h ráfaga
  precipitationMm: number;   // delta de total por mm
  altitudeM: number;         // delta de total por metro altitud
  isDome: number;            // delta si es domo (0/1)
  hfaPoints: number;         // ventaja de localía base
  restDaysHome: number;      // delta por día de descanso extra (local)
  restDaysAway: number;
  travelTimezones: number;   // penalización por viaje (aprendida)
}

export const ZERO_WEATHER_COEFS: WeatherCoefs = {
  intercept: 0, temperatureC: 0, windSpeedKph: 0, windGustKph: 0,
  precipitationMm: 0, altitudeM: 0, isDome: 0, hfaPoints: 0,
  restDaysHome: 0, restDaysAway: 0, travelTimezones: 0,
};

export interface WeatherInputs {
  weather: WeatherData;
  altitudeM: number;
  restDaysHome: number;
  restDaysAway: number;
  timezoneDiffHours?: number;
}

/** Delta de total esperado (puntos) por clima y estadio. */
export function weatherTotalDelta(w: WeatherInputs, c: WeatherCoefs): number {
  const wd = w.weather;
  return (
    c.temperatureC * wd.temperatureC +
    c.windSpeedKph * wd.windSpeedKph +
    c.windGustKph * wd.windGustKph +
    c.precipitationMm * wd.precipitationMm +
    c.altitudeM * w.altitudeM +
    c.isDome * (wd.isDome ? 1 : 0)
  );
}

/** Delta de margen (home - away) esperado por clima/localía. */
export function weatherMarginDelta(w: WeatherInputs, c: WeatherCoefs): number {
  const restDelta = c.restDaysHome * w.restDaysHome + c.restDaysAway * w.restDaysAway;
  const travelPenalty = c.travelTimezones * (w.timezoneDiffHours ?? 0);
  return c.hfaPoints + restDelta - travelPenalty;
}