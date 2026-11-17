#!/usr/bin/env python3
"""
Pipeline de datos del Mapa de Calor de Incidencia Delictiva CDMX.

Descarga (o lee de disco) las fuentes oficiales, las limpia, clasifica cada
carpeta de investigación en una de 8 categorías, la asigna a una colonia
mediante unión espacial y escribe archivos compactos que la aplicación web
carga en tiempo de ejecución (sin necesidad de recompilarla).

Fuentes:
  * FGJCDMX – "Carpetas de investigación FGJ de la Ciudad de México"
    (Portal de Datos Abiertos CDMX, registros georreferenciados).
  * Portal de Datos Abiertos CDMX – "Colonias de la Ciudad de México"
    y "Límite de las alcaldías".
  * INEGI (opcional) – Censo de Población y Vivienda 2020: resultados por AGEB
    urbana + Marco Geoestadístico (polígonos AGEB) para tasas por población.

Uso típico (descarga automática vía la API CKAN del portal):
    python build_data.py --download --out ../public/data

Uso con archivos locales:
    python build_data.py \
        --carpetas carpetas_2016_2018.csv carpetas_2019_2024.csv \
        --colonias colonias.geojson --alcaldias alcaldias.geojson \
        --ageb-shp 09a.shp --ageb-csv RESAGEBURB_09CSV20.csv \
        --out ../public/data

No genera ni imputa datos: todo registro sin fecha válida, sin coordenadas o
fuera de la CDMX se excluye del mapa y se contabiliza en el reporte de calidad
(manifest.json -> quality).
"""
from __future__ import annotations

import argparse
import datetime as dt
import json
import math
import re
import sys
import unicodedata
from pathlib import Path

import numpy as np
import pandas as pd

try:
    import geopandas as gpd
    from shapely.geometry import mapping
except ImportError:  # pragma: no cover
    sys.exit("Falta geopandas. Instala dependencias: pip install -r requirements.txt")

CKAN_BASE = "https://datos.cdmx.gob.mx"
DATASETS = {
    "carpetas": ["carpetas-de-investigacion-fgj-de-la-ciudad-de-mexico"],
    "colonias": ["coloniascdmx", "colonias-de-la-ciudad-de-mexico"],
    "alcaldias": ["alcaldias", "limite-de-las-alcaldias"],
}
SEARCH_QUERIES = {
    "carpetas": "carpetas de investigación FGJ",
    "colonias": "colonias de la ciudad de méxico",
    "alcaldias": "límite de las alcaldías",
}

# Proyección métrica para áreas (UTM zona 14N, cubre la CDMX).
METRIC_CRS = "EPSG:32614"
# Caja envolvente amplia de la CDMX para descartar coordenadas erróneas.
BBOX = dict(lat_min=19.0, lat_max=19.65, lon_min=-99.40, lon_max=-98.90)

# ---------------------------------------------------------------------------
# Categorías. El orden de las reglas importa: gana la primera que coincide.
# Las reglas se aplican sobre el texto de `delito` normalizado (mayúsculas,
# sin acentos). Se exporta `delitos_clasificacion.csv` para auditarlas.
# ---------------------------------------------------------------------------
CATEGORIES = [
    ("robo_transeunte", "Robo a transeúnte"),
    ("robo_vehiculo", "Robo de vehículo"),
    ("robo_casa", "Robo a casa habitación"),
    ("robo_negocio", "Robo a negocio"),
    ("homicidio", "Homicidio"),
    ("lesiones", "Lesiones"),
    ("sexuales", "Delitos sexuales"),
    ("otros", "Otros delitos patrimoniales y personales"),
]
CAT_INDEX = {k: i for i, (k, _) in enumerate(CATEGORIES)}

EXCLUDE_RULES = [
    # No son delitos: se excluyen y se reportan.
    r"HECHO NO DELICTIVO",
    r"^SUICIDIO",
    r"^PERDIDA DE LA VIDA",
]
CATEGORY_RULES = [
    ("otros", r"^TENTATIVA DE (HOMICIDIO|FEMINICIDIO)"),
    ("robo_transeunte", r"ROBO A TRANSEUNTE"),
    ("robo_vehiculo", r"ROBO DE (VEHICULO|MOTOCICLETA)"),
    ("robo_casa", r"ROBO A CASA HABITACION"),
    ("robo_negocio", r"ROBO A NEGOCIO"),
    ("homicidio", r"^(HOMICIDIO|FEMINICIDIO)(?!.*CULPOS)"),
    ("lesiones", r"^LESIONES(?!.*CULPOS)"),
    ("sexuales", r"SEXUAL|ESTUPRO|VIOLACION(?! DE )"),
]
_EXCLUDE_RE = re.compile("|".join(EXCLUDE_RULES))
_CAT_RES = [(CAT_INDEX[k], re.compile(p)) for k, p in CATEGORY_RULES]

HOUR_BANDS = [
    ("madrugada", "Madrugada (00:00–05:59)"),
    ("manana", "Mañana (06:00–11:59)"),
    ("tarde", "Tarde (12:00–17:59)"),
    ("noche", "Noche (18:00–23:59)"),
    ("sin_hora", "Sin hora registrada"),
]

NO_COLONIA = 0xFFFF


def norm_text(s: str) -> str:
    s = unicodedata.normalize("NFKD", str(s))
    s = "".join(c for c in s if not unicodedata.combining(c))
    return re.sub(r"\s+", " ", s.upper()).strip()


def classify(delito_norm: str, categoria_norm: str) -> int:
    """Devuelve índice de categoría, o -1 si el registro no es un delito."""
    if _EXCLUDE_RE.search(delito_norm) or _EXCLUDE_RE.search(categoria_norm):
        return -1
    for idx, rx in _CAT_RES:
        if rx.search(delito_norm):
            return idx
    return CAT_INDEX["otros"]


# ---------------------------------------------------------------------------
# Descarga vía CKAN
# ---------------------------------------------------------------------------
def ckan_get(action: str, **params):
    import requests

    r = requests.get(f"{CKAN_BASE}/api/3/action/{action}", params=params, timeout=60)
    r.raise_for_status()
    data = r.json()
    if not data.get("success"):
        raise RuntimeError(f"CKAN {action} falló: {data}")
    return data["result"]


def find_package(kind: str) -> dict:
    for pid in DATASETS[kind]:
        try:
            return ckan_get("package_show", id=pid)
        except Exception:
            continue
    res = ckan_get("package_search", q=SEARCH_QUERIES[kind], rows=5)
    if not res["results"]:
        raise RuntimeError(f"No se encontró el conjunto de datos '{kind}' en {CKAN_BASE}")
    return res["results"][0]


def download(url: str, dest: Path) -> Path:
    import requests

    if dest.exists() and dest.stat().st_size > 0:
        print(f"  · en caché: {dest.name}")
        return dest
    print(f"  · descargando {url}")
    with requests.get(url, stream=True, timeout=600) as r:
        r.raise_for_status()
        tmp = dest.with_suffix(dest.suffix + ".part")
        with open(tmp, "wb") as fh:
            for chunk in r.iter_content(1 << 20):
                fh.write(chunk)
        tmp.rename(dest)
    return dest


def source_entry(pkg: dict, resources: list[dict], publisher: str) -> dict:
    return {
        "name": pkg.get("title"),
        "publisher": publisher,
        "url": f"{CKAN_BASE}/dataset/{pkg.get('name')}",
        "dataset_modified": pkg.get("metadata_modified"),
        "resources": [
            {"name": r.get("name"), "url": r.get("url"),
             "last_modified": r.get("last_modified") or r.get("created")}
            for r in resources
        ],
        "retrieved_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
    }


def auto_download(cache: Path) -> tuple[list[Path], Path, Path, list[dict]]:
    cache.mkdir(parents=True, exist_ok=True)
    sources = []

    print("Buscando carpetas de investigación FGJCDMX…")
    pkg = find_package("carpetas")
    res = [r for r in pkg["resources"] if (r.get("format") or "").upper() == "CSV"]
    if not res:
        raise RuntimeError("El conjunto de carpetas no tiene recursos CSV")
    carpetas = [download(r["url"], cache / Path(r["url"].split("?")[0]).name) for r in res]
    sources.append(source_entry(pkg, res, "Fiscalía General de Justicia de la Ciudad de México (FGJCDMX)"))

    geo = {}
    for kind in ("colonias", "alcaldias"):
        print(f"Buscando {kind}…")
        pkg = find_package(kind)
        pref = ["GEOJSON", "JSON", "SHP", "ZIP", "KML"]
        rs = sorted(
            [r for r in pkg["resources"] if (r.get("format") or "").upper() in pref],
            key=lambda r: pref.index((r.get("format") or "").upper()),
        )
        if not rs:
            raise RuntimeError(f"El conjunto '{kind}' no tiene recursos geográficos")
        r = rs[0]
        geo[kind] = download(r["url"], cache / Path(r["url"].split("?")[0]).name)
        sources.append(source_entry(pkg, [r], "Gobierno de la Ciudad de México – Portal de Datos Abiertos"))
    return carpetas, geo["colonias"], geo["alcaldias"], sources


# ---------------------------------------------------------------------------
# Geografía
# ---------------------------------------------------------------------------
def pick_field(cols, candidates, override=None):
    if override:
        if override not in cols:
            raise SystemExit(f"El campo '{override}' no existe. Campos: {list(cols)}")
        return override
    low = {c.lower(): c for c in cols}
    for c in candidates:
        if c in low:
            return low[c]
    return None


def read_geo(path: Path | str) -> gpd.GeoDataFrame:
    p = str(path)
    if p.lower().endswith(".zip"):
        p = f"zip://{p}"
    g = gpd.read_file(p)
    if g.crs is None:
        g = g.set_crs("EPSG:4326")
    g = g.to_crs("EPSG:4326")
    g = g[g.geometry.notna() & ~g.geometry.is_empty].copy()
    g["geometry"] = g.geometry.make_valid()
    return g


def title_case(s: str) -> str:
    s = re.sub(r"\s+", " ", str(s)).strip()
    if s.isupper():
        small = {"de", "del", "la", "las", "los", "y", "el", "en"}
        words = s.lower().split(" ")
        s = " ".join(w if (i > 0 and w in small) else w.capitalize() for i, w in enumerate(words))
    return s


def load_alcaldias(path, name_field=None) -> gpd.GeoDataFrame:
    g = read_geo(path)
    f = pick_field(g.columns, ["nomgeo", "alcaldia", "nom_alc", "nombre", "nom_mun", "delegacion", "alc"], name_field)
    if not f:
        raise SystemExit(f"No se identificó el campo de nombre de alcaldía. Usa --alcaldia-field. Campos: {list(g.columns)}")
    g = g.dissolve(by=f, as_index=False)[[f, "geometry"]].rename(columns={f: "alcaldia"})
    g["alcaldia"] = g["alcaldia"].map(title_case)
    return g


def load_colonias(path, alcaldias: gpd.GeoDataFrame, name_field=None, alc_field=None) -> gpd.GeoDataFrame:
    g = read_geo(path)
    nf = pick_field(g.columns, ["colonia", "nom_col", "nomut", "nombre", "nom_colonia", "nom_asen", "d_asenta"], name_field)
    if not nf:
        raise SystemExit(f"No se identificó el campo de nombre de colonia. Usa --colonia-field. Campos: {list(g.columns)}")
    out = gpd.GeoDataFrame({"nombre": g[nf].map(title_case)}, geometry=g.geometry, crs=g.crs)

    # Alcaldía: siempre por ubicación (punto representativo dentro de los
    # límites oficiales) para que coincida exactamente con la capa de alcaldías.
    rp = gpd.GeoDataFrame(geometry=out.geometry.representative_point(), crs=out.crs)
    j = gpd.sjoin(rp, alcaldias[["alcaldia", "geometry"]], how="left", predicate="within")
    j = j[~j.index.duplicated()]
    out["alcaldia"] = j["alcaldia"].values
    af = pick_field(g.columns, ["alcaldia", "alc", "nom_alc", "delegacion", "nom_mun"], alc_field)
    if af:
        out["alcaldia"] = out["alcaldia"].fillna(g[af].map(title_case))
    out = out[out["alcaldia"].notna()].reset_index(drop=True)
    out["km2"] = out.to_crs(METRIC_CRS).area / 1e6
    return out


def interpolate_population(colonias, ageb_shp, ageb_csv) -> tuple[pd.Series, pd.Series]:
    """Interpolación areal de POBTOT (Censo 2020, AGEB urbana) a colonias."""
    print("Interpolando población (INEGI, Censo 2020 por AGEB urbana)…")
    ageb = read_geo(ageb_shp)
    if "CVEGEO" not in ageb.columns:
        raise SystemExit("El shapefile AGEB debe contener el campo CVEGEO (Marco Geoestadístico INEGI).")
    df = pd.read_csv(ageb_csv, dtype=str, encoding="latin-1")
    df.columns = [c.upper() for c in df.columns]
    df = df[df["NOM_LOC"].str.upper().str.contains("TOTAL AGEB URBANA", na=False)]
    df["CVEGEO"] = df["ENTIDAD"].str.zfill(2) + df["MUN"].str.zfill(3) + df["LOC"].str.zfill(4) + df["AGEB"].str.zfill(4)
    df["POBTOT"] = pd.to_numeric(df["POBTOT"], errors="coerce")
    ageb = ageb.merge(df[["CVEGEO", "POBTOT"]], on="CVEGEO", how="inner")
    ageb = ageb[ageb["POBTOT"].notna()].to_crs(METRIC_CRS)
    ageb["a_area"] = ageb.area

    col = colonias[["geometry"]].to_crs(METRIC_CRS).reset_index(names="cidx")
    col["c_area"] = col.area
    inter = gpd.overlay(col, ageb[["POBTOT", "a_area", "geometry"]], how="intersection", keep_geom_type=True)
    inter["ia"] = inter.area
    inter["pob"] = inter["POBTOT"] * inter["ia"] / inter["a_area"]
    pob = inter.groupby("cidx")["pob"].sum()
    cov = inter.groupby("cidx")["ia"].sum() / col.set_index("cidx")["c_area"]
    n = len(colonias)
    return pob.reindex(range(n)), cov.reindex(range(n)).clip(upper=1.0)


def round_coords(geom_json, nd=5):
    def r(x):
        if isinstance(x, (list, tuple)):
            if x and isinstance(x[0], (int, float)):
                return [round(v, nd) for v in x]
            return [r(v) for v in x]
        return x
    geom_json["coordinates"] = r(geom_json["coordinates"])
    return geom_json


def write_geojson(gdf, props_fn, path: Path, tol_m: float):
    simp = gdf.to_crs(METRIC_CRS).geometry.simplify(tol_m, preserve_topology=True).to_crs("EPSG:4326")
    feats = []
    for i, geom in enumerate(simp):
        gj = json.loads(json.dumps(mapping(geom)))
        feats.append({"type": "Feature", "properties": props_fn(i), "geometry": round_coords(gj)})
    path.write_text(json.dumps({"type": "FeatureCollection", "features": feats}, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")


# ---------------------------------------------------------------------------
# Carpetas de investigación
# ---------------------------------------------------------------------------
NEEDED = {
    "fecha_hecho": ["fecha_hecho", "fechahecho"],
    "hora_hecho": ["hora_hecho", "horahecho"],
    "delito": ["delito"],
    "categoria": ["categoria", "categoria_delito"],
    "latitud": ["latitud", "lat", "latitude"],
    "longitud": ["longitud", "lon", "lng", "longitude"],
    "fecha_inicio": ["fecha_inicio"],
}


def sniff_columns(path: Path):
    for enc in ("utf-8-sig", "latin-1"):
        try:
            head = pd.read_csv(path, nrows=0, encoding=enc)
            return enc, list(head.columns)
        except UnicodeDecodeError:
            continue
    raise SystemExit(f"No se pudo leer {path}")


def parse_dates(s: pd.Series) -> pd.Series:
    s = s.astype("string").str.strip().str.slice(0, 10)
    d = pd.to_datetime(s, format="%Y-%m-%d", errors="coerce")
    m = d.isna() & s.notna()
    if m.any():
        d.loc[m] = pd.to_datetime(s[m], format="%d/%m/%Y", errors="coerce")
    m = d.isna() & s.notna()
    if m.any():
        d.loc[m] = pd.to_datetime(s[m], format="%Y/%m/%d", errors="coerce")
    return d


def hour_band(s: pd.Series) -> np.ndarray:
    h = pd.to_numeric(s.astype("string").str.extract(r"^\s*(\d{1,2})")[0], errors="coerce")
    band = np.full(len(s), 4, dtype=np.uint8)
    ok = h.notna() & (h >= 0) & (h <= 23)
    band[ok.to_numpy()] = (h[ok] // 6).astype(np.uint8).to_numpy()
    return band


def process_carpetas(paths, colonias, alcaldias, ym_from, ym_to, cell_size, quality, delito_counts):
    """Devuelve DataFrame agregado y la tabla de celdas."""
    union = alcaldias.geometry.union_all() if hasattr(alcaldias.geometry, "union_all") else alcaldias.unary_union
    union_gdf = gpd.GeoDataFrame(geometry=[union], crs="EPSG:4326")
    col_idx_gdf = colonias[["geometry"]].copy()
    col_idx_gdf["cidx"] = np.arange(len(colonias), dtype=np.int32)

    parts = []
    max_inicio = None
    for path in paths:
        enc, cols = sniff_columns(path)
        low = {c.lower().strip(): c for c in cols}
        use = {}
        for k, cands in NEEDED.items():
            for c in cands:
                if c in low:
                    use[k] = low[c]
                    break
        missing = [k for k in ("fecha_hecho", "delito", "latitud", "longitud") if k not in use]
        if missing:
            raise SystemExit(f"{path.name}: faltan columnas {missing}. Columnas: {cols}")
        print(f"Procesando {path.name}…")
        reader = pd.read_csv(path, usecols=list(use.values()), dtype=str, encoding=enc,
                             chunksize=400_000, on_bad_lines="skip", low_memory=False)
        for chunk in reader:
            chunk = chunk.rename(columns={v: k for k, v in use.items()})
            n0 = len(chunk)
            quality["rows_read"] += n0

            delito = chunk["delito"].fillna("").map(norm_text)
            categoria = chunk["categoria"].fillna("").map(norm_text) if "categoria" in chunk else pd.Series("", index=chunk.index)
            cat = np.fromiter((classify(d, c) for d, c in zip(delito, categoria)), dtype=np.int16, count=n0)
            for d, c in zip(delito, cat):
                key = (d, int(c))
                delito_counts[key] = delito_counts.get(key, 0) + 1
            keep = cat >= 0
            quality["excluded_non_crime"] += int((~keep).sum())

            if "fecha_inicio" in chunk:
                fi = parse_dates(chunk["fecha_inicio"]).max()
                if pd.notna(fi):
                    max_inicio = fi if max_inicio is None else max(max_inicio, fi)

            fecha = parse_dates(chunk["fecha_hecho"])
            ym = (fecha.dt.year * 12 + fecha.dt.month - 1).to_numpy(dtype="float64")
            no_date = keep & np.isnan(ym)
            quality["excluded_no_date"] += int(no_date.sum())
            keep &= ~np.isnan(ym)
            in_range = (ym >= ym_from) & (ym <= ym_to)
            quality["excluded_out_of_period"] += int((keep & ~in_range).sum())
            keep &= in_range

            lat = pd.to_numeric(chunk["latitud"], errors="coerce").to_numpy()
            lon = pd.to_numeric(chunk["longitud"], errors="coerce").to_numpy()
            geo_ok = (~np.isnan(lat)) & (~np.isnan(lon)) & (lat >= BBOX["lat_min"]) & (lat <= BBOX["lat_max"]) \
                & (lon >= BBOX["lon_min"]) & (lon <= BBOX["lon_max"])
            quality["excluded_no_coordinates"] += int((keep & ~geo_ok).sum())
            keep &= geo_ok

            hb = hour_band(chunk["hora_hecho"]) if "hora_hecho" in chunk else np.full(n0, 4, np.uint8)
            sub = pd.DataFrame({
                "lat": lat[keep], "lon": lon[keep], "ym": ym[keep].astype(np.int32),
                "cat": cat[keep].astype(np.uint8), "hb": hb[keep],
            })
            if sub.empty:
                continue
            pts = gpd.GeoDataFrame(sub, geometry=gpd.points_from_xy(sub["lon"], sub["lat"]), crs="EPSG:4326")
            inside = gpd.sjoin(pts, union_gdf, how="left", predicate="within")
            inside = inside[~inside.index.duplicated()]
            in_cdmx = inside["index_right"].notna().to_numpy()
            quality["excluded_outside_cdmx"] += int((~in_cdmx).sum())
            pts = pts[in_cdmx]
            j = gpd.sjoin(pts, col_idx_gdf, how="left", predicate="within")
            j = j[~j.index.duplicated()]
            cidx = j["cidx"].fillna(NO_COLONIA).astype(np.int64).to_numpy()
            quality["in_cdmx_without_colonia"] += int((cidx == NO_COLONIA).sum())
            pts = pts.drop(columns="geometry")
            pts["col"] = cidx.astype(np.uint16)
            pts["ix"] = np.floor((pts["lon"] - BBOX["lon_min"]) / cell_size).astype(np.int32)
            pts["iy"] = np.floor((pts["lat"] - BBOX["lat_min"]) / cell_size).astype(np.int32)
            g = pts.groupby(["ym", "col", "ix", "iy", "cat", "hb"], sort=False).size().rename("n").reset_index()
            parts.append(g)
            quality["mapped"] += len(pts)
            print(f"  · {quality['rows_read']:,} filas leídas, {quality['mapped']:,} mapeadas")

    if not parts:
        raise SystemExit("No quedó ningún registro válido tras la limpieza. Revisa el periodo y los archivos.")
    agg = pd.concat(parts).groupby(["ym", "col", "ix", "iy", "cat", "hb"], sort=False)["n"].sum().reset_index()
    cells = agg[["ix", "iy"]].drop_duplicates().reset_index(drop=True)
    cells["cell"] = np.arange(len(cells), dtype=np.uint32)
    agg = agg.merge(cells, on=["ix", "iy"])
    return agg, cells, max_inicio


def write_year_files(agg, out: Path):
    years = []
    agg["year"] = agg["ym"] // 12
    agg["month"] = (agg["ym"] % 12 + 1).astype(np.uint8)
    for year, g in agg.groupby("year"):
        g = g.sort_values(["col", "cell"])
        cols = [
            ("cell", np.uint32, g["cell"]),
            ("count", np.uint16, g["n"].clip(upper=65535)),
            ("colonia", np.uint16, g["col"]),
            ("cat", np.uint8, g["cat"]),
            ("month", np.uint8, g["month"]),
            ("hour", np.uint8, g["hb"]),
        ]
        buf = bytearray()
        offsets = {}
        for name, dtype, series in cols:
            while len(buf) % 4:
                buf.append(0)
            offsets[name] = len(buf)
            buf += np.asarray(series).astype(np.dtype(dtype).newbyteorder("<")).tobytes()
        fname = f"records_{int(year)}.bin"
        (out / fname).write_bytes(bytes(buf))
        years.append({"year": int(year), "file": fname, "rows": int(len(g)),
                      "records": int(g["n"].sum()), "offsets": offsets,
                      "months": sorted(int(m) for m in g["month"].unique())})
        print(f"  · {fname}: {len(g):,} filas agregadas, {int(g['n'].sum()):,} carpetas")
    return years


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--download", action="store_true", help="Descargar fuentes del Portal de Datos Abiertos CDMX")
    ap.add_argument("--cache", default="./cache", help="Carpeta para descargas")
    ap.add_argument("--carpetas", nargs="*", help="CSV de carpetas de investigación FGJCDMX")
    ap.add_argument("--colonias", help="Polígonos de colonias (GeoJSON/SHP/ZIP)")
    ap.add_argument("--alcaldias", help="Polígonos de alcaldías (GeoJSON/SHP/ZIP)")
    ap.add_argument("--colonia-field", help="Campo con el nombre de la colonia")
    ap.add_argument("--alcaldia-field", help="Campo con el nombre de la alcaldía (capa de alcaldías)")
    ap.add_argument("--ageb-shp", help="INEGI Marco Geoestadístico: polígonos AGEB urbanas CDMX (09a.shp)")
    ap.add_argument("--ageb-csv", help="INEGI Censo 2020: RESAGEBURB_09CSV20.csv")
    ap.add_argument("--desde", default="2019-01", help="Primer mes (AAAA-MM) por fecha del hecho")
    ap.add_argument("--hasta", default=None, help="Último mes (AAAA-MM). Por defecto: el más reciente disponible")
    ap.add_argument("--cell-size", type=float, default=0.002, help="Tamaño de celda del mapa de calor en grados (~220 m)")
    ap.add_argument("--simplify", type=float, default=6.0, help="Tolerancia de simplificación de polígonos en metros")
    ap.add_argument("--out", default="../public/data", help="Carpeta de salida")
    a = ap.parse_args()

    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    sources = []
    if a.download:
        carpetas, colonias_p, alcaldias_p, sources = auto_download(Path(a.cache))
        carpetas = [Path(p) for p in (a.carpetas or [])] or carpetas
        colonias_p = a.colonias or colonias_p
        alcaldias_p = a.alcaldias or alcaldias_p
    else:
        if not (a.carpetas and a.colonias and a.alcaldias):
            ap.error("Indica --download o bien --carpetas, --colonias y --alcaldias")
        carpetas, colonias_p, alcaldias_p = [Path(p) for p in a.carpetas], a.colonias, a.alcaldias
        now = dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")
        sources = [
            {"name": "Carpetas de investigación FGJ de la Ciudad de México",
             "publisher": "Fiscalía General de Justicia de la Ciudad de México (FGJCDMX)",
             "url": f"{CKAN_BASE}/dataset/carpetas-de-investigacion-fgj-de-la-ciudad-de-mexico",
             "resources": [{"name": p.name} for p in carpetas], "retrieved_at": now, "local": True},
            {"name": "Colonias de la Ciudad de México", "publisher": "Portal de Datos Abiertos CDMX",
             "url": f"{CKAN_BASE}/dataset/coloniascdmx", "resources": [{"name": Path(colonias_p).name}], "retrieved_at": now, "local": True},
            {"name": "Límite de las alcaldías", "publisher": "Portal de Datos Abiertos CDMX",
             "url": f"{CKAN_BASE}/dataset/alcaldias", "resources": [{"name": Path(alcaldias_p).name}], "retrieved_at": now, "local": True},
        ]

    def parse_ym(s):
        y, m = s.split("-")
        return int(y) * 12 + int(m) - 1

    ym_from = parse_ym(a.desde)
    ym_to = parse_ym(a.hasta) if a.hasta else 10**9

    print("Cargando límites de alcaldías…")
    alcaldias = load_alcaldias(alcaldias_p, a.alcaldia_field)
    print(f"  · {len(alcaldias)} alcaldías")
    print("Cargando colonias…")
    colonias = load_colonias(colonias_p, alcaldias, a.colonia_field)
    print(f"  · {len(colonias)} colonias")
    if len(colonias) >= NO_COLONIA:
        raise SystemExit("Demasiadas colonias para el formato binario (máx. 65 534)")

    pob = cov = None
    if a.ageb_shp and a.ageb_csv:
        pob, cov = interpolate_population(colonias, a.ageb_shp, a.ageb_csv)
        sources.append({
            "name": "Censo de Población y Vivienda 2020 – Principales resultados por AGEB y manzana urbana; Marco Geoestadístico",
            "publisher": "Instituto Nacional de Estadística y Geografía (INEGI)",
            "url": "https://www.inegi.org.mx/programas/ccpv/2020/",
            "resources": [{"name": Path(a.ageb_csv).name}, {"name": Path(a.ageb_shp).name}],
            "retrieved_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"), "local": True,
        })

    quality = dict(rows_read=0, excluded_non_crime=0, excluded_no_date=0, excluded_out_of_period=0,
                   excluded_no_coordinates=0, excluded_outside_cdmx=0, in_cdmx_without_colonia=0, mapped=0)
    delito_counts: dict = {}
    agg, cells, max_inicio = process_carpetas(carpetas, colonias, alcaldias, ym_from, ym_to, a.cell_size, quality, delito_counts)

    # Auditoría de la clasificación
    rows = [{"delito": d, "categoria_app": (CATEGORIES[c][1] if c >= 0 else "EXCLUIDO (no delictivo)"), "registros": n}
            for (d, c), n in delito_counts.items()]
    pd.DataFrame(rows).sort_values("registros", ascending=False).to_csv(out / "delitos_clasificacion.csv", index=False)

    print("Escribiendo archivos…")
    for old in out.glob("records_*.bin"):
        old.unlink()
    years = write_year_files(agg, out)

    cs = a.cell_size
    lat = BBOX["lat_min"] + (cells["iy"].to_numpy() + 0.5) * cs
    lon = BBOX["lon_min"] + (cells["ix"].to_numpy() + 0.5) * cs
    cells_arr = np.empty(len(cells) * 2, dtype="<f4")
    cells_arr[0::2] = lat
    cells_arr[1::2] = lon
    (out / "cells.bin").write_bytes(cells_arr.tobytes())

    def col_props(i):
        p = {"i": i, "n": colonias.at[i, "nombre"], "a": colonias.at[i, "alcaldia"], "km2": round(float(colonias.at[i, "km2"]), 4)}
        if pob is not None:
            pv = pob.iloc[i]
            p["pob"] = None if pd.isna(pv) else int(round(pv))
            cv = cov.iloc[i]
            p["pc"] = None if pd.isna(cv) else round(float(cv), 3)
        return p

    write_geojson(colonias, col_props, out / "colonias.geojson", a.simplify)
    write_geojson(alcaldias, lambda i: {"n": alcaldias.at[i, "alcaldia"]}, out / "alcaldias.geojson", a.simplify * 2)

    ym_min, ym_max = int(agg["ym"].min()), int(agg["ym"].max())
    fmt = lambda ym: f"{ym // 12:04d}-{ym % 12 + 1:02d}"
    manifest = {
        "schema": 1,
        "generated_at": dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds"),
        "sources": sources,
        "coverage": {"from": fmt(ym_min), "to": fmt(ym_max), "date_field": "fecha_hecho",
                     "latest_fecha_inicio": max_inicio.strftime("%Y-%m-%d") if max_inicio is not None else None},
        "categories": [{"id": i, "key": k, "label": l} for i, (k, l) in enumerate(CATEGORIES)],
        "category_rules": {"exclude": EXCLUDE_RULES, "rules": [{"category": k, "regex": p} for k, p in CATEGORY_RULES],
                           "default": "otros", "audit_file": "delitos_clasificacion.csv"},
        "hour_bands": [{"id": i, "key": k, "label": l} for i, (k, l) in enumerate(HOUR_BANDS)],
        "years": years,
        "cells": {"file": "cells.bin", "count": int(len(cells)), "cell_size_deg": cs},
        "colonias": {"file": "colonias.geojson", "count": int(len(colonias)), "has_population": pob is not None},
        "alcaldias": {"file": "alcaldias.geojson", "count": int(len(alcaldias))},
        "no_colonia_index": NO_COLONIA,
        "quality": quality,
        "limitations": [
            "Los datos corresponden a carpetas de investigación iniciadas ante la FGJCDMX: solo reflejan delitos denunciados. La cifra negra (delitos no denunciados) no está representada.",
            "La ubicación es la registrada en la carpeta; puede ser aproximada o corresponder al lugar de la denuncia. Los registros sin coordenadas válidas se excluyen del mapa.",
            "La fecha usada es la fecha del hecho reportada por la víctima. Los meses más recientes pueden estar incompletos porque hay denuncias tardías y la FGJCDMX actualiza registros retroactivamente.",
            "La clasificación en 8 categorías se hace con reglas sobre el texto del delito (ver delitos_clasificacion.csv). Homicidios y lesiones culposos (p. ej., por tránsito) se cuentan en 'Otros'.",
            "Las cifras pueden diferir de las del SESNSP, que usa criterios de homologación distintos y solo publica datos por municipio/alcaldía.",
            "Los niveles de incidencia son relativos entre colonias de la CDMX para los filtros elegidos; no son una medida absoluta de seguridad.",
            "Zonas con mucha población flotante (centros comerciales, de trabajo o de transporte) muestran más delitos y tasas por residente elevadas.",
        ],
    }
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1), encoding="utf-8")
    print("Listo.", json.dumps(quality, indent=1))


if __name__ == "__main__":
    main()
