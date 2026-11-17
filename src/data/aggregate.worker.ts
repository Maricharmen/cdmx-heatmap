/// <reference lib="webworker" />
/**
 * Web Worker de agregación. Mantiene los registros binarios en memoria y
 * calcula, para cada combinación de filtros, la capa de calor y las
 * estadísticas, sin bloquear el hilo principal.
 */
import type { AggResult, Filters, Manifest, YearEntry } from '../types';

interface YearData {
  cell: Uint32Array;
  count: Uint16Array;
  colonia: Uint16Array;
  cat: Uint8Array;
  month: Uint8Array;
  hour: Uint8Array;
}

export type WorkerIn =
  | { type: 'init'; baseUrl: string; manifest: Manifest; coloniaAlcaldia: string[] }
  | { type: 'query'; requestId: number; filters: Filters; compare: number[] };

export type WorkerOut =
  | { type: 'ready' }
  | { type: 'progress'; message: string }
  | { type: 'result'; result: AggResult }
  | { type: 'error'; message: string };

const ctx = self as unknown as DedicatedWorkerGlobalScope;

let baseUrl = '';
let manifest: Manifest;
let cells: Float32Array;
let alcNames: string[] = [];
let colAlc: Int16Array;
const years = new Map<number, Promise<YearData>>();

function post(msg: WorkerOut, transfer: Transferable[] = []) {
  ctx.postMessage(msg, transfer);
}

async function fetchBin(file: string): Promise<ArrayBuffer> {
  const r = await fetch(baseUrl + file);
  if (!r.ok) throw new Error(`No se pudo cargar ${file} (HTTP ${r.status})`);
  return r.arrayBuffer();
}

function loadYear(y: YearEntry): Promise<YearData> {
  let p = years.get(y.year);
  if (!p) {
    post({ type: 'progress', message: `Cargando registros de ${y.year}…` });
    p = fetchBin(y.file).then((buf) => {
      const n = y.rows;
      const o = y.offsets;
      return {
        cell: new Uint32Array(buf, o.cell, n),
        count: new Uint16Array(buf, o.count, n),
        colonia: new Uint16Array(buf, o.colonia, n),
        cat: new Uint8Array(buf, o.cat, n),
        month: new Uint8Array(buf, o.month, n),
        hour: new Uint8Array(buf, o.hour, n),
      };
    });
    p.catch(() => years.delete(y.year));
    years.set(y.year, p);
  }
  return p;
}

function percentile(values: number[], q: number): number {
  if (!values.length) return 0;
  const s = values.slice().sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * (s.length - 1)))];
}

async function query(requestId: number, f: Filters, compare: number[]) {
  const nCol = manifest.colonias.count;
  const NONE = manifest.no_colonia_index;
  const nCats = manifest.categories.length;
  const nHours = manifest.hour_bands.length;
  const catMask = new Uint8Array(256);
  f.cats.forEach((c) => (catMask[c] = 1));
  const hourMask = new Uint8Array(256);
  f.hours.forEach((h) => (hourMask[h] = 1));
  const alcIdx = f.alcaldia ? alcNames.indexOf(f.alcaldia) : -1;
  const selCol = f.colonia ?? -1;

  const nMonths = f.toYm - f.fromYm + 1;
  const monthly = new Array<number>(nMonths).fill(0);
  const byColonia = new Uint32Array(nCol);
  const byColoniaCity = new Uint32Array(nCol);
  const byAlc = new Float64Array(alcNames.length);
  const byCat = new Array<number>(nCats).fill(0);
  const byHour = new Array<number>(nHours).fill(0);
  const heatCells = new Float64Array(manifest.cells.count);
  const cmpSlot = new Int16Array(nCol).fill(-1);
  compare.forEach((c, i) => {
    if (c >= 0 && c < nCol) cmpSlot[c] = i;
  });
  const cmp = compare.map((colonia) => ({
    colonia,
    monthly: new Array<number>(nMonths).fill(0),
    byCat: new Array<number>(nCats).fill(0),
  }));
  let total = 0;
  let noColonia = 0;

  const fromY = Math.floor(f.fromYm / 12);
  const toY = Math.floor(f.toYm / 12);
  const entries = manifest.years.filter((y) => y.year >= fromY && y.year <= toY);
  const datas = await Promise.all(entries.map(loadYear));

  entries.forEach((y, k) => {
    const d = datas[k];
    const base = y.year * 12 - 1;
    for (let i = 0; i < y.rows; i++) {
      const ym = base + d.month[i];
      if (ym < f.fromYm || ym > f.toYm) continue;
      const c = d.cat[i];
      if (!catMask[c]) continue;
      const h = d.hour[i];
      if (!hourMask[h]) continue;
      const n = d.count[i];
      const col = d.colonia[i];
      if (col !== NONE) {
        byColoniaCity[col] += n;
        const s = cmpSlot[col];
        if (s >= 0) {
          cmp[s].monthly[ym - f.fromYm] += n;
          cmp[s].byCat[c] += n;
        }
      }
      if (alcIdx >= 0 && (col === NONE || colAlc[col] !== alcIdx)) continue;
      if (selCol >= 0 && col !== selCol) continue;
      total += n;
      heatCells[d.cell[i]] += n;
      byCat[c] += n;
      byHour[h] += n;
      monthly[ym - f.fromYm] += n;
      if (col === NONE) noColonia += n;
      else {
        byColonia[col] += n;
        const a = colAlc[col];
        if (a >= 0) byAlc[a] += n;
      }
    }
  });

  const nz: number[] = [];
  for (let i = 0; i < heatCells.length; i++) if (heatCells[i] > 0) nz.push(i);
  const heat = new Float32Array(nz.length * 3);
  const counts: number[] = new Array(nz.length);
  nz.forEach((cellIdx, j) => {
    heat[j * 3] = cells[cellIdx * 2];
    heat[j * 3 + 1] = cells[cellIdx * 2 + 1];
    heat[j * 3 + 2] = heatCells[cellIdx];
    counts[j] = heatCells[cellIdx];
  });

  const byAlcaldia: Record<string, number> = {};
  alcNames.forEach((a, i) => (byAlcaldia[a] = byAlc[i]));
  const months = Array.from({ length: nMonths }, (_, i) => f.fromYm + i);

  const result: AggResult = {
    requestId,
    total,
    heat,
    heatP95: percentile(counts, 0.95),
    byColonia,
    byColoniaCity,
    byAlcaldia,
    byCat,
    byHour,
    months,
    monthly,
    noColonia,
    compare: cmp,
  };
  post({ type: 'result', result }, [heat.buffer, byColonia.buffer, byColoniaCity.buffer]);
}

ctx.onmessage = async (ev: MessageEvent<WorkerIn>) => {
  const msg = ev.data;
  try {
    if (msg.type === 'init') {
      baseUrl = msg.baseUrl;
      manifest = msg.manifest;
      alcNames = Array.from(new Set(msg.coloniaAlcaldia)).sort();
      colAlc = new Int16Array(msg.coloniaAlcaldia.map((a) => alcNames.indexOf(a)));
      cells = new Float32Array(await fetchBin(manifest.cells.file));
      post({ type: 'ready' });
    } else if (msg.type === 'query') {
      await query(msg.requestId, msg.filters, msg.compare);
    }
  } catch (e) {
    post({ type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
