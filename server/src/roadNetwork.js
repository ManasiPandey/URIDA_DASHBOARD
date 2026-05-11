/* Road network API: filters, search, summaries, analysis, and road details. */
import { pool } from "./config/db.js";
import express from "express";
import {
  citySchemaMap,
  getAmenityTable,
  getCityUtmEpsg,
  getCityOwnershipConfig,
} from "./config/cityConfig.js";
import { verifyToken, enforceCityScope } from "./middleware/authMiddleware.js";

const router = express.Router();

// Protect all road network routes and enforce city scoping
router.use(verifyToken);
router.use(enforceCityScope(['cityCode']));

/*
 |-------------------------------------------------------------|
 |   ALLOWED FILTER FIELDS                                     |
 |-------------------------------------------------------------|
*/
const allowedFilters = {
  gis_id: "gis_id",
  road_id: "road_id",
  zone_no: "zone_no",
  zone_name: "zone_name",
  ward_no: "ward_no",
  ward_name: "ward_name",
  ownership: "ownership",
  road_name: "road_name",
  condition: "condition",
  category: "category",
  material: "material",
  yoc: "yoc",
  cus_class: "cus_class",
  row_meter: "row_meter",
  carriage_w: "carriage_w",
  length_km: "length_km", // Added to support filtering by length
};

const allowedDrainFilters = {
  zone_no: "zone_no",
  zone_name: "zone_name",
  ward_no: "ward_no",
  ward_name: "ward_name",
  condition: "condition",
  material: "material",
  status: "status",
  type: "type",
};

const MUNICIPAL_REGEX = "(nagar\\s*nigam|nagarnigam|nagar\\s*nigam\\s*nidhi|municipal\\s*corporation|municipal\\s*corp|\\mnn\\M|\\mn\\.?n\\.?\\M|\\m[a-z]{1,6}nn\\M)";
const MUNICIPAL_NORM_REGEX = "^(ann|bnn|gkpnn|jnn|knn|lnn|mvnn|snn|nn)$";
const ENCROACHMENT_NN_OWNERSHIP_CODE = {
  agra: "ANN",
  lucknow: "LNN",
};

/*
 |-------------------------------------------------------------|
 |   SAFE FILTER BUILDER (PARAMETERIZED)                       |
 |-------------------------------------------------------------|
*/

function buildSafeFilter(filterString, allowedMap = allowedFilters) {
  const normalizedFilter = typeof filterString === "string" ? filterString.trim() : "";
  if (!normalizedFilter || normalizedFilter === "undefined" || normalizedFilter === "null") {
    return { text: "", values: [] };
  }
  console.log("buildSafeFilter received:", filterString);

  const parts = [];
  const values = [];

  const splitConditions = (input) => {
    const s = String(input || "");
    const out = [];
    let current = "";
    let inQuote = false;
    let parenDepth = 0;
    let betweenPending = false;
    let i = 0;

    const isWordBoundary = (ch) => !ch || /[^A-Za-z0-9_]/.test(ch);

    while (i < s.length) {
      const ch = s[i];

      if (ch === "'") {
        const next = s[i + 1];
        if (inQuote && next === "'") {
          current += "''";
          i += 2;
          continue;
        }
        inQuote = !inQuote;
        current += ch;
        i += 1;
        continue;
      }

      if (!inQuote) {
        if (ch === "(") parenDepth++;
        if (ch === ")") parenDepth--;

        const rest = s.slice(i);

        const betweenMatch = rest.match(/^(BETWEEN)\b/i);
        if (betweenMatch) {
          const before = s[i - 1];
          const after = s[i + betweenMatch[1].length];
          if (isWordBoundary(before) && isWordBoundary(after)) {
            betweenPending = true;
          }
          current += rest.slice(0, betweenMatch[1].length);
          i += betweenMatch[1].length;
          continue;
        }

        const andMatch = rest.match(/^\s+AND\s+/i);
        if (andMatch) {
          if (betweenPending) {
            betweenPending = false;
            current += andMatch[0];
            i += andMatch[0].length;
            continue;
          }
          // Only split if not inside parentheses
          if (parenDepth === 0) {
            const trimmed = current.trim();
            if (trimmed) out.push(trimmed);
            current = "";
            i += andMatch[0].length;
            continue;
          }
        }
      }

      current += ch;
      i += 1;
    }

    const trimmed = current.trim();
    if (trimmed) out.push(trimmed);
    return out;
  };

  // Helper to check if string has balanced outer parentheses
  const hasBalancedOuterParens = (str) => {
    if (!str.startsWith("(") || !str.endsWith(")")) return false;
    let depth = 0;
    for (let i = 0; i < str.length - 1; i++) { // stop before last char
      if (str[i] === "(") depth++;
      if (str[i] === ")") depth--;
      if (depth === 0) return false; // closed too early
    }
    return true;
  };

  // Helper to process a single condition string
  const processCondition = (condStr) => {
    condStr = condStr.trim();
    if (!condStr) return;

    // 0. Strip outer parentheses (recursively)
    while (hasBalancedOuterParens(condStr)) {
      condStr = condStr.slice(1, -1).trim();
    }

    // 1. Handle BETWEEN (e.g. "col BETWEEN val1 AND val2")
    // Revised Regex:
    // - Captures column name more permissively (handles quotes/spaces)
    // - Matches BETWEEN ... AND ...
    const betweenMatch = condStr.match(/^(.+?)\s+BETWEEN\s+(.+?)\s+AND\s+(.+)$/i);
    if (betweenMatch) {
      let col = betweenMatch[1].trim();
      let v1 = betweenMatch[2].trim();
      let v2 = betweenMatch[3].trim();

      // Clean up column name (remove quotes)
      col = col.replace(/^"|"$/g, "").replace(/^'|'$/g, "");

      const colKey = col.toLowerCase();
      if (allowedMap[colKey]) {
        const dbCol = allowedMap[colKey];
        // Remove quotes from values if present
        v1 = v1.replace(/^'|'$/g, "");
        v2 = v2.replace(/^'|'$/g, "");

        values.push(v1, v2);
        parts.push(`${dbCol} BETWEEN $${values.length - 1} AND $${values.length}`);
      } else {
        console.warn(`Filter column ignored (not allowed): ${col}`);
      }
      return true; // Handled
    }

    // 1.5 Handle IN (e.g. "col IN (val1, val2)")
    const inMatch = condStr.match(/^(.+?)\s+IN\s*\((.+)\)$/i);
    if (inMatch) {
      let col = inMatch[1].trim();
      const valStr = inMatch[2];

      // Clean up column name
      col = col.replace(/^"|"$/g, "").replace(/^'|'$/g, "");
      const colKey = col.toLowerCase();

      if (allowedMap[colKey]) {
        const dbCol = allowedMap[colKey];

        // Parse values safely (handle quotes and commas)
        const inValues = [];
        let currentVal = "";
        let inValQuote = false;
        for (let i = 0; i < valStr.length; i++) {
          const ch = valStr[i];
          if (ch === "'") inValQuote = !inValQuote;
          if (ch === ',' && !inValQuote) {
            inValues.push(currentVal.trim().replace(/^'|'$/g, ""));
            currentVal = "";
          } else {
            currentVal += ch;
          }
        }
        if (currentVal.trim()) inValues.push(currentVal.trim().replace(/^'|'$/g, ""));

        if (inValues.length > 0) {
          // Generate placeholders: $1, $2, etc.
          const placeholders = inValues.map(v => {
            values.push(v);
            return `$${values.length}`;
          });
          parts.push(`${dbCol} IN (${placeholders.join(", ")})`);
        }
      } else {
        console.warn(`Filter column ignored (not allowed): ${col}`);
      }
      return true;
    }

    // 2. Handle Binary Operators (=, <>, >, <, >=, <=, LIKE, ILIKE)
    // Revised Regex for permissive column matching
    const binaryMatch = condStr.match(/^(.+?)\s*(=|!=|<>|>|<|>=|<=|LIKE|ILIKE)\s*(.+)$/i);
    if (binaryMatch) {
      let col = binaryMatch[1].trim();
      const op = binaryMatch[2].toUpperCase();
      let val = binaryMatch[3].trim();

      // Clean up column name
      col = col.replace(/^"|"$/g, "").replace(/^'|'$/g, "");

      const colKey = col.toLowerCase();
      if (allowedFilters[colKey]) {
        const dbCol = allowedFilters[colKey];

        // Remove quotes from value
        val = val.replace(/^'|'$/g, "");

        values.push(val);
        parts.push(`${dbCol} ${op} $${values.length}`);
      } else {
        console.warn(`Filter column ignored (not allowed): ${col}`);
      }
      return true; // Handled
    }
    return false; // Not recognized
  };

  const conditions = splitConditions(filterString);
  conditions.forEach((cond) => processCondition(cond));

  console.log("buildSafeFilter result:", { text: parts.join(" AND "), values });
  return {
    text: parts.length > 0 ? parts.join(" AND ") : "",
    values
  };
}

/*
 |-------------------------------------------------------------|
 |   ROUTES                                                    |
 |-------------------------------------------------------------|
*/

async function getGeometryColumn(schema, table) {
  const q1 = `
    SELECT column_name
    FROM information_schema.columns
    WHERE table_schema = $1 AND table_name = $2 AND udt_name = 'geometry'
    LIMIT 1
  `;
  const r1 = await pool.query(q1, [schema, table]);
  if (r1.rows[0]?.column_name) return r1.rows[0].column_name;
  const q2 = `
    SELECT f_geometry_column
    FROM geometry_columns
    WHERE f_table_schema = $1 AND f_table_name = $2
    LIMIT 1
  `;
  const r2 = await pool.query(q2, [schema, table]);
  return r2.rows[0]?.f_geometry_column || "geom";
}

function parseQualified(qualified) {
  const [schema, table] = qualified.split(".");
  return { schema, table };
}

function normalizeAmenityType(type) {
  const t = String(type || "").toLowerCase();
  const map = {
    educationroad: "education",
    bankroad: "atm_bank",
    hospitalroad: "hospital",
    hotelroad: "hotel", // hotel
    metroroad: "metro",
    landmarkroad: "landmark",
    parkroad: "park",
    drainroad: "drain",
    bank: "atm_bank",
  };
  return map[t] || t;
}

async function findAmenityTable(schema, city, amenityType) {
  const type = String(amenityType).toLowerCase();
  const synonyms = {
    atm_bank: ["atm_bank", "atm", "bank"],
    education: ["education", "education_merge", "school", "college", "university"],
    hospital: ["hospital", "hospitals", "health", "clinic"],
    hotel: ["hotel", "hotels", "lodging"],
    metro: ["metro", "metro_station"],
    landmark: ["landmark", "land_mark"],
    park: ["park", "parks", "garden"],
    drain: ["drain", "drainage", "nallah", "nala"],
    post_office: ["post_office", "postoffice"],
  };
  const tokens = synonyms[type] || [type];
  const patterns = tokens.map(
    t => `%${city.toLowerCase()}%${t.toLowerCase()}%`
  );
  const clauses = patterns
    .map((_, i) => `lower(table_name) LIKE $${i + 2}`)
    .join(" OR ");
  const sql = `
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = $1
      AND table_type = 'BASE TABLE'
      AND (${clauses})
    ORDER BY length(table_name) ASC
    LIMIT 1
  `;
  const params = [schema, ...patterns];
  const res = await pool.query(sql, params);
  if (res.rows[0]?.table_name) return res.rows[0].table_name;

  // Fallback 2: search by amenity tokens only (without city in name)
  const tokenClauses = tokens
    .map((t, i) => `lower(table_name) LIKE $${i + 2}`)
    .join(" OR ");
  const tokenSql = `
    SELECT table_name
    FROM information_schema.tables
    WHERE table_schema = $1
      AND table_type = 'BASE TABLE'
      AND (${tokenClauses})
    ORDER BY length(table_name) ASC
    LIMIT 1
  `;
  const tokenParams = [schema, ...tokens.map(t => `%${t.toLowerCase()}%`)];
  const res2 = await pool.query(tokenSql, tokenParams);
  return res2.rows[0]?.table_name || null;
}

const drainTableCache = new Map();
const tableColumnsCache = new Map();

const resolveColumn = (columnMap, candidates) => {
  for (const candidate of candidates) {
    const match = columnMap.get(candidate.toLowerCase());
    if (match) return match;
  }
  return null;
};

const quoteIdentifier = (value) => `"${String(value).replace(/"/g, '""')}"`;

const quoteLiteral = (value) => `'${String(value).replace(/'/g, "''")}'`;

const buildOwnershipClause = (city, ownershipTextExpr, ownershipNormExpr) => {
  const config = getCityOwnershipConfig(city);
  if (!config) {
    return { clause: "TRUE", params: [] };
  }
  if (config.mode === "values") {
    const values = (config.values || [])
      .map((v) => String(v || "").trim())
      .filter(Boolean);
    if (values.length === 0) {
      return { clause: "FALSE", params: [] };
    }
    const normalized = values.map((v) => v.toLowerCase().replace(/[^a-z0-9]/g, ""));
    const placeholders = normalized.map((_, i) => `$${i + 1}`).join(", ");
    return {
      clause: `${ownershipNormExpr} IN (${placeholders})`,
      params: normalized,
    };
  }
  if (config.mode === "regex") {
    const clauses = [];
    const params = [];
    if (config.normRegex) {
      params.push(config.normRegex);
      clauses.push(`${ownershipNormExpr} ~* $${params.length}`);
    }
    if (config.regex) {
      params.push(config.regex);
      clauses.push(`${ownershipTextExpr} ~* $${params.length}`);
    }
    if (clauses.length === 0) {
      return { clause: "TRUE", params: [] };
    }
    return { clause: `(${clauses.join(" OR ")})`, params };
  }
  return { clause: "TRUE", params: [] };
};

const buildOwnershipClauseLiteral = (city, ownershipTextExpr, ownershipNormExpr) => {
  const config = getCityOwnershipConfig(city);
  if (!config) return "TRUE";
  if (config.mode === "values") {
    const values = (config.values || [])
      .map((v) => String(v || "").trim())
      .filter(Boolean)
      .map((v) => v.toLowerCase().replace(/[^a-z0-9]/g, ""));
    if (values.length === 0) return "FALSE";
    const literals = values.map(quoteLiteral).join(", ");
    return `${ownershipNormExpr} IN (${literals})`;
  }
  if (config.mode === "regex") {
    const clauses = [];
    if (config.normRegex) {
      clauses.push(`${ownershipNormExpr} ~* ${quoteLiteral(config.normRegex)}`);
    }
    if (config.regex) {
      clauses.push(`${ownershipTextExpr} ~* ${quoteLiteral(config.regex)}`);
    }
    if (clauses.length === 0) return "TRUE";
    return `(${clauses.join(" OR ")})`;
  }
  return "TRUE";
};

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

const tableExists = async (schema, table) => {
  const { rows } = await pool.query(
    `SELECT 1 FROM information_schema.tables WHERE table_schema = $1 AND table_name = $2 LIMIT 1`,
    [schema, table]
  );
  return rows.length > 0;
};

const roadTableCache = new Map();

const resolveRoadTable = async (cityCode) => {
  const cityKey = String(cityCode || "").toLowerCase().trim();
  if (!cityKey) return null;
  if (roadTableCache.has(cityKey)) return roadTableCache.get(cityKey);

  const schema = citySchemaMap[cityKey];
  if (!schema) {
    roadTableCache.set(cityKey, null);
    return null;
  }

  const candidates = [
    `${cityKey}_road_net`,
    `${cityKey}_road_network`,
    `${cityKey}_road`,
    `road_net_${cityKey}`,
    `road_network_${cityKey}`,
    `road_${cityKey}`,
  ];

  for (const table of candidates) {
    if (await tableExists(schema, table)) {
      const resolved = { schema, table, qualified: `${schema}.${table}` };
      roadTableCache.set(cityKey, resolved);
      return resolved;
    }
  }

  const schemaMatch = await pool.query(
    `SELECT table_name
     FROM information_schema.tables
     WHERE table_schema = $1
       AND table_type = 'BASE TABLE'
       AND table_name ILIKE $2
       AND table_name ILIKE '%road%'
     ORDER BY length(table_name) ASC
     LIMIT 1`,
    [schema, `%${cityKey}%`]
  );
  if (schemaMatch.rows[0]?.table_name) {
    const table = schemaMatch.rows[0].table_name;
    const resolved = { schema, table, qualified: `${schema}.${table}` };
    roadTableCache.set(cityKey, resolved);
    return resolved;
  }

  const columnFallback = await pool.query(
    `SELECT table_name
     FROM information_schema.columns
     WHERE table_schema = $1
     GROUP BY table_name
     HAVING
       bool_or(lower(column_name) IN ('road_id', 'gis_id'))
       AND bool_or(lower(column_name) IN ('geom', 'geometry', 'the_geom', 'wkb_geometry', 'geom_4326'))
     ORDER BY length(table_name) ASC
     LIMIT 1`,
    [schema]
  );
  if (columnFallback.rows[0]?.table_name) {
    const table = columnFallback.rows[0].table_name;
    const resolved = { schema, table, qualified: `${schema}.${table}` };
    roadTableCache.set(cityKey, resolved);
    return resolved;
  }

  const globalMatch = await pool.query(
    `SELECT table_schema, table_name
     FROM information_schema.tables
     WHERE table_type = 'BASE TABLE'
       AND table_name ILIKE $1
       AND table_name ILIKE '%road%'
     ORDER BY (table_schema = $2) DESC, length(table_name) ASC
     LIMIT 1`,
    [`%${cityKey}%`, schema]
  );
  if (globalMatch.rows[0]?.table_name) {
    const table = globalMatch.rows[0].table_name;
    const resolved = {
      schema: globalMatch.rows[0].table_schema,
      table,
      qualified: `${globalMatch.rows[0].table_schema}.${table}`,
    };
    roadTableCache.set(cityKey, resolved);
    return resolved;
  }

  roadTableCache.set(cityKey, null);
  return null;
};

const ensureUnderdevelopedView = async (city, options = {}) => {
  const { refresh = false } = options;
  const cityKey = String(city || "").toLowerCase().trim();
  const roadInfo = await resolveRoadTable(cityKey);
  if (!roadInfo) {
    const err = new Error("Road table not found");
    err.status = 404;
    throw err;
  }
  const { schema, table } = roadInfo;
  const columns = await getTableColumns(schema, table);
  const roadIdCol = resolveColumn(columns, ["road_id", "gis_id", "gid", "objectid", "fid", "roadid", "id"]);
  const ownershipCol = resolveColumn(columns, ["ownership", "road_ownership", "road_owner", "road_own", "owner"]);
  const materialCol = resolveColumn(columns, ["material", "road_material", "surface", "road_surface", "surf_type", "surf", "surface_type", "surface_typ", "road_mat"]);
  const conditionCol = resolveColumn(columns, ["condition", "road_condition", "cond", "road_cond", "roadcondition", "condi"]);
  const geomCol = await getGeometryColumn(schema, table);

  if (!roadIdCol || !ownershipCol || !materialCol || !conditionCol || !geomCol) {
    const err = new Error("Required columns not found in road table");
    err.status = 400;
    throw err;
  }

  const mvName = `mv_${cityKey}_underdeveloped_analysis`;
  const mvQualified = `${quoteIdentifier(schema)}.${quoteIdentifier(mvName)}`;
  const tableQualified = `${quoteIdentifier(schema)}.${quoteIdentifier(table)}`;

  const ownershipExpr = quoteIdentifier(ownershipCol);
  const materialExpr = quoteIdentifier(materialCol);
  const conditionExpr = quoteIdentifier(conditionCol);
  const roadIdExpr = quoteIdentifier(roadIdCol);
  const geomExpr = quoteIdentifier(geomCol);

  const ownershipTextExpr = `COALESCE(${ownershipExpr}::text, '')`;
  const ownershipNormExpr = `regexp_replace(lower(${ownershipTextExpr}), '[^a-z0-9]', '', 'g')`;
  const materialTextExpr = `COALESCE(${materialExpr}::text, '')`;
  const conditionTextExpr = `COALESCE(${conditionExpr}::text, '')`;
  const materialNormExpr = `regexp_replace(lower(${materialTextExpr}), '[^a-z0-9]', '', 'g')`;
  const conditionNormExpr = `regexp_replace(lower(${conditionTextExpr}), '[^a-z0-9]', '', 'g')`;

  const isDevMaterial = `(${materialNormExpr} IN ('bitumen','cc','interlocking','cobalt') OR ${materialNormExpr} LIKE 'bitum%')`;
  const isBoe = `(${materialNormExpr} LIKE 'boe%')`;
  const isKachcha = `(${materialNormExpr} LIKE 'kach%')`;
  const isGood = `(${conditionNormExpr} LIKE 'good%')`;
  const isModerate = `(${conditionNormExpr} LIKE 'mod%')`;
  const isPoor = `(${conditionNormExpr} LIKE 'poor%')`;

  const classificationExpr = `CASE
    WHEN ${isDevMaterial} AND ${isGood} THEN 'Developed'
    WHEN (${isDevMaterial} AND (${isModerate} OR ${isPoor})) OR ${isBoe} THEN 'Underdeveloped'
    WHEN ${isKachcha} THEN 'Non-Developed'
    ELSE NULL
  END`;

  const ownershipClause = buildOwnershipClauseLiteral(
    cityKey,
    ownershipTextExpr,
    ownershipNormExpr
  );

  const tableSrid = await getTableSRID(schema, table, geomCol);
  let geomSelect = `ST_Force2D(${geomExpr})`;
  if (tableSrid && tableSrid > 0 && tableSrid !== 4326) {
    geomSelect = `ST_Transform(${geomExpr}, 4326)`;
  } else if (!tableSrid || tableSrid === 0) {
    const utmSrid = getCityUtmEpsg(cityKey);
    geomSelect = `ST_Transform(ST_SetSRID(${geomExpr}, ${utmSrid}), 4326)`;
  }

  const existsQ = `
    SELECT 1 FROM pg_matviews WHERE schemaname = $1 AND matviewname = $2
  `;
  const exists = await pool.query(existsQ, [schema, mvName]);

  if (exists.rowCount === 0) {
    const createSql = `
      CREATE MATERIALIZED VIEW ${mvQualified} AS
      SELECT
        ${roadIdExpr} AS road_id,
        ${ownershipExpr} AS ownership,
        ${materialExpr} AS material,
        ${conditionExpr} AS condition,
        ${geomSelect} AS geom,
        ${classificationExpr} AS classification
      FROM ${tableQualified}
      WHERE ${ownershipClause}
        AND (${classificationExpr}) IS NOT NULL
    `;
    await pool.query(createSql);
    const indexName = `idx_${cityKey}_underdeveloped_geom`;
    const indexSql = `
      CREATE INDEX IF NOT EXISTS ${quoteIdentifier(indexName)} ON ${mvQualified} USING GIST(geom)
    `;
    await pool.query(indexSql);
  } else if (refresh) {
    await pool.query(`REFRESH MATERIALIZED VIEW ${mvQualified}`);
  }

  return { schema, mvName, mvQualified };
};

const ensureStreetLightView = async (city) => {
  const cityKey = String(city || "").toLowerCase().trim();
  let roadInfo = await resolveRoadTable(cityKey);
  if (!roadInfo) {
    const schema = citySchemaMap[cityKey];
    if (schema) {
      const table = `${cityKey}_road_net`;
      if (await tableExists(schema, table)) {
        roadInfo = { schema, table, qualified: `${schema}.${table}` };
      }
    }
  }
  if (!roadInfo) {
    const exactTable = `${cityKey}_road_net`;
    const exactMatch = await pool.query(
      `SELECT table_schema, table_name
       FROM information_schema.tables
       WHERE table_type = 'BASE TABLE'
         AND table_name = $1
       LIMIT 1`,
      [exactTable]
    );
    if (exactMatch.rows[0]?.table_name) {
      const schema = exactMatch.rows[0].table_schema;
      const table = exactMatch.rows[0].table_name;
      roadInfo = { schema, table, qualified: `${schema}.${table}` };
    }
  }
  if (!roadInfo) {
    const err = new Error("Road table not found");
    err.status = 404;
    throw err;
  }

  const { schema: roadSchema, table: roadTable } = roadInfo;
  const roadGeomCol = await getGeometryColumn(roadSchema, roadTable);
  if (!roadGeomCol) {
    const err = new Error("Road geometry column not found");
    err.status = 500;
    throw err;
  }
  const columns = await getTableColumns(roadSchema, roadTable);
  const ownershipCol = resolveColumn(columns, ["ownership", "road_ownership", "road_owner", "road_own", "owner"]);
  const streetLightCol = resolveColumn(columns, ["strt_slr_l", "street_light", "streetlight", "street_lights", "street_light_status", "strt_slr", "street_lit"]);
  if (!streetLightCol) {
    const err = new Error("Street light column not found");
    err.status = 400;
    throw err;
  }

  const ownershipExpr = ownershipCol ? quoteIdentifier(ownershipCol) : "NULL";
  const streetExpr = quoteIdentifier(streetLightCol);
  const ownershipTextExpr = `COALESCE(${ownershipExpr}::text, '')`;
  const ownershipNormExpr = `regexp_replace(lower(${ownershipTextExpr}), '[^a-z0-9]', '', 'g')`;
  const municipalMatch = `(${ownershipNormExpr} LIKE '%nagarnigam%' OR ${ownershipNormExpr} LIKE '%nagarnigamnidhi%' OR ${ownershipNormExpr} LIKE '%municipalcorporation%' OR ${ownershipNormExpr} LIKE '%municipalcorp%' OR ${ownershipNormExpr} ~* '${MUNICIPAL_NORM_REGEX}' OR ${ownershipTextExpr} ~* '${MUNICIPAL_REGEX}')`;

  const mvName = `${roadSchema}.mv_${cityKey}_street_light`;
  const mvShort = mvName.split(".")[1];
  const metaTable = `${roadSchema}.mv_refresh_meta`;

  const metaSql = `
    CREATE TABLE IF NOT EXISTS ${metaTable} (
      view_name text PRIMARY KEY,
      last_refresh timestamptz NOT NULL
    )
  `;
  await pool.query(metaSql);

  const existsQ = `
    SELECT 1 FROM pg_matviews WHERE schemaname = $1 AND matviewname = $2
  `;
  const exists = await pool.query(existsQ, [roadSchema, mvShort]);

  if (exists.rowCount === 0) {
    const createSql = `
      CREATE MATERIALIZED VIEW ${mvName} AS
      SELECT
        ${ownershipExpr} AS ownership,
        CASE
          WHEN ${streetExpr}::text = 'Yes' THEN 'ILLUMINATED'
          WHEN ${streetExpr}::text = 'No' THEN 'NON_ILLUMINATED'
          ELSE 'OTHERS'
        END AS illumination_status,
        ST_Transform(
          ST_Force2D(
            CASE
              WHEN ST_SRID(${quoteIdentifier(roadGeomCol)}) = 0 THEN ST_SetSRID(${quoteIdentifier(roadGeomCol)}, 4326)
              ELSE ${quoteIdentifier(roadGeomCol)}
            END
          ),
          4326
        ) AS geom
      FROM ${roadSchema}.${roadTable} r
      WHERE ${municipalMatch}
    `;
    await pool.query(createSql);
    await pool.query(
      `CREATE INDEX IF NOT EXISTS idx_${cityKey}_street_light_status ON ${mvName} (illumination_status)`
    );
    await pool.query(
      `CREATE INDEX IF NOT EXISTS idx_${cityKey}_street_light_owner ON ${mvName} (ownership)`
    );
    await pool.query(
      `CREATE INDEX IF NOT EXISTS idx_${cityKey}_street_light_geom ON ${mvName} USING GIST(geom)`
    );
    await pool.query(
      `INSERT INTO ${metaTable} (view_name, last_refresh)
       VALUES ($1, NOW())
       ON CONFLICT (view_name) DO UPDATE SET last_refresh = EXCLUDED.last_refresh`,
      [mvShort]
    );
  } else {
    const metaRes = await pool.query(
      `SELECT last_refresh FROM ${metaTable} WHERE view_name = $1`,
      [mvShort]
    );
    const lastRefresh = metaRes.rows[0]?.last_refresh ? new Date(metaRes.rows[0].last_refresh) : null;
    const now = new Date();
    const needsRefresh = !lastRefresh || (now.getTime() - lastRefresh.getTime()) > 14 * 24 * 60 * 60 * 1000;
    if (needsRefresh) {
      await pool.query(`REFRESH MATERIALIZED VIEW ${mvName}`);
      await pool.query(
        `INSERT INTO ${metaTable} (view_name, last_refresh)
         VALUES ($1, NOW())
         ON CONFLICT (view_name) DO UPDATE SET last_refresh = EXCLUDED.last_refresh`,
        [mvShort]
      );
    }
  }

  return { mvName, mvShort, roadSchema };
};

const ensureEncroachmentSummaryView = async (city, options = {}) => {
  const { refresh = false } = options;
  const cityKey = String(city || "").toLowerCase().trim();
  const ownershipCode = ENCROACHMENT_NN_OWNERSHIP_CODE[cityKey];
  if (!ownershipCode) {
    const err = new Error("Encroachment analysis is configured only for Nagar Nigam mapped cities");
    err.status = 400;
    throw err;
  }

  const roadInfo = await resolveRoadTable(cityKey);
  if (!roadInfo) {
    const err = new Error("Road table not found");
    err.status = 404;
    throw err;
  }

  const { schema, table } = roadInfo;
  const columns = await getTableColumns(schema, table);
  const roadIdCol = resolveColumn(columns, ["road_id", "gis_id", "gid", "objectid", "fid", "roadid", "id"]);
  const zoneCol = resolveColumn(columns, ["zone_no", "zone", "zoneid", "zone_id", "z_no"]);
  const ownershipCol = resolveColumn(columns, ["ownership", "road_ownership", "road_owner", "road_own", "owner"]);
  const rowAprCol = resolveColumn(columns, ["row_apr", "surveyed_row", "row_surveyed", "rowapr"]);
  const rowMeterCol = resolveColumn(columns, ["row_meter", "standard_row", "row_std", "rowmeter"]);
  if (!roadIdCol || !zoneCol || !ownershipCol || !rowAprCol || !rowMeterCol) {
    const err = new Error("Required columns not found in road table");
    err.status = 400;
    throw err;
  }

  const mvName = `mv_${cityKey}_encroachment_summary`;
  const mvQualified = `${quoteIdentifier(schema)}.${quoteIdentifier(mvName)}`;
  const tableQualified = `${quoteIdentifier(schema)}.${quoteIdentifier(table)}`;
  const roadIdExpr = quoteIdentifier(roadIdCol);
  const zoneExpr = quoteIdentifier(zoneCol);
  const ownershipExpr = quoteIdentifier(ownershipCol);
  const rowAprExpr = quoteIdentifier(rowAprCol);
  const rowMeterExpr = quoteIdentifier(rowMeterCol);
  const ownershipCodeLiteral = quoteLiteral(ownershipCode);
  const ownershipFilter = `lower(trim(COALESCE(${ownershipExpr}::text, ''))) = lower(${ownershipCodeLiteral})`;
  const baseFilter = `${ownershipFilter}
    AND ${rowAprExpr} IS NOT NULL
    AND ${rowMeterExpr} IS NOT NULL`;
  const zoneTextExpr = `COALESCE(NULLIF(trim(${zoneExpr}::text), ''), 'UNKNOWN')`;

  const existsQ = `
    SELECT 1 FROM pg_matviews WHERE schemaname = $1 AND matviewname = $2
  `;
  const exists = await pool.query(existsQ, [schema, mvName]);

  if (exists.rowCount === 0) {
    const createSql = `
      CREATE MATERIALIZED VIEW ${mvQualified} AS
      SELECT
        ${zoneTextExpr} AS zone_no,
        COUNT(DISTINCT ${roadIdExpr})::int AS total_roads,
        COUNT(DISTINCT CASE WHEN ${rowAprExpr} < ${rowMeterExpr} THEN ${roadIdExpr} END)::int AS encroached_roads,
        ROUND(
          CASE
            WHEN COUNT(DISTINCT ${roadIdExpr}) = 0 THEN 0
            ELSE (
              COUNT(DISTINCT CASE WHEN ${rowAprExpr} < ${rowMeterExpr} THEN ${roadIdExpr} END)::numeric
              * 100.0
            ) / COUNT(DISTINCT ${roadIdExpr})::numeric
          END,
          2
        )::numeric(10,2) AS encroachment_percentage
      FROM ${tableQualified}
      WHERE ${baseFilter}
      GROUP BY 1
    `;
    await pool.query(createSql);
    await pool.query(
      `CREATE INDEX IF NOT EXISTS ${quoteIdentifier(`idx_${cityKey}_encroachment_zone`)} ON ${mvQualified} (zone_no)`
    );
  } else if (refresh) {
    await pool.query(`REFRESH MATERIALIZED VIEW ${mvQualified}`);
  }

  return {
    schema,
    table,
    mvName,
    mvQualified,
    ownershipCode,
    zoneCol,
    ownershipCol,
    rowAprCol,
    rowMeterCol,
  };
};

const resolveDrainTable = async (cityCode) => {
  const cityKey = String(cityCode || "").toLowerCase().trim();
  if (!cityKey) return null;
  if (drainTableCache.has(cityKey)) return drainTableCache.get(cityKey);
  const schema = citySchemaMap[cityKey];
  if (!schema) return null;
  const tableOverride = cityKey === "ayodhya" ? "ann_drain" : null;
  if (tableOverride && (await tableExists(schema, tableOverride))) {
    const resolved = { schema, table: tableOverride, qualified: `${schema}.${tableOverride}` };
    drainTableCache.set(cityKey, resolved);
    return resolved;
  }
  const candidates = [
    `${cityKey}_drain`,
    `${cityKey}_drain_net`,
    `${cityKey}_drain_network`,
    `${cityKey}_drainage`,
  ];
  for (const table of candidates) {
    if (await tableExists(schema, table)) {
      const resolved = { schema, table, qualified: `${schema}.${table}` };
      drainTableCache.set(cityKey, resolved);
      return resolved;
    }
  }
  const fallback = await findAmenityTable(schema, cityKey, "drain");
  if (fallback) {
    const resolved = { schema, table: fallback, qualified: `${schema}.${fallback}` };
    drainTableCache.set(cityKey, resolved);
    return resolved;
  }
  drainTableCache.set(cityKey, null);
  return null;
};

async function getTableSRID(schema, table, geomCol) {
  // Try to get SRID from geometry_columns first
  const q1 = `SELECT srid FROM geometry_columns WHERE f_table_schema = $1 AND f_table_name = $2 AND f_geometry_column = $3`;
  try {
    const r1 = await pool.query(q1, [schema, table, geomCol]);
    if (r1.rows.length > 0) return r1.rows[0].srid;
  } catch (e) {
    // ignore
  }
  // Fallback to querying the table
  const q2 = `SELECT ST_SRID(${geomCol}) as srid FROM ${schema}.${table} LIMIT 1`;
  try {
    const r2 = await pool.query(q2);
    return r2.rows[0]?.srid || 0;
  } catch (e) {
    return 0;
  }
}

async function detectSridFromSample(schema, table, geomCol, utmSrid) {
  const q = `
    SELECT 
      ST_X(ST_PointOnSurface(${geomCol})) AS x,
      ST_Y(ST_PointOnSurface(${geomCol})) AS y
    FROM ${schema}.${table}
    WHERE ${geomCol} IS NOT NULL
    LIMIT 1
  `;
  try {
    const r = await pool.query(q);
    const x = Number(r.rows[0]?.x);
    const y = Number(r.rows[0]?.y);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    const ax = Math.abs(x);
    const ay = Math.abs(y);
    if (ax <= 180 && ay <= 90) return 4326;
    if (ax <= 1000000 && ay <= 10000000) {
      try {
        const qUtm = `
          SELECT
            ST_X(ST_Transform(ST_SetSRID(ST_PointOnSurface(${geomCol}), 32643), 4326)) AS lon43,
            ST_Y(ST_Transform(ST_SetSRID(ST_PointOnSurface(${geomCol}), 32643), 4326)) AS lat43,
            ST_X(ST_Transform(ST_SetSRID(ST_PointOnSurface(${geomCol}), 32644), 4326)) AS lon44,
            ST_Y(ST_Transform(ST_SetSRID(ST_PointOnSurface(${geomCol}), 32644), 4326)) AS lat44
          FROM ${schema}.${table}
          WHERE ${geomCol} IS NOT NULL
          LIMIT 1
        `;
        const utmRes = await pool.query(qUtm);
        const row = utmRes.rows[0] || {};
        const lon43 = Number(row.lon43);
        const lat43 = Number(row.lat43);
        const lon44 = Number(row.lon44);
        const lat44 = Number(row.lat44);

        const inIndia = (lon, lat) =>
          Number.isFinite(lon) &&
          Number.isFinite(lat) &&
          lon >= 68 &&
          lon <= 98 &&
          lat >= 6 &&
          lat <= 38;

        const inZone43 = inIndia(lon43, lat43) && lon43 >= 72 && lon43 < 78;
        const inZone44 = inIndia(lon44, lat44) && lon44 >= 78 && lon44 < 84;

        if (inZone43 && !inZone44) return 32643;
        if (inZone44 && !inZone43) return 32644;
      } catch { }
      if (utmSrid) return utmSrid;
    }
    if (ax <= 20037508 && ay <= 20037508) return 3857;
    return null;
  } catch (e) {
    return null;
  }
}

// 🔟 GET DISTINCT VALUES FOR COLUMN (Generic, with Filter) - Moved to top
router.get("/:cityCode/distinct/:column", async (req, res) => {
  console.log(`DISTINCT ROUTE CALLED: ${req.params.cityCode} - ${req.params.column} - Filter: ${req.query.filter}`);
  try {
    const { cityCode, column } = req.params;
    const { filter } = req.query;
    const tableInfo = await resolveRoadTable(cityCode);
    if (!tableInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const table = tableInfo.qualified;

    // Validate column
    const colKey = column.toLowerCase();
    if (!allowedFilters[colKey]) {
      console.warn(`Invalid column requested: ${colKey}`);
      return res.status(400).json({ error: "Invalid column" });
    }
    const dbCol = allowedFilters[colKey];

    // Build filter
    const { text, values } = buildSafeFilter(filter);
    const whereScope = text ? `AND ${text}` : "";

    const sql = `
      SELECT DISTINCT ${dbCol} as value
      FROM ${table}
      WHERE ${dbCol} IS NOT NULL
      ${whereScope}
      ORDER BY ${dbCol}
    `;

    const result = await pool.query(sql, values);
    res.json(result.rows.map(r => r.value));
  } catch (err) {
    console.error(`Error fetching distinct ${column}:`, err);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/:cityCode/drain/zones", async (req, res) => {
  try {
    const { cityCode } = req.params;
    const drainInfo = await resolveDrainTable(cityCode);
    if (!drainInfo) {
      return res.json([]);
    }
    const { schema, table } = drainInfo;
    const tableRef = `${schema}.${table}`;
    const colMap = await getTableColumns(schema, table);
    const zoneNoCol = resolveColumn(colMap, ["zone_no", "zoneno", "zone"]);
    const zoneNameCol = resolveColumn(colMap, ["zone_name", "zonename", "zone_nm"]);
    if (!zoneNoCol) {
      return res.json([]);
    }
    const zoneNoExpr = zoneNoCol;
    const zoneNameExpr = zoneNameCol ? zoneNameCol : null;
    const nameExpr = zoneNameExpr
      ? `COALESCE(NULLIF(trim(${zoneNameExpr}::text), ''), 'Zone ' || ${zoneNoExpr}::text)`
      : `'Zone ' || ${zoneNoExpr}::text`;
    const sql = `
      SELECT DISTINCT
        ${zoneNoExpr} AS zone_no,
        ${zoneNameExpr ? `${zoneNameExpr} AS zone_name,` : ""}
        ${nameExpr} AS name
      FROM ${tableRef}
      WHERE ${zoneNoExpr} IS NOT NULL
      ORDER BY name;
    `;
    const result = await pool.query(sql);
    res.json(result.rows);
  } catch (err) {
    console.error("Error fetching drain zones:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/:cityCode/drain/wards", async (req, res) => {
  try {
    const { cityCode } = req.params;
    const { zone, zone_name, zone_no } = req.query;
    const drainInfo = await resolveDrainTable(cityCode);
    if (!drainInfo) {
      return res.json([]);
    }
    const { schema, table } = drainInfo;
    const tableRef = `${schema}.${table}`;
    const colMap = await getTableColumns(schema, table);
    const wardNoCol = resolveColumn(colMap, ["ward_no", "wardno", "ward", "ward_number"]);
    if (!wardNoCol) {
      return res.json([]);
    }
    const wardNameCol = resolveColumn(colMap, ["ward_name", "wardname", "ward_nm"]);
    const zoneNameCol = resolveColumn(colMap, ["zone_name", "zonename", "zone_nm"]);
    const zoneNoCol = resolveColumn(colMap, ["zone_no", "zoneno", "zone"]);
    const selectParts = [`${wardNoCol} AS ward_no`];
    if (wardNameCol) {
      selectParts.push(`${wardNameCol} AS ward_name`);
    }
    const nameExpr = wardNameCol
      ? `COALESCE(NULLIF(trim(${wardNameCol}::text), ''), 'Ward ' || ${wardNoCol}::text)`
      : `'Ward ' || ${wardNoCol}::text`;
    selectParts.push(`${nameExpr} AS name`);
    const whereParts = [`${wardNoCol} IS NOT NULL`];
    const params = [];
    const zoneNameInput = zone_name || "";
    const zoneNoInput = zone_no || "";
    const zoneFallback = zone && zone !== "undefined" && zone !== "null" ? zone : "";
    const zoneConditions = [];
    if (zoneNameCol && (zoneNameInput || zoneFallback)) {
      params.push(zoneNameInput || zoneFallback);
      zoneConditions.push(`${zoneNameCol} = $${params.length}`);
    }
    if (zoneNoCol && (zoneNoInput || zoneFallback)) {
      params.push(zoneNoInput || zoneFallback);
      zoneConditions.push(`${zoneNoCol} = $${params.length}`);
    }
    if (zoneConditions.length > 0) {
      whereParts.push(`(${zoneConditions.join(" OR ")})`);
    }
    const sql = `
      SELECT DISTINCT ${selectParts.join(", ")}
      FROM ${tableRef}
      WHERE ${whereParts.join(" AND ")}
      ORDER BY ${wardNoCol};
    `;
    const result = await pool.query(sql, params);
    res.json(result.rows);
  } catch (err) {
    console.error("Error fetching drain wards:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/:cityCode/drain/distinct/:column", async (req, res) => {
  try {
    const { cityCode, column } = req.params;
    const { filter } = req.query;
    const colKey = String(column || "").toLowerCase();
    if (!allowedDrainFilters[colKey]) {
      return res.status(400).json({ error: "Invalid column" });
    }
    const drainInfo = await resolveDrainTable(cityCode);
    if (!drainInfo) {
      return res.json([]);
    }
    const { schema, table } = drainInfo;
    const tableRef = `${schema}.${table}`;
    const colMap = await getTableColumns(schema, table);
    const resolvedCols = {
      zone_no: resolveColumn(colMap, ["zone_no", "zoneno", "zone"]),
      zone_name: resolveColumn(colMap, ["zone_name", "zonename", "zone_nm"]),
      ward_no: resolveColumn(colMap, ["ward_no", "wardno", "ward", "ward_number"]),
      ward_name: resolveColumn(colMap, ["ward_name", "wardname", "ward_nm"]),
      condition: resolveColumn(colMap, ["condition", "drain_condition"]),
      material: resolveColumn(colMap, ["material", "drain_material"]),
      status: resolveColumn(colMap, ["status", "drain_status"]),
      type: resolveColumn(colMap, ["type", "drain_type"]),
    };
    const targetCol = resolvedCols[colKey];
    if (!targetCol) {
      return res.json([]);
    }
    const allowedMap = {};
    Object.entries(resolvedCols).forEach(([key, value]) => {
      if (value) allowedMap[key] = value;
    });
    const { text, values } = buildSafeFilter(filter, allowedMap);
    const whereScope = text ? `WHERE ${text}` : "";
    const sql = `
      SELECT DISTINCT ${targetCol} as value
      FROM ${tableRef}
      ${whereScope}
      ORDER BY ${targetCol}
    `;
    const result = await pool.query(sql, values);
    res.json(result.rows.map((r) => r.value).filter((v) => v !== null && String(v).trim() !== ""));
  } catch (err) {
    console.error("Error fetching drain distinct values:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/:cityCode/drain/details", async (req, res) => {
  try {
    const { cityCode } = req.params;
    const { filter, include_geom } = req.query;
    const drainInfo = await resolveDrainTable(cityCode);
    if (!drainInfo) {
      return res.json([]);
    }
    const { schema, table } = drainInfo;
    const tableRef = `${schema}.${table}`;
    const colMap = await getTableColumns(schema, table);
    const geomCol = await getGeometryColumn(schema, table);
    const resolvedCols = {
      zone_no: resolveColumn(colMap, ["zone_no", "zoneno", "zone"]),
      zone_name: resolveColumn(colMap, ["zone_name", "zonename", "zone_nm"]),
      ward_no: resolveColumn(colMap, ["ward_no", "wardno", "ward", "ward_number"]),
      ward_name: resolveColumn(colMap, ["ward_name", "wardname", "ward_nm"]),
      type: resolveColumn(colMap, ["type", "drain_type"]),
      condition: resolveColumn(colMap, ["condition", "drain_condition"]),
      material: resolveColumn(colMap, ["material", "drain_material"]),
      status: resolveColumn(colMap, ["status", "drain_status"]),
    };
    const allowedMap = {};
    Object.entries(resolvedCols).forEach(([key, value]) => {
      if (value) allowedMap[key] = value;
    });
    const { text, values } = buildSafeFilter(filter, allowedMap);
    const selectParts = [];
    if (resolvedCols.zone_no) {
      selectParts.push(`${resolvedCols.zone_no} as zone_no`);
    }
    if (resolvedCols.zone_name) {
      selectParts.push(`${resolvedCols.zone_name} as zone_name`);
    } else if (resolvedCols.zone_no) {
      selectParts.push(`'Zone ' || ${resolvedCols.zone_no}::text as zone_name`);
    }
    if (resolvedCols.ward_no) {
      selectParts.push(`${resolvedCols.ward_no} as ward_no`);
    }
    if (resolvedCols.ward_name) {
      selectParts.push(`${resolvedCols.ward_name} as ward_name`);
    }
    if (resolvedCols.type) selectParts.push(`${resolvedCols.type} as type`);
    if (resolvedCols.condition) selectParts.push(`${resolvedCols.condition} as condition`);
    if (resolvedCols.material) selectParts.push(`${resolvedCols.material} as material`);
    if (resolvedCols.status) selectParts.push(`${resolvedCols.status} as status`);
    let geomSelect = "";
    if (include_geom === "true" && geomCol) {
      const tableSrid = await getTableSRID(schema, table, geomCol);
      if (tableSrid === 4326) {
        geomSelect = `, ST_AsGeoJSON(${geomCol})::json as geom`;
      } else if (tableSrid && tableSrid > 0) {
        geomSelect = `, ST_AsGeoJSON(ST_Transform(${geomCol}, 4326))::json as geom`;
      } else {
        const utmSrid = getCityUtmEpsg(cityCode);
        geomSelect = `, ST_AsGeoJSON(ST_Transform(ST_SetSRID(${geomCol}, ${utmSrid}), 4326))::json as geom`;
      }
    }
    if (selectParts.length === 0) {
      return res.json([]);
    }
    const orderCol = resolvedCols.zone_name || resolvedCols.zone_no || resolvedCols.type || null;
    const orderClause = orderCol ? `ORDER BY ${orderCol}` : "";
    const sql = `
      SELECT ${selectParts.join(", ")}${geomSelect}
      FROM ${tableRef}
      ${text ? `WHERE ${text}` : ""}
      ${orderClause}
    `;
    const result = await pool.query(sql, values);
    res.json(result.rows);
  } catch (err) {
    console.error("Error fetching drain details:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/:cityCode/road-analysis/:amenityType", async (req, res) => {
  try {
    const city = req.params.cityCode;
    const amenityRaw = req.params.amenityType;
    const amenityType = normalizeAmenityType(amenityRaw);
    console.log(`[road-analysis] city=${city} amenityType=${amenityType}`);
    const roadInfo = await resolveRoadTable(city);
    if (!roadInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const { schema: roadSchema, table: roadTable } = roadInfo;
    let amenityQualified;
    let amenitySchema;
    let amenityTable;
    try {
      amenityQualified = getAmenityTable(city, amenityType);
      ({ schema: amenitySchema, table: amenityTable } = parseQualified(amenityQualified));
    } catch (e) {
      const fallback = await findAmenityTable(roadSchema, city, amenityType);
      if (!fallback) {
        console.error(`[road-analysis] Amenity table not found for ${city}:${amenityType}`);
        return res.status(404).json({ error: `Amenity table not found for ${city}:${amenityType}` });
      }
      amenitySchema = roadSchema;
      amenityTable = fallback;
      amenityQualified = `${amenitySchema}.${amenityTable}`;
    }
    console.log(`[road-analysis] roads: ${roadSchema}.${roadTable} amenities: ${amenitySchema}.${amenityTable}`);
    const utmSrid = getCityUtmEpsg(city);

    const roadGeomCol = await getGeometryColumn(roadSchema, roadTable);
    const amenityGeomCol = await getGeometryColumn(amenitySchema, amenityTable);
    console.log(`[road-analysis] geom cols -> road: ${roadGeomCol}, amenity: ${amenityGeomCol}, utm: ${utmSrid}`);

    const roadSrid = await getTableSRID(roadSchema, roadTable, roadGeomCol);
    console.log(`[road-analysis] roadSrid: ${roadSrid}`);

    const mvName = `${roadSchema}.mv_${city.toLowerCase()}_${amenityType}_roads`;
    const indexName = `idx_${city.toLowerCase()}_${amenityType}_roads_geom`;

    const existsQ = `
      SELECT 1 FROM pg_matviews WHERE schemaname = $1 AND matviewname = $2
    `;
    const exists = await pool.query(existsQ, [roadSchema, mvName.split(".")[1]]);

    if (exists.rowCount === 0) {
      console.log(`[road-analysis] creating MV ${mvName}`);

      // Optimization: use index on road table if possible.
      // We assume data is lat/lon (approx). 0.001 deg ~= 111m.
      const indexFilter = `ST_DWithin(r.${roadGeomCol}, ST_SetSRID(a.${amenityGeomCol}, ${roadSrid}), 0.001)`;

      const createSql = `
        CREATE MATERIALIZED VIEW ${mvName} AS
        SELECT DISTINCT 
          r.gis_id, r.road_id, r.road_name, r.zone_no, r.zone_name, r.ward_no, r.ward_name,
          r.ownership, r.condition, r.category, r.material, r.yoc, r.cus_class, r.row_meter, r.carriage_w,
          ST_Transform(ST_Force2D(CASE WHEN ST_SRID(r.${roadGeomCol}) = 0 THEN ST_SetSRID(r.${roadGeomCol}, 4326) ELSE r.${roadGeomCol} END), 4326) AS geom
        FROM ${roadSchema}.${roadTable} r
        JOIN ${amenitySchema}.${amenityTable} a
          ON ${indexFilter}
          AND ST_DWithin(
            ST_Transform(CASE WHEN ST_SRID(r.${roadGeomCol}) = 0 THEN ST_SetSRID(r.${roadGeomCol}, 4326) ELSE r.${roadGeomCol} END, ${utmSrid}),
            ST_Transform(CASE WHEN ST_SRID(a.${amenityGeomCol}) = 0 THEN ST_SetSRID(a.${amenityGeomCol}, 4326) ELSE a.${amenityGeomCol} END, ${utmSrid}),
            10
          )
      `;
      try {
        await pool.query(createSql);
        console.log(`[road-analysis] MV created: ${mvName}`);
      } catch (e) {
        console.error("Failed to create materialized view:", e);
        return res.status(500).json({ error: "Failed to create materialized view", detail: e.message });
      }
      const indexSql = `
        CREATE INDEX IF NOT EXISTS ${indexName} ON ${mvName} USING GIST(geom)
      `;
      try {
        await pool.query(indexSql);
        console.log(`[road-analysis] GIST index created: ${indexName}`);
      } catch (e) {
        console.warn("Index creation warning:", e.message);
      }
    }

    const geojsonQ = `
      SELECT json_build_object(
        'type','FeatureCollection',
        'features', COALESCE(json_agg(
          json_build_object(
            'type','Feature',
            'geometry', ST_AsGeoJSON(t.geom)::json,
            'properties', to_jsonb(t) - 'geom'
          )
        ), '[]'::json)
      ) AS geojson
      FROM ${mvName} t
    `;
    const result = await pool.query(geojsonQ);
    res.json(result.rows[0]?.geojson || { type: "FeatureCollection", features: [] });
  } catch (err) {
    console.error("road-analysis error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/:cityCode/underdeveloped-analysis/refresh", async (req, res) => {
  try {
    const city = req.params.cityCode;
    await ensureUnderdevelopedView(city, { refresh: true });
    res.json({ status: "ok" });
  } catch (err) {
    console.error("underdeveloped-analysis refresh error:", err);
    res.status(err.status || 500).json({ error: err.message || "Internal server error" });
  }
});

router.get("/:cityCode/underdeveloped-analysis", async (req, res) => {
  try {
    const city = req.params.cityCode;
    const { mvQualified } = await ensureUnderdevelopedView(city, { refresh: false });
    const geojsonQ = `
      SELECT json_build_object(
        'type','FeatureCollection',
        'features', COALESCE(json_agg(
          json_build_object(
            'type','Feature',
            'geometry', ST_AsGeoJSON(t.geom)::json,
            'properties', to_jsonb(t) - 'geom'
          )
        ), '[]'::json)
      ) AS geojson
      FROM ${mvQualified} t
    `;
    const result = await pool.query(geojsonQ);
    res.json(result.rows[0]?.geojson || { type: "FeatureCollection", features: [] });
  } catch (err) {
    console.error("underdeveloped-analysis error:", err);
    res.status(err.status || 500).json({ error: err.message || "Internal server error" });
  }
});

router.get("/:cityCode/underdeveloped-analysis/counts", async (req, res) => {
  try {
    const city = req.params.cityCode;
    const { mvQualified } = await ensureUnderdevelopedView(city, { refresh: false });
    const countsSql = `
      SELECT classification, COUNT(*)::int AS count
      FROM ${mvQualified}
      GROUP BY classification
    `;
    const result = await pool.query(countsSql);
    const payload = { developed: 0, underdeveloped: 0, nonDeveloped: 0, total: 0 };
    result.rows.forEach((row) => {
      const label = String(row.classification || "").toLowerCase();
      if (label === "developed") payload.developed = row.count ?? 0;
      else if (label === "underdeveloped") payload.underdeveloped = row.count ?? 0;
      else if (label === "non-developed") payload.nonDeveloped = row.count ?? 0;
      payload.total += row.count ?? 0;
    });
    res.json(payload);
  } catch (err) {
    console.error("underdeveloped-analysis counts error:", err);
    res.status(err.status || 500).json({ error: err.message || "Internal server error" });
  }
});

router.get("/:cityCode/street-light", async (req, res) => {
  try {
    const city = req.params.cityCode;
    const { mvName } = await ensureStreetLightView(city);
    const geojsonQ = `
      SELECT json_build_object(
        'type','FeatureCollection',
        'features', COALESCE(json_agg(
          json_build_object(
            'type','Feature',
            'geometry', ST_AsGeoJSON(t.geom)::json,
            'properties', to_jsonb(t) - 'geom'
          )
        ), '[]'::json)
      ) AS geojson
      FROM ${mvName} t
    `;
    const result = await pool.query(geojsonQ);
    res.json(result.rows[0]?.geojson || { type: "FeatureCollection", features: [] });
  } catch (err) {
    console.error("street-light error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.get("/:cityCode/street-light/counts", async (req, res) => {
  try {
    const city = req.params.cityCode;
    const { mvName } = await ensureStreetLightView(city);
    const countsSql = `
      SELECT illumination_status, COUNT(*)::int AS count
      FROM ${mvName}
      GROUP BY illumination_status
    `;
    const result = await pool.query(countsSql);
    const payload = { illuminated: 0, nonIlluminated: 0, others: 0, total: 0 };
    result.rows.forEach((row) => {
      const status = String(row.illumination_status || "").toUpperCase();
      if (status === "ILLUMINATED") payload.illuminated = row.count ?? 0;
      else if (status === "NON_ILLUMINATED") payload.nonIlluminated = row.count ?? 0;
      else payload.others += row.count ?? 0;
      payload.total += row.count ?? 0;
    });
    res.json(payload);
  } catch (err) {
    console.error("street-light counts error:", err);
    res.status(err.status || 500).json({ error: err.message || "Internal server error" });
  }
});

router.post("/:cityCode/encroachment-analysis/refresh", async (req, res) => {
  try {
    const city = req.params.cityCode;
    await ensureEncroachmentSummaryView(city, { refresh: true });
    res.json({ status: "ok" });
  } catch (err) {
    console.error("encroachment-analysis refresh error:", err);
    res.status(err.status || 500).json({ error: err.message || "Internal server error" });
  }
});

router.get("/:cityCode/encroachment-analysis/summary", async (req, res) => {
  try {
    const city = req.params.cityCode;
    const { mvQualified, ownershipCode } = await ensureEncroachmentSummaryView(city, { refresh: false });
    const summarySql = `
      SELECT
        zone_no::text AS zone_no,
        total_roads::int AS total_roads,
        encroached_roads::int AS encroached_roads,
        encroachment_percentage::float AS encroachment_percentage
      FROM ${mvQualified}
      ORDER BY
        CASE WHEN zone_no ~ '^[0-9]+$' THEN 0 ELSE 1 END,
        CASE WHEN zone_no ~ '^[0-9]+$' THEN zone_no::int END,
        zone_no
    `;
    const result = await pool.query(summarySql);
    res.json({
      city: String(city || "").toLowerCase().trim(),
      ownership_code: ownershipCode,
      zones: result.rows || [],
    });
  } catch (err) {
    console.error("encroachment-analysis summary error:", err);
    res.status(err.status || 500).json({ error: err.message || "Internal server error" });
  }
});

// 1️⃣ GET WARDS (specific)
router.get("/:cityCode/wards", async (req, res) => {
  console.log("🔥🔥🔥 WARDS ROUTE EXECUTED FOR", req.params.cityCode, "🔥🔥🔥");

  try {
    const { cityCode } = req.params;
    const { zone } = req.query;
    const tableInfo = await resolveRoadTable(cityCode);
    if (!tableInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const table = tableInfo.qualified;

    let sql;
    let params = [];

    if (zone && zone !== "undefined" && zone !== "null" && zone !== "") {
      sql = `
        SELECT DISTINCT ward_no, ward_name
        FROM ${table}
        WHERE zone_no = $1
          AND ward_no IS NOT NULL
          AND ward_no NOT LIKE '%,%'
        ORDER BY ward_no;
      `;
      params = [zone];
    } else {
      sql = `
        SELECT DISTINCT ward_no, ward_name
        FROM ${table}
        WHERE ward_no IS NOT NULL
          AND ward_no NOT LIKE '%,%'
        ORDER BY ward_no;
      `;
    }

    const result = await pool.query(sql, params);
    res.json(
      result.rows.map((r) => ({
        ward_no: r.ward_no,
        ward_name: r.ward_name,
        name: `Ward ${r.ward_no}`,
      }))
    );
  } catch (err) {
    console.error("Error fetching wards:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// 2️⃣ GET ZONES (generic)
router.get("/:cityCode", async (req, res) => {
  try {
    const tableInfo = await resolveRoadTable(req.params.cityCode);
    if (!tableInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const table = tableInfo.qualified;

    const zones = await pool.query(`
      SELECT DISTINCT zone_no,
      ('Zone ' || zone_no) AS name
      FROM ${table}
      WHERE zone_no IS NOT NULL
      ORDER BY zone_no;
    `);

    res.json(zones.rows);
  } catch (err) {
    console.error("Error fetching zones:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// 3️⃣ GET CATEGORY (optionally filtered by zone)
router.get("/:cityCode/categories", async (req, res) => {
  try {
    const { cityCode } = req.params;
    const { zone } = req.query;
    const tableInfo = await resolveRoadTable(cityCode);
    if (!tableInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const table = tableInfo.qualified;

    let sql;
    let params = [];

    if (zone && zone !== "undefined" && zone !== "null" && zone !== "") {
      sql = `
        SELECT DISTINCT category
        FROM ${table}
        WHERE category IS NOT NULL
          AND zone_no = $1
        ORDER BY category;
      `;
      params = [zone];
    } else {
      sql = `
        SELECT DISTINCT category
        FROM ${table}
        WHERE category IS NOT NULL
        ORDER BY category;
      `;
    }

    const result = await pool.query(sql, params);
    res.json(result.rows.map((r) => r.category));
  } catch (err) {
    console.error("Error fetching categories:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// 4️⃣ GET CONDITION (optionally filtered by zone)
router.get("/:cityCode/conditions", async (req, res) => {
  try {
    const { cityCode } = req.params;
    const { zone } = req.query;
    const tableInfo = await resolveRoadTable(cityCode);
    if (!tableInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const table = tableInfo.qualified;

    let sql;
    let params = [];

    if (zone && zone !== "undefined" && zone !== "null" && zone !== "") {
      sql = `
        SELECT DISTINCT condition
        FROM ${table}
        WHERE condition IS NOT NULL
          AND zone_no = $1
        ORDER BY condition;
      `;
      params = [zone];
    } else {
      sql = `
        SELECT DISTINCT condition
        FROM ${table}
        WHERE condition IS NOT NULL
        ORDER BY condition;
      `;
    }

    const result = await pool.query(sql, params);
    res.json(result.rows.map((r) => r.condition));
  } catch (err) {
    console.error("Error fetching conditions:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// 5️⃣ MATERIAL (optionally filtered by zone)
router.get("/:cityCode/materials", async (req, res) => {
  try {
    const { cityCode } = req.params;
    const { zone } = req.query;
    const tableInfo = await resolveRoadTable(cityCode);
    if (!tableInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const table = tableInfo.qualified;

    let sql;
    let params = [];

    if (zone && zone !== "undefined" && zone !== "null" && zone !== "") {
      sql = `
        SELECT DISTINCT material
        FROM ${table}
        WHERE material IS NOT NULL
          AND zone_no = $1
        ORDER BY material;
      `;
      params = [zone];
    } else {
      sql = `
        SELECT DISTINCT material
        FROM ${table}
        WHERE material IS NOT NULL
        ORDER BY material;
      `;
    }

    const result = await pool.query(sql, params);
    res.json(result.rows.map((r) => r.material));
  } catch (err) {
    console.error("Error fetching materials:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// 6️⃣ OWNERSHIP (optionally filtered by zone)
router.get("/:cityCode/ownership", async (req, res) => {
  try {
    const { cityCode } = req.params;
    const { zone } = req.query;
    const tableInfo = await resolveRoadTable(cityCode);
    if (!tableInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const table = tableInfo.qualified;

    let sql;
    let params = [];

    if (zone && zone !== "undefined" && zone !== "null" && zone !== "") {
      sql = `
        SELECT DISTINCT ownership
        FROM ${table}
        WHERE ownership IS NOT NULL
          AND zone_no = $1
        ORDER BY ownership;
      `;
      params = [zone];
    } else {
      sql = `
        SELECT DISTINCT ownership
        FROM ${table}
        WHERE ownership IS NOT NULL
        ORDER BY ownership;
      `;
    }

    const result = await pool.query(sql, params);
    res.json(result.rows.map((r) => r.ownership));
  } catch (err) {
    console.error("Error fetching ownership:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// 7️⃣ CUS (optionally filtered by zone)
router.get("/:cityCode/cus", async (req, res) => {
  try {
    const { cityCode } = req.params;
    const { zone } = req.query;
    const tableInfo = await resolveRoadTable(cityCode);
    if (!tableInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const table = tableInfo.qualified;

    let sql;
    let params = [];

    if (zone && zone !== "undefined" && zone !== "null" && zone !== "") {
      sql = `
        SELECT DISTINCT cus_class
        FROM ${table}
        WHERE cus_class IS NOT NULL
          AND zone_no = $1
        ORDER BY cus_class;
      `;
      params = [zone];
    } else {
      sql = `
        SELECT DISTINCT cus_class
        FROM ${table}
        WHERE cus_class IS NOT NULL
        ORDER BY cus_class;
      `;
    }

    const result = await pool.query(sql, params);
    res.json(result.rows.map((r) => r.cus_class));
  } catch (err) {
    console.error("Error fetching CUS Class:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// 7️⃣ CUS CLASS (Legacy/Alternate)
router.get("/:cityCode/cus_class", async (req, res) => {
  try {
    const tableInfo = await resolveRoadTable(req.params.cityCode);
    if (!tableInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const table = tableInfo.qualified;
    const result = await pool.query(`
      SELECT DISTINCT cus_class
      FROM ${table}
      WHERE cus_class IS NOT NULL
      ORDER BY cus_class;
    `);

    res.json(result.rows.map((r) => r.cus_class));
  } catch (err) {
    console.error("Error fetching CUS Class:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// SUMMARY AGGREGATES
router.get("/:cityCode/summary", async (req, res) => {
  try {
    const { cityCode } = req.params;
    const { filter } = req.query;
    const tableInfo = await resolveRoadTable(cityCode);
    if (!tableInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const table = tableInfo.qualified;

    // Use buildSafeFilter to handle complex filters (zone, ward, condition, etc.)
    const { text, values } = buildSafeFilter(filter);
    const whereScope = text ? `AND ${text}` : "";

    const totalRoadsQ = `SELECT COUNT(*)::int AS count FROM ${table} WHERE 1=1 ${whereScope};`;
    const totalWardsQ = `SELECT COUNT(DISTINCT ward_no)::int AS count FROM ${table} WHERE ward_no IS NOT NULL ${whereScope};`;
    const totalZonesQ = `SELECT COUNT(DISTINCT zone_no)::int AS count FROM ${table} WHERE zone_no IS NOT NULL ${whereScope};`;
    const totalLengthQ = `SELECT COALESCE(SUM(ST_Length(geom::geography))/1000.0,0)::numeric(12,3) AS km FROM ${table} WHERE 1=1 ${whereScope};`;

    const byCategoryQ = `SELECT category AS label, COUNT(*)::int AS count FROM ${table} WHERE category IS NOT NULL ${whereScope} GROUP BY category ORDER BY count DESC;`;
    const byConditionQ = `SELECT condition AS label, COUNT(*)::int AS count FROM ${table} WHERE condition IS NOT NULL ${whereScope} GROUP BY condition ORDER BY count DESC;`;
    const byMaterialQ = `SELECT material AS label, COUNT(*)::int AS count FROM ${table} WHERE material IS NOT NULL ${whereScope} GROUP BY material ORDER BY count DESC;`;
    const byOwnershipQ = `SELECT ownership AS label, COUNT(*)::int AS count FROM ${table} WHERE ownership IS NOT NULL ${whereScope} GROUP BY ownership ORDER BY count DESC;`;
    const byCusQ = `SELECT cus_class AS label, COUNT(*)::int AS count FROM ${table} WHERE cus_class IS NOT NULL ${whereScope} GROUP BY cus_class ORDER BY count DESC;`;
    const byZoneQ = `SELECT zone_no AS label, COUNT(*)::int AS count FROM ${table} WHERE zone_no IS NOT NULL ${whereScope} GROUP BY zone_no ORDER BY zone_no ASC;`;
    const byWardQ = `SELECT ward_no AS label, COUNT(*)::int AS count FROM ${table} WHERE ward_no IS NOT NULL AND ward_no NOT LIKE '%,%' ${whereScope} GROUP BY ward_no ORDER BY ward_no ASC;`;

    const [
      totalRoads,
      totalWards,
      totalZones,
      totalLength,
      byCategory,
      byCondition,
      byMaterial,
      byOwnership,
      byCus,
      byZone,
      byWard,
    ] = await Promise.all([
      pool.query(totalRoadsQ, values),
      pool.query(totalWardsQ, values),
      pool.query(totalZonesQ, values),
      pool.query(totalLengthQ, values),
      pool.query(byCategoryQ, values),
      pool.query(byConditionQ, values),
      pool.query(byMaterialQ, values),
      pool.query(byOwnershipQ, values),
      pool.query(byCusQ, values),
      pool.query(byZoneQ, values),
      pool.query(byWardQ, values),
    ]);

    res.json({
      totalRoads: totalRoads.rows[0]?.count ?? 0,
      totalWards: totalWards.rows[0]?.count ?? 0,
      zones: totalZones.rows[0]?.count ?? 0,
      roadLengthKm: Number(totalLength.rows[0]?.km ?? 0),
      byCategory: byCategory.rows,
      byCondition: byCondition.rows,
      byMaterial: byMaterial.rows,
      byOwnership: byOwnership.rows,
      byCus: byCus.rows,
      byZone: byZone.rows,
      byWard: byWard.rows,
    });
  } catch (err) {
    console.error("Error building summary:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

router.post("/:cityCode/amenities-count", async (req, res) => {
  try {
    const { cityCode } = req.params;
    const { tables } = req.body || {};
    const tableKeys = Array.isArray(tables) ? tables : [];
    const schema = citySchemaMap[String(cityCode || "").toLowerCase()];
    if (!schema) {
      return res.status(400).json({ error: "Invalid city code" });
    }

    const counts = await Promise.all(
      tableKeys.map(async (tableKey) => {
        let qualified;
        try {
          qualified = getAmenityTable(cityCode, tableKey);
        } catch (err) {
          const fallback = await findAmenityTable(schema, cityCode, tableKey);
          if (!fallback) {
            return { name: tableKey, count: 0 };
          }
          qualified = `${schema}.${fallback}`;
        }

        const { schema: tblSchema, table } = parseQualified(qualified);
        const result = await pool.query(`SELECT COUNT(*)::int AS count FROM ${tblSchema}.${table}`);
        return { name: tableKey, count: result.rows[0]?.count ?? 0 };
      })
    );

    res.json(counts);
  } catch (err) {
    console.error("Error fetching amenities count:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// 8️⃣ ROAD DETAILS TABLE
router.get("/:cityCode/details", async (req, res) => {
  console.log(`🛣️ API CALLED: /${req.params.cityCode}/details (Filtered Road List) - Filter: ${req.query.filter}`);
  try {
    const { cityCode } = req.params;
    const { filter, include_geom } = req.query;
    const tableInfo = await resolveRoadTable(cityCode);
    if (!tableInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const table = tableInfo.qualified;

    const { schema, table: tableName } = parseQualified(table);
    const geomCol = await getGeometryColumn(schema, tableName);

    const { text, values } = buildSafeFilter(filter);

    let geomSelect = "";
    if (include_geom === "true") {
      const tableSrid = await getTableSRID(schema, tableName, geomCol);
      console.log(`[details] Detected SRID for ${schema}.${tableName}.${geomCol}: ${tableSrid}`);

      if (tableSrid === 4326) {
        // Geometry is already in WGS84, no transformation needed
        geomSelect = `, ST_AsGeoJSON(${geomCol})::json as geom`;
        console.log(`[details] Geometry already in WGS84 (4326), no transformation needed`);
      } else if (tableSrid && tableSrid !== 0) {
        // Transform from detected SRID to WGS84
        geomSelect = `, ST_AsGeoJSON(ST_Transform(${geomCol}, 4326))::json as geom`;
        console.log(`[details] Transforming from SRID ${tableSrid} to 4326`);
      } else {
        const utmSrid = getCityUtmEpsg(cityCode);
        const inferredSrid = await detectSridFromSample(schema, tableName, geomCol, utmSrid);
        if (inferredSrid === 4326) {
          geomSelect = `, ST_AsGeoJSON(ST_SetSRID(${geomCol}, 4326))::json as geom`;
          console.log(`[details] Inferred lon/lat coordinates, setting SRID 4326 without transform`);
        } else if (inferredSrid) {
          geomSelect = `, ST_AsGeoJSON(ST_Transform(ST_SetSRID(${geomCol}, ${inferredSrid}), 4326))::json as geom`;
          console.log(`[details] Inferred SRID ${inferredSrid}, transforming to 4326`);
        } else {
          geomSelect = `, ST_AsGeoJSON(ST_Transform(ST_SetSRID(${geomCol}, ${utmSrid}), 4326))::json as geom`;
          console.log(`[details] Assuming UTM SRID ${utmSrid} and transforming to 4326 for ${cityCode}`);
        }
      }
    }

    const sql = `
      SELECT 
        gis_id, road_id, zone_no, zone_name, ward_no, ward_name,
        ownership, road_name, condition, category, material,
        yoc, cus_class, row_meter, carriage_w,
        COALESCE(length_km, ROUND((ST_Length(${geomCol}::geography)/1000)::numeric, 2)) as length_km
        ${geomSelect}
      FROM ${table}
      ${text ? `WHERE ${text}` : ""}
      ORDER BY road_id;
    `;

    const result = await pool.query(sql, values);

    // Debug log first result's geometry bounds
    if (include_geom === "true" && result.rows.length > 0 && result.rows[0].geom) {
      const firstGeom = result.rows[0].geom;
      if (firstGeom && firstGeom.coordinates && firstGeom.coordinates.length > 0) {
        const coords = firstGeom.coordinates;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;

        // Handle different geometry types
        const processCoords = (coordArray) => {
          if (Array.isArray(coordArray[0])) {
            // Multi-dimensional array
            coordArray.forEach(processCoords);
          } else if (coordArray.length >= 2) {
            // Actual coordinate pair
            minX = Math.min(minX, coordArray[0]);
            maxX = Math.max(maxX, coordArray[0]);
            minY = Math.min(minY, coordArray[1]);
            maxY = Math.max(maxY, coordArray[1]);
          }
        };

        processCoords(coords);
        console.log(`[details] Geometry bounds for first result: [${minX}, ${minY}, ${maxX}, ${maxY}] (lon/lat)`);
        console.log(`[details] Sample coordinate: [${coords[0]?.[0]?.[0] || coords[0]?.[0]}, ${coords[0]?.[0]?.[1] || coords[0]?.[1]}]`);
      }
    }

    res.json(result.rows);
  } catch (err) {
    console.error("Error fetching details:", err);
    res.status(500).send(err.message || "Internal server error");
  }
});

// for search roads at search button
router.get("/:cityCode/search", async (req, res) => {
  console.log(`🔍 API CALLED: /${req.params.cityCode}/search (Search Query: ${req.query.q})`);
  try {
    const { cityCode } = req.params;
    const { q, page = 1, limit = 50 } = req.query; // Default to 50 items per page

    const tableInfo = await resolveRoadTable(cityCode);
    if (!tableInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const table = tableInfo.qualified;
    const offset = (page - 1) * limit;

    let query;
    let params = [];

    if (q && q.trim() !== "") {
      // 🔍 SEARCH MODE
      query = `
        SELECT DISTINCT 
          gis_id,
          road_id,
          road_name,
          ward_no,
          ward_name,
          zone_no
        FROM ${table}
        WHERE 
          road_name ILIKE $1
          OR ward_name ILIKE $1
        ORDER BY road_name, ward_name
        LIMIT $2 OFFSET $3
      `;
      params = [`%${q}%`, limit, offset];
    } else {
      // 📋 DROPDOWN MODE (NO SEARCH TEXT)
      query = `
        SELECT DISTINCT 
          gis_id,
          road_id,
          road_name,
          ward_no,
          ward_name,
          zone_no
        FROM ${table}
        ORDER BY road_name, ward_name
        LIMIT $1 OFFSET $2
      `;
      params = [limit, offset];
    }

    console.log("🔍 SEARCH querying:", table, "Page:", page, "Limit:", limit);

    const result = await pool.query(query, params);

    res.json(
      result.rows.map((row) => ({
        gis_id: row.gis_id,
        road_id: row.road_id,
        road_name: row.road_name,
        ward_no: row.ward_no,
        ward_name: row.ward_name,
        zone_no: row.zone_no,
      }))
    );
  } catch (err) {
    console.error("Search error:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});

// 9️⃣ GET SINGLE ROAD DETAILS BY GIS_ID
router.get("/:cityCode/road/:gisId", async (req, res) => {
  console.log(`🛣️ API CALLED: /${req.params.cityCode}/road/${req.params.gisId} (Single Road Details)`);
  try {
    const { cityCode, gisId } = req.params;
    const tableInfo = await resolveRoadTable(cityCode);
    if (!tableInfo) {
      return res.status(404).json({ error: "Road table not found" });
    }
    const table = tableInfo.qualified;

    // Fetch ALL columns
    const sql = `
      SELECT *
      FROM ${table}
      WHERE gis_id = $1
    `;

    const result = await pool.query(sql, [gisId]);

    if (result.rows.length === 0) {
      return res.status(404).json({ error: "Road not found" });
    }

    res.json(result.rows[0]);
  } catch (err) {
    console.error("Error fetching road details:", err);
    res.status(500).json({ error: "Internal server error" });
  }
});



export default router;
