import { useEffect, useRef } from 'react';
import L from '../lib/heat';
import type { AggResult, ColoniaRisk, ColoniaProps } from '../types';
import type { ColoniasFC } from '../data/loader';
import { fmtInt } from '../data/loader';
import { levelInfo } from '../data/risk';
import { LANDMARKS } from '../data/landmarks';

export interface LayerToggles {
  heat: boolean;
  choropleth: boolean;
  colonias: boolean;
  alcaldias: boolean;
  landmarks: boolean;
}

interface Props {
  colonias: ColoniasFC;
  alcaldias: GeoJSON.FeatureCollection;
  result: AggResult | null;
  risk: ColoniaRisk[];
  selected: number | null;
  focusAlcaldia: string | null;
  focusColonia: number | null;
  layers: LayerToggles;
  onSelect: (idx: number | null) => void;
}

/** Escala de color del mapa de calor: verde → amarillo → naranja → rojo intenso. */
export const HEAT_GRADIENT: Record<number, string> = {
  0.15: '#2e8b57',
  0.4: '#f4c20d',
  0.65: '#f26a1b',
  0.9: '#d7191c',
  1.0: '#8b0000',
};
const HEAT_RADIUS = 14;
const HEAT_BLUR = 16;
const CDMX_CENTER: L.LatLngExpression = [19.36, -99.13];
const CDMX_BOUNDS = L.latLngBounds([18.95, -99.55], [19.75, -98.75]);

function esc(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
}

export default function MapView(props: Props) {
  const el = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  const heat = useRef<L.HeatLayer | null>(null);
  const colLayer = useRef<L.GeoJSON | null>(null);
  const alcLayer = useRef<L.GeoJSON | null>(null);
  const lmLayer = useRef<L.LayerGroup | null>(null);
  const latest = useRef(props);
  latest.current = props;

  // --- inicialización -------------------------------------------------------
  useEffect(() => {
    const m = L.map(el.current!, {
      center: CDMX_CENTER,
      zoom: 11,
      minZoom: 9,
      maxZoom: 18,
      maxBounds: CDMX_BOUNDS.pad(0.3),
      preferCanvas: true,
      zoomControl: false,
    });
    L.control.zoom({ position: 'topright' }).addTo(m);
    L.control.scale({ imperial: false, position: 'bottomright' }).addTo(m);
    // Mapa base sin API key: Esri World Light Gray Canvas (teselas nativas hasta z16).
    L.tileLayer(
      'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}',
      {
        attribution:
          'Mapa base &copy; Esri, HERE, Garmin, &copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> · Delitos: FGJCDMX / Datos Abiertos CDMX',
        maxNativeZoom: 16,
        maxZoom: 18,
      },
    ).addTo(m);

    const renderer = L.canvas({ padding: 0.5, tolerance: 2 });
    const tooltip = (layer: L.Layer) => {
      const p = (layer as L.Polygon).feature!.properties as ColoniaProps;
      const { risk, result } = latest.current;
      const r = risk[p.i];
      const lv = r ? levelInfo(r.level) : null;
      const n = result ? result.byColoniaCity[p.i] ?? 0 : null;
      return `<div class="tip"><strong>${esc(p.n)}</strong><span>${esc(p.a)}</span>
        <div class="tip-row"><b>${n == null ? '—' : fmtInt(n)}</b> carpetas</div>
        ${lv ? `<div class="tip-level"><i style="background:${lv.color}"></i>${lv.label}</div>` : ''}</div>`;
    };

    const col = L.geoJSON(undefined, {
      // @ts-expect-error renderer es válido para vectores en GeoJSON
      renderer,
      style: () => ({}),
      onEachFeature: (_f, layer) => {
        layer.bindTooltip(tooltip, { sticky: true, direction: 'top', className: 'col-tip', opacity: 1 });
        layer.on('click', (e) => {
          L.DomEvent.stopPropagation(e);
          latest.current.onSelect(((layer as L.Polygon).feature!.properties as ColoniaProps).i);
        });
        layer.on('mouseover', () => (layer as L.Path).setStyle({ weight: 2.2, color: '#1f2937', opacity: 0.9 }));
        layer.on('mouseout', () => col.resetStyle(layer));
      },
    });
    const alc = L.geoJSON(undefined, {
      // @ts-expect-error renderer es válido para vectores en GeoJSON
      renderer,
      interactive: false,
      style: { color: '#1f2937', weight: 1.6, opacity: 0.7, fill: false },
    });
    const h = L.heatLayer([], { radius: HEAT_RADIUS, blur: HEAT_BLUR, maxZoom: 0, max: 1, minOpacity: 0.05, gradient: HEAT_GRADIENT });

    // Sitios turísticos: iconos de referencia; algunos solo aparecen al acercarse.
    const lm = L.layerGroup();
    const lmMarkers = LANDMARKS.map((s) => {
      const mk = L.marker([s.lat, s.lng], {
        icon: L.divIcon({ className: 'lm-icon', html: `<span>${s.icon}</span>`, iconSize: [28, 28], iconAnchor: [14, 14] }),
        title: s.name,
        keyboard: true,
        riseOnHover: true,
      });
      mk.bindTooltip(`<div class="tip"><strong>${esc(s.name)}</strong><span>${esc(s.kind)}</span></div>`, {
        direction: 'top',
        offset: [0, -14],
        className: 'col-tip',
        opacity: 1,
      });
      return { s, mk };
    });
    const updateLandmarks = () => {
      const z = m.getZoom();
      for (const { s, mk } of lmMarkers) {
        const show = z >= (s.minZoom ?? 0);
        if (show && !lm.hasLayer(mk)) lm.addLayer(mk);
        else if (!show && lm.hasLayer(mk)) lm.removeLayer(mk);
      }
    };
    updateLandmarks();

    m.on('click', () => latest.current.onSelect(null));
    m.on('zoomend', () => {
      updateHeatMax();
      updateLandmarks();
    });

    map.current = m;
    heat.current = h;
    colLayer.current = col;
    alcLayer.current = alc;
    lmLayer.current = lm;
    return () => {
      m.remove();
      map.current = null;
    };
  }, []);

  /**
   * leaflet.heat suma los puntos que caen en la misma celda de pantalla. Para
   * que la escala sea comparable en cualquier nivel de zoom se fija `max` como
   * el percentil 95 de esas sumas en el zoom actual.
   */
  function updateHeatMax() {
    const m = map.current;
    const h = heat.current;
    const res = latest.current.result;
    if (!m || !h || !res) return;
    const z = m.getZoom();
    const g = (HEAT_RADIUS + HEAT_BLUR) / 2;
    const bins = new Map<string, number>();
    const pts = res.heat;
    for (let i = 0; i < pts.length; i += 3) {
      const p = m.project([pts[i], pts[i + 1]], z);
      const k = `${Math.floor(p.x / g)}:${Math.floor(p.y / g)}`;
      bins.set(k, (bins.get(k) ?? 0) + pts[i + 2]);
    }
    const v = Array.from(bins.values()).sort((a, b) => a - b);
    const p95 = v.length ? v[Math.floor(0.95 * (v.length - 1))] : 1;
    h.setOptions({ max: Math.max(1, p95) });
  }

  // --- datos geográficos ----------------------------------------------------
  useEffect(() => {
    const c = colLayer.current!;
    c.clearLayers();
    c.addData(props.colonias as unknown as GeoJSON.FeatureCollection);
    const a = alcLayer.current!;
    a.clearLayers();
    a.addData(props.alcaldias);
  }, [props.colonias, props.alcaldias]);

  // --- capa de calor --------------------------------------------------------
  useEffect(() => {
    const h = heat.current!;
    const pts = props.result?.heat;
    const arr: [number, number, number][] = [];
    if (pts) for (let i = 0; i < pts.length; i += 3) arr.push([pts[i], pts[i + 1], pts[i + 2]]);
    h.setLatLngs(arr);
    updateHeatMax();
  }, [props.result]);

  // --- visibilidad de capas -------------------------------------------------
  useEffect(() => {
    const m = map.current!;
    const toggle = (layer: L.Layer, on: boolean) => (on ? !m.hasLayer(layer) && layer.addTo(m) : m.removeLayer(layer));
    toggle(colLayer.current!, props.layers.colonias || props.layers.choropleth);
    toggle(alcLayer.current!, props.layers.alcaldias);
    toggle(heat.current!, props.layers.heat);
    toggle(lmLayer.current!, props.layers.landmarks);
    if (props.layers.heat) updateHeatMax();
    // Con el coroplético activo, el calor se vuelve semitransparente para dejar ver los niveles.
    const canvas = (heat.current as unknown as { _canvas?: HTMLCanvasElement })._canvas;
    if (canvas) canvas.style.opacity = props.layers.choropleth ? '0.55' : '1';
  }, [props.layers]);

  // --- estilos de colonias --------------------------------------------------
  useEffect(() => {
    const { risk, selected, layers, focusAlcaldia } = props;
    colLayer.current!.options.style = (f) => {
      const p = f!.properties as ColoniaProps;
      const sel = p.i === selected;
      const dim = focusAlcaldia != null && p.a !== focusAlcaldia;
      const r = risk[p.i];
      return {
        color: sel ? '#111827' : '#475569',
        weight: sel ? 3 : 0.5,
        opacity: sel ? 1 : layers.colonias ? (dim ? 0.15 : 0.45) : 0,
        fill: true,
        fillColor: r ? levelInfo(r.level).color : '#9aa1ab',
        fillOpacity: layers.choropleth ? (dim ? 0.08 : 0.5) : 0,
      };
    };
    colLayer.current!.setStyle(colLayer.current!.options.style as L.StyleFunction);
  }, [props.risk, props.selected, props.layers, props.focusAlcaldia]);

  // --- encuadre -------------------------------------------------------------
  const firstFocus = useRef(true);
  useEffect(() => {
    if (firstFocus.current) {
      firstFocus.current = false;
      return;
    }
    const m = map.current!;
    const c = colLayer.current!;
    let b: L.LatLngBounds | null = null;
    c.eachLayer((l) => {
      const p = (l as L.Polygon).feature!.properties as ColoniaProps;
      const hit = props.focusColonia != null ? p.i === props.focusColonia : props.focusAlcaldia != null && p.a === props.focusAlcaldia;
      if (hit) b = b ? b.extend((l as L.Polygon).getBounds()) : L.latLngBounds((l as L.Polygon).getBounds().getSouthWest(), (l as L.Polygon).getBounds().getNorthEast());
    });
    if (b) m.flyToBounds(b, { padding: [40, 40], maxZoom: 16, duration: 0.6 });
    else if (props.focusAlcaldia == null && props.focusColonia == null) m.flyTo(CDMX_CENTER, 11, { duration: 0.6 });
  }, [props.focusAlcaldia, props.focusColonia]);

  return <div ref={el} className="map" role="application" aria-label="Mapa de incidencia delictiva de la Ciudad de México" />;
}
