import { useEffect, useMemo, useState } from 'react';
import { useCrimeData } from './data/useCrimeData';
import { computeRisk } from './data/risk';
import { fmtDate, parseYm, ymToLabel } from './data/loader';
import type { Filters, Manifest } from './types';
import MapView, { type LayerToggles } from './components/MapView';
import FiltersPanel, { type PeriodMode } from './components/FiltersPanel';
import StatsPanel from './components/StatsPanel';
import ColoniaDetail from './components/ColoniaDetail';
import Legend from './components/Legend';
import SourcesPanel from './components/SourcesPanel';

const DEFAULT_LAYERS: LayerToggles = { heat: true, choropleth: false, colonias: true, alcaldias: true, landmarks: true };

function defaultFilters(m: Manifest): Filters {
  const to = parseYm(m.coverage.to);
  const from = Math.max(parseYm(m.coverage.from), to - 11);
  return {
    fromYm: from,
    toYm: to,
    cats: m.categories.map((c) => c.id),
    hours: m.hour_bands.map((h) => h.id),
    alcaldia: null,
    colonia: null,
  };
}

export default function App() {
  const data = useCrimeData();
  const { manifest, colonias, alcaldias, result, config } = data;
  const [filters, setFilters] = useState<Filters | null>(null);
  const [periodMode, setPeriodMode] = useState<PeriodMode>('rango');
  const [layers, setLayers] = useState<LayerToggles>(DEFAULT_LAYERS);
  const [selected, setSelected] = useState<number | null>(null);
  const [compare, setCompare] = useState<number[]>([]);
  const [showSources, setShowSources] = useState(false);
  const [mobilePanel, setMobilePanel] = useState<'map' | 'filters' | 'stats'>('map');

  useEffect(() => {
    if (manifest && !filters) setFilters(defaultFilters(manifest));
  }, [manifest, filters]);

  useEffect(() => {
    if (!filters) return;
    const t = setTimeout(() => data.run(filters, compare), 120);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters, compare, data.run]);

  const colProps = useMemo(() => colonias?.features.map((f) => f.properties) ?? [], [colonias]);
  const risk = useMemo(
    () => (result && config ? computeRisk(colProps, result.byColoniaCity, config.minRecordsForLevel, config.minPopulationForRate) : []),
    [result, colProps, config],
  );

  if (data.status === 'nodata' || data.status === 'error') return <NoData status={data.status} message={data.message} />;
  if (data.status !== 'ready' || !manifest || !colonias || !alcaldias || !filters || !config) {
    return (
      <div className="splash">
        <div className="spinner" />
        <p>{data.message}</p>
      </div>
    );
  }

  const selColonia = selected != null ? colProps[selected] : null;
  const changeFilters = (f: Filters) => {
    setFilters(f);
    if (f.colonia != null && f.colonia !== filters.colonia) setSelected(f.colonia);
  };
  const periodLabel = `${ymToLabel(filters.fromYm, true)}${filters.toYm !== filters.fromYm ? ` – ${ymToLabel(filters.toYm, true)}` : ''}`;

  return (
    <div className={`app show-${mobilePanel}`}>
      <header className="topbar">
        <div className="brand">
          <span className="logo" aria-hidden>◉</span>
          <div>
            <h1>Incidencia delictiva · Ciudad de México</h1>
            <p>Carpetas de investigación de la FGJCDMX · {periodLabel}</p>
          </div>
        </div>
        <button className="btn-ghost" onClick={() => setShowSources(true)}>
          <span className="long">Datos y metodología</span>
          <span className="short">Fuentes</span>
        </button>
      </header>

      <aside className="side side-left" aria-label="Filtros">
        <div className="side-title">Filtros</div>
        <FiltersPanel
          manifest={manifest}
          colonias={colProps}
          filters={filters}
          periodMode={periodMode}
          layers={layers}
          onChange={changeFilters}
          onPeriodMode={setPeriodMode}
          onLayers={setLayers}
          onReset={() => { setFilters(defaultFilters(manifest)); setSelected(null); setPeriodMode('rango'); }}
        />
      </aside>

      <main className="map-wrap">
        <MapView
          colonias={colonias}
          alcaldias={alcaldias}
          result={result}
          risk={risk}
          selected={selected}
          focusAlcaldia={filters.alcaldia}
          focusColonia={filters.colonia}
          layers={layers}
          onSelect={setSelected}
        />
        {data.busy && <div className="busy-pill">Actualizando…</div>}
        <Legend layers={layers} />
        {selColonia && (
          <ColoniaDetail
            colonia={selColonia}
            risk={risk[selColonia.i]}
            manifest={manifest}
            inCompare={compare.includes(selColonia.i)}
            compareFull={compare.length >= 4}
            isFiltered={filters.colonia === selColonia.i}
            onClose={() => setSelected(null)}
            onCompare={() => setCompare((c) => (c.includes(selColonia.i) || c.length >= 4 ? c : [...c, selColonia.i]))}
            onFilter={() => { setFilters({ ...filters, colonia: selColonia.i, alcaldia: null }); setMobilePanel('stats'); }}
          />
        )}
        <div className="source-strip">
          Fuente: FGJCDMX, Portal de Datos Abiertos CDMX{manifest.colonias.has_population ? ', INEGI' : ''} · Periodo {ymToLabel(parseYm(manifest.coverage.from), true)} – {ymToLabel(parseYm(manifest.coverage.to), true)} · Procesado {fmtDate(manifest.generated_at)} ·{' '}
          <button className="link" onClick={() => setShowSources(true)}>Limitaciones</button>
        </div>
      </main>

      <aside className="side side-right" aria-label="Estadísticas">
        <div className="side-title">Estadísticas</div>
        <StatsPanel
          manifest={manifest}
          colonias={colProps}
          result={result}
          risk={risk}
          filters={filters}
          compare={compare}
          busy={data.busy}
          onSelect={(i) => { setSelected(i); setMobilePanel('map'); }}
          onRemoveCompare={(i) => setCompare((c) => c.filter((x) => x !== i))}
        />
      </aside>

      <nav className="mobile-nav" aria-label="Secciones">
        {(['filters', 'map', 'stats'] as const).map((k) => (
          <button key={k} className={mobilePanel === k ? 'on' : ''} onClick={() => setMobilePanel(k)}>
            {k === 'filters' ? 'Filtros' : k === 'map' ? 'Mapa' : 'Estadísticas'}
          </button>
        ))}
      </nav>

      {showSources && <SourcesPanel manifest={manifest} config={config} onClose={() => setShowSources(false)} />}
    </div>
  );
}

function NoData({ status, message }: { status: string; message: string }) {
  return (
    <div className="nodata">
      <div className="nodata-card">
        <h1>{status === 'nodata' ? 'Aún no hay datos cargados' : 'No se pudieron cargar los datos'}</h1>
        <p className="muted">{message}</p>
        <p>
          Esta aplicación solo muestra datos oficiales; no incluye datos de ejemplo ni estimaciones. Para generar los
          archivos a partir del Portal de Datos Abiertos de la Ciudad de México ejecuta:
        </p>
        <pre>{`cd pipeline
pip install -r requirements.txt
python build_data.py --download --out ../public/data`}</pre>
        <p className="muted small">
          Después recarga esta página. Si los datos están en otro servidor, indica su ruta en <code>config.json</code> (<code>dataUrl</code>).
        </p>
      </div>
    </div>
  );
}
