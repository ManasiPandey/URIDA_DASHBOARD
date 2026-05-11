// Test the backend fix with a real road
const { Pool } = require('pg');

const pool = new Pool({
  host: '162.245.218.6',
  port: 5432,
  user: 'postgres',
  password: 'Rsac@LUSD$2026',
  database: 'All_DB',
});

async function testBackendFix() {
  try {
    console.log('=== Testing Backend Fix ===');
    
    // Test with a real road ID that exists
    const realRoadId = '090401312029'; // "Ajeem to Javed Sultan"
    
    console.log(`Testing with real road ID: ${realRoadId}`);
    
    // Simulate what the backend /details endpoint does
    const table = 'moradabad.moradabad_road_net';
    const [schema, tableName] = table.split('.');
    const geomCol = 'geom';
    
    // Check SRID
    const sridQuery = `SELECT ST_SRID(${geomCol}) as srid FROM ${table} WHERE road_id = $1 LIMIT 1`;
    const sridResult = await pool.query(sridQuery, [realRoadId]);
    const actualSrid = sridResult.rows[0]?.srid;
    
    console.log(`Actual SRID for this road: ${actualSrid}`);
    
    // Test the new backend logic
    let geomSelect = "";
    if (actualSrid === 4326) {
      // Geometry is already in WGS84, no transformation needed
      geomSelect = `, ST_AsGeoJSON(${geomCol})::json as geom`;
      console.log('✅ Using: ST_AsGeoJSON(geom) - no transformation needed');
    } else if (actualSrid && actualSrid !== 0) {
      // Transform from detected SRID to WGS84
      geomSelect = `, ST_AsGeoJSON(ST_Transform(${geomCol}, 4326))::json as geom`;
      console.log(`✅ Using: ST_Transform(geom, 4326) - transforming from SRID ${actualSrid}`);
    } else {
      // Assume UTM and transform
      const utmSrid = 32644; // Moradabad UTM
      geomSelect = `, ST_AsGeoJSON(ST_Transform(ST_SetSRID(${geomCol}, ${utmSrid}), 4326))::json as geom`;
      console.log(`✅ Using: ST_Transform(ST_SetSRID(geom, ${utmSrid}), 4326) - assuming UTM`);
    }
    
    // Get the geometry
    const geomQuery = `
      SELECT road_id, road_name ${geomSelect}
      FROM ${table}
      WHERE road_id = $1
    `;
    
    const result = await pool.query(geomQuery, [realRoadId]);
    
    if (result.rows.length > 0) {
      const road = result.rows[0];
      console.log(`\nRoad: ${road.road_name}`);
      
      if (road.geom) {
        const geom = road.geom;
        console.log(`Geometry type: ${geom.type}`);
        
        // Calculate bounds
        const coords = geom.coordinates;
        let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
        
        function processCoords(coordArray) {
          if (Array.isArray(coordArray[0])) {
            coordArray.forEach(processCoords);
          } else if (coordArray.length >= 2) {
            minX = Math.min(minX, coordArray[0]);
            maxX = Math.max(maxX, coordArray[0]);
            minY = Math.min(minY, coordArray[1]);
            maxY = Math.max(maxY, coordArray[1]);
          }
        }
        
        processCoords(coords);
        
        console.log(`Geometry bounds (lon/lat): [${minX.toFixed(6)}, ${minY.toFixed(6)}, ${maxX.toFixed(6)}, ${maxY.toFixed(6)}]`);
        
        // Check if reasonable for Moradabad area
        const isReasonable = minX >= 68 && maxX <= 97 && minY >= 6 && maxY <= 37;
        console.log(`Reasonable for India: ${isReasonable}`);
        
        // Check if reasonable for Moradabad specifically (should be around 28.8°N, 78.7°E)
        const isMoradabadArea = minX >= 78.5 && maxX <= 79.0 && minY >= 28.7 && maxY <= 29.0;
        console.log(`Reasonable for Moradabad area: ${isMoradabadArea}`);
        
        if (!isReasonable) {
          console.log('❌ ERROR: Coordinates outside India range - this would cause zoom issues!');
        } else if (!isMoradabadArea) {
          console.log('⚠️  WARNING: Coordinates outside expected Moradabad area');
        } else {
          console.log('✅ PERFECT: Coordinates in expected Moradabad area');
        }
        
      } else {
        console.log('❌ No geometry data found');
      }
    } else {
      console.log('❌ Road not found');
    }
    
  } catch (error) {
    console.error('Error:', error);
  } finally {
    await pool.end();
  }
}

testBackendFix();