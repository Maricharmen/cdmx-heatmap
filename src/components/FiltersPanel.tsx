import { useMemo, useState } from 'react';
import type { ColoniaProps, Filters, Manifest } from '../types';
import { MONTHS, parseYm, ymToLabel } from '../data/loader';
import type { LayerToggles } from './MapView';

export type PeriodMode = 'anio' | 'mes' | 'rango';

interface Props {
  manifest: Manifest;
  colonias: ColoniaProps[];
  filters: Filters;
  periodMode: PeriodMode;
  layers: LayerToggles;
  onChange: (f: Filters) => void;
  onPeriodMode: (m: PeriodMode) => void;
  onLayers: (l: LayerToggles) => void;
  onReset: () => void;
}

export default function FiltersPanel({ manifest, colonias, filters, periodMode, layers, onChange, onPeriodMode, onLayers, onReset }: Props) {
  const minYm = parseYm(manifest.coverage.from);
  const maxYm = parseYm(manifest.coverage.to);
  const years = manifest.years.map((y) => y.year);
  const allMonths = useMemo(() => Array.from({ length: maxYm - minYm + 1 }, (_, i) => minYm + i), [minYm, maxYm]);
  const alcaldias = useMemo(() => Array.from(new Set(colonias.map((c) => c.a))).sort((a, b) => a.localeCompare(b, 'es')), [colonias]);
  const [q, setQ] = useState('');

  const set = (p: Partial<Filters>) => onChange({ ...filters, ...p });

  const coloniaOptions = useMemo(() => {
    const nq = norm(q);
    return colonias
      .filter((c) => (!filters.alcaldia || c.a === filters.alcaldia) && (!nq || norm(c.n).includes(nq)))
      .sort((a, b) => a.n.localeCompare(b.n, 'es'))
      .slice(0, 60);
  }, [colonias, filters.alcaldia, q]);
  const selCol = filters.colonia != null ? colonias[filters.colonia] : null;

  const curYear = Math.floor(filters.toYm / 12);
  const setYear = (y: number) => set({ fromYm: Math.max(minYm, y * 12), toYm: Math.min(maxYm, y * 12 + 11) });

  const toggle = (list: number[], v: number) => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v].sort((a, b) => a - b));

  return (
    <div className="panel-body">
      <section className="fgroup">
        <h3>Zona</h3>
        <label className="field">
          <span>Alcaldía</span>
          <select value={filters.alcaldia ?? ''} onChange={(e) => set({ alcaldia: e.target.value || null, colonia: null })}>
            <option value="">Toda la Ciudad de México</option>
            {alcaldias.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
        </label>
        <div className="field">
          <span>Colonia o barrio</span>
          {selCol ? (
            <div className="chip-selected">
              <div>
                <strong>{selCol.n}</strong>
                <small>{selCol.a}</small>
              </div>
              <button className="icon-btn" aria-label="Quitar colonia" onClick={() => set({ colonia: null })}>×</button>
            </div>
          ) : (
            <div className="combo">
              <input type="search" placeholder="Buscar colonia…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Buscar colonia" />
              {q && (
                <ul className="combo-list" role="listbox">
                  {coloniaOptions.length === 0 && <li className="muted">Sin coincidencias</li>}
                  {coloniaOptions.map((c) => (
                    <li key={c.i} role="option" aria-selected={false} onClick={() => { set({ colonia: c.i, alcaldia: filters.alcaldia }); setQ(''); }}>
                      {c.n} <small>{c.a}</small>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      </section>

      <section className="fgroup">
        <h3>Periodo <small className="muted">(fecha del hecho)</small></h3>
        <div className="seg" role="tablist">
          {(['anio', 'mes', 'rango'] as PeriodMode[]).map((m) => (
            <button key={m} role="tab" aria-selected={periodMode === m} className={periodMode === m ? 'on' : ''} onClick={() => onPeriodMode(m)}>
              {m === 'anio' ? 'Año' : m === 'mes' ? 'Mes' : 'Rango'}
            </button>
          ))}
        </div>
        {periodMode === 'anio' && (
          <label className="field">
            <span>Año</span>
            <select value={curYear} onChange={(e) => setYear(+e.target.value)}>
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
          </label>
        )}
        {periodMode === 'mes' && (
          <div className="row2">
            <label className="field">
              <span>Año</span>
              <select value={curYear} onChange={(e) => { const ym = Math.min(maxYm, Math.max(minYm, +e.target.value * 12 + (filters.toYm % 12))); set({ fromYm: ym, toYm: ym }); }}>
                {years.map((y) => <option key={y} value={y}>{y}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Mes</span>
              <select value={filters.toYm % 12} onChange={(e) => { const ym = curYear * 12 + +e.target.value; set({ fromYm: ym, toYm: ym }); }}>
                {MONTHS.map((m, i) => {
                  const ym = curYear * 12 + i;
                  return <option key={m} value={i} disabled={ym < minYm || ym > maxYm}>{m}</option>;
                })}
              </select>
            </label>
          </div>
        )}
        {periodMode === 'rango' && (
          <div className="row2">
            <label className="field">
              <span>Desde</span>
              <select value={filters.fromYm} onChange={(e) => set({ fromYm: +e.target.value, toYm: Math.max(+e.target.value, filters.toYm) })}>
                {allMonths.map((ym) => <option key={ym} value={ym}>{ymToLabel(ym, true)}</option>)}
              </select>
            </label>
            <label className="field">
              <span>Hasta</span>
              <select value={filters.toYm} onChange={(e) => set({ toYm: +e.target.value, fromYm: Math.min(+e.target.value, filters.fromYm) })}>
                {allMonths.map((ym) => <option key={ym} value={ym}>{ymToLabel(ym, true)}</option>)}
              </select>
            </label>
          </div>
        )}
        <p className="hint">Datos disponibles: {ymToLabel(minYm)} – {ymToLabel(maxYm)}. La resolución temporal mínima es mensual.</p>
      </section>

      <section className="fgroup">
        <div className="fgroup-head">
          <h3>Tipo de delito</h3>
          <button className="link" onClick={() => set({ cats: filters.cats.length === manifest.categories.length ? [] : manifest.categories.map((c) => c.id) })}>
            {filters.cats.length === manifest.categories.length ? 'Ninguno' : 'Todos'}
          </button>
        </div>
        {manifest.categories.map((c) => (
          <label key={c.id} className="check">
            <input type="checkbox" checked={filters.cats.includes(c.id)} onChange={() => set({ cats: toggle(filters.cats, c.id) })} />
            <span>{c.label}</span>
          </label>
        ))}
      </section>

      <section className="fgroup">
        <div className="fgroup-head">
          <h3>Horario</h3>
          <button className="link" onClick={() => set({ hours: filters.hours.length === manifest.hour_bands.length ? [] : manifest.hour_bands.map((h) => h.id) })}>
            {filters.hours.length === manifest.hour_bands.length ? 'Ninguno' : 'Todos'}
          </button>
        </div>
        {manifest.hour_bands.map((h) => (
          <label key={h.id} className="check">
            <input type="checkbox" checked={filters.hours.includes(h.id)} onChange={() => set({ hours: toggle(filters.hours, h.id) })} />
            <span>{h.label}</span>
          </label>
        ))}
        <p className="hint">Según la hora del hecho registrada en la carpeta.</p>
      </section>

      <section className="fgroup">
        <h3>Capas del mapa</h3>
        {([
          ['heat', 'Mapa de calor'],
          ['choropleth', 'Nivel de incidencia por colonia'],
          ['colonias', 'Límites de colonias'],
          ['alcaldias', 'Límites de alcaldías'],
          ['landmarks', 'Sitios turísticos'],
        ] as [keyof LayerToggles, string][]).map(([k, label]) => (
          <label key={k} className="check switch">
            <input type="checkbox" checked={layers[k]} onChange={() => onLayers({ ...layers, [k]: !layers[k] })} />
            <span>{label}</span>
          </label>
        ))}
      </section>

      <button className="btn-secondary full" onClick={onReset}>Restablecer filtros</button>
    </div>
  );
}

function norm(s: string) {
  return s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}
