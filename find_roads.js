// Debug script to check what roads actually exist
const { Pool } = require('pg');

const pool = new Pool({
  host: '162.245.218.6',
  port: 5432,
  user: 'postgres',
  password: 'Rsac@LUSD$2026',
  database: 'All_DB',
});

async function findActualRoads() {
  try {
    console.log('=== Finding Actual Roads in Moradabad ===');
    
    // Check what road IDs actually exist
    const roadQuery = `
      SELECT 
        road_id, 
        road_name,
        ST_X(ST_Centroid(geom)) as center_lon,
        ST_Y(ST_Centroid(geom)) as center_lat
      FROM moradabad.moradabad_road_net 
      WHERE road_name ILIKE '%sultan%' OR road_name ILIKE '%ajit%'
      ORDER BY road_name
      LIMIT 10
    `;
    
    const result = await pool.query(roadQuery);
    
    console.log(`Found ${result.rows.length} roads with similar names:`);
    result.rows.forEach(road => {
      console.log(`  ID: ${road.road_id} | Name: ${road.road_name} | Center: (${road.center_lon}, ${road.center_lat})`);
    });
    
    // Also check a few random roads to see their coordinate ranges
    const randomQuery = `
      SELECT 
        road_id, 
        road_name,
        ST_XMIN(ST_Extent(geom)) as min_lon,
        ST_YMIN(ST_Extent(geom)) as min_lat,
        ST_XMAX(ST_Extent(geom)) as max_lon,
        ST_YMAX(ST_Extent(geom)) as max_lat
      FROM moradabad.moradabad_road_net 
      GROUP BY road_id, road_name
      ORDER BY RANDOM()
      LIMIT 5
    `;
    
    const randomResult = await pool.query(randomQuery);
    
    console.log('\n=== Sample Road Coordinate Ranges ===');
    randomResult.rows.forEach(road => {
      const latRange = road.max_lat - road.min_lat;
      const lonRange = road.max_lon - road.min_lon;
      console.log(`  ${road.road_name || road.road_id}:`);
      console.log(`    Lat: ${road.min_lat.toFixed(4)} to ${road.max_lat.toFixed(4)} (range: ${latRange.toFixed(4)})`);
      console.log(`    Lon: ${road.min_lon.toFixed(4)} to ${road.max_lon.toFixed(4)} (range: ${lonRange.toFixed(4)})`);
      
      // Check if coordinates are reasonable for India/Moradabad
      const isReasonable = road.min_lat > 20 && road.max_lat < 35 && 
                          road.min_lon > 70 && road.max_lon < 90;
      console.log(`    Reasonable for India: ${isReasonable}`);
    });
    
  } catch (error) {
    console.error('Database error:', error);
  } finally {
    await pool.end();
  }
}

findActualRoads();