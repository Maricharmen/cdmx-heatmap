import type { ColoniaProps, ColoniaRisk, Manifest } from '../types';
import { fmtInt, fmtNum } from '../data/loader';
import { levelInfo } from '../data/risk';

interface Props {
  colonia: ColoniaProps;
  risk: ColoniaRisk | undefined;
  manifest: Manifest;
  inCompare: boolean;
  compareFull: boolean;
  isFiltered: boolean;
  onClose: () => void;
  onCompare: () => void;
  onFilter: () => void;
}

const pct = (p: number | null) => (p == null ? 'n.d.' : `${Math.round(p * 100)}`);

export default function ColoniaDetail({ colonia, risk, manifest, inCompare, compareFull, isFiltered, onClose, onCompare, onFilter }: Props) {
  const lv = levelInfo(risk?.level ?? 'insuficiente');
  return (
    <aside className="detail" aria-live="polite">
      <header>
        <div>
          <h2>{colonia.n}</h2>
          <p>{colonia.a}</p>
        </div>
        <button className="icon-btn" aria-label="Cerrar detalle" onClick={onClose}>×</button>
      </header>
      <div className="detail-level" style={{ borderColor: lv.color }}>
        <i style={{ background: lv.color }} />
        <div>
          <small>Nivel de incidencia</small>
          <strong>{lv.label}</strong>
        </div>
        {risk?.score != null && <span className="score">puntaje {fmtNum(risk.score * 100, 0)}/100</span>}
      </div>
      {risk?.reason && <p className="note">{risk.reason}</p>}
      <dl className="detail-grid">
        <div><dt>Carpetas en el periodo</dt><dd>{fmtInt(risk?.count ?? 0)}</dd></div>
        <div><dt>Densidad</dt><dd>{fmtNum(risk?.density ?? 0)} <small>/km²</small></dd></div>
        <div><dt>Superficie</dt><dd>{fmtNum(colonia.km2, 2)} <small>km²</small></dd></div>
        {manifest.colonias.has_population && (
          <div>
            <dt>Tasa</dt>
            <dd>{risk?.rate != null ? <>{fmtNum(risk.rate)} <small>/100 mil hab.</small></> : <small>sin población confiable</small>}</dd>
          </div>
        )}
      </dl>
      {risk?.score != null && (
        <p className="pcts">
          Percentil en la CDMX: total {pct(risk.pctCount)} · densidad {pct(risk.pctDensity)}
          {manifest.colonias.has_population ? ` · tasa ${pct(risk.pctRate)}` : ''}
        </p>
      )}
      <div className="detail-actions">
        <button className="btn-secondary" onClick={onCompare} disabled={inCompare || compareFull}>
          {inCompare ? 'En comparación' : compareFull ? 'Comparación llena (4)' : 'Comparar'}
        </button>
        <button className="btn-primary" onClick={onFilter} disabled={isFiltered}>
          {isFiltered ? 'Filtrando esta colonia' : 'Ver estadísticas'}
        </button>
      </div>
    </aside>
  );
}
