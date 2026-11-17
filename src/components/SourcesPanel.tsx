import type { AppConfig, Manifest } from '../types';
import { fmtDate, fmtInt, ymToLabel, parseYm } from '../data/loader';
import { LEVELS } from '../data/risk';

const QUALITY_LABELS: Record<string, string> = {
  rows_read: 'Registros leídos',
  excluded_non_crime: 'Excluidos: hechos no delictivos',
  excluded_no_date: 'Excluidos: sin fecha del hecho válida',
  excluded_out_of_period: 'Excluidos: fuera del periodo procesado',
  excluded_no_coordinates: 'Excluidos: sin coordenadas válidas',
  excluded_outside_cdmx: 'Excluidos: coordenadas fuera de la CDMX',
  in_cdmx_without_colonia: 'En la CDMX pero fuera de un polígono de colonia',
  mapped: 'Registros mapeados',
};

export default function SourcesPanel({ manifest, config, onClose }: { manifest: Manifest; config: AppConfig; onClose: () => void }) {
  const q = manifest.quality;
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="src-title" onClick={(e) => e.stopPropagation()}>
        <header>
          <h2 id="src-title">Datos, fuentes y metodología</h2>
          <button className="icon-btn" aria-label="Cerrar" onClick={onClose}>×</button>
        </header>
        <div className="modal-body">
          <section>
            <h3>Cobertura</h3>
            <ul className="kv">
              <li><span>Periodo cubierto (fecha del hecho)</span><b>{ymToLabel(parseYm(manifest.coverage.from))} – {ymToLabel(parseYm(manifest.coverage.to))}</b></li>
              <li><span>Carpeta iniciada más reciente</span><b>{fmtDate(manifest.coverage.latest_fecha_inicio)}</b></li>
              <li><span>Datos procesados el</span><b>{fmtDate(manifest.generated_at)}</b></li>
              <li><span>Colonias / alcaldías</span><b>{fmtInt(manifest.colonias.count)} / {manifest.alcaldias.count}</b></li>
            </ul>
          </section>

          <section>
            <h3>Fuentes oficiales</h3>
            {manifest.sources.map((s) => (
              <article key={s.name} className="src">
                <h4><a href={s.url} target="_blank" rel="noreferrer">{s.name}</a></h4>
                <p>{s.publisher}</p>
                <ul>
                  {s.dataset_modified && <li>Última actualización del conjunto: {fmtDate(s.dataset_modified)}</li>}
                  {s.resources.map((r, i) => (
                    <li key={i}>
                      {r.url ? <a href={r.url} target="_blank" rel="noreferrer">{r.name ?? r.url}</a> : r.name}
                      {r.last_modified ? ` · actualizado ${fmtDate(r.last_modified)}` : ''}
                    </li>
                  ))}
                  <li>Obtenido: {fmtDate(s.retrieved_at)}{s.local ? ' (archivo local)' : ''}</li>
                </ul>
              </article>
            ))}
          </section>

          <section>
            <h3>Calidad y cobertura de los registros</h3>
            <ul className="kv">
              {Object.entries(QUALITY_LABELS).map(([k, label]) =>
                q[k] != null ? <li key={k}><span>{label}</span><b>{fmtInt(q[k])}</b></li> : null,
              )}
            </ul>
          </section>

          <section>
            <h3>Cómo se calcula el nivel de incidencia</h3>
            <ol className="method">
              <li>Para cada colonia se cuentan las carpetas del periodo, tipos y horarios elegidos (sin aplicar el filtro de alcaldía, así que los niveles son relativos a toda la CDMX).</li>
              <li>Indicadores: <b>total de carpetas</b>, <b>densidad</b> (carpetas por km²){manifest.colonias.has_population ? <> y <b>tasa por 100 mil habitantes</b> (población del Censo 2020 de INEGI por AGEB urbana, interpolada por superficie; sólo con ≥ {fmtInt(config.minPopulationForRate)} habitantes y ≥ 50 % de la colonia cubierta)</> : <> (no se cargaron datos de población, por lo que no se calculan tasas)</>}.</li>
              <li>Las colonias con menos de <b>{config.minRecordsForLevel}</b> carpetas en el periodo, o con menos de 0.01 km², se marcan como <b>Datos insuficientes</b>: no se clasifican como de baja incidencia sólo por tener pocos registros.</li>
              <li>Para las demás se calcula el rango percentil de cada indicador entre todas las colonias elegibles y se promedian. Niveles por puntaje: {LEVELS.map((l, i) => `${l.label} ${i === 0 ? '≥ 80' : l.min === 0 ? '< 20' : `${l.min * 100}–${LEVELS[i - 1].min * 100}`}`).join(' · ')}.</li>
              <li>El mapa de calor agrega las carpetas en celdas de ~{Math.round(manifest.cells.cell_size_deg * 111000)} m; la intensidad se escala al percentil 95 de la vista actual.</li>
            </ol>
          </section>

          <section>
            <h3>Clasificación de delitos</h3>
            <p className="small">Cada carpeta se asigna a una categoría según reglas sobre el texto del delito (gana la primera que coincide; el resto va a «{manifest.categories.find((c) => c.key === manifest.category_rules.default)?.label}»). Se excluyen: <code>{manifest.category_rules.exclude.join(' | ')}</code>.</p>
            <table className="rules">
              <tbody>
                {manifest.category_rules.rules.map((r, i) => (
                  <tr key={i}><td>{manifest.categories.find((c) => c.key === r.category)?.label}</td><td><code>{r.regex}</code></td></tr>
                ))}
              </tbody>
            </table>
            <p className="small">La lista completa de delitos y su categoría está en <code>{manifest.category_rules.audit_file}</code>, junto a los datos.</p>
          </section>

          <section>
            <h3>Limitaciones</h3>
            <ul className="limits">
              {manifest.limitations.map((l, i) => <li key={i}>{l}</li>)}
            </ul>
          </section>
        </div>
      </div>
    </div>
  );
}
