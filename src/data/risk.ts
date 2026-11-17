/**
 * Indicador de incidencia por colonia — metodología transparente.
 *
 * 1. Para cada colonia se calcula, con los filtros de periodo/tipo/horario:
 *      - N  = número absoluto de carpetas
 *      - D  = N / superficie (km²)
 *      - T  = N / población residente × 100 000 (sólo si hay población INEGI
 *             confiable: ≥ minPopulationForRate habitantes y ≥ 50 % de la
 *             superficie cubierta por AGEB urbanas)
 * 2. Elegibilidad: una colonia con menos de `minRecords` carpetas en el
 *    periodo, o con superficie < 0.01 km², se marca como
 *    "Datos insuficientes". Nunca se etiqueta como de baja incidencia sólo
 *    por tener pocos registros.
 * 3. Para las colonias elegibles se calcula el rango percentil (0–1) de cada
 *    indicador disponible dentro de toda la CDMX. El puntaje es el promedio
 *    de esos percentiles.
 * 4. Niveles por puntaje: ≥0.8 Muy alto · ≥0.6 Alto · ≥0.4 Medio ·
 *    ≥0.2 Bajo · <0.2 Muy bajo.
 *
 * Los niveles son relativos entre colonias de la CDMX y no son una medida
 * absoluta de seguridad.
 */
import type { ColoniaProps, ColoniaRisk, Level } from '../types';

export const LEVELS: { key: Level; label: string; color: string; min: number }[] = [
  { key: 'muy_alto', label: 'Muy alto', color: '#b3001b', min: 0.8 },
  { key: 'alto', label: 'Alto', color: '#f26a1b', min: 0.6 },
  { key: 'medio', label: 'Medio', color: '#f4c20d', min: 0.4 },
  { key: 'bajo', label: 'Bajo', color: '#8cc152', min: 0.2 },
  { key: 'muy_bajo', label: 'Muy bajo', color: '#2e8b57', min: 0 },
];
export const INSUFFICIENT = { key: 'insuficiente' as Level, label: 'Datos insuficientes', color: '#9aa1ab' };

export const levelInfo = (l: Level) => LEVELS.find((x) => x.key === l) ?? INSUFFICIENT;

const MIN_AREA_KM2 = 0.01;
const MIN_POP_COVERAGE = 0.5;

/** Rango percentil con empates promediados (mid-rank), en [0,1]. */
function percentileRanks(values: number[]): number[] {
  const n = values.length;
  if (n === 0) return [];
  if (n === 1) return [0.5];
  const idx = values.map((v, i) => [v, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(n);
  let i = 0;
  while (i < n) {
    let j = i;
    while (j + 1 < n && idx[j + 1][0] === idx[i][0]) j++;
    const r = (i + j) / 2 / (n - 1);
    for (let k = i; k <= j; k++) out[idx[k][1]] = r;
    i = j + 1;
  }
  return out;
}

export function computeRisk(
  colonias: ColoniaProps[],
  counts: Uint32Array,
  minRecords: number,
  minPopulation: number,
): ColoniaRisk[] {
  const res: ColoniaRisk[] = colonias.map((c) => {
    const count = counts[c.i] ?? 0;
    const density = c.km2 > 0 ? count / c.km2 : 0;
    const popOk = c.pob != null && c.pob >= minPopulation && (c.pc ?? 0) >= MIN_POP_COVERAGE;
    const rate = popOk ? (count / (c.pob as number)) * 100000 : null;
    let reason: string | undefined;
    if (c.km2 < MIN_AREA_KM2) reason = 'Superficie demasiado pequeña para un indicador estable.';
    else if (count < minRecords)
      reason = `Menos de ${minRecords} carpetas en el periodo: no hay base estadística suficiente para clasificarla.`;
    return {
      level: reason ? 'insuficiente' : 'medio',
      score: null,
      count,
      density,
      rate,
      pctCount: null,
      pctDensity: null,
      pctRate: null,
      reason,
    };
  });

  const elig = res.map((r, i) => (r.reason ? -1 : i)).filter((i) => i >= 0);
  const pc = percentileRanks(elig.map((i) => res[i].count));
  const pd = percentileRanks(elig.map((i) => res[i].density));
  const withRate = elig.filter((i) => res[i].rate != null);
  const prArr = percentileRanks(withRate.map((i) => res[i].rate as number));
  const pr = new Map<number, number>();
  withRate.forEach((i, k) => pr.set(i, prArr[k]));

  elig.forEach((i, k) => {
    const r = res[i];
    r.pctCount = pc[k];
    r.pctDensity = pd[k];
    r.pctRate = pr.get(i) ?? null;
    const parts = [pc[k], pd[k]];
    if (r.pctRate != null) parts.push(r.pctRate);
    r.score = parts.reduce((a, b) => a + b, 0) / parts.length;
    r.level = LEVELS.find((l) => (r.score as number) >= l.min)!.key;
  });
  return res;
}
