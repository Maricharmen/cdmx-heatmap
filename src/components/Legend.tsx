import { LEVELS, INSUFFICIENT } from '../data/risk';
import type { LayerToggles } from './MapView';

export default function Legend({ layers }: { layers: LayerToggles }) {
  return (
    <div className="legend" aria-label="Leyenda">
      {layers.heat && (
        <div>
          <h4>Concentración de delitos</h4>
          <div className="heat-bar" />
          <div className="heat-labels">
            <span>Baja</span><span>Media</span><span>Alta</span><span>Muy alta</span>
          </div>
          <p>Relativa a la vista y filtros actuales</p>
        </div>
      )}
      {layers.choropleth && (
        <div>
          <h4>Nivel por colonia</h4>
          <ul>
            {[...LEVELS, INSUFFICIENT].map((l) => (
              <li key={l.key}><i style={{ background: l.color }} />{l.label}</li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
