// Test script to check backend geometry response
async function testBackend() {
  try {
    console.log('Testing Moradabad road geometry...');
    
    // Test with include_geom=true
    const response = await fetch('http://localhost:8080/api/roads/moradabad/details?filter=road_id=%27%27054051300924%27%27&include_geom=true');
    const data = await response.json();
    
    console.log('Response status:', response.status);
    console.log('Number of results:', data.length);
    
    if (data.length > 0) {
      const firstResult = data[0];
      console.log('First result road name:', firstResult.road_name);
      console.log('First result road ID:', firstResult.road_id);
      
      if (firstResult.geom) {
        console.log('Geometry type:', firstResult.geom.type);
        console.log('Has coordinates:', !!firstResult.geom.coordinates);
        
        if (firstResult.geom.coordinates && firstResult.geom.coordinates.length > 0) {
          // Calculate bounds
          const coords = firstResult.geom.coordinates;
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
          console.log('Geometry bounds (lon/lat):', [minX, minY, maxX, maxY]);
          console.log('Sample coordinate:', coords[0]?.[0] || coords[0]);
          
          // Check if coordinates are in reasonable range for India
          const isReasonable = minX >= 68 && maxX <= 97 && minY >= 6 && maxY <= 37;
          console.log('Coordinates in reasonable India range:', isReasonable);
          
          if (!isReasonable) {
            console.log('⚠️  WARNING: Coordinates outside India range!');
            console.log('This could cause "around the world" zoom issues.');
          }
        }
      } else {
        console.log('No geometry data found');
      }
    }
    
  } catch (error) {
    console.error('Error:', error.message);
  }
}

testBackend();