import type { AppConfig, ColoniaFeature, Manifest } from '../types';

const DEFAULT_CONFIG: AppConfig = { dataUrl: 'data/', minRecordsForLevel: 10, minPopulationForRate: 500 };

export async function loadConfig(): Promise<AppConfig> {
  try {
    const r = await fetch('config.json', { cache: 'no-cache' });
    if (!r.ok) return DEFAULT_CONFIG;
    return { ...DEFAULT_CONFIG, ...(await r.json()) };
  } catch {
    return DEFAULT_CONFIG;
  }
}

export function resolveBase(dataUrl: string): string {
  const u = new URL(dataUrl, window.location.href).href;
  return u.endsWith('/') ? u : u + '/';
}

export class NoDataError extends Error {}

export async function loadManifest(base: string): Promise<Manifest> {
  let r: Response;
  try {
    r = await fetch(base + 'manifest.json', { cache: 'no-cache' });
  } catch {
    throw new NoDataError('No se pudo acceder a la carpeta de datos.');
  }
  if (!r.ok) throw new NoDataError('No se encontró data/manifest.json.');
  const text = await r.text();
  try {
    const m = JSON.parse(text) as Manifest;
    if (!m.years?.length) throw new NoDataError('El manifest no contiene registros.');
    return m;
  } catch (e) {
    if (e instanceof NoDataError) throw e;
    throw new NoDataError('data/manifest.json no es un JSON válido.');
  }
}

export async function loadGeoJSON<T = GeoJSON.FeatureCollection>(base: string, file: string): Promise<T> {
  const r = await fetch(base + file);
  if (!r.ok) throw new Error(`No se pudo cargar ${file} (HTTP ${r.status})`);
  return (await r.json()) as T;
}

export type ColoniasFC = { type: 'FeatureCollection'; features: ColoniaFeature[] };

export const ymToLabel = (ym: number, short = false) => {
  const y = Math.floor(ym / 12);
  const m = ym % 12;
  const names = short ? MONTHS_SHORT : MONTHS;
  return `${names[m]} ${y}`;
};
export const parseYm = (s: string) => {
  const [y, m] = s.split('-').map(Number);
  return y * 12 + m - 1;
};
export const MONTHS = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
export const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

export const fmtInt = (n: number) => Math.round(n).toLocaleString('es-MX');
export const fmtNum = (n: number, d = 1) => n.toLocaleString('es-MX', { maximumFractionDigits: d, minimumFractionDigits: d });
export const fmtDate = (s?: string | null) => {
  if (!s) return '—';
  const d = new Date(s);
  return isNaN(d.getTime()) ? s : d.toLocaleDateString('es-MX', { year: 'numeric', month: 'long', day: 'numeric' });
};
