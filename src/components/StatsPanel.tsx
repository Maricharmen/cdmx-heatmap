import { useMemo, useState } from 'react';
import { CartesianGrid, Legend, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts';
import type { AggResult, ColoniaProps, ColoniaRisk, Filters, Manifest } from '../types';
import { fmtInt, fmtNum, ymToLabel } from '../data/loader';
import { levelInfo } from '../data/risk';

export const SERIES = ['#2a78d6', '#eb6834', '#1baf7a', '#eda100'];
const BAR = '#2a78d6';

interface Props {
  manifest: Manifest;
  colonias: ColoniaProps[];
  result: AggResult | null;
  risk: ColoniaRisk[];
  filters: Filters;
  compare: number[];
  busy: boolean;
  onSelect: (i: number) => void;
  onRemoveCompare: (i: number) => void;
}

function BarList({ items, onClick, suffix }: { items: { key: string | number; label: string; sub?: string; value: number; extra?: React.ReactNode }[]; onClick?: (k: string | number) => void; suffix?: string }) {
  const max = Math.max(1, ...items.map((i) => i.value));
  if (!items.length) return <p className="muted small">Sin registros con los filtros actuales.</p>;
  return (
    <ol className="barlist">
      {items.map((it, idx) => (
        <li key={it.key} className={onClick ? 'clickable' : ''} onClick={() => onClick?.(it.key)} title={`${it.label}: ${fmtInt(it.value)}${suffix ?? ''}`}>
          <div className="barlist-top">
            <span className="rank">{idx + 1}</span>
            <span className="barlist-label">
              {it.label}
              {it.sub && <small>{it.sub}</small>}
            </span>
            {it.extra}
            <span className="barlist-val">{fmtInt(it.value)}</span>
          </div>
          <div className="bar-track"><div className="bar-fill" style={{ width: `${(it.value / max) * 100}%`, background: BAR }} /></div>
        </li>
      ))}
    </ol>
  );
}

export default function StatsPanel({ manifest, colonias, result, risk, filters, compare, busy, onSelect, onRemoveCompare }: Props) {
  const [rankBy, setRankBy] = useState<'count' | 'density'>('count');

  const topColonias = useMemo(() => {
    if (!result) return [];
    const rows = colonias
      .filter((c) => result.byColonia[c.i] > 0)
      .map((c) => ({ c, n: result.byColonia[c.i], d: result.byColonia[c.i] / Math.max(c.km2, 1e-6) }));
    rows.sort((a, b) => (rankBy === 'count' ? b.n - a.n : b.d - a.d));
    return rows.slice(0, 10);
  }, [result, colonias, rankBy]);

  if (!result) return <div className="panel-body"><p className="muted">{busy ? 'Calculando…' : 'Sin resultados.'}</p></div>;

  const nMonths = result.months.length;
  const withData = colonias.reduce((s, c) => s + (result.byColonia[c.i] > 0 ? 1 : 0), 0);
  const series = result.months.map((ym, i) => ({ ym, label: ymToLabel(ym, true), value: result.monthly[i] }));
  const cmpSeries = result.months.map((ym, i) => {
    const row: Record<string, number | string> = { label: ymToLabel(ym, true) };
    result.compare.forEach((c) => (row[`c${c.colonia}`] = c.monthly[i]));
    return row;
  });
  const scope = filters.colonia != null ? colonias[filters.colonia].n : filters.alcaldia ?? 'Ciudad de México';

  return (
    <div className={`panel-body ${busy ? 'is-busy' : ''}`}>
      <p className="scope">
        <strong>{scope}</strong> · {ymToLabel(filters.fromYm)}{filters.toYm !== filters.fromYm ? ` – ${ymToLabel(filters.toYm)}` : ''}
      </p>

      <div className="kpis">
        <div className="kpi"><span>Carpetas registradas</span><strong>{fmtInt(result.total)}</strong></div>
        <div className="kpi"><span>Promedio mensual</span><strong>{fmtInt(result.total / Math.max(nMonths, 1))}</strong></div>
        <div className="kpi"><span>Colonias con registros</span><strong>{fmtInt(withData)}</strong></div>
        <div className="kpi"><span>Sin colonia asignada</span><strong>{result.total ? fmtNum((100 * result.noColonia) / result.total) : '0'}%</strong></div>
      </div>
      {filters.cats.length === 0 || filters.hours.length === 0 ? (
        <p className="warn">Selecciona al menos un tipo de delito y un horario.</p>
      ) : null}

      <section className="card">
        <div className="card-head">
          <h3>Colonias con mayor incidencia</h3>
          <div className="seg small">
            <button className={rankBy === 'count' ? 'on' : ''} onClick={() => setRankBy('count')}>Total</button>
            <button className={rankBy === 'density' ? 'on' : ''} onClick={() => setRankBy('density')}>Por km²</button>
          </div>
        </div>
        <BarList
          items={topColonias.map(({ c, n, d }) => {
            const lv = levelInfo(risk[c.i]?.level ?? 'insuficiente');
            return {
              key: c.i,
              label: c.n,
              sub: rankBy === 'density' ? `${c.a} · ${fmtInt(n)} carpetas` : c.a,
              value: rankBy === 'count' ? n : d,
              extra: <span className="lvl-dot" style={{ background: lv.color }} title={`Nivel: ${lv.label}`} />,
            };
          })}
          suffix={rankBy === 'density' ? ' por km²' : ' carpetas'}
          onClick={(k) => onSelect(k as number)}
        />
        <p className="hint">Haz clic en una colonia para ver su detalle. El punto indica su nivel de incidencia.</p>
      </section>

      {filters.colonia == null && (
        <section className="card">
          <h3>Alcaldías con mayor concentración</h3>
          <BarList
            items={Object.entries(result.byAlcaldia)
              .filter(([, v]) => v > 0)
              .sort((a, b) => b[1] - a[1])
              .map(([a, v]) => ({ key: a, label: a, value: v }))}
            suffix=" carpetas"
          />
        </section>
      )}

      <section className="card">
        <h3>Distribución por tipo de delito</h3>
        <BarList
          items={manifest.categories
            .filter((c) => filters.cats.includes(c.id))
            .map((c) => ({ key: c.id, label: c.label, value: result.byCat[c.id], sub: result.total ? `${fmtNum((100 * result.byCat[c.id]) / result.total)}%` : undefined }))
            .sort((a, b) => b.value - a.value)}
          suffix=" carpetas"
        />
      </section>

      <section className="card">
        <h3>Evolución mensual</h3>
        {nMonths > 1 ? (
          <div className="chart">
            <ResponsiveContainer width="100%" height={180}>
              <LineChart data={series} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                <CartesianGrid stroke="#e7e6e1" vertical={false} />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6b7280' }} tickLine={false} axisLine={{ stroke: '#d4d4d0' }} minTickGap={24} />
                <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} tickLine={false} axisLine={false} tickFormatter={(v) => fmtInt(v)} width={52} />
                <Tooltip formatter={(v: number) => [fmtInt(v), 'Carpetas']} labelStyle={{ fontWeight: 600 }} />
                <Line type="monotone" dataKey="value" stroke={BAR} strokeWidth={2} dot={false} activeDot={{ r: 4 }} isAnimationActive={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        ) : (
          <p className="muted small">Selecciona un rango de varios meses para ver la tendencia.</p>
        )}
        <p className="hint">Los meses más recientes pueden estar incompletos por denuncias tardías.</p>
      </section>

      <section className="card">
        <h3>Por horario del hecho</h3>
        <BarList
          items={manifest.hour_bands.filter((h) => filters.hours.includes(h.id)).map((h) => ({ key: h.id, label: h.label, value: result.byHour[h.id] }))}
          suffix=" carpetas"
        />
      </section>

      <section className="card">
        <h3>Comparación entre colonias</h3>
        {compare.length === 0 ? (
          <p className="muted small">Selecciona una colonia en el mapa y pulsa «Comparar» (hasta 4). La comparación usa el periodo, tipo y horario elegidos.</p>
        ) : (
          <>
            <ul className="cmp-list">
              {compare.map((ci, k) => {
                const c = colonias[ci];
                const r = risk[ci];
                const lv = levelInfo(r?.level ?? 'insuficiente');
                return (
                  <li key={ci}>
                    <i className="swatch" style={{ background: SERIES[k] }} />
                    <span className="cmp-n">{k + 1}</span>
                    <button className="link" onClick={() => onSelect(ci)}>{c.n}</button>
                    <small>{c.a}</small>
                    <span className="lvl-chip" style={{ borderColor: lv.color }}><i style={{ background: lv.color }} />{lv.label}</span>
                    <button className="icon-btn" aria-label={`Quitar ${c.n}`} onClick={() => onRemoveCompare(ci)}>×</button>
                  </li>
                );
              })}
            </ul>
            {nMonths > 1 && (
              <div className="chart">
                <ResponsiveContainer width="100%" height={200}>
                  <LineChart data={cmpSeries} margin={{ top: 8, right: 8, bottom: 0, left: -12 }}>
                    <CartesianGrid stroke="#e7e6e1" vertical={false} />
                    <XAxis dataKey="label" tick={{ fontSize: 11, fill: '#6b7280' }} tickLine={false} axisLine={{ stroke: '#d4d4d0' }} minTickGap={24} />
                    <YAxis tick={{ fontSize: 11, fill: '#6b7280' }} tickLine={false} axisLine={false} width={44} allowDecimals={false} />
                    <Tooltip />
                    <Legend wrapperStyle={{ fontSize: 12 }} />
                    {compare.map((ci, k) => (
                      <Line key={ci} type="monotone" dataKey={`c${ci}`} name={colonias[ci].n} stroke={SERIES[k]} strokeWidth={2} dot={false} isAnimationActive={false} />
                    ))}
                  </LineChart>
                </ResponsiveContainer>
              </div>
            )}
            <div className="table-wrap">
              <table className="cmp-table">
                <thead>
                  <tr>
                    <th>Indicador</th>
                    {compare.map((ci, k) => <th key={ci} title={colonias[ci].n}><i className="swatch" style={{ background: SERIES[k] }} />{k + 1}</th>)}
                  </tr>
                </thead>
                <tbody>
                  <tr><td>Total</td>{compare.map((ci) => <td key={ci}>{fmtInt(risk[ci]?.count ?? 0)}</td>)}</tr>
                  <tr><td>Por km²</td>{compare.map((ci) => <td key={ci}>{fmtNum(risk[ci]?.density ?? 0)}</td>)}</tr>
                  {manifest.colonias.has_population && (
                    <tr><td>Por 100 mil hab.</td>{compare.map((ci) => <td key={ci}>{risk[ci]?.rate != null ? fmtNum(risk[ci].rate as number) : 'n.d.'}</td>)}</tr>
                  )}
                  {manifest.categories.filter((c) => filters.cats.includes(c.id)).map((cat) => (
                    <tr key={cat.id}>
                      <td>{cat.label}</td>
                      {compare.map((ci) => {
                        const row = result.compare.find((x) => x.colonia === ci);
                        return <td key={ci}>{fmtInt(row?.byCat[cat.id] ?? 0)}</td>;
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        )}
      </section>
    </div>
  );
}
