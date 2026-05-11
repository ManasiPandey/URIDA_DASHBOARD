/* Home landing with statewide map overview and per-city summary panels. */
import React, { useEffect, useState, useRef, useCallback, useMemo } from "react";
import "./HomePage.Module.css";
import "ol/ol.css";

import Map from "ol/Map";
import View from "ol/View";
import TileLayer from "ol/layer/Tile";
import ImageLayer from "ol/layer/Image";
import OSM from "ol/source/OSM";
import XYZ from "ol/source/XYZ";
import TileJSON from "ol/source/TileJSON";
import ImageWMS from "ol/source/ImageWMS";
import Overlay from "ol/Overlay";
import { fromLonLat } from "ol/proj";
// removed proj4 usage to avoid dependency; relying on default projections
import { defaults as defaultControls } from 'ol/control';
// Enable reprojection for WMS layers
import 'ol/ol.css';
import 'ol-layerswitcher/dist/ol-layerswitcher.css';
import { useNavigate } from "react-router-dom";
import logo from "../../assets/NN_Logo/download.png";
import { cityConfig } from "../../assets/configs/cityConfig";


/* ====================== CONFIG ====================== */

const GEOSERVER_BASE =
  process.env.REACT_APP_GEOSERVER_BASE || "http://localhost:8080/geoserver";
const PHASE2_GEOSERVER_BASE = "http://162.245.218.6:8080/geoserver";
const PHASE3_WMS_BASE = "http://162.245.218.6:8080/geoserver/Phase_3/wms";
const buildWmsUrl = (baseUrl) =>
  baseUrl.endsWith("/wms") ? baseUrl : `${baseUrl}/wms`;
const WARD_ZONE_WMS = `${GEOSERVER_BASE}/Ward_Boundary_New/wms`;
const getCmGridBaseUrl = (entry) => {
  if (entry.ws === "Phase_3") return PHASE3_WMS_BASE;
  if (entry.ws === "Phase_2")
    return buildWmsUrl(`${PHASE2_GEOSERVER_BASE}/${entry.ws}`);
  return buildWmsUrl(`${GEOSERVER_BASE}/${entry.ws}`);
};

/** City -> center fallback (when WFS is empty/unavailable) */
const CITY_CENTER = {
  agra: fromLonLat([78.0081, 27.1767]),
  aligarh: fromLonLat([78.088, 27.8974]),
  ayodhya: fromLonLat([82.1944, 26.7999]),
  bareilly: fromLonLat([79.4304, 28.367]),
  firozabad: fromLonLat([78.3949, 27.1591]),
  ghaziabad: fromLonLat([77.4538, 28.6692]),
  gorakhpur: fromLonLat([83.3732, 26.7606]),
  jhansi: fromLonLat([78.5685, 25.4484]),
  kanpur: fromLonLat([80.3319, 26.4499]),
  lucknow: fromLonLat([80.9462, 26.8467]),
  mathura: fromLonLat([77.6737, 27.4924]),
  meerut: fromLonLat([77.7064, 28.9845]),
  moradabad: fromLonLat([78.7768, 28.8386]),
  prayagraj: fromLonLat([81.8463, 25.4358]),
  saharanpur: fromLonLat([77.546, 29.9679]),
  shahjahanpur: fromLonLat([79.912, 27.8804]),
  varanasi: fromLonLat([83.0076, 25.3176]),
};

const UP_CENTER = fromLonLat([80.5, 27.25]);
const HOME_SUMMARY_CACHE_KEY = "homeSummaryCache";
const HOME_SUMMARY_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

/** WFS boundary per city (workspace:layer names)
 *  Use your actual names from GeoServer; these match your legacy scheme.
 */
const BOUNDARY_WFS = {
  agra: { ws: "ulb_boundary", layer: "Agra_Boundary" },
  aligarh: { ws: "ulb_boundary", layer: "Aligarh_Boundary" },
  ayodhya: { ws: "ulb_boundary", layer: "Ayodhya_Boundary" },
  bareilly: { ws: "ulb_boundary", layer: "Bareilly_Boundary" },
  firozabad: { ws: "ulb_boundary", layer: "Firozabad_Boundary" },
  ghaziabad: { ws: "ulb_boundary", layer: "Ghaziabad_Boundary" },
  gorakhpur: { ws: "ulb_boundary", layer: "Gorakhpur_Boundary" },
  jhansi: { ws: "ulb_boundary", layer: "Jhansi_Boundary" },
  kanpur: { ws: "ulb_boundary", layer: "Kanpur_Boundary" },
  lucknow: { ws: "ulb_boundary", layer: "Lucknow_Boundary" },
  mathura: { ws: "ulb_boundary", layer: "Mathura_Boundary" },
  meerut: { ws: "ulb_boundary", layer: "Meerut_Boundary" },
  moradabad: { ws: "ulb_boundary", layer: "Moradabad_Boundary" },
  prayagraj: { ws: "ulb_boundary", layer: "Prayagraj_Boundary" },
  saharanpur: { ws: "ulb_boundary", layer: "Saharanpur_Boundary" },
  shahjahanpur: { ws: "ulb_boundary", layer: "Shahjahanpur_Boundary" },
  varanasi: { ws: "ulb_boundary", layer: "Varanasi_Boundary" },
};

const CITY_BOUNDARY_COLORS = {
  agra: "#e74c3c",
  aligarh: "#8e44ad",
  ayodhya: "#f39c12",
  bareilly: "#16a085",
  firozabad: "#d35400",
  ghaziabad: "#2c3e50",
  gorakhpur: "#27ae60",
  jhansi: "#c0392b",
  kanpur: "#2980b9",
  lucknow: "#9b59b6",
  mathura: "#1abc9c",
  meerut: "#34495e",
  moradabad: "#e67e22",
  prayagraj: "#7f8c8d",
  saharanpur: "#2ecc71",
  shahjahanpur: "#c2185b",
  varanasi: "#6c5ce7",
};

const CITY_BOUNDARY_STYLE = {};

const CITY_OVERLAY_OFFSET = {
  agra: [60, -40],
  aligarh: [50, -35],
  ayodhya: [55, -35],
  bareilly: [40, -35],
  firozabad: [50, -45],
  ghaziabad: [40, -40],
  gorakhpur: [45, -45],
  jhansi: [40, -35],
  kanpur: [55, -40],
  lucknow: [60, -45],
  mathura: [40, -35],
  meerut: [45, -35],
  moradabad: [45, -40],
  prayagraj: [50, -35],
  saharanpur: [40, -45],
  shahjahanpur: [45, -35],
  varanasi: [50, -45],
};

const getOverlayOffset = (city) => {
  const base = CITY_OVERLAY_OFFSET[city] || [0, 0];
  const cityCoord = CITY_CENTER[city];
  if (!cityCoord) return base;
  const dx = cityCoord[0] - UP_CENTER[0];
  const dy = cityCoord[1] - UP_CENTER[1];
  const mag = Math.hypot(dx, dy) || 1;
  const outward = 210;
  const radial = [Math.round((dx / mag) * outward), Math.round((dy / mag) * outward)];
  return [base[0] + radial[0], base[1] + radial[1]];
};

const AMENITY_LABELS = {
  atm_bank: "ATM/Bank",
  bus_stop: "Bus Stop",
  education: "Education",
  hospital: "Hospital",
  hotel: "Hotel",
  park: "Park",
  petrol_pump: "Petrol Pump",
  post_office: "Post Office"
};

const buildBoundarySld = (layerName, strokeColor, strokeWidth = 2.2) => `
  <StyledLayerDescriptor version="1.0.0">
    <NamedLayer>
      <Name>${layerName}</Name>
      <UserStyle>
        <Title>Boundary Style</Title>
        <FeatureTypeStyle>
          <Rule>
            <PolygonSymbolizer>
              <Fill>
                <CssParameter name="fill">#ffffff</CssParameter>
                <CssParameter name="fill-opacity">0</CssParameter>
              </Fill>
              <Stroke>
                <CssParameter name="stroke">${strokeColor}</CssParameter>
                <CssParameter name="stroke-width">${strokeWidth}</CssParameter>
                <CssParameter name="stroke-opacity">1</CssParameter>
              </Stroke>
            </PolygonSymbolizer>
          </Rule>
        </FeatureTypeStyle>
      </UserStyle>
    </NamedLayer>
  </StyledLayerDescriptor>
`;

/** Above-10m WMS per city (workspace fixed; layer varies) */
// Use the correct case for the workspace name.  GeoServer layer names are case sensitive.
const ABOVE10M_WS = "Above_10m";
const ABOVE10M_LAYER = {
  agra: "Agra",
  aligarh: "Aligarh",
  ayodhya: "Ayodhya",
  bareilly: "Bareilly",
  firozabad: "Firozabad",
  ghaziabad: "Ghaziabad",
  gorakhpur: "Gorakhpur",
  jhansi: "Jhansi",
  kanpur: "Kanpur",
  lucknow: "Lucknow",
  mathura: "Mathura",
  meerut: "Meerut",
  moradabad: "Moradabad",
  prayagraj: "Prayagraj",
  saharanpur: "Saharanpur",
  shahjahanpur: "Shahjahanpur",
  varanasi: "Varanasi",
};

/** CM-Grid & GPR (fill with your real layer names per city/phase) */
const CM_GRID_WMS = {
  agra: {
    Phase1: { ws: "All_CM_Grid", layer: "Agra_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Agra_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Agra_Phase_3" },
  },
  aligarh: {
    Phase1: { ws: "All_CM_Grid", layer: "Aligarh_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Aligarh_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Aligarh_Phase_3" },
  },
  ayodhya: {
    Phase1: { ws: "All_CM_Grid", layer: "Ayodhya_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Ayodhya_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Ayodhya_Phase_3" },
  },
  bareilly: {
    Phase1: { ws: "All_CM_Grid", layer: "Bareilly_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Bareilly_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Bareilly_Phase_3" },
  },
  firozabad: {
    Phase1: { ws: "All_CM_Grid", layer: "Firozabad_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Firozabad_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Firozabad_Phase_3" },
  },
  ghaziabad: {
    Phase1: { ws: "All_CM_Grid", layer: "Ghaziabad_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Ghaziabad_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Ghaziabad_Phase_3" },
  },
  gorakhpur: {
    Phase1: { ws: "All_CM_Grid", layer: "Gorakhpur_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Gorakhpur_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Gorakhpur_Phase_3" },
  },
  jhansi: {
    Phase1: { ws: "All_CM_Grid", layer: "Jhansi_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Jhansi_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Jhansi_Phase_3" },
  },
  kanpur: {
    Phase1: { ws: "All_CM_Grid", layer: "Kanpur_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Kanpur_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Kanpur_Phase_3" },
  },
  lucknow: {
    Phase1: { ws: "All_CM_Grid", layer: "Lucknow_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Lucknow_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Lucknow_Phase_3" },
    GPR: { ws: "GPR_Layer", layer: "GPR_Data" },
  },
  mathura: {
    Phase1: { ws: "All_CM_Grid", layer: "Mathura_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Mathura_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Mathura_Phase_3" },
  },
  meerut: {
    Phase1: { ws: "All_CM_Grid", layer: "Meerut_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Meerut_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Meerut_Phase_3" },
  },
  moradabad: {
    Phase1: { ws: "All_CM_Grid", layer: "Moradabad_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Moradabad_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Moradabad_Phase_3" },
  },
  prayagraj: {
    Phase1: { ws: "All_CM_Grid", layer: "Prayagraj_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Prayagraj_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Prayagraj_Phase_3" },
  },
  saharanpur: {
    Phase1: { ws: "All_CM_Grid", layer: "Saharanpur_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Saharanpur_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Saharanpur_Phase_3" },
  },
  shahjahanpur: {
    Phase1: { ws: "All_CM_Grid", layer: "Shahjahanpur_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Shahjahanpur_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Shahjahanpur_Phase_3" },
  },
  varanasi: {
    Phase1: { ws: "All_CM_Grid", layer: "Varanasi_Phase_1" },
    Phase2: { ws: "All_CM_Grid", layer: "Varanasi_Phase_2" },
    Phase3: { ws: "All_CM_Grid", layer: "Varanasi_Phase_3" },
  },
  // add others as needed
};

 

/* ====================== COMPONENT ====================== */

export default function HomePage() {
  const navigate = useNavigate();
  const mapRef = useRef(null);
  const boundaryRef = useRef(null);
  const above10mRef = useRef(null);
  const cmGridRef = useRef(null);
  const cityOverlaysRef = useRef({});
  const boundaryExtentCacheRef = useRef({});
  const profileMenuRef = useRef(null);
  const profileBtnRef = useRef(null);

  const [authUser, setAuthUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const [selectedCity, setSelectedCity] = useState("");
  const [selectedPhase, setSelectedPhase] = useState("");
  const [mapReady, setMapReady] = useState(false);
  // const [cityData] = useState(null);
  // const [isLoading] = useState(false);
  // const [error] = useState(null);
  // const [currentBasemap, setCurrentBasemap] = useState("osm");
  // const [showLabels, setShowLabels] = useState(false);
  // const [showBoundary, setShowBoundary] = useState(true);
  // const [showAbove10m, setShowAbove10m] = useState(false);
  // const [showCmGrid, setShowCmGrid] = useState(false);
  // const [showGpr, setShowGpr] = useState(false);


  const [cards, setCards] = useState([]);
  const [baseMap, setBaseMap] = useState("osm"); // 'osm' or 'satellite'
  // ✅ Controls toggle state for showing/hiding base map + logout
  const [controlsVisible, setControlsVisible] = useState(false);
  const [profileMenuOpen, setProfileMenuOpen] = useState(false);
  const [homeSummary, setHomeSummary] = useState(null);
  const [layerVisibility, setLayerVisibility] = useState({
    upDistrict: true,
    upBoundary: true,
    cityBoundary: true,
    above10m: true,
    cmGrid: true,
  });

  const isMobileView = window.innerWidth <= 767;
  const mapPadding = isMobileView ? [120, 20, 120, 20] : [50, 40, 40, 320];
  const upMaxZoom = isMobileView ? 7 : 8;
  const cityBuffer = isMobileView ? 30000 : 20000;
  const cityMaxZoom = isMobileView ? 12 : 14;
  const [showCityOverlays, setShowCityOverlays] = useState(!isMobileView);
  const role = String(authUser?.role || "").toLowerCase();
  const userCity = String(authUser?.city || "").toLowerCase();
  const citySelectDisabled = authReady && role && role !== "admin";

  useEffect(() => {
    if (isMobileView) {
      setShowCityOverlays(false);
    }
  }, [isMobileView, selectedCity]);

  const cmGridLegendUrl = useMemo(() => {
    if (!selectedCity || !selectedPhase) return "";
    const entry = CM_GRID_WMS[selectedCity]?.[selectedPhase];
    if (!entry) return "";
    const layerName = `${entry.ws}:${entry.layer}`;
    const legendBaseUrl = getCmGridBaseUrl(entry);
    return `${legendBaseUrl}?SERVICE=WMS&REQUEST=GetLegendGraphic&VERSION=1.0.0&FORMAT=image/png&LAYER=${encodeURIComponent(
      layerName
    )}&LEGEND_OPTIONS=forceLabels:on;fontName:Arial;fontSize:11&_=${encodeURIComponent(
      `${selectedCity}-${selectedPhase}`
    )}`;
  }, [selectedCity, selectedPhase]);

  // ✅ Toggle Overlay Layers
  const toggleLayer = (key) => {
    setLayerVisibility((prev) => {
      const newState = { ...prev, [key]: !prev[key] };
      const isVisible = newState[key];

      if (key === "upDistrict" && mapRef.current?.upDistrictLayer) {
        mapRef.current.upDistrictLayer.setVisible(isVisible);
      }
      if (key === "upBoundary") {
        if (mapRef.current?.upBoundaryLayer) {
          mapRef.current.upBoundaryLayer.setVisible(isVisible);
        }
        if (mapRef.current?.upBoundaryLayers) {
          mapRef.current.upBoundaryLayers.forEach((layer) =>
            layer.setVisible(isVisible)
          );
        }
      }
      if (key === "cityBoundary" && mapRef.current?.boundaryLayer) {
        mapRef.current.boundaryLayer.setVisible(isVisible);
      }
      if (key === "above10m" && above10mRef.current) {
        above10mRef.current.setVisible(isVisible);
      }
      if (key === "cmGrid" && cmGridRef.current) {
        cmGridRef.current.setVisible(isVisible);
      }

      return newState;
    });
  };

  // ✅ Base map visibility toggle (manual control, no LayerSwitcher)
  const handleBaseMapChange = (selectedBaseMap) => {
    const map =
      mapRef.current?.instance || mapRef.current?.map || mapRef.current;
    if (!map || typeof map.getLayers !== "function") return;

    // Grab all map layers
    const layers = map.getLayers().getArray();

    // Hide all base layers first
    layers.forEach((layer) => {
      const title = layer.get("title");
      if (
        [
          "OpenStreetMap",
          "Satellite",
          "CartoDB Positron",
          "Toner",
          "Topo",
        ].includes(title)
      ) {
        layer.setVisible(false);
      }
      if (title === "Labels (Esri Reference)") {
        layer.setVisible(false);
      }
    });

    // Turn on the chosen one
    layers.forEach((layer) => {
      const title = layer.get("title");

      if (selectedBaseMap === "osm" && title === "OpenStreetMap") {
        layer.setVisible(true);
      } else if (selectedBaseMap === "satellite" && title === "Satellite") {
        layer.setVisible(true);
        // Auto-turn on labels
        const labels = layers.find(
          (l) => l.get("title") === "Labels (Esri Reference)"
        );
        if (labels) labels.setVisible(true);
      } else if (
        selectedBaseMap === "positron" &&
        title === "CartoDB Positron"
      ) {
        layer.setVisible(true);
      } else if (selectedBaseMap === "toner" && title === "Toner") {
        layer.setVisible(true);
      } else if (selectedBaseMap === "topo" && title === "Topo") {
        layer.setVisible(true);
      }
    });

    setBaseMap(selectedBaseMap);
  };

  /* ------------ INIT MAP + LAYER SWITCHER ------------ */
  useEffect(() => {
    // reset city + clear any stored one
    setSelectedCity("");
    localStorage.removeItem("selectedCity");

    // 1️⃣ Create all base layers first
    const osmLayer = new TileLayer({
      title: "OpenStreetMap",
      type: "base",
      visible: true,
      maxZoom: 23,
      source: new XYZ({
				url: 'https://{a-c}.tile.openstreetmap.fr/osmfr/{z}/{x}/{y}.png',
				attributions: '© OpenStreetMap France contributors'
			}),
    });

    const positronLayer = new TileLayer({
      title: "CartoDB Positron",
      visible: false,
      maxZoom: 23,
      source: new XYZ({
        url: "https://{1-4}.basemaps.cartocdn.com/light_all/{z}/{x}/{y}.png",
      }),
    });

    const satelliteLayer = new TileLayer({
      title: "Satellite",
      visible: false,
      maxZoom: 23,
      source: new XYZ({
        url: "https://services.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
      }),
    });

    const tonerLayer = new TileLayer({
      title: "Toner",
      visible: false,
      maxZoom: 23,
      source: new TileJSON({
        attributions: "@MapTiler",
        url: "https://api.maptiler.com/maps/toner-v2/tiles.json?key=iVy8qXSX5hN7aJhQp2Na",
      }),
    });

    const topoLayer = new TileLayer({
      title: "Topo",
      visible: false,
      maxZoom: 23,
      source: new TileJSON({
        attributions: "@MapTiler",
        url: "https://api.maptiler.com/maps/topo-v2/tiles.json?key=iVy8qXSX5hN7aJhQp2Na",
      }),
    });

    // ✅ Labels overlay - hidden by default
    const labelsLayer = new TileLayer({
      title: "Labels (Esri Reference)",
      visible: false,
      maxZoom: 23,
      source: new XYZ({
        url: "https://services.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}",
        attributions: 'Labels &copy; <a href="https://www.esri.com/">Esri</a>',
        crossOrigin: "anonymous",
      }),
    });

    // 2️⃣ Initialize map *after* layers exist
    const map = new Map({
      target: "map",
      layers: [
        osmLayer,
        positronLayer,
        satelliteLayer,
        tonerLayer,
        topoLayer,
        labelsLayer,
      ],
      view: new View({
        projection: "EPSG:3857",
        center: fromLonLat([80.9462, 26.8467]),
        zoom: 8,
        minZoom: isMobileView ? 6 : 7,
        maxZoom: isMobileView ? 18 : 20,
      }),
      controls: defaultControls({
        attribution: true,
        zoom: true,
        rotate: true
      }),
    });
    try {
      map.updateSize();
    } catch { }

    // 3️⃣ Store references
    mapRef.current = {
      instance: map,
      layers: {
        osm: osmLayer,
        positron: positronLayer,
        satellite: satelliteLayer,
        toner: tonerLayer,
        topo: topoLayer,
        labels: labelsLayer,
      },
    };

    // Helper function to create WMS source with error handling and bounding box
    const createWMSSource = (url, layerName) => {
      console.log(`Creating WMS source for layer: ${layerName}`);

      const source = new ImageWMS({
        url: url,
        params: {
          'LAYERS': layerName,
          'FORMAT': 'image/png',
          'VERSION': '1.1.1',
          'TRANSPARENT': true,
          'EXCEPTIONS': 'application/vnd.ogc.se_inimage',
          'STYLES': '',
          'FORMAT_OPTIONS': 'dpi:120'
        },
        serverType: 'geoserver',
        ratio: 1,
        crossOrigin: 'anonymous'
      });

      source.on('imageloaderror', (event) => {
        console.error(`Error loading WMS layer ${layerName}:`, event);
        const img = event.target.getImage();
        if (img && img.src) {
          console.log('WMS Request URL:', img.src);
          // Try to fetch the URL to see the actual error response
          fetch(img.src)
            .then(response => {
              console.log('WMS Response status:', response.status);
              console.log('WMS Response headers:', [...response.headers.entries()]);
              console.log('WMS Response content-type:', response.headers.get('content-type'));
              return response.text();
            })
            .then(text => {
              console.log('WMS Error Response (first 500 chars):', text.substring(0, 500));
              // Check if it's an XML error message
              if (text.includes('<ServiceExceptionReport>') || text.includes('<OGCServiceException>')) {
                console.error('WMS Service Exception detected');
                // Extract the actual error message
                const parser = new DOMParser();
                const xmlDoc = parser.parseFromString(text, 'text/xml');
                const exception = xmlDoc.querySelector('ServiceException');
                if (exception) {
                  console.error('Service Exception:', exception.textContent);
                }
              }
            })
            .catch(err => console.error('Error fetching WMS error details:', err));
        }
      });

      source.on('imageloadstart', () => {
        console.log(`Loading WMS layer: ${layerName}`);
      });

      source.on('imageloadend', () => {
        console.log(`WMS layer loaded: ${layerName}`);
      });

      return source;
    };
    const initWmsLayers = () => {
      if (mapRef.current?.upDistrictLayer || mapRef.current?.upBoundaryLayer) {
        return;
      }
      const upDistrictLayer = new ImageLayer({
        title: "UP District Boundaries",
        source: createWMSSource(
          buildWmsUrl(GEOSERVER_BASE),
          "Ward_38:Up_District"
        ),
        visible: true,
        opacity: 0.8,
        imageSmoothing: false,
        zIndex: 50,
      });

      const upBoundaryLayer = new ImageLayer({
        title: "UP City Boundary",
        source: createWMSSource(
          buildWmsUrl(GEOSERVER_BASE),
          "Ward_38:All_Boundaries"
        ),
        visible: true,
        opacity: 0.45,
        imageSmoothing: false,
        zIndex: 45,
      });

      map.addLayer(upDistrictLayer);
      map.addLayer(upBoundaryLayer);

      const cityBoundaryLayers = Object.keys(BOUNDARY_WFS).map((city) => {
        const { ws, layer } = BOUNDARY_WFS[city];
        const color = CITY_BOUNDARY_COLORS[city] || "#2f6fd6";
        const wmsParams = {
          LAYERS: `${ws}:${layer}`,
          FORMAT: "image/png",
          TRANSPARENT: true,
          TILED: true,
          FORMAT_OPTIONS: "dpi:140",
          STYLES: "",
          SLD_BODY: buildBoundarySld(`${ws}:${layer}`, color, 3.2),
        };
        return new ImageLayer({
          title: `${city.toUpperCase()} Boundary`,
          source: new ImageWMS({
            url: buildWmsUrl(GEOSERVER_BASE),
            params: wmsParams,
            serverType: "geoserver",
            ratio: 1,
            crossOrigin: "anonymous",
            projection: "EPSG:3857",
          }),
          visible: true,
          opacity: 0.9,
          imageSmoothing: false,
          zIndex: 40,
        });
      });

      cityBoundaryLayers.forEach((layer) => map.addLayer(layer));

      mapRef.current = {
        ...mapRef.current,
        upDistrictLayer,
        upBoundaryLayer,
        upBoundaryLayers: cityBoundaryLayers,
      };
      [upDistrictLayer, upBoundaryLayer, ...(cityBoundaryLayers || [])].forEach((layer) => {
        if (layer && layer.getSource && layer.getSource().updateParams) {
          layer.getSource().updateParams({ time: new Date().getTime() });
        }
      });
    };

    initWmsLayers();
    try {
      map.renderSync();
    } catch { }

    map.once("postrender", function () {
      const upExtent = [77.0, 23.5, 84.5, 31.0]; // [minX, minY, maxX, maxY]
      const minCoord = fromLonLat([upExtent[0], upExtent[1]]);
      const maxCoord = fromLonLat([upExtent[2], upExtent[3]]);
      map.getView().fit([minCoord[0], minCoord[1], maxCoord[0], maxCoord[1]], {
        padding: mapPadding,
        duration: 1000,
        maxZoom: upMaxZoom,
      });
      setMapReady(true);
      try {
        map.updateSize();
      } catch { }
      try {
        map.renderSync();
      } catch { }
    });

    // ✅ Force OSM basemap active by default
    setTimeout(() => {
      handleBaseMapChange("osm");
    }, 500);

    // ✅ Back button (browser) handling – return to HomePage, not Login
    const handlePopState = (event) => {
      setSelectedCity("");
      localStorage.removeItem("selectedCity");

      const mapInstance =
        mapRef.current?.instance || mapRef.current?.map || mapRef.current;
      if (mapInstance) {
        // Remove city overlays
        removeLayer(boundaryRef);
        removeLayer(above10mRef);
        removeLayer(cmGridRef);

        // Fit back to UP extent
        const upExtent = [77.0, 23.5, 84.5, 31.0];
        const minCoord = fromLonLat([upExtent[0], upExtent[1]]);
        const maxCoord = fromLonLat([upExtent[2], upExtent[3]]);
        mapInstance
          .getView()
          .fit([minCoord[0], minCoord[1], maxCoord[0], maxCoord[1]], {
            padding: [50, 50, 50, 50],
            duration: 800,
            maxZoom: 8,
          });
      }

      // prevent going to login route
      event.preventDefault();
      window.history.pushState(null, "", "/home");
    };

    window.addEventListener("popstate", handlePopState);

    // ✅ Cleanup
    return () => {
      window.removeEventListener("popstate", handlePopState);
      map.setTarget(undefined);
    };
  }, []);

  useEffect(() => {
    if (!mapReady || !selectedCity) return;
    addBoundaryLayer(selectedCity);
    addAbove10mLayer(selectedCity);
    zoomToCity(selectedCity);
  }, [mapReady, selectedCity]);



  // removed debug panel and instrumentation code

  // Focus on the GeoServer layer when the component mounts
  useEffect(() => {
    if (!mapRef.current) return;

    const initializeMapView = () => {
      const map =
        mapRef.current?.instance || mapRef.current?.map || mapRef.current;
      if (!map) return;

      // Ensure base layers are visible
      const baseLayers = map
        .getLayers()
        .getArray()
        .filter((layer) => layer.get("type") === "base");
      baseLayers.forEach((layer) => {
        if (layer.get("title") === "OpenStreetMap") {
          layer.setVisible(true);
        } else {
          layer.setVisible(false);
        }
      });

      const upBoundaryLayer = mapRef.current.upBoundaryLayer;
      const upBoundaryLayers = mapRef.current.upBoundaryLayers || [];
      if (upBoundaryLayer) {
        upBoundaryLayer.setVisible(layerVisibility.upBoundary);
        const source = upBoundaryLayer.getSource();
        if (source && source.updateParams) {
          source.updateParams({
            time: new Date().getTime(),
          });
        }
      }
      upBoundaryLayers.forEach((layer) => {
        layer.setVisible(layerVisibility.upBoundary);
        const source = layer.getSource();
        if (source && source.updateParams) {
          source.updateParams({
            time: new Date().getTime(),
          });
        }
      });

      // Set initial view to show UP state
      const upExtent = [77.0, 23.5, 84.5, 31.0]; // [minX, minY, maxX, maxY]
      const minCoord = fromLonLat([upExtent[0], upExtent[1]]);
      const maxCoord = fromLonLat([upExtent[2], upExtent[3]]);

      map.getView().fit([minCoord[0], minCoord[1], maxCoord[0], maxCoord[1]], {
        padding: mapPadding,
        duration: 1000,
        maxZoom: upMaxZoom,
      });

      // Force a render update
      map.updateSize();
      map.renderSync();
    };

    // Initial setup with a small delay
    const timer = setTimeout(initializeMapView, 1000);

    // Also try to initialize when the map is ready
    const map =
      mapRef.current?.instance || mapRef.current?.map || mapRef.current;
    if (map) {
      map.once("postrender", initializeMapView);
    }

    return () => {
      clearTimeout(timer);
      if (map) {
        map.un("postrender", initializeMapView);
      }
    };
  }, []); // Run once on component mount

  useEffect(() => {
    const handleClickOutside = (event) => {
      const menu = profileMenuRef.current;
      const btn = profileBtnRef.current;
      if (!menu || !btn) return;
      if (menu.contains(event.target) || btn.contains(event.target)) return;
      setProfileMenuOpen(false);
    };
    window.addEventListener("mousedown", handleClickOutside);
    return () => window.removeEventListener("mousedown", handleClickOutside);
  }, []);

  useEffect(() => {
    let isMounted = true;
    const loadSummary = async () => {
      const cached =
        localStorage.getItem(HOME_SUMMARY_CACHE_KEY) ||
        sessionStorage.getItem(HOME_SUMMARY_CACHE_KEY);
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (parsed?.data && isMounted) {
            setHomeSummary(parsed.data);
          }
        } catch {
        }
      }
      try {
        const res = await fetch("/api/home/summary?refresh=1", {
          credentials: "include",
        });
        if (!res.ok) throw new Error("Failed to load home summary");
        const data = await res.json();
        const payload = JSON.stringify({ ts: Date.now(), data });
        localStorage.setItem(HOME_SUMMARY_CACHE_KEY, payload);
        sessionStorage.setItem(HOME_SUMMARY_CACHE_KEY, payload);
        if (isMounted) setHomeSummary(data);
      } catch {
        if (isMounted && !cached) setHomeSummary(null);
      }
    };
    loadSummary();
    return () => {
      isMounted = false;
    };
  }, []);

  useEffect(() => {
    if (!homeSummary) return;
    const cityKey = selectedCity ? String(selectedCity).toLowerCase().trim() : "";
    const source = cityKey ? homeSummary.perCity?.[cityKey] : homeSummary.upTotals;
    if (!source) return;
    const nextCards = [
      {
        title: "Total Road Count",
        content: `Total: ${Number(source.total_roads ?? source.totalRoads ?? 0).toLocaleString()}`
      },
       {
        title: "Total Road Length",
        content: `${Number(source.total_length_km ?? source.totalLengthKm ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km`
      },
      {
        title: "Nagar Nigam Road Count",
        content: `${Number(source.ownership_municipal_count ?? source.ownershipMunicipalCount ?? 0).toLocaleString()}`
      },
     
      {
        title: "Nagar Nigam Road Length",
        content: `${Number(source.ownership_municipal_length_km ?? source.ownershipMunicipalLengthKm ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km`
      },
      {
        title: "Above 10m Road Count",
        content: `${Number(source.above10m_count ?? source.above10mCount ?? 0).toLocaleString()}`
      },
      {
        title: "Above 10m Road Length",
        content: `${Number(source.above10m_length_km ?? source.above10mLengthKm ?? 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} km`
      }
    ];
    setCards(nextCards);
  }, [homeSummary, selectedCity]);

  const formatNumber = useCallback((value, digits = 0) =>
    Number(value || 0).toLocaleString(undefined, {
      minimumFractionDigits: digits,
      maximumFractionDigits: digits
    }), []);

  const formatCityLabel = useCallback((cityKey) =>
    cityKey ? cityKey.charAt(0).toUpperCase() + cityKey.slice(1) : "", []);

  const buildOverlayHtml = useCallback((cityKey, data, includeClose = false) => {
    const total = Number(data.total_roads || 0);
    const lengthKm = Number(data.total_length_km || 0);
    const good = Number(data.good_count || 0);
    const moderate = Number(data.moderate_count || 0);
    const poor = Number(data.poor_count || 0);
    const known = good + moderate + poor;
    const poorPct = known ? Math.round((poor / known) * 100) : 0;
    const abovePct = total ? Math.round((Number(data.above10m_count || 0) / total) * 100) : 0;
    const municipal = Number(data.ownership_municipal_count || 0);
    const municipalLengthKm = Number(data.ownership_municipal_length_km || 0);
    const pwd = Number(data.ownership_pwd_count || 0);
    const ownershipKnown = municipal + pwd;
    const muniPct = ownershipKnown ? Math.round((municipal / ownershipKnown) * 100) : 0;
    const pwdPct = ownershipKnown ? Math.round((pwd / ownershipKnown) * 100) : 0;
    const municipalGood = Number(data.municipal_good_count || 0);
    const municipalModerate = Number(data.municipal_moderate_count || 0);
    const municipalPoor = Number(data.municipal_poor_count || 0);
    const municipalKnown = municipalGood + municipalModerate + municipalPoor;
    const municipalGoodPct = municipalKnown ? Math.round((municipalGood / municipalKnown) * 100) : 0;
    const municipalModeratePct = municipalKnown ? Math.round((municipalModerate / municipalKnown) * 100) : 0;
    const municipalPoorPct = municipalKnown ? Math.max(0, 100 - municipalGoodPct - municipalModeratePct) : 0;
    const municipalPie = municipalKnown
      ? `conic-gradient(#2ecc71 0 ${municipalGoodPct}%, #f1c40f ${municipalGoodPct}% ${municipalGoodPct + municipalModeratePct}%, #e74c3c ${municipalGoodPct + municipalModeratePct}% 100%)`
      : "conic-gradient(#dcdcdc 0 100%)";
    const bitumen = Number(data.material_bitumen_count || 0);
    const cc = Number(data.material_cc_count || 0);
    const interlocking = Number(data.material_interlocking_count || 0);
    const kachcha = Number(data.material_kachcha_count || 0);
    const materialKnown = bitumen + cc + interlocking + kachcha;
    const bitumenPct = materialKnown ? Math.round((bitumen / materialKnown) * 100) : 0;
    const ccPct = materialKnown ? Math.round((cc / materialKnown) * 100) : 0;
    const interlockingPct = materialKnown ? Math.round((interlocking / materialKnown) * 100) : 0;
    const kachchaPct = materialKnown ? Math.round((kachcha / materialKnown) * 100) : 0;
    const coveragePct = total ? Math.round((known / total) * 100) : 0;
    const amenities = data.amenities || {};
    const amenityHtml = Object.keys(AMENITY_LABELS)
      .map((key) => `<div class="amenity-row"><span>${AMENITY_LABELS[key]}</span><span>${formatNumber(amenities[key] || 0)}</span></div>`)
      .join("");
    const closeHtml = includeClose
      ? `<button class="city-overlay-close" type="button">Close</button>`
      : "";
    const summaryHtml = `
      ${closeHtml}
      <div class="city-overlay-title">${formatCityLabel(cityKey)}</div>
      <div class="city-overlay-metric">Roads: ${formatNumber(total)}</div>
      <div class="city-overlay-metric">Length: ${formatNumber(lengthKm, 2)} km</div>
      <div class="city-overlay-metric">Nagar Nigam: ${formatNumber(municipal)}</div>
      <div class="city-overlay-metric">Nagar Nigam Length: ${formatNumber(municipalLengthKm, 2)} km</div>
    `;
    const detailHtml = `
      <div class="city-overlay-bar">
        <div class="bar-label">Poor</div>
        <div class="bar-track"><div class="bar-fill bar-poor" style="width:${poorPct}%"></div></div>
        <div class="bar-value">${poorPct}%</div>
      </div>
      <div class="city-overlay-bar">
        <div class="bar-label">Above 10m</div>
        <div class="bar-track"><div class="bar-fill bar-10m" style="width:${abovePct}%"></div></div>
        <div class="bar-value">${abovePct}%</div>
      </div>
      <div class="city-overlay-section">
        <div class="city-overlay-subtitle">Ownership</div>
        <div class="city-overlay-bar">
          <div class="bar-label">Nagar Nigam</div>
          <div class="bar-track"><div class="bar-fill bar-muni" style="width:${muniPct}%"></div></div>
          <div class="bar-value">${muniPct}%</div>
        </div>
        <div class="city-overlay-bar">
          <div class="bar-label">PWD</div>
          <div class="bar-track"><div class="bar-fill bar-pwd" style="width:${pwdPct}%"></div></div>
          <div class="bar-value">${pwdPct}%</div>
        </div>
      </div>
      <div class="city-overlay-section">
        <div class="city-overlay-subtitle">Nagar Nigam Condition</div>
        <div class="city-overlay-pie" style="background:${municipalPie}">
          <div class="city-overlay-pie-hole"></div>
        </div>
        <div class="city-overlay-legend">
          <span class="legend-item"><span class="legend-dot legend-good"></span>Good ${municipalGoodPct}%</span>
          <span class="legend-item"><span class="legend-dot legend-moderate"></span>Moderate ${municipalModeratePct}%</span>
          <span class="legend-item"><span class="legend-dot legend-poor"></span>Poor ${municipalPoorPct}%</span>
        </div>
      </div>
      <div class="city-overlay-section">
        <div class="city-overlay-subtitle">Material</div>
        <div class="city-overlay-bar">
          <div class="bar-label">Interlocking</div>
          <div class="bar-track"><div class="bar-fill bar-interlocking" style="width:${interlockingPct}%"></div></div>
          <div class="bar-value">${interlockingPct}%</div>
        </div>
        <div class="city-overlay-bar">
          <div class="bar-label">Bitumen</div>
          <div class="bar-track"><div class="bar-fill bar-bitumen" style="width:${bitumenPct}%"></div></div>
          <div class="bar-value">${bitumenPct}%</div>
        </div>
        <div class="city-overlay-bar">
          <div class="bar-label">CC</div>
          <div class="bar-track"><div class="bar-fill bar-cc" style="width:${ccPct}%"></div></div>
          <div class="bar-value">${ccPct}%</div>
        </div>
        <div class="city-overlay-bar">
          <div class="bar-label">Kachcha</div>
          <div class="bar-track"><div class="bar-fill bar-kachcha" style="width:${kachchaPct}%"></div></div>
          <div class="bar-value">${kachchaPct}%</div>
        </div>
      </div>
      <div class="city-overlay-section">
        <div class="city-overlay-subtitle">Amenities</div>
        <div class="city-overlay-amenities">${amenityHtml}</div>
      </div>
      <div class="city-overlay-coverage">Condition coverage: ${coveragePct}%</div>
    `;
    return `${summaryHtml}${detailHtml}`;
  }, [formatNumber, formatCityLabel]);

  const mobileOverlayHtml = useMemo(() => {
    if (!homeSummary || !selectedCity) return "";
    return buildOverlayHtml(selectedCity, homeSummary.perCity?.[selectedCity] || {});
  }, [homeSummary, selectedCity, buildOverlayHtml]);

  useEffect(() => {
    const map = mapRef.current?.instance;
    if (!map || !homeSummary || !selectedCity) return;
    if (isMobileView) {
      const existing = cityOverlaysRef.current;
      Object.values(existing).forEach((item) => {
        map.removeOverlay(item.overlay);
      });
      cityOverlaysRef.current = {};
      return;
    }
    const existing = cityOverlaysRef.current;
    Object.values(existing).forEach((item) => {
      map.removeOverlay(item.overlay);
    });
    cityOverlaysRef.current = {};
    const city = selectedCity;
    const element = document.createElement("div");
    element.className = "city-overlay";
    const [offsetX, offsetY] = getOverlayOffset(city);
    element.dataset.offsetX = `${offsetX}`;
    element.dataset.offsetY = `${offsetY}`;
    const overlay = new Overlay({
      element,
      position: CITY_CENTER[city],
      positioning: "center-center",
      offset: [offsetX, offsetY],
      stopEvent: true
    });
    const handleOverlayClick = (event) => {
      const target = event.target;
      if (target && target.closest && target.closest(".city-overlay-close")) {
        setShowCityOverlays(false);
      }
    };
    const handlePointerDown = (event) => {
      if (event.button !== undefined && event.button !== 0) return;
      event.preventDefault();
      const startX = event.clientX;
      const startY = event.clientY;
      const [baseX, baseY] = overlay.getOffset() || [0, 0];
      element.classList.add("dragging");

      const handlePointerMove = (moveEvent) => {
        const dx = moveEvent.clientX - startX;
        const dy = moveEvent.clientY - startY;
        const nextOffset = [baseX + dx, baseY + dy];
        overlay.setOffset(nextOffset);
        element.dataset.offsetX = `${nextOffset[0]}`;
        element.dataset.offsetY = `${nextOffset[1]}`;
      };

      const handlePointerUp = () => {
        element.classList.remove("dragging");
        window.removeEventListener("pointermove", handlePointerMove);
        window.removeEventListener("pointerup", handlePointerUp);
      };

      window.addEventListener("pointermove", handlePointerMove);
      window.addEventListener("pointerup", handlePointerUp);
    };
    element.addEventListener("pointerdown", handlePointerDown);
    element.addEventListener("click", handleOverlayClick);
    map.addOverlay(overlay);
    cityOverlaysRef.current[city] = { overlay, element, handlePointerDown, handleOverlayClick };
    return () => {
      Object.values(cityOverlaysRef.current).forEach((item) => {
        if (item.element && item.handlePointerDown) {
          item.element.removeEventListener("pointerdown", item.handlePointerDown);
        }
        if (item.element && item.handleOverlayClick) {
          item.element.removeEventListener("click", item.handleOverlayClick);
        }
        map.removeOverlay(item.overlay);
      });
      cityOverlaysRef.current = {};
    };
  }, [homeSummary, selectedCity]);

  useEffect(() => {
    if (!homeSummary || !selectedCity) return;
    Object.entries(cityOverlaysRef.current).forEach(([city, item]) => {
      item.element.className = "city-overlay active";
      item.element.innerHTML = buildOverlayHtml(city, homeSummary.perCity?.[city] || {});
    });
  }, [homeSummary, selectedCity, buildOverlayHtml]);

  /* ----------------- UTILITIES ----------------- */
  const removeLayer = (ref) => {
    const map =
      mapRef.current?.instance || mapRef.current?.map || mapRef.current;
    if (ref.current && map && typeof map.removeLayer === "function") {
      map.removeLayer(ref.current);
      ref.current = null;
    }
  };

  // eslint-disable-next-line no-unused-vars
  const fitOrCenter = (extent, city) => {
    const view = mapRef.current.getView();
    const valid =
      extent &&
      extent.length === 4 &&
      extent.every((n) => Number.isFinite(n)) &&
      extent[0] < extent[2] &&
      extent[1] < extent[3];

    if (valid) {
      view.fit(extent, { duration: 600, padding: [40, 40, 40, 40] });
    } else {
      const fallback = CITY_CENTER[city] || [81.0, 26.8];
      view.animate({ center: fallback, zoom: 14, duration: 800 });
    }
  };

  const fetchBoundaryExtent4326 = useCallback(async (entry) => {
    if (!entry) return null;
    const layerName = `${entry.ws}:${entry.layer}`;
    const cache = boundaryExtentCacheRef.current || {};
    if (cache[layerName]) {
      return cache[layerName];
    }
    try {
      const url = `${buildWmsUrl(GEOSERVER_BASE)}?service=WMS&request=GetCapabilities`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const text = await res.text();
      const doc = new DOMParser().parseFromString(text, "text/xml");
      const layers = Array.from(doc.getElementsByTagName("Layer"));
      const layerNode = layers.find((node) => {
        const nameEl = node.getElementsByTagName("Name")[0];
        return nameEl && nameEl.textContent === layerName;
      });
      if (!layerNode) return null;
      const bboxNodes = Array.from(layerNode.getElementsByTagName("BoundingBox"));
      const bbox3857 = bboxNodes.find((node) => {
        const crs = node.getAttribute("CRS") || node.getAttribute("SRS") || "";
        return crs.includes("EPSG:3857");
      });
      if (bbox3857) {
        const minx = parseFloat(bbox3857.getAttribute("minx"));
        const miny = parseFloat(bbox3857.getAttribute("miny"));
        const maxx = parseFloat(bbox3857.getAttribute("maxx"));
        const maxy = parseFloat(bbox3857.getAttribute("maxy"));
        if ([minx, miny, maxx, maxy].every(Number.isFinite)) {
          const extent = { extent: [minx, miny, maxx, maxy], crs: "3857" };
          boundaryExtentCacheRef.current = { ...cache, [layerName]: extent };
          return extent;
        }
      }
      const exGeo = layerNode.getElementsByTagName("EX_GeographicBoundingBox")[0];
      if (!exGeo) return null;
      const west = parseFloat(exGeo.getElementsByTagName("westBoundLongitude")[0]?.textContent);
      const east = parseFloat(exGeo.getElementsByTagName("eastBoundLongitude")[0]?.textContent);
      const south = parseFloat(exGeo.getElementsByTagName("southBoundLatitude")[0]?.textContent);
      const north = parseFloat(exGeo.getElementsByTagName("northBoundLatitude")[0]?.textContent);
      if (![west, east, south, north].every(Number.isFinite)) return null;
      const extent = { extent: [west, south, east, north], crs: "4326" };
      boundaryExtentCacheRef.current = { ...cache, [layerName]: extent };
      return extent;
    } catch {
      return null;
    }
  }, []);

  const fetchWardZoneExtent4326 = useCallback(async (layerName) => {
    if (!layerName) return null;
    const cache = boundaryExtentCacheRef.current || {};
    if (cache[layerName]) {
      return cache[layerName];
    }
    try {
      const url = `${WARD_ZONE_WMS}?service=WMS&request=GetCapabilities`;
      const res = await fetch(url);
      if (!res.ok) return null;
      const text = await res.text();
      const doc = new DOMParser().parseFromString(text, "text/xml");
      const layers = Array.from(doc.getElementsByTagName("Layer"));
      const layerNode = layers.find((node) => {
        const nameEl = node.getElementsByTagName("Name")[0];
        return nameEl && nameEl.textContent === layerName;
      });
      if (!layerNode) return null;

      const exGeo = layerNode.getElementsByTagName("EX_GeographicBoundingBox")[0];
      if (exGeo) {
        const west = parseFloat(exGeo.getElementsByTagName("westBoundLongitude")[0]?.textContent);
        const east = parseFloat(exGeo.getElementsByTagName("eastBoundLongitude")[0]?.textContent);
        const south = parseFloat(exGeo.getElementsByTagName("southBoundLatitude")[0]?.textContent);
        const north = parseFloat(exGeo.getElementsByTagName("northBoundLatitude")[0]?.textContent);
        if ([west, south, east, north].every((n) => Number.isFinite(n))) {
          const extent = { extent: [west, south, east, north], crs: "4326" };
          boundaryExtentCacheRef.current = { ...cache, [layerName]: extent };
          return extent;
        }
      }

      const latLonBox = layerNode.getElementsByTagName("LatLonBoundingBox")[0];
      if (latLonBox) {
        const west = parseFloat(latLonBox.getAttribute("minx"));
        const south = parseFloat(latLonBox.getAttribute("miny"));
        const east = parseFloat(latLonBox.getAttribute("maxx"));
        const north = parseFloat(latLonBox.getAttribute("maxy"));
        if ([west, south, east, north].every((n) => Number.isFinite(n))) {
          const extent = { extent: [west, south, east, north], crs: "4326" };
          boundaryExtentCacheRef.current = { ...cache, [layerName]: extent };
          return extent;
        }
      }

      const bboxNodes = Array.from(layerNode.getElementsByTagName("BoundingBox"));
      const bbox4326 = bboxNodes.find((node) => {
        const crs = node.getAttribute("CRS") || node.getAttribute("SRS");
        return crs === "EPSG:4326";
      });
      if (bbox4326) {
        const west = parseFloat(bbox4326.getAttribute("minx"));
        const south = parseFloat(bbox4326.getAttribute("miny"));
        const east = parseFloat(bbox4326.getAttribute("maxx"));
        const north = parseFloat(bbox4326.getAttribute("maxy"));
        if ([west, south, east, north].every((n) => Number.isFinite(n))) {
          const extent = { extent: [west, south, east, north], crs: "4326" };
          boundaryExtentCacheRef.current = { ...cache, [layerName]: extent };
          return extent;
        }
      }
    } catch {
      return null;
    }
    return null;
  }, []);

  const fitViewToCityBoundary = useCallback((city) => {
    const map =
      mapRef.current?.instance || mapRef.current?.map || mapRef.current;
    if (!map || !city) return;
    const view = map.getView();
    const cityCenter = CITY_CENTER[city] || fromLonLat([80.8, 26.8]);
    view.animate({
      center: cityCenter,
      zoom: isMobileView ? 11 : 12,
      duration: 800,
    });
    const cfg = cityConfig[city];
    const boundaryLayerName = cfg?.wardLayer || cfg?.zoneLayer;
    if (boundaryLayerName) {
      const extentPromise = fetchWardZoneExtent4326(boundaryLayerName);
      if (extentPromise && typeof extentPromise.then === "function") {
        extentPromise.then((extentData) => {
          if (!extentData?.extent) return;
          const min = fromLonLat([extentData.extent[0], extentData.extent[1]]);
          const max = fromLonLat([extentData.extent[2], extentData.extent[3]]);
          view.fit([min[0], min[1], max[0], max[1]], {
            padding: mapPadding,
            duration: 800,
            maxZoom: cityMaxZoom,
          });
        }).catch(() => { });
      }
      return;
    }

    const entry = BOUNDARY_WFS[city];
    if (entry) {
      const extentPromise = fetchBoundaryExtent4326(entry);
      if (extentPromise && typeof extentPromise.then === "function") {
        extentPromise.then((extentData) => {
          if (!extentData?.extent) return;
          if (extentData.crs === "3857") {
            view.fit(extentData.extent, {
              padding: mapPadding,
              duration: 800,
              maxZoom: cityMaxZoom,
            });
            return;
          }
          const min = fromLonLat([extentData.extent[0], extentData.extent[1]]);
          const max = fromLonLat([extentData.extent[2], extentData.extent[3]]);
          view.fit([min[0], min[1], max[0], max[1]], {
            padding: mapPadding,
            duration: 800,
            maxZoom: cityMaxZoom,
          });
        }).catch(() => { });
      }
    }
  }, [fetchBoundaryExtent4326, fetchWardZoneExtent4326, isMobileView, mapPadding, cityMaxZoom]);

  const zoomToCity = useCallback((city) => {
    const map =
      mapRef.current?.instance || mapRef.current?.map || mapRef.current;
    if (!map || !city) return;
    const size = map.getSize?.();
    const hasSize = Array.isArray(size) && size[0] > 0 && size[1] > 0;
    if (!hasSize) {
      map.once("postrender", () => {
        try {
          map.updateSize();
        } catch { }
        fitViewToCityBoundary(city);
      });
      return;
    }
    fitViewToCityBoundary(city);
  }, [fitViewToCityBoundary]);

  /* ----------------- LAYERS ----------------- */

  // Boundary via WFS (so we can fit the boundary exactly)

  const addBoundaryLayer = async (city) => {
    if (!mapRef.current) return;

    const map =
      mapRef.current?.instance || mapRef.current?.map || mapRef.current;
    const { upDistrictLayer, upBoundaryLayer, upBoundaryLayers } = mapRef.current;

    if (upDistrictLayer) {
      upDistrictLayer.setVisible(true);
    }

    if (upBoundaryLayer) {
      upBoundaryLayer.setVisible(layerVisibility.upBoundary);
    }
    if (upBoundaryLayers) {
      upBoundaryLayers.forEach((layer) =>
        layer.setVisible(layerVisibility.upBoundary)
      );
    }

    if (mapRef.current.boundaryLayer) {
      map.removeLayer(mapRef.current.boundaryLayer);
      mapRef.current.boundaryLayer = null;
    }

    if (city) {
      const entry = BOUNDARY_WFS[city];
      if (entry) {
        const highlightColor = CITY_BOUNDARY_COLORS[city] || "#000000";
        const cityLayer = new ImageLayer({
          title: `${city} Highlight`,
          source: new ImageWMS({
            url: buildWmsUrl(GEOSERVER_BASE),
            params: {
              LAYERS: `${entry.ws}:${entry.layer}`,
              FORMAT: "image/png",
              TRANSPARENT: true,
              TILED: true,
              FORMAT_OPTIONS: "dpi:160",
              STYLES: "",
              SLD_BODY: buildBoundarySld(`${entry.ws}:${entry.layer}`, highlightColor, 5),
            },
            serverType: "geoserver",
            crossOrigin: "anonymous",
            projection: "EPSG:3857",
            ratio: 1,
          }),
          visible: layerVisibility.cityBoundary,
          opacity: 1,
          imageSmoothing: false,
          zIndex: 60,
        });
        setLayerVisibility((prev) => ({ ...prev, cityBoundary: true }));
        map.addLayer(cityLayer);
        mapRef.current.boundaryLayer = cityLayer;
      }
    }

    if (!city) {
      const upExtent = [77.0, 23.5, 84.5, 31.0];
      const minCoord = fromLonLat([upExtent[0], upExtent[1]]);
      const maxCoord = fromLonLat([upExtent[2], upExtent[3]]);

      map.getView().fit([minCoord[0], minCoord[1], maxCoord[0], maxCoord[1]], {
        padding: mapPadding,
        duration: 1000,
        maxZoom: upMaxZoom,
      });
    }
    map.renderSync(); // ✅ Force OpenLayers to redraw with WMS layers
  };

  // Above 10m WMS (overlay)
  const addAbove10mLayer = (city) => {
    removeLayer(above10mRef);
    const layerName = ABOVE10M_LAYER[city];
    if (!layerName) return;

    const layer = new ImageLayer({
      title: `${city.toUpperCase()} Above 10m`,
      opacity: 1,
      source: new ImageWMS({
        url: buildWmsUrl(GEOSERVER_BASE),
        params: {
          LAYERS: `${ABOVE10M_WS}:${layerName}`,
          FORMAT: "image/png",
          TRANSPARENT: true,
          TILED: true,
        },
        serverType: "geoserver",
        ratio: 1,
        crossOrigin: "anonymous",
        projection: "EPSG:3857",
      }),
      visible: true,
      imageSmoothing: false,
      zIndex: 500, // ensure roads sit on top of boundaries
    });

    // Sync visibility state
    setLayerVisibility((prev) => ({ ...prev, above10m: true }));

    const map =
      mapRef.current?.instance || mapRef.current?.map || mapRef.current;
    if (map && typeof map.addLayer === "function") {
      map.addLayer(layer);
      // Force a render to make the above-10m layer appear immediately
      if (typeof map.renderSync === "function") {
        map.renderSync();
      }
    }
    above10mRef.current = layer;
  };

  const ensureLayerVisibleAfterRender = (map, layer) => {
    if (!map || !layer) return;
    const size = map.getSize?.();
    const view = map.getView?.();
    const hasSize = Array.isArray(size) && size[0] > 0 && size[1] > 0;
    const hasResolution = typeof view?.getResolution === "function" && !!view.getResolution();
    if (hasSize && hasResolution) return;
    layer.setVisible(false);
    map.once("postrender", () => {
      layer.setVisible(true);
      try {
        map.updateSize();
      } catch { }
      try {
        map.renderSync();
      } catch { }
    });
  };

  // CM-Grid / GPR WMS
  const addCmGridLayer = (city, phase) => {
    removeLayer(cmGridRef);
    const entry = CM_GRID_WMS[city]?.[phase];
    if (!entry) return;

    const baseUrl = getCmGridBaseUrl(entry);
    const layer = new ImageLayer({
      title: `${city.toUpperCase()} ${phase}`,
      opacity: 1,
      zIndex: 600,
      source: new ImageWMS({
        url: baseUrl,
        params: {
          LAYERS: `${entry.ws}:${entry.layer}`,
          FORMAT: "image/png",
          TRANSPARENT: true,
          TILED: true,
        },
        serverType: "geoserver",
        ratio: 1,
        crossOrigin: "anonymous",
        projection: "EPSG:3857",
      }),
      visible: true,
      imageSmoothing: false,
    });

    // Sync visibility state
    setLayerVisibility((prev) => ({ ...prev, cmGrid: true }));

    const map = mapRef.current.instance;
    map.addLayer(layer);
    ensureLayerVisibleAfterRender(map, layer);
    cmGridRef.current = layer;
    // const map =
    //   mapRef.current?.instance || mapRef.current?.map || mapRef.current;
    // if (map && typeof map.addLayer === "function") {
    //   map.addLayer(layer);
    // }
    // cmGridRef.current = layer;

    // Toggle legend when GPR is selected
    const legend = document.getElementById("gpr-legend");
    if (legend) {
      if (phase === "GPR") legend.classList.add("visible");
      else legend.classList.remove("visible");
    }
  };

  /* ----------------- EVENTS ----------------- */

  const handleCityChange = async (eOrValue) => {
    const city = typeof eOrValue === "string" ? eOrValue : eOrValue.target.value;
    if (role && role !== "admin" && userCity && city !== userCity) {
      setSelectedCity(userCity);
      return;
    }
    setSelectedCity(city);
    setShowCityOverlays(isMobileView ? false : true);

    // ✅ Persist selected city temporarily (for dashboard redirect)
    if (city) localStorage.setItem("selectedCity", city);
    else localStorage.removeItem("selectedCity");

    if (city) {
      (async () => {
        try {
          const res = await fetch("/api/home/summary?refresh=1", {
            credentials: "include",
          });
          if (res.ok) {
            const data = await res.json();
            const payload = JSON.stringify({ ts: Date.now(), data });
            localStorage.setItem(HOME_SUMMARY_CACHE_KEY, payload);
            sessionStorage.setItem(HOME_SUMMARY_CACHE_KEY, payload);
            setHomeSummary(data);
          }
        } catch {
        }
      })();
    }

    // Get the map instance from the ref
    const map =
      mapRef.current?.instance || mapRef.current?.map || mapRef.current;
    if (!map) return;

    const view = map.getView();

    setSelectedPhase("");

    // reset layers if cleared
    if (!city) {
      removeLayer(boundaryRef);
      removeLayer(above10mRef);
      removeLayer(cmGridRef);

      const upExtent = [77.0, 23.5, 84.5, 31.0];
      const minCoord = fromLonLat([upExtent[0], upExtent[1]]);
      const maxCoord = fromLonLat([upExtent[2], upExtent[3]]);
      view.fit([minCoord[0], minCoord[1], maxCoord[0], maxCoord[1]], {
        padding: mapPadding,
        duration: 600,
        maxZoom: upMaxZoom,
      });

      // ✅ Go to homepage (not login)
      handleReturnHome();
      return;
    }

    // boundary + above10m handled by selectedCity effect
  };

  const handlePhaseChange = (e) => {
    const phase = e.target.value; // "", Phase1, Phase2, GPR
    setSelectedPhase(phase);
    removeLayer(cmGridRef);
    // HIDE Above-10m when Phase-1 or Phase-2 or GPR is selected
    if (phase) {
      removeLayer(above10mRef);
      addCmGridLayer(selectedCity, phase);
    } else {
      // If user clears dropdown → restore Above-10m
      addAbove10mLayer(selectedCity);
    }
  };

  // Refresh WMS layers manually
  const refreshWMSLayers = () => {
    if (!mapRef.current?.instance) return;

    const map = mapRef.current.instance;
    console.log('Manually refreshing WMS layers...');

    map.getLayers().forEach(layer => {
      const source = layer.getSource();
      if (source && source.constructor.name === 'ImageWMS') {
        console.log(`Refreshing layer: ${layer.get('title') || 'Untitled'}`);
        source.refresh();
        source.updateParams({ '_': Date.now() }); // Force cache refresh
      }
    });
  };

  // Test WMS endpoint directly
  const testWMSEndpoint = () => {
    const testUrl = `${GEOSERVER_BASE}/Ward_38/wms?service=WMS&version=1.1.1&request=GetMap&layers=Ward_38:up_district&width=256&height=256&srs=EPSG:3857&bbox=8578145,2604855,9404325,3431035&format=image/png`;
    console.log('Testing WMS endpoint:', testUrl);

    fetch(testUrl)
      .then(response => {
        console.log('WMS Test Response status:', response.status);
        console.log('WMS Test Response headers:', [...response.headers.entries()]);
        return response.blob();
      })
      .then(blob => {
        console.log('WMS Test Response size:', blob.size, 'bytes');
        if (blob.size === 0) {
          console.error('WMS returned empty response');
        } else {
          console.log('WMS Test successful - received image data');
        }
      })
      .catch(err => {
        console.error('WMS Test failed:', err);
      });
  };

  const handleDashboardClick = () => {
    const c = selectedCity;
    console.log('Dashboard clicked, selected city:', c);
    if (!c) {
      console.log('No city selected, cannot navigate to dashboard');
      return;
    }

    console.log(`Navigating to dashboard with city: ${c}`);
    // Navigate to Dashboard page with city name as parameter
    navigate(`/dashboard?city=${encodeURIComponent(c)}`);

    // Clear city selection after navigation
    localStorage.removeItem("selectedCity");
  };

  const handleProgressClick = () => {
    const iframe = document.getElementById("progress_graph");
    const closeBtn = document.getElementById("progress_close");
    const isOpen = iframe.style.display === "block";
    iframe.style.display = isOpen ? "none" : "block";
    if (closeBtn) {
      closeBtn.style.display = isOpen ? "none" : "block";
    }
  };

  const handleProgressClose = () => {
    const iframe = document.getElementById("progress_graph");
    const closeBtn = document.getElementById("progress_close");
    iframe.style.display = "none";
    if (closeBtn) {
      closeBtn.style.display = "none";
    }
  };

  const handleLogout = () => {
    fetch("/api/auth/logout", { method: "POST", credentials: "include" })
      .catch(() => {})
      .finally(() => {
        window.location.replace("/");
      });
  };
  // ✅ Return to HomePage without logging out
  const handleReturnHome = () => {
    navigate("/home", { replace: true });
  };

  // ✅ Auth Check
  useEffect(() => {
    let active = true;
    fetch("/api/auth/profile", { credentials: "include" })
      .then((res) => {
        if (!res.ok) {
          if (active) navigate("/", { replace: true });
          return null;
        }
        return res.json();
      })
      .then((data) => {
        if (!active) return;
        if (!data?.success) {
          navigate("/", { replace: true });
          return;
        }
        const user = data?.user || null;
        setAuthUser(user);
        const city = String(user?.city || "").toLowerCase().trim();
        if (city && city !== selectedCity) {
          handleCityChange(city);
        }
      })
      .catch(() => {
        if (active) navigate("/", { replace: true });
      })
      .finally(() => {
        if (active) setAuthReady(true);
      });
    return () => {
      active = false;
    };
  }, []);

  /* ----------------- RENDER ----------------- */

  return (
    <>
      {/* SIDEBAR */}
      <div
        className={`sidebar ${showCityOverlays && isMobileView ? "sidebar-popup" : ""}`}
        id="sidebar"
      >
        <div className="logo-container">
          <img src={logo} alt="Logo" className="logo" />
          <div className="logo-text">URBAN ROAD DIRECTORY</div>
        </div>

        <div className="sidebar-item">
          <select
            id="nagarNigamSelect"
            className="select-field"
            value={selectedCity}
            onChange={handleCityChange}
            disabled={citySelectDisabled}
          >
            <option value="">Select Nagar Nigam</option>
            {Object.keys(CITY_CENTER).map((city) => (
              <option key={city} value={city}>
                {city.charAt(0).toUpperCase() + city.slice(1)}
              </option>
            ))}
          </select>
        </div>

        <div className="separator" />
        {/* Cards Section */}
        <div className="cards-section">
          <div className="cards-title">All Statistics</div>
          <div className="cards-container">
            {cards.map((card, idx) => (
              <div className="card" key={idx}>
                <div className="card-title">{card.title}</div>
                <div className="card-content">{card.content}</div>
              </div>
            ))}
          </div>
        </div>

        <div className="button-container" id="buttonContainer">
          {selectedCity && (
            <div className="button-and-select-container">
              <button className="action-button" onClick={handleDashboardClick}>
                Dashboard
              </button>

              <select
                id="roadSelector"
                className="select-field select-year"
                value={selectedPhase}
                onChange={handlePhaseChange}
              >
                <option value="">CM-Grid Roads</option>
                <option value="Phase1">Phase 1</option>
                <option value="Phase2">Phase 2</option>
                <option value="Phase3">Phase 3</option>

                {/* Show GPR only for Lucknow */}
                {selectedCity === "lucknow" && (
                  <option value="GPR">GPR Layer</option>
                )}
              </select>
            </div>
          )}
        </div>
      </div>

      {/* MAP */}
      <div
        id="map"
        className={showCityOverlays ? "map-overlay-visible" : "map-overlay-hidden"}
      />
      {isMobileView && showCityOverlays && mobileOverlayHtml && (
        <div
          className="mobile-stats-panel"
          dangerouslySetInnerHTML={{ __html: mobileOverlayHtml }}
        />
      )}
      {isMobileView && selectedCity && (
        <button
          className="overlay-toggle"
          onClick={() => setShowCityOverlays((value) => !value)}
        >
          {showCityOverlays ? "Hide Stats" : "Show Stats"}
        </button>
      )}

      {/* LOOKER (hidden until Progress Report) */}
      <iframe
        id="progress_graph"
        title="Progress Report"
        style={{
          display: "none",
          position: "fixed",
          left: "380px",
          top: "0",
          width: "calc(100% - 380px)",
          height: "98vh",
          border: "3px solid #9E9B9B",
          boxShadow: "2px 0 5px #9E9B9B",
          zIndex: 999,
        }}
        src="https://lookerstudio.google.com/embed/reporting/3a0e91e4-d24e-4979-902a-00b449935191/page/XCwDE?rm=minimal&embedded=true"
        allowFullScreen
      />
      <button
        id="progress_close"
        className="progress-close"
        onClick={handleProgressClose}
        style={{ display: "none" }}
      >
        ×
      </button>

      {/* GPR Legend (toggles with GPR) */}
      <div id="gpr-legend" className="legend-box">
        <h3>GPR Legend</h3>
        <div className="legend-item">
          <span className="color-box" style={{ background: "#ff0000" }}></span>
          High priority
        </div>
        <div className="legend-item">
          <span className="color-box" style={{ background: "#ffff00" }}></span>
          Medium priority
        </div>
        <div className="legend-item">
          <span className="color-box" style={{ background: "#00ff00" }}></span>
          Low priority
        </div>
      </div>

      {cmGridLegendUrl && (
        <div
          id="cmgrid-legend"
          className="legend-box"
          style={{
            position: "fixed",
            right: "20px",
            bottom: "20px",
            zIndex: 1000,
            background: "rgba(255,255,255,0.9)",
            border: "1px solid #ccc",
            borderRadius: "8px",
            padding: "10px",
            minWidth: "160px",
            maxWidth: "240px",
          }}
        >
          <h3 style={{ fontSize: "13px", margin: "0 0 8px 0" }}>
            {selectedPhase === "GPR" ? "GPR Layer" : selectedPhase} Legend
          </h3>
          <img
            src={cmGridLegendUrl}
            alt={`${selectedPhase} legend`}
            style={{ width: "100%", display: "block" }}
          />
        </div>
      )}

      {/* ✅ Compact floating control panel */}
      <div className="map-controls-container">
        <div style={{ position: "relative" }}>
          <button
            className="map-btn"
            onClick={() => setControlsVisible(!controlsVisible)}
            title="Switch Basemap"
          >
            <i className="fas fa-layer-group" />
          </button>
          {controlsVisible && (
            <div className="controls-panel">
              <h4 style={{ margin: "0 0 10px 0", fontSize: "14px", borderBottom: "1px solid #eee", paddingBottom: "5px" }}>
                Base Maps
              </h4>
              {/* ✅ Basemap radio controls */}
              <div className="basemap-controls">
                <label>
                  <input
                    type="radio"
                    name="basemap"
                    value="osm"
                    checked={baseMap === "osm"}
                    onChange={() => handleBaseMapChange("osm")}
                  />{" "}
                  OSM
                </label>

                <label>
                  <input
                    type="radio"
                    name="basemap"
                    value="satellite"
                    checked={baseMap === "satellite"}
                    onChange={() => handleBaseMapChange("satellite")}
                  />{" "}
                  Satellite + Labels
                </label>

                <label>
                  <input
                    type="radio"
                    name="basemap"
                    value="positron"
                    checked={baseMap === "positron"}
                    onChange={() => handleBaseMapChange("positron")}
                  />{" "}
                  Positron
                </label>

                <label>
                  <input
                    type="radio"
                    name="basemap"
                    value="topo"
                    checked={baseMap === "topo"}
                    onChange={() => handleBaseMapChange("topo")}
                  />{" "}
                  Topo
                </label>

                <label>
                  <input
                    type="radio"
                    name="basemap"
                    value="toner"
                    checked={baseMap === "toner"}
                    onChange={() => handleBaseMapChange("toner")}
                  />{" "}
                  Toner
                </label>
              </div>

              <h4 style={{ margin: "10px 0 10px 0", fontSize: "14px", borderBottom: "1px solid #eee", paddingBottom: "5px" }}>
                Overlay Layers
              </h4>
              <div className="layer-controls">
                <label>
                  <input
                    type="checkbox"
                    checked={layerVisibility.upDistrict}
                    onChange={() => toggleLayer("upDistrict")}
                  /> UP District
                </label>
                <label>
                  <input
                    type="checkbox"
                    checked={layerVisibility.upBoundary}
                    onChange={() => toggleLayer("upBoundary")}
                  /> UP City Boundary
                </label>

                {selectedCity && (
                  <label>
                    <input
                      type="checkbox"
                      checked={layerVisibility.cityBoundary}
                      onChange={() => toggleLayer("cityBoundary")}
                      disabled={!mapRef.current?.boundaryLayer}
                    /> {selectedCity.charAt(0).toUpperCase() + selectedCity.slice(1)} Boundary
                  </label>
                )}

                {selectedCity && !selectedPhase && (
                  <label>
                    <input
                      type="checkbox"
                      checked={layerVisibility.above10m}
                      onChange={() => toggleLayer("above10m")}
                      disabled={!above10mRef.current}
                    /> Above 10m Roads
                  </label>
                )}

                {selectedPhase && (
                  <label>
                    <input
                      type="checkbox"
                      checked={layerVisibility.cmGrid}
                      onChange={() => toggleLayer("cmGrid")}
                      disabled={!cmGridRef.current}
                    /> {selectedPhase === "GPR" ? "GPR Data" : "CM-Grid Roads"}
                  </label>
                )}
              </div>
            </div>
          )}
        </div>
        {/* TOP-RIGHT CONTROLS */}
        {/* LayerSwitcher is injected here by OL; we just ensure space */}
        <div style={{ position: "relative" }}>
          <button
            className="map-btn profile-btn"
            title="Profile"
            ref={profileBtnRef}
            onClick={() => setProfileMenuOpen((open) => !open)}
          >
            <i className="fas fa-user-circle" />
          </button>
          {profileMenuOpen && (
            <div
              id="hp-profile-menu"
              ref={profileMenuRef}
              style={{
                position: "absolute",
                top: "40px",
                right: 0,
                background: "white",
                border: "1px solid #ccc",
                borderRadius: "6px",
                boxShadow: "0 2px 10px rgba(0,0,0,0.2)",
                zIndex: 10000,
                minWidth: "160px"
              }}
            >
              <div
                style={{ padding: "10px 12px", cursor: "pointer", fontSize: "14px" }}
                onClick={handleLogout}
              >
                Logout
              </div>
            </div>
          )}
        </div>
        <button className="map-btn" onClick={handleDashboardClick} title="Go to Dashboard" disabled={!selectedCity}>
          <i className="fas fa-tachometer-alt" />
        </button>
        <button className="map-btn" onClick={testWMSEndpoint} title="Test WMS Endpoint">
          <i className="fas fa-calendar-check" />
        </button>
        <button className="map-btn" onClick={refreshWMSLayers} title="Refresh WMS Layers">
          <i className="fas fa-sync" />
        </button>
      </div>

      <footer className="footer">
        © 2024 UP Remote Sensing Application Centre. All rights reserved.
      </footer>
    </>
  );
}
