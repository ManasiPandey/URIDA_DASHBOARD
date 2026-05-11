// src/components/Sidebar.jsx
/* Sidebar UI for layer toggles, road classifications, and analysis options. */
import React, { useMemo, useState } from "react";
import { cityConfig } from "../assets/configs/cityConfig";

const formatLabel = (value) =>
    String(value || "")
        .replace(/_/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase());

const formatLayerLabel = (value) => (String(value || "") === "lulc" ? "LULC" : formatLabel(value));

const amenityIconMap = {
    atm_bank: "fa-university",
    bus_stop: "fa-bus",
    bus_stand: "fa-bus",
    graveyard: "fa-cross",
    hospital: "fa-hospital",
    hotel: "fa-hotel",
    metro: "fa-train-subway",
    park: "fa-tree",
    petrol_pump: "fa-gas-pump",
    stadium: "fa-football",
    education: "fa-book-open",
    religious: "fa-cross",
    car_charging: "fa-bolt",
    e_charging: "fa-bolt",
};

const otherIconMap = {
    central_gov: "fa-building",
    state_gov: "fa-building",
    community_toilet: "fa-toilet",
    education: "fa-book-open",
    landmark: "fa-landmark",
    post_office: "fa-envelope",
    religious: "fa-cross",
    car_charging: "fa-bolt",
    e_charging: "fa-bolt",
    lulc: "fa-leaf",
};

const classificationIconMap = {
    category: "fa-tags",
    condition: "fa-traffic-light",
    cus: "fa-chart-pie",
    material: "fa-cubes",
    ownership: "fa-user-tie",
    zone: "fa-border-all",
    ward: "fa-map",
};

const baseAnalysisOptions = [
    { id: "bankRoad", label: "Roads Near Banks", icon: "fa-university" },
    { id: "hospitalRoad", label: "Roads Near Hospitals", icon: "fa-hospital" },
    { id: "educationRoad", label: "Roads Near Education", icon: "fa-book-open" },
    { id: "hotelRoad", label: "Roads Near Hotels", icon: "fa-hotel" },
    { id: "parkRoad", label: "Roads Near Parks", icon: "fa-tree" },
];

const Sidebar = ({
    isOpen = false,
    city,
    onLayerToggle,
    layerVisibility = {},
    tableVisible = false,
    tableMinimized = false,
    tableHasRows = false,
}) => {
    const [activeTab, setActiveTab] = useState("amenities");
    const normalizedCity = String(city || "").toLowerCase().trim();
    const cityData = useMemo(() => cityConfig[normalizedCity] || {}, [normalizedCity]);

    const amenities = useMemo(() => Object.keys(cityData.amenities || {}), [cityData]);
    const others = useMemo(() => {
        const base = Object.keys(cityData.others || {});
        if (cityData.lulcLayer && !base.includes("lulc")) {
            return [...base, "lulc"];
        }
        return base;
    }, [cityData]);
    const classifications = useMemo(
        () => Object.keys(cityData.roadClassifications || {}),
        [cityData]
    );
    const hasSewageLayers = useMemo(
        () => !!(cityData.sewageLayer_dia || cityData.sewageLayer_len),
        [cityData]
    );
    const analysisOptions = useMemo(() => {
        const options = [...baseAnalysisOptions];
        if (cityData.slumclassification?.boundary) {
            options.push({ id: "slumBoundary", label: "Slum Boundary", icon: "fa-border-all" });
        }
        if (cityData.slumclassification?.road) {
            options.push({ id: "slumRoad", label: "Slum Road", icon: "fa-road" });
        }
        return options;
    }, [cityData]);

    const selectedClassification = useMemo(() => {
        const entries = Object.entries(layerVisibility?.roadClassifications || {});
        const active = entries.find(([, enabled]) => enabled);
        return active ? active[0] : "none";
    }, [layerVisibility]);

    const sidebarClassName = [
        "lucknow-sidebar",
        isOpen ? "show" : "",
        tableHasRows
            ? tableVisible
                ? "with-table"
                : tableMinimized
                    ? "with-table-minimized"
                    : ""
            : "",
    ]
        .filter(Boolean)
        .join(" ");

    const toggleLayer = (group, id, checked) => {
        if (onLayerToggle) {
            onLayerToggle(group, id, checked);
        }
    };

    return (
        <div className={sidebarClassName}>

            <div className="sidebar-tabs">
                <button
                    type="button"
                    className={`sidebar-tab-btn ${activeTab === "amenities" ? "active" : ""}`}
                    onClick={() => setActiveTab("amenities")}
                >
                    <i className="fa-solid fa-tree amenities-icon"></i>
                    Amenities
                </button>
                <button
                    type="button"
                    className={`sidebar-tab-btn ${activeTab === "network" ? "active" : ""}`}
                    onClick={() => setActiveTab("network")}
                >
                    <i className="fa-solid fa-route network-icon"></i>
                    Network
                </button>
                <button
                    type="button"
                    className={`sidebar-tab-btn ${activeTab === "others" ? "active" : ""}`}
                    onClick={() => setActiveTab("others")}
                >
                    <i className="fa-solid fa-layer-group others-icon"></i>
                    Others
                </button>
                <button
                    type="button"
                    className={`sidebar-tab-btn ${activeTab === "analysis" ? "active" : ""}`}
                    onClick={() => setActiveTab("analysis")}
                >
                    <i className="fa-solid fa-chart-line analysis-icon"></i>
                    Analysis
                </button>
            </div>

            {activeTab === "amenities" && (
                <div className="sidebar-section">
                    <form>
                        {amenities.length > 0 ? (
                            amenities.map((key) => (
                                <label key={key}>
                                    <input
                                        type="checkbox"
                                        checked={!!layerVisibility?.amenities?.[key]}
                                        onChange={(e) => toggleLayer("amenities", key, e.target.checked)}
                                    />
                                    <i className={`icon fa-solid ${amenityIconMap[key] || "fa-location-dot"}`}></i>
                                    <span className="text">{formatLabel(key)}</span>
                                </label>
                            ))
                        ) : (
                            <div className="text">No amenities available</div>
                        )}
                    </form>
                </div>
            )}

            {activeTab === "network" && (
                <div className="sidebar-section">
                    <form>
                        <label>
                            <input
                                type="checkbox"
                                checked={!!layerVisibility?.network?.roads}
                                onChange={(e) => toggleLayer("network", "roads", e.target.checked)}
                            />
                            <i className="icon fa-solid fa-road"></i>
                            <span className="text">Road Network</span>
                        </label>
                    </form>
                    <form>
                        <label>
                            <input
                                type="radio"
                                name="road-classification"
                                checked={selectedClassification === "none"}
                                onChange={() => toggleLayer("roadClassifications", "none", false)}
                            />
                            <i className="icon fa-solid fa-ban"></i>
                            <span className="text">None</span>
                        </label>
                        {classifications.map((key) => (
                            <label key={key}>
                                <input
                                    type="radio"
                                    name="road-classification"
                                    checked={selectedClassification === key}
                                    onChange={() => toggleLayer("roadClassifications", key, true)}
                                />
                                <i className={`icon fa-solid ${classificationIconMap[key] || "fa-layer-group"}`}></i>
                                <span className="text">{formatLabel(key)}</span>
                            </label>
                        ))}
                    </form>
                    {hasSewageLayers && (
                        <form>
                            <label>
                                <input
                                    type="checkbox"
                                    checked={!!(layerVisibility?.network?.sewageDiameter || layerVisibility?.network?.sewageLength)}
                                    onChange={(e) => {
                                        const checked = e.target.checked;
                                        if (!checked) {
                                            toggleLayer("network", "sewageDiameter", false);
                                            toggleLayer("network", "sewageLength", false);
                                        } else {
                                            toggleLayer("network", "sewageLength", false);
                                            toggleLayer("network", "sewageDiameter", true);
                                        }
                                    }}
                                />
                                <i className="icon fa-solid fa-water"></i>
                                <span className="text">Sewage</span>
                            </label>
                            {!!(layerVisibility?.network?.sewageDiameter || layerVisibility?.network?.sewageLength) && (
                                <>
                                    <label>
                                        <input
                                            type="radio"
                                            name="sewage-selection"
                                            checked={!!layerVisibility?.network?.sewageDiameter}
                                            onChange={() => {
                                                toggleLayer("network", "sewageLength", false);
                                                toggleLayer("network", "sewageDiameter", true);
                                            }}
                                        />
                                        <i className="icon fa-solid fa-droplet"></i>
                                        <span className="text">Sewage by Diameter</span>
                                    </label>
                                    <label>
                                        <input
                                            type="radio"
                                            name="sewage-selection"
                                            checked={!!layerVisibility?.network?.sewageLength}
                                            onChange={() => {
                                                toggleLayer("network", "sewageDiameter", false);
                                                toggleLayer("network", "sewageLength", true);
                                            }}
                                        />
                                        <i className="icon fa-solid fa-ruler-horizontal"></i>
                                        <span className="text">Sewage by Length</span>
                                    </label>
                                </>
                            )}
                        </form>
                    )}
                </div>
            )}

            {activeTab === "others" && (
                <div className="sidebar-section">
                    <form>
                        {others.length > 0 ? (
                            others.map((key) => (
                                <label key={key}>
                                    <input
                                        type="checkbox"
                                        checked={!!layerVisibility?.others?.[key]}
                                        onChange={(e) => toggleLayer("others", key, e.target.checked)}
                                    />
                                    <i className={`icon fa-solid ${otherIconMap[key] || "fa-location-dot"}`}></i>
                                    <span className="text">{formatLayerLabel(key)}</span>
                                </label>
                            ))
                        ) : (
                            <div className="text">No layers available</div>
                        )}
                    </form>
                </div>
            )}

            {activeTab === "analysis" && (
                <div className="sidebar-section">
                    <form>
                        {analysisOptions.map((option) => (
                            <label key={option.id}>
                                <input
                                    type="checkbox"
                                    checked={!!layerVisibility?.analysis?.[option.id]}
                                    onChange={(e) => toggleLayer("analysis", option.id, e.target.checked)}
                                />
                                <i className={`icon fa-solid ${option.icon}`}></i>
                                <span className="text">{option.label}</span>
                            </label>
                        ))}
                    </form>
                </div>
            )}
        </div>
    );
};

export default Sidebar;
