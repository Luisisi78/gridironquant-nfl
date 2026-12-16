import { Capacitor } from '@capacitor/core';
import { CapacitorHttp } from '@capacitor/core';

const isNative = Capacitor.isNativePlatform();

export async function httpGetJson<T>(url: string, timeoutMs = 12000): Promise<T> {
  if (isNative) {
    const res = await CapacitorHttp.get({
      url,
      headers: { Accept: 'application/json' },
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });
    if (res.status >= 400) throw new Error(`HTTP ${res.status} ${url}`);
    return typeof res.data === 'string' ? JSON.parse(res.data) : res.data;
  }
  const controller = new AbortController();
  const t = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: controller.signal, headers: { Accept: 'application/json' } });
    if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
    return (await res.json()) as T;
  } finally {
    clearTimeout(t);
  }
}