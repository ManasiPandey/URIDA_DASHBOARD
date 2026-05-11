import { useEffect, useMemo, useRef, useState } from "react";
import {
    Chart as ChartJS,
    CategoryScale,
    LinearScale,
    BarElement,
    ArcElement,
    Tooltip,
    Legend
} from "chart.js";
import { Bar, Doughnut } from "react-chartjs-2";
import ChartDataLabels from "chartjs-plugin-datalabels";
import { cityConfig } from "../assets/configs/cityConfig";
import bankIcon from "../assets/Amenities_Icons/bank_1.png";
import busIcon from "../assets/Amenities_Icons/bus.png";
import graveyardIcon from "../assets/Amenities_Icons/graveyard.png";
import hospitalIcon from "../assets/Amenities_Icons/hospital.png";
import stadiumIcon from "../assets/Amenities_Icons/stadium.webp";
import hotelIcon from "../assets/Amenities_Icons/hotel.png";
import fuelIcon from "../assets/Amenities_Icons/fuel.png";
import metroIcon from "../assets/Amenities_Icons/metro.webp";
import defaultIcon from "../assets/Amenities_Icons/place.png";


const GEOSERVER_BASE =
    process.env.REACT_APP_GEOSERVER_BASE || "http://localhost:8080/geoserver";

ChartJS.register(
    CategoryScale,
    LinearScale,
    BarElement,
    ArcElement,
    Tooltip,
    Legend
);

const DEFAULT_FILTERS = [
    { key: "category", label: "CATEGORY" },
    { key: "condition", label: "CONDITION" },
    { key: "material", label: "MATERIAL" },
    { key: "ownership", label: "OWNERSHIP" },
    { key: "cus_class", label: "SCHEME" },
];

const FILTER_LAYER_KEY = {
    ownership: "ownership",
    category: "category",
    condition: "condition",
    material: "material",
    cus_class: "cus",
};

const AMENITY_ICON_MAP = {
    atm_bank: bankIcon,
    bus_stop: busIcon,
    bus_stand: busIcon,
    graveyard: graveyardIcon,
    hospital: hospitalIcon,
    hotel: hotelIcon,
    petrol_pump: fuelIcon,
    stadium: stadiumIcon,
    metro: metroIcon,
};

const resolveCityKey = (rawCity) => {
    const raw = String(rawCity || "").toLowerCase().trim();
    if (cityConfig[raw]) return raw;
    const normalized = raw.replace(/[_-]+/g, " ").replace(/\s+/g, " ").trim();
    if (cityConfig[normalized]) return normalized;
    const noSuffix = normalized.replace(/\s+(nagar|district)$/g, "").trim();
    if (cityConfig[noSuffix]) return noSuffix;
    const firstToken = normalized.split(" ")[0];
    if (cityConfig[firstToken]) return firstToken;
    return raw || "lucknow";
};

const fetchWfsCount = async (layerName, signal) => {
    if (!layerName) return 0;
    const parts = String(layerName).split(":");
    const workspace = parts.length > 1 ? parts[0] : null;
    const base = workspace ? `${GEOSERVER_BASE}/${workspace}/wfs` : `${GEOSERVER_BASE}/wfs`;
    const url = `${base}?service=WFS&version=1.1.0&request=GetFeature&typeName=${encodeURIComponent(
        layerName
    )}&resultType=hits`;
    const res = await fetch(url, { signal });
    if (!res.ok) {
        throw new Error("WFS count failed");
    }
    const text = await res.text();
    const match = text.match(/numberOfFeatures="(\d+)"/) || text.match(/numberMatched="(\d+)"/);
    return match ? Number(match[1]) : 0;
};

const formatCqlValue = (value) => {
    const raw = String(value ?? "").trim();
    if (/^\d+(\.\d+)?$/.test(raw)) {
        return raw;
    }
    return `'${raw.replace(/'/g, "''")}'`;
};


const doughnutOptions = {
    responsive: true,
    maintainAspectRatio: false,
    plugins: {
        legend: { position: "bottom" },

        datalabels: {
            color: "#fff",
            font: { weight: "bold", size: 12 },
            anchor: "center",
            align: "center",
            formatter: (value, ctx) => {
                const data = ctx.chart.data.datasets[0].data;
                const total = data.reduce((a, b) => a + b, 0);
                const pct = ((value / total) * 100).toFixed(1);
                return pct < 3 ? "" : `${pct}%`;
            },
        },
    },
};



function SummaryPanel({ city = "lucknow", isOpen, onClose, filters = DEFAULT_FILTERS, onFilterChange, onClassificationChange, roadWmsSource, panelSide = "right" }) {
    const [activeFilter, setActiveFilter] = useState(null);

    const [metrics, setMetrics] = useState({ total_roads: "--", total_length_km: "--", });
    const [chartData, setChartData] = useState(null);
    const [zones, setZones] = useState([]);
    const [wards, setWards] = useState([]);
    const [legendColors, setLegendColors] = useState({});
    const [activeSection, setActiveSection] = useState("charts");
    const [amenitiesData, setAmenitiesData] = useState([]);
    const [amenitiesLoading, setAmenitiesLoading] = useState(false);
    const [amenitiesError, setAmenitiesError] = useState("");
    const [selectedChartValue, setSelectedChartValue] = useState("");



    const [selectedZone, setSelectedZone] = useState("");
    const [selectedWard, setSelectedWard] = useState("");
    const panelRef = useRef(null);
    const dragStateRef = useRef({ dragging: false });
    const [panelPos, setPanelPos] = useState(null);
    const summaryCacheRef = useRef(new Map());
    const zonesCacheRef = useRef(new Map());
    const wardsCacheRef = useRef(new Map());
    const amenitiesCacheRef = useRef(new Map());
    const legendColorCacheRef = useRef(new Map());


    const cityKey = resolveCityKey(city);
    const baseApi = "/api/road-networks";
    const cityLayer = cityConfig[cityKey]?.roadLayer || null;
    const amenityTables = useMemo(() => {
        return Object.keys(cityConfig[cityKey]?.amenities || {});
    }, [cityKey]);
    const classificationLayer = useMemo(() => {
        const layerKey = FILTER_LAYER_KEY[activeFilter];
        if (!layerKey) return null;
        return cityConfig[cityKey]?.roadClassifications?.[layerKey]?.layer || null;
    }, [cityKey, activeFilter]);

    const buildFilter = () => {
        const parts = [];
        if (selectedZone) {
            parts.push(`zone_no='${selectedZone}'`);
        }
        if (selectedWard) {
            parts.push(`ward_no='${selectedWard}'`);
        }
        return parts.join(" AND ");
    };
    const buildMapFilter = () => {
        const parts = [];
        if (selectedZone) {
            parts.push(`zone_no=${formatCqlValue(selectedZone)}`);
        }
        if (selectedWard) {
            parts.push(`ward_no=${formatCqlValue(selectedWard)}`);
        }
        if (activeFilter && selectedChartValue) {
            parts.push(`${activeFilter}=${formatCqlValue(selectedChartValue)}`);
        }
        return parts.join(" AND ");
    };

    const fetchSummaryData = async (filter, signal) => {
        const cacheKey = `${cityKey}|${filter || "ALL"}`;
        if (summaryCacheRef.current.has(cacheKey)) {
            return summaryCacheRef.current.get(cacheKey);
        }

        const params = new URLSearchParams();
        if (filter) params.append("filter", filter);

        const res = await fetch(`${baseApi}/${cityKey}/summary?${params}`, {
            signal
        });
        if (!res.ok) return null;
        const data = await res.json();
        summaryCacheRef.current.set(cacheKey, data);
        return data;
    };

    const startDrag = (event) => {
        const isPrimary = event.button === undefined || event.button === 0;
        if (!isPrimary) return;
        if (!panelRef.current) return;
        event.stopPropagation();
        const rect = panelRef.current.getBoundingClientRect();
        dragStateRef.current = {
            dragging: true,
            startX: event.clientX,
            startY: event.clientY,
            startLeft: panelPos?.x ?? rect.left,
            startTop: panelPos?.y ?? rect.top,
            width: rect.width,
            height: rect.height,
        };
        event.preventDefault();
        event.currentTarget?.setPointerCapture?.(event.pointerId);
    };

    useEffect(() => {
        const handleMove = (event) => {
            if (!dragStateRef.current?.dragging) return;
            const dx = event.clientX - dragStateRef.current.startX;
            const dy = event.clientY - dragStateRef.current.startY;
            const nextX = dragStateRef.current.startLeft + dx;
            const nextY = dragStateRef.current.startTop + dy;
            const maxX = window.innerWidth - dragStateRef.current.width - 8;
            const maxY = window.innerHeight - dragStateRef.current.height - 8;
            setPanelPos({
                x: Math.max(8, Math.min(maxX, nextX)),
                y: Math.max(8, Math.min(maxY, nextY)),
            });
        };
        const handleUp = () => {
            if (dragStateRef.current?.dragging) {
                dragStateRef.current = { ...dragStateRef.current, dragging: false };
            }
        };
        window.addEventListener("pointermove", handleMove);
        window.addEventListener("pointerup", handleUp);
        window.addEventListener("pointercancel", handleUp);
        return () => {
            window.removeEventListener("pointermove", handleMove);
            window.removeEventListener("pointerup", handleUp);
            window.removeEventListener("pointercancel", handleUp);
        };
    }, []);

    useEffect(() => {
        if (!isOpen) return;

        const cacheKey = cityKey;
        if (zonesCacheRef.current.has(cacheKey)) {
            setZones(zonesCacheRef.current.get(cacheKey));
            return;
        }

        fetch(`${baseApi}/${cityKey}`)
            .then(r => r.json())
            .then((data) => {
                zonesCacheRef.current.set(cacheKey, data);
                setZones(data);
            });
    }, [isOpen, cityKey]);


    useEffect(() => {
        if (!selectedZone) {
            setWards([]);
            setSelectedWard("");
            return;
        }

        const cacheKey = `${cityKey}|${selectedZone}`;
        if (wardsCacheRef.current.has(cacheKey)) {
            setWards(wardsCacheRef.current.get(cacheKey));
            return;
        }

        fetch(`${baseApi}/${cityKey}/wards?zone=${selectedZone}`)
            .then(r => r.json())
            .then((data) => {
                wardsCacheRef.current.set(cacheKey, data);
                setWards(data);
            });
    }, [selectedZone, cityKey]);


    useEffect(() => {
        if (!isOpen) return;

        const controller = new AbortController();

        const filter = buildFilter();

        fetchSummaryData(filter, controller.signal)
            .then((data) => {
                if (!data) return;
                setMetrics({
                    total_roads: data?.totalRoads ?? 0,
                    total_length_km: data?.roadLengthKm ?? 0,
                });

            })
            .catch(err => {
                if (err.name !== "AbortError") {
                    console.error("Metrics fetch failed", err);
                }
            });

        return () => controller.abort();
    }, [isOpen, selectedZone, selectedWard, cityKey]);





    // const handleFilterClick = (key) => {
    //     setActiveFilter(key);
    // };

    const handleFilterClick = (key) => {
        setActiveFilter(key);
        setSelectedChartValue("");
        onClassificationChange?.(FILTER_LAYER_KEY[key] || null);

        if (!roadWmsSource) return;
        console.log(
            "SLD before:",
            roadWmsSource.getParams().STYLES
        );

        const layerKey = FILTER_LAYER_KEY[key];
        const layerName = cityConfig[cityKey]?.roadClassifications?.[layerKey]?.layer;
        if (!layerName) return;

        roadWmsSource.updateParams({
            LAYERS: layerName,
            _t: Date.now(),
        });
    };

    const handleChartSelection = (event, elements) => {
        if (!elements?.length) {
            setSelectedChartValue("");
            return;
        }
        const index = elements[0].index;
        const label = chartData?.labels?.[index];
        if (!label || label === "No data") return;
        setSelectedChartValue((prev) => (prev === label ? "" : label));
    };



    useEffect(() => {
        if (isOpen) return; // only run when panel CLOSES
        if (!roadWmsSource) return;

        // Reset SLD back to default
        if (!cityLayer) return;
        roadWmsSource.updateParams({
            LAYERS: cityLayer,
            _t: Date.now(),
        });

    }, [isOpen, roadWmsSource]);



    useEffect(() => {
        if (!isOpen || !activeFilter) return;

        const controller = new AbortController();

        const run = async () => {
            try {
                const filter = buildFilter();
                const data = await fetchSummaryData(filter, controller.signal);
                if (!data) return;
                const groupKeyMap = {
                    ownership: "byOwnership",
                    category: "byCategory",
                    condition: "byCondition",
                    material: "byMaterial",
                    cus_class: "byCus",
                    zone_no: "byZone",
                    ward_no: "byWard",
                };
                const groupKey = groupKeyMap[activeFilter];
                const rows = groupKey ? data?.[groupKey] : [];

                if (!rows?.length) {
                    setChartData({
                        labels: ["No data"],
                        datasets: [{
                            label: activeFilter.toUpperCase(),
                            data: [0],
                            backgroundColor: ["rgba(200,200,200,0.4)"],
                            borderWidth: 1
                        }]
                    });
                    return;
                }

                const labels = rows.map(r => r.label ?? r.name ?? "Unknown");
                const values = rows.map(r => r.count ?? r.length_km ?? 0);

                const getLegendColor = (label) => {
                    const key = String(label ?? "").trim();
                    if (legendColors[key]) return legendColors[key];
                    const lower = key.toLowerCase();
                    if (legendColors[lower]) return legendColors[lower];
                    const matchKey = Object.keys(legendColors).find(
                        k => String(k).toLowerCase() === lower
                    );
                    if (matchKey) return legendColors[matchKey];
                    return "#999999";
                };

                const colors = labels.map(label => getLegendColor(label));

                setChartData({
                    labels,
                    datasets: [{
                        label: activeFilter.toUpperCase(),
                        data: values,
                        backgroundColor: colors,
                        borderWidth: 1
                    }]
                });
            } catch (err) {
                if (err.name !== "AbortError") {
                    console.error("Chart fetch failed", err);
                }
            }
        };

        run();
        return () => controller.abort();

    }, [isOpen, activeFilter, selectedZone, selectedWard, legendColors, cityKey]);


    useEffect(() => {
        const legendDiv = document.getElementById("legend1");
        if (!legendDiv) return;

        // Panel closed → legend hidden
        if (!isOpen) {
            legendDiv.style.display = "none";
            legendDiv.innerHTML = "";
            return;
        }

        // Panel open but no filter yet → legend hidden
        if (!activeFilter) {
            legendDiv.style.display = "none";
            legendDiv.innerHTML = "";
            return;
        }

        // 🔹 Panel open + filter active → show legend
        if (!classificationLayer) return;

        legendDiv.style.display = "block";
        legendDiv.innerHTML = `<img src="${GEOSERVER_BASE}/wms?SERVICE=WMS&REQUEST=GetLegendGraphic&VERSION=1.0.0&FORMAT=image/png&LAYER=${encodeURIComponent(
            classificationLayer
        )}&LEGEND_OPTIONS=forceLabels:on;fontSize:11" />`;
    }, [isOpen, activeFilter, classificationLayer]);



    async function fetchLegendColors(layerName) {
        if (!layerName) return {};
        if (legendColorCacheRef.current.has(layerName)) {
            return legendColorCacheRef.current.get(layerName);
        }

        const url =
            `${GEOSERVER_BASE}/wms` +
            "?SERVICE=WMS" +
            "&VERSION=1.1.1" +
            "&REQUEST=GetLegendGraphic" +
            "&FORMAT=application/json" +
            `&LAYER=${encodeURIComponent(layerName)}` +
            "&LEGEND_OPTIONS=forceLabels:on";

        try {
            const res = await fetch(url);
            if (!res.ok) return {};
            const text = await res.text();
            if (text.trim().startsWith("<")) {
                return {};
            }
            const legend = JSON.parse(text);
            const colorMap = {};
            const rules = legend?.Legend?.[0]?.rules || [];
            rules.forEach(rule => {
                colorMap[rule.name] =
                    rule.symbolizers[0].Polygon?.fill ||
                    rule.symbolizers[0].Line?.stroke ||
                    rule.symbolizers[0].Point?.fill;
            });
            legendColorCacheRef.current.set(layerName, colorMap);
            return colorMap;
        } catch {
            return {};
        }
    }


    useEffect(() => {
        let cancelled = false;

        async function loadColors() {
            if (!activeFilter || !classificationLayer) {
                setLegendColors({});
                return;
            }

            const colors = await fetchLegendColors(classificationLayer);

            if (!cancelled) {
                setLegendColors(colors);
            }
        }

        loadColors();

        return () => {
            cancelled = true;
        };
    }, [activeFilter, classificationLayer]);


    useEffect(() => {
        if (isOpen) return;

        setActiveFilter(null);
        setSelectedChartValue("");
        setSelectedZone("");
        setSelectedWard("");
        setWards([]);
        setChartData(null);
        setMetrics({
            total_roads: "--",
            total_length_km: "--",
        });
        onFilterChange?.(null);
        setActiveSection("charts");


    }, [isOpen]);


    useEffect(() => {
        if (!selectedZone) {
            setSelectedWard("");
            return;
        }

        setSelectedWard("");
    }, [selectedZone]);


    useEffect(() => {
        if (!roadWmsSource) return;

        // If panel closed → remove CQL
        if (!isOpen) {
            onFilterChange?.("");
            roadWmsSource.updateParams({
                CQL_FILTER: null,
                _t: Date.now(),
            });
            return;
        }

        const cql = buildMapFilter();
        onFilterChange?.(cql || "");

        roadWmsSource.updateParams({
            CQL_FILTER: cql || null,
            _t: Date.now(),
        });

    }, [isOpen, selectedZone, selectedWard, activeFilter, selectedChartValue, roadWmsSource]);

    useEffect(() => {
        if (!isOpen) return;
        if (activeSection !== "amenities") return;

        const controller = new AbortController();
        if (!amenityTables.length) {
            setAmenitiesData([]);
            setAmenitiesLoading(false);
            setAmenitiesError("No amenities configured");
            return () => controller.abort();
        }
        setAmenitiesLoading(true);
        setAmenitiesError("");
        setAmenitiesData(
            amenityTables.map((name) => ({ name, count: 0 }))
        );

        const fetchAmenities = async () => {
            try {
                const cacheKey = cityKey;
                if (amenitiesCacheRef.current.has(cacheKey)) {
                    setAmenitiesData(amenitiesCacheRef.current.get(cacheKey));
                    return;
                }

                const amenityLayers = cityConfig[cityKey]?.amenities || {};
                const normalized = await Promise.all(
                    amenityTables.map(async (name) => {
                        const layerName = amenityLayers[name];
                        if (!layerName) return { name, count: 0 };
                        const count = await fetchWfsCount(layerName, controller.signal);
                        return { name, count };
                    })
                );
                amenitiesCacheRef.current.set(cacheKey, normalized);
                setAmenitiesData(normalized);
            } catch (err) {
                if (err.name !== "AbortError") {
                    console.error("Amenities fetch failed", err);
                    setAmenitiesError("Failed to load amenities");
                }
            } finally {
                setAmenitiesLoading(false);
            }
        };

        fetchAmenities();

        return () => controller.abort();

    }, [isOpen, activeSection, cityKey, amenityTables]);


    const formatAmenityName = (name) => {
        return name
            .replace(/_/g, " ")
            .toUpperCase();
    };
    const getAmenityIcon = (name) => {
        const key = String(name || "").toLowerCase();
        return AMENITY_ICON_MAP[key] || defaultIcon;
    };

    /*function component return section- this value is shown on browser i.e HTML element render */
    return (
        <div
            ref={panelRef}
            className={`summary-panel ${isOpen ? "open" : ""} ${panelSide === "left" ? "summary-panel-left" : ""}`}
            style={panelPos ? { left: panelPos.x, top: panelPos.y, right: "auto" } : undefined}
        >


            <div className="summary-header" onPointerDown={startDrag} style={{ touchAction: "none" }}>
                <span>ROAD NET SUMMARY</span>
                <button className="summary-close" onPointerDown={(e) => e.stopPropagation()} onClick={onClose}>×</button>
            </div>

            <div className="summary-filters-row">

                <select value={selectedZone} onChange={(e) => setSelectedZone(e.target.value)}>
                    <option value="">All Zones</option>
                    {zones.map(z => (
                        <option key={z.zone_no} value={z.zone_no}>
                            Zone {z.zone_no}
                        </option>
                    ))}
                </select>

                <select value={selectedWard} onChange={(e) => setSelectedWard(e.target.value)} disabled={!selectedZone}>
                    <option value="">All Wards</option>
                    {wards.map(w => (
                        <option key={w.ward_no} value={w.ward_no}>
                            Ward {w.ward_no}
                        </option>
                    ))}
                </select>

            </div>


            <div className="summary-metrics">
                <div className="metric-card">
                    <div className="metric-value">
                        {metrics.total_roads}
                    </div>
                    <div className="metric-label">
                        Total Roads
                    </div>
                </div>

                <div className="metric-card">
                    <div className="metric-value">
                        {Number(metrics.total_length_km).toFixed(2)}
                    </div>
                    <div className="metric-label">
                        Total Length (km)
                    </div>
                </div>
            </div>


            <div className="summary-section-toggle">
                <button
                    className={`tab-btn ${activeSection === "charts" ? "active" : ""}`}
                    onClick={() => setActiveSection("charts")}
                >
                    Charts
                </button>

                <button
                    className={`tab-btn ${activeSection === "amenities" ? "active" : ""}`}
                    onClick={() => setActiveSection("amenities")}
                >
                    Amenities
                </button>
            </div>


            {activeSection === "charts" && (
                <div className="summary-filter-grid">

                    {filters.map((f) => (
                        <button
                            key={f.key}
                            className={`summary-filter-btn ${activeFilter === f.key ? "active" : ""}`}
                            onClick={() => handleFilterClick(f.key)}
                        >
                            {f.label}
                        </button>
                    ))}
                </div>
            )}



            {activeSection === "charts" && chartData && (

                <div className="summary-body">

                    <div style={{ height: 260 }}>
                        <Bar
                            data={chartData}
                            options={{
                                responsive: true,
                                maintainAspectRatio: false,
                                onClick: handleChartSelection,
                            }}
                        />
                    </div>

                    <div style={{ height: 260, marginTop: 20 }}>
                        <Doughnut
                            data={chartData}
                            options={{
                                ...doughnutOptions,
                                onClick: handleChartSelection,
                            }}
                            plugins={[ChartDataLabels]}
                        />
                    </div>

                </div>
            )}

            {activeSection === "amenities" && (
                <div className="amenities-grid">
                    {amenitiesData.map((item) => (
                        <div key={item.name} className="amenity-card">
                            <div className="amenity-name">
                                <img className="amenity-icon" src={getAmenityIcon(item.name)} alt={formatAmenityName(item.name)} />
                                {formatAmenityName(item.name)}
                            </div>
                            <div className="amenity-count">
                                {amenitiesLoading ? "--" : item.count}
                            </div>
                        </div>
                    ))}
                    {!!amenitiesError && (
                        <div className="amenities-empty">{amenitiesError}</div>
                    )}
                </div>
            )}



        </div>
    );
}

export default SummaryPanel;
