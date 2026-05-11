/* Home and city-level aggregate APIs for the landing dashboard. */
import express from 'express';
import { getZoneSummary, getWardSummary } from '../controllers/cityController.js';
import { pool } from '../config/db.js';
import { citySchemaMap, getRoadTable } from '../config/cityConfig.js';
import { verifyToken, enforceCityScope, verifyRole } from '../middleware/authMiddleware.js';
const router = express.Router();

const amenityTables = [
  'atm_bank',
  'bus_stop',
  'education',
  'hospital',
  'hotel',
  'park',
  'petrol_pump',
  'post_office'
];

const MUNICIPAL_REGEX = "(nagar\\s*nigam|nagarnigam|nagar\\s*nigam\\s*nidhi|municipal\\s*corporation|municipal\\s*corp|\\mnn\\M|\\mn\\.?n\\.?\\M|\\m[a-z]{1,6}nn\\M)";
const MUNICIPAL_NORM_REGEX = "^(ann|bnn|gkpnn|jnn|knn|lnn|mvnn|snn|nn)$";
const quoteIdentifier = (value) => `"${String(value).replace(/"/g, '""')}"`;
const tableColumnsCache = new Map();
const tableGeomCache = new Map();

const getTableColumns = async (schema, table) => {
  const key = `${schema}.${table}`;
  if (tableColumnsCache.has(key)) return tableColumnsCache.get(key);
  const { rows } = await pool.query(
    `SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2`,
    [schema, table]
  );
  const map = new Map(rows.map((r) => [r.column_name.toLowerCase(), r.column_name]));
  tableColumnsCache.set(key, map);
  return map;
};

const getGeometryColumn = async (schema, table) => {
  const key = `${schema}.${table}`;
  if (tableGeomCache.has(key)) return tableGeomCache.get(key);
  const { rows } = await pool.query(
    `SELECT column_name
     FROM information_schema.columns
     WHERE table_schema = $1 AND table_name = $2 AND udt_name = 'geometry'
     ORDER BY ordinal_position
     LIMIT 1`,
    [schema, table]
  );
  const geom = rows[0]?.column_name || null;
  tableGeomCache.set(key, geom);
  return geom;
};

const resolveColumn = (columnMap, candidates) => {
  for (const candidate of candidates) {
    const match = columnMap.get(candidate.toLowerCase());
    if (match) return match;
  }
  return null;
};

const numericFromTextExpr = (colExpr) =>
  `NULLIF(regexp_replace(COALESCE(${colExpr}::text, ''), '[^0-9.]', '', 'g'), '')::numeric`;

const fetchRoadStats = async (schema, city, options = {}) => {
  const { includeBreakdowns = true, includeUnmatched = true, tableName } = options;
  const roadTable = tableName || findRoadTable(await getSchemaTables(schema), city);
  if (!roadTable) {
    throw new Error(`Road table not found for ${city} in schema ${schema}`);
  }
  const columns = await getTableColumns(schema, roadTable);
  const ownershipCol = resolveColumn(columns, ["ownership", "road_ownership", "road_owner", "road_own", "owner"]);
  const conditionCol = resolveColumn(columns, ["condition", "road_condition", "cond", "road_cond"]);
  const categoryCol = resolveColumn(columns, ["category", "road_category", "cat", "road_cat", "class", "road_class", "cus_class"]);
  const materialCol = resolveColumn(columns, ["material", "road_material", "surface", "road_surface", "surf_type", "surf"]);
  const wardCol = resolveColumn(columns, ["ward_no", "wardno", "ward", "ward_id", "ward_num", "ward_number"]);
  const zoneCol = resolveColumn(columns, ["zone_no", "zoneno", "zone", "zone_id", "zone_num", "zone_number"]);
  const rowCol = resolveColumn(columns, ["row_meter", "row_m", "row_mtr", "row_metre", "row_meters", "row_width", "rowwidth", "row_width_m"]);
  const carriageCol = resolveColumn(columns, ["carriage_w", "carriage_width", "carriageway", "carriage_way", "carriage_w_m", "carriage_width_m"]);
  const lengthKmCol = resolveColumn(columns, ["length_km", "len_km", "road_length_km", "lengthkm"]);
  const lengthMCol = resolveColumn(columns, ["length_met", "length_m", "length_meter", "length_mtr", "length_meters", "lengthm"]);
  const lengthCol = resolveColumn(columns, ["length", "road_length"]);
  const geomCol = await getGeometryColumn(schema, roadTable);

  const ownershipExpr = ownershipCol ? quoteIdentifier(ownershipCol) : "NULL";
  const conditionExpr = conditionCol ? quoteIdentifier(conditionCol) : "NULL";
  const categoryExpr = categoryCol ? quoteIdentifier(categoryCol) : "NULL";
  const materialExpr = materialCol ? quoteIdentifier(materialCol) : "NULL";
  const wardExpr = wardCol ? quoteIdentifier(wardCol) : "NULL";
  const zoneExpr = zoneCol ? quoteIdentifier(zoneCol) : "NULL";
  const rowExpr = rowCol ? quoteIdentifier(rowCol) : "NULL";
  const carriageExpr = carriageCol ? quoteIdentifier(carriageCol) : "NULL";
  const rowValueExpr = rowCol ? numericFromTextExpr(quoteIdentifier(rowCol)) : "NULL";
  const carriageValueExpr = carriageCol ? numericFromTextExpr(quoteIdentifier(carriageCol)) : "NULL";
  const ownershipTextExpr = `COALESCE(${ownershipExpr}::text, '')`;
  const conditionTextExpr = `COALESCE(${conditionExpr}::text, '')`;
  const ownershipNormExpr = `regexp_replace(lower(${ownershipTextExpr}), '[^a-z0-9]', '', 'g')`;
  const conditionNormExpr = `regexp_replace(lower(${conditionTextExpr}), '[^a-z0-9]', '', 'g')`;
  const lengthExpr = lengthKmCol
    ? `COALESCE(${numericFromTextExpr(quoteIdentifier(lengthKmCol))}, 0)`
    : lengthMCol
      ? `COALESCE(${numericFromTextExpr(quoteIdentifier(lengthMCol))} / 1000.0, 0)`
      : lengthCol
        ? `COALESCE(${numericFromTextExpr(quoteIdentifier(lengthCol))}, 0)`
        : geomCol
          ? `COALESCE((ST_Length(${quoteIdentifier(geomCol)}::geography) / 1000.0)::numeric, 0)`
          : "0";

  const table = `${schema}.${roadTable}`;
  const municipalMatch = `(${ownershipNormExpr} LIKE '%nagarnigam%' OR ${ownershipNormExpr} LIKE '%nagarnigamnidhi%' OR ${ownershipNormExpr} LIKE '%municipalcorporation%' OR ${ownershipNormExpr} LIKE '%municipalcorp%' OR ${ownershipNormExpr} ~* '${MUNICIPAL_NORM_REGEX}' OR ${ownershipTextExpr} ~* '${MUNICIPAL_REGEX}')`;
  const pwdMatch = `(${ownershipNormExpr} LIKE '%pwd%' OR ${ownershipTextExpr} ILIKE '%pwd%')`;
  const goodMatch = `(${conditionNormExpr} LIKE 'good%' OR ${conditionNormExpr} IN ('g','gd','vg','vgood','verygood','excellent','ok','okay'))`;
  const moderateMatch = `(${conditionNormExpr} LIKE 'mod%' OR ${conditionNormExpr} IN ('m','med','medium','fair','avg','average'))`;
  const poorMatch = `(${conditionNormExpr} LIKE 'poor%' OR ${conditionNormExpr} IN ('p','bad','verypoor','vp','worst','damaged'))`;
  const conditionUnknownMatch = `(${conditionExpr} IS NULL OR trim(${conditionTextExpr}) = '' OR ${conditionTextExpr} ILIKE 'na%' OR ${conditionTextExpr} ILIKE 'n/a%')`;
  const sql = `
    WITH normalized AS (
      SELECT *, ${ownershipNormExpr} AS ownership_norm, ${conditionNormExpr} AS condition_norm
      FROM ${table}
    )
    SELECT
      COUNT(*)::int AS total_roads,
      COALESCE(SUM(${lengthExpr}), 0) AS total_length_km,
      COUNT(DISTINCT ${wardExpr})::int AS total_wards,
      COUNT(DISTINCT ${zoneExpr})::int AS total_zones,
      COUNT(*) FILTER (WHERE COALESCE(${rowValueExpr}, ${carriageValueExpr}, 0) >= 10)::int AS above10m_count,
      COALESCE(SUM(CASE WHEN COALESCE(${rowValueExpr}, ${carriageValueExpr}, 0) >= 10 THEN ${lengthExpr} ELSE 0 END), 0) AS above10m_length_km,
      COUNT(*) FILTER (WHERE ${goodMatch})::int AS good_count,
      COUNT(*) FILTER (WHERE ${moderateMatch})::int AS moderate_count,
      COUNT(*) FILTER (WHERE ${poorMatch})::int AS poor_count,
      COUNT(*) FILTER (WHERE ${conditionUnknownMatch})::int AS condition_unknown_count,
      COALESCE(SUM(CASE WHEN ${goodMatch} THEN ${lengthExpr} ELSE 0 END), 0) AS good_length_km,
      COALESCE(SUM(CASE WHEN ${moderateMatch} THEN ${lengthExpr} ELSE 0 END), 0) AS moderate_length_km,
      COALESCE(SUM(CASE WHEN ${poorMatch} THEN ${lengthExpr} ELSE 0 END), 0) AS poor_length_km,
      COALESCE(SUM(CASE WHEN ${conditionUnknownMatch} THEN ${lengthExpr} ELSE 0 END), 0) AS condition_unknown_length_km,
      COUNT(*) FILTER (WHERE ${categoryExpr} ILIKE 'local%')::int AS category_local_count,
      COUNT(*) FILTER (WHERE ${categoryExpr} ILIKE 'collector%')::int AS category_collector_count,
      COUNT(*) FILTER (WHERE ${categoryExpr} ILIKE 'sub%arterial%')::int AS category_sub_arterial_count,
      COUNT(*) FILTER (WHERE ${categoryExpr} ILIKE 'arterial%' AND ${categoryExpr} NOT ILIKE 'sub%')::int AS category_arterial_count,
      COUNT(*) FILTER (WHERE ${categoryExpr} IS NULL OR trim(COALESCE(${categoryExpr}::text, '')) = '' OR ${categoryExpr} ILIKE 'na%')::int AS category_unknown_count,
      COALESCE(SUM(CASE WHEN ${categoryExpr} ILIKE 'local%' THEN ${lengthExpr} ELSE 0 END), 0) AS category_local_length_km,
      COALESCE(SUM(CASE WHEN ${categoryExpr} ILIKE 'collector%' THEN ${lengthExpr} ELSE 0 END), 0) AS category_collector_length_km,
      COALESCE(SUM(CASE WHEN ${categoryExpr} ILIKE 'sub%arterial%' THEN ${lengthExpr} ELSE 0 END), 0) AS category_sub_arterial_length_km,
      COALESCE(SUM(CASE WHEN ${categoryExpr} ILIKE 'arterial%' AND ${categoryExpr} NOT ILIKE 'sub%' THEN ${lengthExpr} ELSE 0 END), 0) AS category_arterial_length_km,
      COALESCE(SUM(CASE WHEN ${categoryExpr} IS NULL OR trim(COALESCE(${categoryExpr}::text, '')) = '' OR ${categoryExpr} ILIKE 'na%' THEN ${lengthExpr} ELSE 0 END), 0) AS category_unknown_length_km,
      COUNT(*) FILTER (WHERE ${municipalMatch})::int AS ownership_municipal_count,
      COALESCE(SUM(CASE WHEN ${municipalMatch} THEN ${lengthExpr} ELSE 0 END), 0) AS ownership_municipal_length_km,
      COUNT(*) FILTER (WHERE ${municipalMatch} AND ${goodMatch})::int AS municipal_good_count,
      COUNT(*) FILTER (WHERE ${municipalMatch} AND ${moderateMatch})::int AS municipal_moderate_count,
      COUNT(*) FILTER (WHERE ${municipalMatch} AND ${poorMatch})::int AS municipal_poor_count,
      COUNT(*) FILTER (WHERE ${municipalMatch} AND ${conditionUnknownMatch})::int AS municipal_condition_unknown_count,
      COALESCE(SUM(CASE WHEN ${municipalMatch} AND ${goodMatch} THEN ${lengthExpr} ELSE 0 END), 0) AS municipal_good_length_km,
      COALESCE(SUM(CASE WHEN ${municipalMatch} AND ${moderateMatch} THEN ${lengthExpr} ELSE 0 END), 0) AS municipal_moderate_length_km,
      COALESCE(SUM(CASE WHEN ${municipalMatch} AND ${poorMatch} THEN ${lengthExpr} ELSE 0 END), 0) AS municipal_poor_length_km,
      COALESCE(SUM(CASE WHEN ${municipalMatch} AND ${conditionUnknownMatch} THEN ${lengthExpr} ELSE 0 END), 0) AS municipal_condition_unknown_length_km,
      COUNT(*) FILTER (WHERE ${pwdMatch})::int AS ownership_pwd_count,
      COALESCE(SUM(CASE WHEN ${pwdMatch} THEN ${lengthExpr} ELSE 0 END), 0) AS ownership_pwd_length_km,
      COUNT(*) FILTER (WHERE ${materialExpr} ILIKE '%bitum%')::int AS material_bitumen_count,
      COUNT(*) FILTER (WHERE ${materialExpr} ILIKE '%cc%')::int AS material_cc_count,
      COUNT(*) FILTER (WHERE ${materialExpr} ILIKE '%interlock%')::int AS material_interlocking_count,
      COUNT(*) FILTER (WHERE ${materialExpr} ILIKE '%kach%')::int AS material_kachcha_count,
      COUNT(*) FILTER (WHERE ${materialExpr} IS NULL OR trim(COALESCE(${materialExpr}::text, '')) = '' OR ${materialExpr} ILIKE 'na%')::int AS material_unknown_count,
      COALESCE(SUM(CASE WHEN ${materialExpr} ILIKE '%bitum%' THEN ${lengthExpr} ELSE 0 END), 0) AS material_bitumen_length_km,
      COALESCE(SUM(CASE WHEN ${materialExpr} ILIKE '%cc%' THEN ${lengthExpr} ELSE 0 END), 0) AS material_cc_length_km,
      COALESCE(SUM(CASE WHEN ${materialExpr} ILIKE '%interlock%' THEN ${lengthExpr} ELSE 0 END), 0) AS material_interlocking_length_km,
      COALESCE(SUM(CASE WHEN ${materialExpr} ILIKE '%kach%' THEN ${lengthExpr} ELSE 0 END), 0) AS material_kachcha_length_km,
      COALESCE(SUM(CASE WHEN ${materialExpr} IS NULL OR trim(COALESCE(${materialExpr}::text, '')) = '' OR ${materialExpr} ILIKE 'na%' THEN ${lengthExpr} ELSE 0 END), 0) AS material_unknown_length_km
    FROM normalized;
  `;
  const summaryRes = await pool.query(sql);
  let ownershipCountRes = { rows: [] };
  let ownershipLengthRes = { rows: [] };
  let conditionCountRes = { rows: [] };
  let conditionLengthRes = { rows: [] };
  let materialCountRes = { rows: [] };
  let materialLengthRes = { rows: [] };
  let categoryCountRes = { rows: [] };
  let categoryLengthRes = { rows: [] };
  let ownershipUnmatchedRes = { rows: [] };

  if (includeBreakdowns) {
    [
      ownershipCountRes,
      ownershipLengthRes,
      conditionCountRes,
      conditionLengthRes,
      materialCountRes,
      materialLengthRes,
      categoryCountRes,
      categoryLengthRes
    ] = await Promise.all([
      pool.query(`
        WITH normalized AS (
          SELECT *, ${ownershipNormExpr} AS ownership_norm
          FROM ${table}
        )
        SELECT
          CASE
            WHEN ${municipalMatch} THEN 'Nagar Nigam'
            WHEN ${pwdMatch} THEN 'PWD'
            WHEN ${ownershipTextExpr} ILIKE '%nhai%' THEN 'NHAI'
            WHEN ${ownershipTextExpr} ILIKE '%railway%' THEN 'Railway'
            WHEN ${ownershipTextExpr} ILIKE '%defence%' THEN 'Defence'
            WHEN ${ownershipTextExpr} ILIKE '%develop%authority%' THEN 'Development Authority'
            WHEN ${ownershipTextExpr} ILIKE '%department road%' THEN 'Department Road'
            WHEN ${ownershipTextExpr} ILIKE '%institutional%' THEN 'Institutional Road'
            WHEN ${ownershipTextExpr} ILIKE '%upsbc%' THEN 'UPSBC Ltd.'
            WHEN ${ownershipTextExpr} ILIKE '%private%' THEN 'Private'
            WHEN ${ownershipExpr} IS NULL OR trim(${ownershipTextExpr}) = '' THEN 'Unknown'
            ELSE trim(${ownershipTextExpr})
          END AS label,
          COUNT(*)::int AS count
        FROM normalized
        GROUP BY label
        ORDER BY count DESC
      `),
      pool.query(`
        WITH normalized AS (
          SELECT *, ${ownershipNormExpr} AS ownership_norm
          FROM ${table}
        )
        SELECT
          CASE
            WHEN ${municipalMatch} THEN 'Nagar Nigam'
            WHEN ${pwdMatch} THEN 'PWD'
            WHEN ${ownershipTextExpr} ILIKE '%nhai%' THEN 'NHAI'
            WHEN ${ownershipTextExpr} ILIKE '%railway%' THEN 'Railway'
            WHEN ${ownershipTextExpr} ILIKE '%defence%' THEN 'Defence'
            WHEN ${ownershipTextExpr} ILIKE '%develop%authority%' THEN 'Development Authority'
            WHEN ${ownershipTextExpr} ILIKE '%department road%' THEN 'Department Road'
            WHEN ${ownershipTextExpr} ILIKE '%institutional%' THEN 'Institutional Road'
            WHEN ${ownershipTextExpr} ILIKE '%upsbc%' THEN 'UPSBC Ltd.'
            WHEN ${ownershipTextExpr} ILIKE '%private%' THEN 'Private'
            WHEN ${ownershipExpr} IS NULL OR trim(${ownershipTextExpr}) = '' THEN 'Unknown'
            ELSE trim(${ownershipTextExpr})
          END AS label,
          COALESCE(SUM(${lengthExpr}), 0) AS length_km
        FROM normalized
        GROUP BY label
        ORDER BY length_km DESC
      `),
      pool.query(`
        SELECT
          CASE
            WHEN ${goodMatch} THEN 'Good'
            WHEN ${moderateMatch} THEN 'Moderate'
            WHEN ${poorMatch} THEN 'Poor'
            WHEN ${conditionUnknownMatch} THEN 'NA'
            ELSE initcap(${conditionTextExpr})
          END AS label,
          COUNT(*)::int AS count
        FROM ${table}
        GROUP BY label
        ORDER BY count DESC
      `),
      pool.query(`
        SELECT
          CASE
            WHEN ${goodMatch} THEN 'Good'
            WHEN ${moderateMatch} THEN 'Moderate'
            WHEN ${poorMatch} THEN 'Poor'
            WHEN ${conditionUnknownMatch} THEN 'NA'
            ELSE initcap(${conditionTextExpr})
          END AS label,
          COALESCE(SUM(${lengthExpr}), 0) AS length_km
        FROM ${table}
        GROUP BY label
        ORDER BY length_km DESC
      `),
      pool.query(`
        SELECT
          CASE
            WHEN ${materialExpr} ILIKE '%bitum%' THEN 'Bitumen'
            WHEN ${materialExpr} ILIKE '%boe%' THEN 'BOE'
            WHEN ${materialExpr} ILIKE '%cc%' THEN 'CC'
            WHEN ${materialExpr} ILIKE '%interlock%' THEN 'Interlocking'
            WHEN ${materialExpr} ILIKE '%kach%' THEN 'Kachcha'
            WHEN ${materialExpr} IS NULL OR trim(COALESCE(${materialExpr}::text, '')) = '' OR ${materialExpr} ILIKE 'na%' THEN 'NA'
            ELSE initcap(COALESCE(${materialExpr}::text, ''))
          END AS label,
          COUNT(*)::int AS count
        FROM ${table}
        GROUP BY label
        ORDER BY count DESC
      `),
      pool.query(`
        SELECT
          CASE
            WHEN ${materialExpr} ILIKE '%bitum%' THEN 'Bitumen'
            WHEN ${materialExpr} ILIKE '%boe%' THEN 'BOE'
            WHEN ${materialExpr} ILIKE '%cc%' THEN 'CC'
            WHEN ${materialExpr} ILIKE '%interlock%' THEN 'Interlocking'
            WHEN ${materialExpr} ILIKE '%kach%' THEN 'Kachcha'
            WHEN ${materialExpr} IS NULL OR trim(COALESCE(${materialExpr}::text, '')) = '' OR ${materialExpr} ILIKE 'na%' THEN 'NA'
            ELSE initcap(COALESCE(${materialExpr}::text, ''))
          END AS label,
          COALESCE(SUM(${lengthExpr}), 0) AS length_km
        FROM ${table}
        GROUP BY label
        ORDER BY length_km DESC
      `),
      pool.query(`
        SELECT
          CASE
            WHEN ${categoryExpr} ILIKE 'local%' THEN 'Local'
            WHEN ${categoryExpr} ILIKE 'collector%' THEN 'Collector'
            WHEN ${categoryExpr} ILIKE 'sub%arterial%' THEN 'Sub Arterial'
            WHEN ${categoryExpr} ILIKE 'arterial%' AND ${categoryExpr} NOT ILIKE 'sub%' THEN 'Arterial'
            WHEN ${categoryExpr} IS NULL OR trim(COALESCE(${categoryExpr}::text, '')) = '' OR ${categoryExpr} ILIKE 'na%' THEN 'NA'
            ELSE initcap(COALESCE(${categoryExpr}::text, ''))
          END AS label,
          COUNT(*)::int AS count
        FROM ${table}
        GROUP BY label
        ORDER BY count DESC
      `),
      pool.query(`
        SELECT
          CASE
            WHEN ${categoryExpr} ILIKE 'local%' THEN 'Local'
            WHEN ${categoryExpr} ILIKE 'collector%' THEN 'Collector'
            WHEN ${categoryExpr} ILIKE 'sub%arterial%' THEN 'Sub Arterial'
            WHEN ${categoryExpr} ILIKE 'arterial%' AND ${categoryExpr} NOT ILIKE 'sub%' THEN 'Arterial'
            WHEN ${categoryExpr} IS NULL OR trim(COALESCE(${categoryExpr}::text, '')) = '' OR ${categoryExpr} ILIKE 'na%' THEN 'NA'
            ELSE initcap(COALESCE(${categoryExpr}::text, ''))
          END AS label,
          COALESCE(SUM(${lengthExpr}), 0) AS length_km
        FROM ${table}
        GROUP BY label
        ORDER BY length_km DESC
      `)
    ]);
  }

  if (includeUnmatched) {
    ownershipUnmatchedRes = await pool.query(`
      WITH normalized AS (
        SELECT *, ${ownershipNormExpr} AS ownership_norm
        FROM ${table}
      )
      SELECT
        trim(${ownershipTextExpr}) AS label,
        COUNT(*)::int AS count
      FROM normalized
      WHERE ${ownershipExpr} IS NOT NULL
        AND trim(${ownershipTextExpr}) <> ''
        AND NOT ${municipalMatch}
      GROUP BY label
      ORDER BY count DESC
      LIMIT 25
    `);
  }
  const summary = summaryRes.rows[0] || {
    total_roads: 0,
    total_length_km: 0,
    total_wards: 0,
    total_zones: 0,
    above10m_count: 0,
    above10m_length_km: 0,
    good_count: 0,
    moderate_count: 0,
    poor_count: 0,
    condition_unknown_count: 0,
    good_length_km: 0,
    moderate_length_km: 0,
    poor_length_km: 0,
    condition_unknown_length_km: 0,
    category_local_count: 0,
    category_collector_count: 0,
    category_sub_arterial_count: 0,
    category_arterial_count: 0,
    category_unknown_count: 0,
    category_local_length_km: 0,
    category_collector_length_km: 0,
    category_sub_arterial_length_km: 0,
    category_arterial_length_km: 0,
    category_unknown_length_km: 0,
    ownership_municipal_count: 0,
    ownership_municipal_length_km: 0,
    municipal_good_count: 0,
    municipal_moderate_count: 0,
    municipal_poor_count: 0,
    municipal_condition_unknown_count: 0,
    municipal_good_length_km: 0,
    municipal_moderate_length_km: 0,
    municipal_poor_length_km: 0,
    municipal_condition_unknown_length_km: 0,
    ownership_pwd_count: 0,
    ownership_pwd_length_km: 0,
    material_bitumen_count: 0,
    material_cc_count: 0,
    material_interlocking_count: 0,
    material_kachcha_count: 0,
    material_unknown_count: 0,
    material_bitumen_length_km: 0,
    material_cc_length_km: 0,
    material_interlocking_length_km: 0,
    material_kachcha_length_km: 0,
    material_unknown_length_km: 0
  };
  return {
    ...summary,
    ownership_breakdown: ownershipCountRes.rows || [],
    ownership_length_breakdown: ownershipLengthRes.rows || [],
    condition_breakdown: conditionCountRes.rows || [],
    condition_length_breakdown: conditionLengthRes.rows || [],
    material_breakdown: materialCountRes.rows || [],
    material_length_breakdown: materialLengthRes.rows || [],
    category_breakdown: categoryCountRes.rows || [],
    category_length_breakdown: categoryLengthRes.rows || [],
    ownership_municipal_unmatched: ownershipUnmatchedRes.rows || []
  };
};

const AMENITY_PATTERNS = {
  atm_bank: ["atm", "bank"],
  bus_stop: ["bus", "stop"],
  education: ["education", "school", "college", "university"],
  hospital: ["hospital", "health", "clinic"],
  hotel: ["hotel", "guest", "lodge"],
  park: ["park", "garden"],
  petrol_pump: ["petrol", "pump", "fuel"],
  post_office: ["post", "office"]
};

const HOME_SUMMARY_TTL_MS = 60000;
let homeSummaryCache = { ts: 0, payload: null };
const schemaTablesCache = new Map();

const findAmenityTable = (tables, key) => {
  const patterns = AMENITY_PATTERNS[key] || [key];
  const exact = tables.find((name) => name === key);
  if (exact) return exact;
  const candidates = tables.map((name) => {
    const score = patterns.reduce((acc, token) => acc + (name.includes(token) ? 1 : 0), 0);
    return { name, score };
  }).filter((item) => item.score > 0);
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
  return candidates[0].name;
};

const findSchemaForCity = async (city) => {
  const c = String(city || "").toLowerCase().trim();
  if (!c) return null;
  const { rows } = await pool.query(
    `SELECT schema_name FROM information_schema.schemata WHERE schema_name ILIKE $1`,
    [`%${c}%`]
  );
  const candidates = rows
    .map((r) => r.schema_name)
    .filter((name) => !["pg_catalog", "information_schema"].includes(name));
  if (!candidates.length) return null;
  candidates.sort((a, b) => a.length - b.length);
  return candidates[0] || null;
};

const getSchemaTables = async (schema) => {
  if (schemaTablesCache.has(schema)) return schemaTablesCache.get(schema);
  const existingRes = await pool.query(
    `SELECT table_name FROM information_schema.tables WHERE table_schema = $1`,
    [schema]
  );
  const tables = existingRes.rows.map((r) => r.table_name.toLowerCase());
  schemaTablesCache.set(schema, tables);
  return tables;
};

const findRoadTable = (tables, city) => {
  const c = city.toLowerCase();
  const exactNames = [
    `${c}_road_net`,
    `${c}_road_network`,
    `${c}_road`,
    `road_net_${c}`,
    `road_network_${c}`,
    `road_${c}`
  ];
  const exact = tables.find((name) => exactNames.includes(name));
  if (exact) return exact;
  const candidates = tables.map((name) => {
    let score = 0;
    if (name.includes(c)) score += 20;
    if (name.includes("road")) score += 10;
    if (name.includes("net")) score += 5;
    if (name.includes("network")) score += 5;
    return { name, score };
  }).filter((item) => item.score > 0);
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
  return candidates[0].name;
};

const findRoadTableGlobal = async (city) => {
  const c = String(city || "").toLowerCase().trim();
  if (!c) return null;
  const { rows } = await pool.query(
    `SELECT table_schema, table_name
     FROM information_schema.tables
     WHERE table_type = 'BASE TABLE'
       AND table_name ILIKE $1
       AND table_name ILIKE '%road%'`,
    [`%${c}%`]
  );
  if (!rows.length) return null;
  const candidates = rows.map(({ table_schema, table_name }) => {
    let score = 0;
    if (table_name.includes(c)) score += 20;
    if (table_name.includes("road")) score += 10;
    if (table_name.includes("net")) score += 5;
    if (table_name.includes("network")) score += 5;
    return { schema: table_schema, name: table_name, score };
  }).filter((item) => item.score > 0);
  if (!candidates.length) return null;
  candidates.sort((a, b) => b.score - a.score || a.name.length - b.name.length);
  return { schema: candidates[0].schema, table: candidates[0].name };
};

const findRoadTableGlobalByCount = async (city) => {
  const c = String(city || "").toLowerCase().trim();
  if (!c) return null;
  const { rows } = await pool.query(
    `SELECT table_schema, table_name
     FROM information_schema.tables
     WHERE table_type = 'BASE TABLE'
       AND table_name ILIKE $1
       AND table_name ILIKE '%road%'`,
    [`%${c}%`]
  );
  if (!rows.length) return null;
  let best = null;
  for (const { table_schema, table_name } of rows) {
    try {
      const q = `SELECT COUNT(*)::int AS count FROM ${quoteIdentifier(table_schema)}.${quoteIdentifier(table_name)}`;
      const { rows: countRows } = await pool.query(q);
      const count = countRows[0]?.count ?? 0;
      if (!best || count > best.count) {
        best = { schema: table_schema, table: table_name, count };
      }
    } catch {
    }
  }
  if (!best || best.count <= 0) return null;
  return { schema: best.schema, table: best.table };
};

const getTableRowCount = async (schema, table) => {
  if (!schema || !table) return 0;
  try {
    const q = `SELECT COUNT(*)::int AS count FROM ${quoteIdentifier(schema)}.${quoteIdentifier(table)}`;
    const { rows } = await pool.query(q);
    return rows[0]?.count ?? 0;
  } catch {
    return 0;
  }
};

const ROAD_HINT_COLUMNS = [
  "length_km",
  "length_met",
  "road_id",
  "row_meter",
  "carriage_w",
  "condition",
  "ownership",
  "category",
  "zone_no",
  "ward_no",
  "material"
];

const findRoadTableByColumnsGlobal = async (city) => {
  const c = String(city || "").toLowerCase().trim();
  if (!c) return null;
  const { rows } = await pool.query(
    `SELECT table_schema, table_name, COUNT(*)::int AS match_count
     FROM information_schema.columns
     WHERE table_name ILIKE $1
       AND column_name = ANY($2)
     GROUP BY table_schema, table_name
     ORDER BY match_count DESC, table_name ASC
     LIMIT 6`,
    [`%${c}%`, ROAD_HINT_COLUMNS]
  );
  if (!rows.length) return null;
  let best = null;
  for (const { table_schema, table_name, match_count } of rows) {
    try {
      const q = `SELECT COUNT(*)::int AS count FROM ${quoteIdentifier(table_schema)}.${quoteIdentifier(table_name)}`;
      const { rows: countRows } = await pool.query(q);
      const count = countRows[0]?.count ?? 0;
      if (!best || match_count > best.match_count || (match_count === best.match_count && count > best.count)) {
        best = { schema: table_schema, table: table_name, count, match_count };
      }
    } catch {
    }
  }
  if (!best || best.count <= 0) return null;
  return { schema: best.schema, table: best.table };
};

const fetchAmenityCounts = async (schema) => {
  const tables = await getSchemaTables(schema);
  const results = [];
  for (const tableKey of amenityTables) {
    const tableName = findAmenityTable(tables, tableKey);
    if (!tableName) {
      results.push({ tableName: tableKey, count: 0 });
      continue;
    }
    const { rows } = await pool.query(`SELECT COUNT(*)::int AS count FROM ${schema}.${tableName}`);
    results.push({ tableName: tableKey, count: rows[0]?.count ?? 0 });
  }
  return results.reduce((acc, item) => {
    acc[item.tableName] = item.count;
    return acc;
  }, {});
};

router.get('/home/summary', verifyToken, async (req, res) => {
  try {
    const role = String(req.user?.role || '').toLowerCase();
    const userCity = String(req.user?.city || '').toLowerCase();
    if (role === 'admin' && homeSummaryCache.payload && Date.now() - homeSummaryCache.ts < HOME_SUMMARY_TTL_MS && req.query.refresh !== '1') {
      return res.json(homeSummaryCache.payload);
    }
    const cityKeys = role === 'admin' ? Object.keys(citySchemaMap) : (userCity ? [userCity] : []);
    if (role !== 'admin' && !userCity) {
      return res.status(403).json({ message: 'Forbidden' });
    }
    const perCityEntries = [];
    for (const city of cityKeys) {
      let schema = citySchemaMap[city];
      let preferredTable = null;
      let preferredSchema = null;
      try {
        const qualified = getRoadTable(city);
        if (qualified && qualified.includes('.')) {
          const [qualifiedSchema, qualifiedTable] = qualified.split('.');
          preferredSchema = qualifiedSchema;
          preferredTable = qualifiedTable;
        }
      } catch {
      }
      if (preferredSchema && preferredSchema !== schema) {
        schema = preferredSchema;
      }
      try {
        let tables = await getSchemaTables(schema);
        let roadTable =
          preferredTable && tables.includes(preferredTable.toLowerCase())
            ? preferredTable
            : findRoadTable(tables, city);
        if (!roadTable && (!tables || tables.length === 0)) {
          const altSchema = await findSchemaForCity(city);
          if (altSchema && altSchema !== schema) {
            schema = altSchema;
            tables = await getSchemaTables(schema);
            roadTable =
              preferredTable && tables.includes(preferredTable.toLowerCase())
                ? preferredTable
                : findRoadTable(tables, city);
          }
        }
        if (!roadTable) {
          const globalMatch = await findRoadTableGlobal(city);
          if (globalMatch) {
            schema = globalMatch.schema;
            roadTable = globalMatch.table;
          }
        }
        if (city === "shahjahanpur") {
          try {
            const qualified = getRoadTable(city);
            if (qualified && qualified.includes('.')) {
              const [qualifiedSchema, qualifiedTable] = qualified.split('.');
              schema = qualifiedSchema;
              roadTable = qualifiedTable;
            }
          } catch {
          }
          const currentCount = await getTableRowCount(schema, roadTable);
          if (currentCount === 0) {
            roadTable = null;
          }
          const bestMatch = await findRoadTableGlobalByCount(city);
          if (bestMatch) {
            schema = bestMatch.schema;
            roadTable = bestMatch.table;
          }
          if (!roadTable) {
            const columnMatch = await findRoadTableByColumnsGlobal(city);
            if (columnMatch) {
              schema = columnMatch.schema;
              roadTable = columnMatch.table;
            }
          }
        }
        const [roadStats, amenities] = await Promise.all([
          fetchRoadStats(schema, city, { includeBreakdowns: false, includeUnmatched: false, tableName: roadTable }),
          fetchAmenityCounts(schema)
        ]);
        perCityEntries.push([city, { ...roadStats, amenities }]);
      } catch (err) {
        console.error(`Home summary error for ${city}:`, err.message);
        perCityEntries.push([city, {
          total_roads: 0,
          total_length_km: 0,
          total_wards: 0,
          total_zones: 0,
          above10m_count: 0,
          above10m_length_km: 0,
          amenities: {}
        }]);
      }
    }

    const perCity = Object.fromEntries(perCityEntries);

    const sumFields = [
      'total_roads',
      'total_length_km',
      'total_wards',
      'total_zones',
      'above10m_count',
      'above10m_length_km',
      'good_count',
      'moderate_count',
      'poor_count',
      'condition_unknown_count',
      'good_length_km',
      'moderate_length_km',
      'poor_length_km',
      'condition_unknown_length_km',
      'category_local_count',
      'category_collector_count',
      'category_sub_arterial_count',
      'category_arterial_count',
      'category_unknown_count',
      'category_local_length_km',
      'category_collector_length_km',
      'category_sub_arterial_length_km',
      'category_arterial_length_km',
      'category_unknown_length_km',
      'ownership_municipal_count',
      'ownership_municipal_length_km',
      'municipal_good_count',
      'municipal_moderate_count',
      'municipal_poor_count',
      'municipal_condition_unknown_count',
      'municipal_good_length_km',
      'municipal_moderate_length_km',
      'municipal_poor_length_km',
      'municipal_condition_unknown_length_km',
      'ownership_pwd_count',
      'ownership_pwd_length_km',
      'material_bitumen_count',
      'material_cc_count',
      'material_interlocking_count',
      'material_kachcha_count',
      'material_unknown_count',
      'material_bitumen_length_km',
      'material_cc_length_km',
      'material_interlocking_length_km',
      'material_kachcha_length_km',
      'material_unknown_length_km'
    ];

    const upTotalsRaw = cityKeys.reduce((acc, city) => {
      const data = perCity[city] || {};
      sumFields.forEach((field) => {
        acc[field] = (acc[field] || 0) + Number(data[field] || 0);
      });
      const amenities = data.amenities || {};
      Object.keys(amenities).forEach((k) => {
        acc.amenities[k] = (acc.amenities[k] || 0) + Number(amenities[k] || 0);
      });
      const merge = (target, items, key) => {
        (items || []).forEach((item) => {
          const label = item.label || 'Unknown';
          const value = Number(item[key] || 0);
          target[label] = (target[label] || 0) + value;
        });
      };
      merge(acc._ownershipCounts, data.ownership_breakdown, 'count');
      merge(acc._ownershipLengths, data.ownership_length_breakdown, 'length_km');
      merge(acc._conditionCounts, data.condition_breakdown, 'count');
      merge(acc._conditionLengths, data.condition_length_breakdown, 'length_km');
      merge(acc._materialCounts, data.material_breakdown, 'count');
      merge(acc._materialLengths, data.material_length_breakdown, 'length_km');
      merge(acc._categoryCounts, data.category_breakdown, 'count');
      merge(acc._categoryLengths, data.category_length_breakdown, 'length_km');
      return acc;
    }, {
      total_roads: 0,
      total_length_km: 0,
      total_wards: 0,
      total_zones: 0,
      above10m_count: 0,
      above10m_length_km: 0,
      good_count: 0,
      moderate_count: 0,
      poor_count: 0,
      condition_unknown_count: 0,
      good_length_km: 0,
      moderate_length_km: 0,
      poor_length_km: 0,
      condition_unknown_length_km: 0,
      category_local_count: 0,
      category_collector_count: 0,
      category_sub_arterial_count: 0,
      category_arterial_count: 0,
      category_unknown_count: 0,
      category_local_length_km: 0,
      category_collector_length_km: 0,
      category_sub_arterial_length_km: 0,
      category_arterial_length_km: 0,
      category_unknown_length_km: 0,
      ownership_municipal_count: 0,
      ownership_municipal_length_km: 0,
      municipal_good_count: 0,
      municipal_moderate_count: 0,
      municipal_poor_count: 0,
      municipal_condition_unknown_count: 0,
      municipal_good_length_km: 0,
      municipal_moderate_length_km: 0,
      municipal_poor_length_km: 0,
      municipal_condition_unknown_length_km: 0,
      ownership_pwd_count: 0,
      ownership_pwd_length_km: 0,
      material_bitumen_count: 0,
      material_cc_count: 0,
      material_interlocking_count: 0,
      material_kachcha_count: 0,
      material_unknown_count: 0,
      material_bitumen_length_km: 0,
      material_cc_length_km: 0,
      material_interlocking_length_km: 0,
      material_kachcha_length_km: 0,
      material_unknown_length_km: 0,
      amenities: {},
      _ownershipCounts: {},
      _ownershipLengths: {},
      _conditionCounts: {},
      _conditionLengths: {},
      _materialCounts: {},
      _materialLengths: {},
      _categoryCounts: {},
      _categoryLengths: {}
    });

    const mapToArray = (obj, keyName) => Object.entries(obj).map(([label, value]) => ({
      label,
      [keyName]: Number(value || 0)
    }));

    const upTotals = {
      ...upTotalsRaw,
      ownership_breakdown: mapToArray(upTotalsRaw._ownershipCounts, 'count'),
      ownership_length_breakdown: mapToArray(upTotalsRaw._ownershipLengths, 'length_km'),
      condition_breakdown: mapToArray(upTotalsRaw._conditionCounts, 'count'),
      condition_length_breakdown: mapToArray(upTotalsRaw._conditionLengths, 'length_km'),
      material_breakdown: mapToArray(upTotalsRaw._materialCounts, 'count'),
      material_length_breakdown: mapToArray(upTotalsRaw._materialLengths, 'length_km'),
      category_breakdown: mapToArray(upTotalsRaw._categoryCounts, 'count'),
      category_length_breakdown: mapToArray(upTotalsRaw._categoryLengths, 'length_km')
    };

    delete upTotals._ownershipCounts;
    delete upTotals._ownershipLengths;
    delete upTotals._conditionCounts;
    delete upTotals._conditionLengths;
    delete upTotals._materialCounts;
    delete upTotals._materialLengths;
    delete upTotals._categoryCounts;
    delete upTotals._categoryLengths;

    const payload = {
      generatedAt: new Date().toISOString(),
      cityOrder: cityKeys,
      perCity,
      upTotals
    };
    if (role === 'admin') {
      homeSummaryCache = { ts: Date.now(), payload };
    }
    res.json(payload);
  } catch (err) {
    console.error('Home summary error:', err);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.get('/:city/zone-summary', verifyToken, enforceCityScope(['city']), getZoneSummary);
router.get('/:city/ward-summary', verifyToken, enforceCityScope(['city']), getWardSummary);

router.get('/test-db', verifyToken, verifyRole('admin'), async (req, res) => {
  const { rows } = await pool.query('SELECT NOW()');
  res.json(rows);
});


// export const getZoneSummary = async (city) => {
//   const query = `
//     SELECT *
//     FROM lko_analysis.zone_development_summary_lnn
//     ORDER BY zone_name;
//   `;
//   const result = await pool.query(query);
//   return result.rows;
// };

export default router;
