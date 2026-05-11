

import React, { useState, useRef } from "react";
import { useLocation } from "react-router-dom";
import MapContainer from "../components/MapContainer";

const ChainagePage = () => {
    const location = useLocation();

    const query = new URLSearchParams(location.search);
    const city = query.get("city") || "lucknow";

    const [baseMap, setBaseMap] = useState("osm");
    const [showBasemap, setShowBasemap] = useState(false);

    const mapRef = useRef(null);

    // 🔥 BASEMAP SWITCH LOGIC
    const handleBaseMapChange = (selectedBaseMap) => {
        const map =
            mapRef.current?.instance || mapRef.current?.map || mapRef.current;

        if (!map) return;

        const baseGroup = map
            .getLayers()
            .getArray()
            .find((l) => l.get("title") === "Base Maps");

        if (!baseGroup) {
            console.log("Base Maps group not found");
            return;
        }

        const baseLayers = baseGroup.getLayers().getArray();

        // 🔥 Hide all
        baseLayers.forEach((l) => l.setVisible(false));

        // 🔥 Show selected
        baseLayers.forEach((l) => {
            const title = l.get("title");

            if (selectedBaseMap === "osm" && title === "OpenStreetMap") {
                l.setVisible(true);
            }

            if (selectedBaseMap === "satellite" && title === "Satellite + Labels") {
                l.setVisible(true);
            }

            if (selectedBaseMap === "toner" && title === "Toner") {
                l.setVisible(true);
            }
        });

        map.renderSync?.();
        setBaseMap(selectedBaseMap);
    };

    return (
        <div style={{ height: "100vh", width: "100%", position: "relative" }}>

            {/* 🗺 MAP */}
            <MapContainer
                ref={mapRef}
                city={city}
                showChainage={true}
                mode={"CHAINAGE"}
            />

            {/* 🌍 BASEMAP SWITCH (LIKE SEARCH PANEL) */}
            <div className="chainage-basemap-wrapper">

                {/* 🔘 Toggle Button */}
                <button
                    className="chainage-basemap-toggle"
                    onClick={() => setShowBasemap((prev) => !prev)}
                >
                    {showBasemap ? "✖" : "🗺"}
                </button>

                {/* 📦 Expand Panel */}
                <div
                    className={`chainage-basemap-panel ${showBasemap ? "open" : ""
                        }`}
                >
                    <div
                        className={`basemap-item ${baseMap === "osm" ? "active" : ""
                            }`}
                        onClick={() => handleBaseMapChange("osm")}
                    >
                        OpenStreetMap
                    </div>

                    <div
                        className={`basemap-item ${baseMap === "satellite" ? "active" : ""
                            }`}
                        onClick={() => handleBaseMapChange("satellite")}
                    >
                        Satellite
                    </div>

                    <div
                        className={`basemap-item ${baseMap === "toner" ? "active" : ""
                            }`}
                        onClick={() => handleBaseMapChange("toner")}
                    >
                        Toner
                    </div>
                </div>

            </div>
        </div>
    );
};

export default ChainagePage;
