// Debug script to check database SRID and sample coordinates
const { Pool } = require('pg');

const pool = new Pool({
  host: '162.245.218.6',
  port: 5432,
  user: 'postgres',
  password: 'Rsac@LUSD$2026',
  database: 'All_DB',
});

async function debugMoradabadGeometry() {
  try {
    console.log('=== Debugging Moradabad Geometry ===');

    // Check the actual SRID in the database
    const sridQuery = `
      SELECT ST_SRID(geom) as actual_srid, COUNT(*) as count
      FROM moradabad.moradabad_road_net 
      GROUP BY ST_SRID(geom)
    `;

    const sridResult = await pool.query(sridQuery);
    console.log('SRID distribution in moradabad_road_net:');
    sridResult.rows.forEach(row => {
      console.log(`  SRID ${row.actual_srid}: ${row.count} features`);
    });

    // Check specific road
    const roadQuery = `
      SELECT 
        road_id, 
        road_name,
        ST_SRID(geom) as srid,
        ST_AsText(ST_Transform(geom, 4326)) as wgs84_text,
        ST_AsGeoJSON(ST_Transform(geom, 4326)) as wgs84_geojson,
        ST_X(ST_Centroid(ST_Transform(geom, 4326))) as center_lon,
        ST_Y(ST_Centroid(ST_Transform(geom, 4326))) as center_lat
      FROM moradabad.moradabad_road_net 
      WHERE road_id = '054051300924'
    `;

    const roadResult = await pool.query(roadQuery);

    if (roadResult.rows.length > 0) {
      const road = roadResult.rows[0];
      console.log('\n=== Specific Road Details ===');
      console.log('Road ID:', road.road_id);
      console.log('Road Name:', road.road_name);
      console.log('Original SRID:', road.srid);
      console.log('Center (WGS84):', road.center_lon, ',', road.center_lat);

      // Check if coordinates are reasonable for Moradabad area
      // Moradabad should be around 28.84°N, 78.78°E
      const isReasonable = road.center_lat > 28 && road.center_lat < 29 &&
        road.center_lon > 78 && road.center_lon < 79;

      console.log('Coordinates reasonable for Moradabad:', isReasonable);

      if (!isReasonable) {
        console.log('⚠️  WARNING: Coordinates outside expected Moradabad range!');
        console.log('This would cause zoom to go to wrong location.');
      }

      // Show sample of WGS84 geometry
      const geojson = JSON.parse(road.wgs84_geojson);
      console.log('\nSample WGS84 coordinates:');
      if (geojson.coordinates && geojson.coordinates.length > 0) {
        const firstCoord = geojson.coordinates[0];
        if (Array.isArray(firstCoord[0])) {
          console.log('First coordinate pair:', firstCoord[0]);
        } else {
          console.log('First coordinate:', firstCoord);
        }
      }

    } else {
      console.log('Road not found in database');
    }

    // Check geometry_columns table
    const geomColumnsQuery = `
      SELECT * 
      FROM geometry_columns 
      WHERE f_table_schema = 'moradabad' AND f_table_name = 'moradabad_road_net'
    `;

    const geomResult = await pool.query(geomColumnsQuery);
    if (geomResult.rows.length > 0) {
      console.log('\n=== geometry_columns Entry ===');
      console.log('SRID from geometry_columns:', geomResult.rows[0].srid);
      console.log('Geometry column:', geomResult.rows[0].f_geometry_column);
      console.log('Geometry type:', geomResult.rows[0].type);
    }

  } catch (error) {
    console.error('Database error:', error);
  } finally {
    await pool.end();
  }
}

debugMoradabadGeometry();