// Test the correct API endpoint format
async function testRealAPI() {
    console.log('=== Testing Real API Endpoint (Correct Format) ===');

    // Test with a real road that exists
    const realRoadId = '090401312029'; // "Ajeem to Javed Sultan"

    try {
        // Correct format: /api/road-networks/moradabad/details?filter=road_id='090401312029'&include_geom=true
        const response = await fetch(`http://localhost:8070/api/road-networks/moradabad/details?filter=road_id='${realRoadId}'&include_geom=true`);
        const data = await response.json();

        console.log('Response status:', response.status);
        console.log('Response data:', JSON.stringify(data, null, 2));

        if (data.length > 0 && data[0].geom) {
            console.log('\n=== Geometry Analysis ===');
            const road = data[0];
            console.log('Road name:', road.road_name);
            console.log('Road ID:', road.road_id);
            console.log('Geometry type:', road.geom.type);

            // Calculate bounds
            const coords = road.geom.coordinates;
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

            console.log('Bounds (lon/lat):', [minX, minY, maxX, maxY]);
            console.log('Center:', [(minX + maxX) / 2, (minY + maxY) / 2]);

            // Check if reasonable for Moradabad
            const isMoradabad = minX >= 78.5 && maxX <= 79.0 && minY >= 28.7 && maxY <= 29.0;
            console.log('Is in Moradabad area:', isMoradabad);

            if (!isMoradabad) {
                console.log('❌ ERROR: Coordinates outside expected Moradabad area!');
            } else {
                console.log('✅ Coordinates in expected Moradabad area');
            }
        } else {
            console.log('No geometry data found in response');
        }

    } catch (error) {
        console.error('API Error:', error);
    }
}

testRealAPI();