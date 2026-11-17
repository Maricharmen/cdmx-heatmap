import { useCallback, useEffect, useRef, useState } from 'react';
import type { AggResult, AppConfig, Filters, Manifest } from '../types';
import { loadConfig, loadGeoJSON, loadManifest, NoDataError, resolveBase, type ColoniasFC } from './loader';
import type { WorkerIn, WorkerOut } from './aggregate.worker';

export type Status = 'loading' | 'nodata' | 'error' | 'ready';

export interface CrimeData {
  status: Status;
  message: string;
  config: AppConfig | null;
  manifest: Manifest | null;
  colonias: ColoniasFC | null;
  alcaldias: GeoJSON.FeatureCollection | null;
  result: AggResult | null;
  busy: boolean;
  run: (f: Filters, compare: number[]) => void;
}

export function useCrimeData(): CrimeData {
  const [status, setStatus] = useState<Status>('loading');
  const [message, setMessage] = useState('Cargando configuración…');
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [manifest, setManifest] = useState<Manifest | null>(null);
  const [colonias, setColonias] = useState<ColoniasFC | null>(null);
  const [alcaldias, setAlcaldias] = useState<GeoJSON.FeatureCollection | null>(null);
  const [result, setResult] = useState<AggResult | null>(null);
  const [busy, setBusy] = useState(false);
  const worker = useRef<Worker | null>(null);
  const ready = useRef(false);
  const reqId = useRef(0);
  const pending = useRef<{ f: Filters; c: number[] } | null>(null);

  const send = useCallback((f: Filters, c: number[]) => {
    const id = ++reqId.current;
    setBusy(true);
    worker.current!.postMessage({ type: 'query', requestId: id, filters: f, compare: c } satisfies WorkerIn);
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const cfg = await loadConfig();
        const base = resolveBase(cfg.dataUrl);
        setConfig(cfg);
        setMessage('Leyendo manifest de datos…');
        const m = await loadManifest(base);
        setMessage('Cargando límites de colonias y alcaldías…');
        const [col, alc] = await Promise.all([
          loadGeoJSON<ColoniasFC>(base, m.colonias.file),
          loadGeoJSON(base, m.alcaldias.file),
        ]);
        if (cancelled) return;
        const w = new Worker(new URL('./aggregate.worker.ts', import.meta.url), { type: 'module' });
        worker.current = w;
        w.onmessage = (ev: MessageEvent<WorkerOut>) => {
          const msg = ev.data;
          if (msg.type === 'ready') {
            ready.current = true;
            setManifest(m);
            setColonias(col);
            setAlcaldias(alc);
            setStatus('ready');
            if (pending.current) send(pending.current.f, pending.current.c);
          } else if (msg.type === 'progress') setMessage(msg.message);
          else if (msg.type === 'result') {
            if (msg.result.requestId === reqId.current) {
              setResult(msg.result);
              setBusy(false);
            }
          } else if (msg.type === 'error') {
            setBusy(false);
            setStatus('error');
            setMessage(msg.message);
          }
        };
        setMessage('Cargando celdas del mapa de calor…');
        w.postMessage({
          type: 'init',
          baseUrl: base,
          manifest: m,
          coloniaAlcaldia: col.features.map((f) => f.properties.a),
        } satisfies WorkerIn);
      } catch (e) {
        if (cancelled) return;
        setStatus(e instanceof NoDataError ? 'nodata' : 'error');
        setMessage(e instanceof Error ? e.message : String(e));
      }
    })();
    return () => {
      cancelled = true;
      worker.current?.terminate();
    };
  }, [send]);

  const run = useCallback(
    (f: Filters, c: number[]) => {
      pending.current = { f, c };
      if (ready.current) send(f, c);
    },
    [send],
  );

  return { status, message, config, manifest, colonias, alcaldias, result, busy, run };
}
