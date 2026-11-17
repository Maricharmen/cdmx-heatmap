// leaflet.heat espera un `L` global: se expone antes de importarlo.
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

(window as unknown as { L: typeof L }).L = L;
export default L;
