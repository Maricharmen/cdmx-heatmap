export interface AppConfig {
  dataUrl: string;
  minRecordsForLevel: number;
  minPopulationForRate: number;
}

export interface SourceResource {
  name?: string;
  url?: string;
  last_modified?: string;
}

export interface Source {
  name: string;
  publisher: string;
  url: string;
  dataset_modified?: string;
  resources: SourceResource[];
  retrieved_at: string;
  local?: boolean;
}

export interface YearEntry {
  year: number;
  file: string;
  rows: number;
  records: number;
  months: number[];
  offsets: Record<'cell' | 'count' | 'colonia' | 'cat' | 'month' | 'hour', number>;
}

export interface Manifest {
  schema: number;
  generated_at: string;
  sources: Source[];
  coverage: { from: string; to: string; date_field: string; latest_fecha_inicio: string | null };
  categories: { id: number; key: string; label: string }[];
  category_rules: {
    exclude: string[];
    rules: { category: string; regex: string }[];
    default: string;
    audit_file: string;
  };
  hour_bands: { id: number; key: string; label: string }[];
  years: YearEntry[];
  cells: { file: string; count: number; cell_size_deg: number };
  colonias: { file: string; count: number; has_population: boolean };
  alcaldias: { file: string; count: number };
  no_colonia_index: number;
  quality: Record<string, number>;
  limitations: string[];
}

export interface ColoniaProps {
  i: number;
  n: string;
  a: string;
  km2: number;
  pob?: number | null;
  pc?: number | null;
}

export interface ColoniaFeature {
  type: 'Feature';
  properties: ColoniaProps;
  geometry: GeoJSON.Geometry;
}

export interface Filters {
  /** índice de mes: año*12 + (mes-1) */
  fromYm: number;
  toYm: number;
  cats: number[];
  hours: number[];
  alcaldia: string | null;
  colonia: number | null;
}

export interface AggResult {
  requestId: number;
  total: number;
  /** tripletas lat, lon, conteo */
  heat: Float32Array;
  heatP95: number;
  /** conteos por colonia con todos los filtros */
  byColonia: Uint32Array;
  /** conteos por colonia sólo con filtros de periodo/tipo/horario (base para niveles, relativa a toda la CDMX) */
  byColoniaCity: Uint32Array;
  byAlcaldia: Record<string, number>;
  byCat: number[];
  byHour: number[];
  months: number[];
  monthly: number[];
  noColonia: number;
  compare: { colonia: number; monthly: number[]; byCat: number[] }[];
}

export type Level = 'muy_alto' | 'alto' | 'medio' | 'bajo' | 'muy_bajo' | 'insuficiente';

export interface ColoniaRisk {
  level: Level;
  score: number | null;
  count: number;
  density: number;
  rate: number | null;
  pctCount: number | null;
  pctDensity: number | null;
  pctRate: number | null;
  reason?: string;
}
