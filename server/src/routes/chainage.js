import express from "express";
import pkg from "pg";

const { Pool } = pkg;

const router = express.Router();

const pool1 = new Pool({
    user: "postgres",
    host: "162.245.218.6",
    database: "All_DB",
    password: "Rsac@LUSD$2026",
    port: 5432,
});

// const chainageDbConfig = {
//     kanpur: {
//         table: "Kanpur.interpolatedpoints",
//         roadIdColumn: "road_id",
//         distanceColumn: "distance",
//     },
//     lucknow: {
//         table: "lucknow_interpolatedpoints",
//         roadIdColumn: "road_id",
//         distanceColumn: "distance",
//     },
//     agra: {
//         table: 'agra."agr-points"',
//         roadIdColumn: "road_id",
//         distanceColumn: "distance",
//     },
// };

const chainageDbConfig = {
    kanpur: {
        schema: "kanpur",
        chainageTable: "Kanpur.interpolatedpoints",
        segmentTable: "Kanpur.segmentszone2roads",
        roadIdColumn: "road_id",
        distanceColumn: "distance",
        segmentIdColumn: "segment_id",
    },
    lucknow: {
        schema: "lucknow",
        chainageTable: "lucknow_interpolatedpoints",
        segmentTable: "lucknow.segmentszone2roads",
        roadIdColumn: "road_id",
        distanceColumn: "distance",
        segmentIdColumn: "segment_id",
    },
    agra: {
        schema: "agra",
        chainageTable: 'agra.agra_points',
        segmentTable: 'agra.agra_seg1', // ⚠️ replace with actual segment table
        roadIdColumn: "road_id",
        distanceColumn: "distance",
        segmentIdColumn: "segment_id",
    },
};
router.get("/api/chainage/:city/:roadId", async (req, res) => {
    const city = String(req.params.city || "").toLowerCase().trim();
    const roadId = String(req.params.roadId || "").trim();

    const cfg = chainageDbConfig[city];

    if (!cfg) {
        return res.status(400).json({ error: "Unsupported city" });
    }

    if (!roadId) {
        return res.status(400).json({ error: "roadId is required" });
    }

    try {
        const query = `
    SELECT ${cfg.distanceColumn} AS distance
    FROM ${cfg.chainageTable}
    WHERE ${cfg.roadIdColumn} = $1
    ORDER BY ${cfg.distanceColumn}
`;

        const result = await pool1.query(query, [roadId]);

        console.log("API HIT:", city, roadId, result.rows.length);

        res.json(result.rows);
    } catch (err) {
        console.error("Chainage fetch error:", err.message);
        res.status(500).json({ error: "DB error" });
    }
});

router.post("/api/create-patch", async (req, res) => {
    const { city, road_id, startPoint, endPoint } = req.body;

    const cityKey = city?.toLowerCase();
    const cfg = chainageDbConfig[cityKey];

    if (!cfg) return res.status(400).json({ error: "Invalid city" });

    const start = Number(startPoint);
    const end = Number(endPoint);

    if (!road_id || isNaN(start) || isNaN(end)) {
        return res.status(400).json({ error: "Invalid input" });
    }

    if (start >= end) {
        return res.status(400).json({ error: "Invalid range" });
    }

    const patchId = `${road_id}P${start}T${end}`;

    const startSeg = start + 10;
    const endSeg = end;

    const client = await pool1.connect();

    try {
        await client.query("BEGIN");

        const segQuery = `
      SELECT *
        FROM ${cfg.segmentTable}
        WHERE ${cfg.roadIdColumn} = $1
        AND CAST(split_part(${cfg.segmentIdColumn}, 'S', 2) AS INTEGER)
        BETWEEN $2 AND $3
        ORDER BY CAST(split_part(${cfg.segmentIdColumn}, 'S', 2) AS INTEGER)
    `;

        const segRes = await client.query(segQuery, [
            road_id,
            startSeg,
            endSeg,
        ]);

        if (segRes.rows.length === 0) {
            throw new Error("No segments found");
        }

        const insertQuery = `
        INSERT INTO ${cfg.schema}.patch_table
        (patch_id, road_id, segment_id, geom, attributes)
        VALUES ($1, $2, $3, $4, $5)
    `;

        for (const row of segRes.rows) {
            await client.query(insertQuery, [
                patchId,
                row[cfg.roadIdColumn],
                row[cfg.segmentIdColumn],
                row.geom || null,
                row,
            ]);
        }

        await client.query("COMMIT");

        res.json({
            success: true,
            patch_id: patchId,
            inserted: segRes.rows.length,
            schema: cfg.schema,
        });

    } catch (err) {
        await client.query("ROLLBACK");
        console.error(err.message);
        res.status(500).json({ error: err.message });
    } finally {
        client.release();
    }
});

router.get("/api/patches/:city/:roadId", async (req, res) => {
    const city = String(req.params.city || "").toLowerCase().trim();
    const roadId = String(req.params.roadId || "").trim();

    const cfg = chainageDbConfig[city];
    if (!cfg) return res.status(400).json({ error: "Invalid city" });

    try {
        const query = `
        SELECT patch_id, segment_id, ST_AsGeoJSON(geom) AS geom
        FROM ${cfg.schema}.patch_table
        WHERE road_id = $1
    `;

        const result = await pool1.query(query, [roadId]);

        res.json({
            exists: result.rows.length > 0,
            count: result.rows.length,
            data: result.rows,
        });

    } catch (err) {
        console.error("Patch fetch error:", err.message);
        res.status(500).json({ error: "DB error" });
    }
});

router.post("/api/patch-segments", async (req, res) => {
    const { city, patchIds } = req.body;

    const cfg = chainageDbConfig[city?.toLowerCase()];
    if (!cfg) return res.status(400).json({ error: "Invalid city" });

    if (!patchIds || patchIds.length === 0) {
        return res.status(400).json({ error: "No patchIds provided" });
    }

    try {
        const query = `
        SELECT p.patch_id,p.segment_id,
        s.*
        FROM ${cfg.schema}.patch_table p
        JOIN ${cfg.segmentTable} s
        ON p.segment_id = s.${cfg.segmentIdColumn}
        WHERE p.patch_id = ANY($1)
        ORDER BY p.patch_id, p.segment_id
    `;

        const result = await pool1.query(query, [patchIds]);

        res.json(result.rows);

    } catch (err) {
        console.error("Patch segment fetch error:", err.message);
        res.status(500).json({ error: "DB error" });
    }
});

// router.get("/api/chainage-search/:city", async (req, res) => {
//     const city = req.params.city?.toLowerCase();
//     const q = req.query.q || "";

//     const cfg = chainageDbConfig[city];
//     if (!cfg) return res.status(400).json({ error: "Invalid city" });

//     try {
//         const query = `
//         SELECT DISTINCT road_id, road_name
//         FROM ${cfg.segmentTable}
//         WHERE LOWER(road_name) LIKE LOWER($1)
//         LIMIT 20
//     `;

//         const result = await pool1.query(query, [`%${q}%`]);

//         res.json(result.rows);
//     } catch (err) {
//         console.error(err);
//         res.status(500).json({ error: "Search error" });
//     }
// });

router.get("/api/chainage-search/:city", async (req, res) => {
    const city = req.params.city?.toLowerCase();
    const q = req.query.q || "";

    const cfg = chainageDbConfig[city];
    if (!cfg) return res.status(400).json({ error: "Invalid city" });

    try {
        const query = `
        SELECT
        road_id,
        road_name,
        ward_no,
        ST_X(ST_Centroid(ST_Union(geom))) AS lon,
        ST_Y(ST_Centroid(ST_Union(geom))) AS lat
        FROM ${cfg.segmentTable}
        WHERE LOWER(road_name) LIKE LOWER($1)
        GROUP BY road_id, road_name, ward_no
        LIMIT 20
`;
        const result = await pool1.query(query, [`%${q}%`]);

        res.json(result.rows);
    } catch (err) {
        console.error(err);
        res.status(500).json({ error: "Search error" });
    }
});

export default router;