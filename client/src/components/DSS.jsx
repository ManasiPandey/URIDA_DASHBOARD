import React, { useEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import "../assets/styles/Dashboard.css";
import Header from "./Header";
import MapContainer from "./MapContainer";
import Footer from "./Footer";
import streetLightImage from "../assets/images/Street_light.JPG";
import underdevelopedImage from "../assets/images/Underdeveloped_zones.JPG";
import roadMaintenanceImage from "../assets/images/road.png";
import encroachmentImage from "../assets/images/Encroachment.JPG";

const DSS = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const mapRef = useRef(null);
  const queryParams = new URLSearchParams(location.search);
  const cityParam = queryParams.get("city") || "lucknow";
  const city = String(cityParam || "lucknow").toLowerCase().trim();
  const backTarget = `/dashboard?city=${encodeURIComponent(city)}`;
  const [baseMap, setBaseMap] = useState("osm");
  const [controlsVisible, setControlsVisible] = useState(false);
  const layerVisibility = {};
  const buildStreetLightCounts = (geojson) => {
    const counts = { illuminated: 0, nonIlluminated: 0, others: 0, total: 0 };
    const features = Array.isArray(geojson?.features) ? geojson.features : [];
    features.forEach((feature) => {
      const status = String(feature?.properties?.illumination_status || "").toUpperCase();
      if (status === "ILLUMINATED") counts.illuminated += 1;
      else if (status === "NON_ILLUMINATED") counts.nonIlluminated += 1;
      else counts.others += 1;
      counts.total += 1;
    });
    return counts;
  };
  const buildUnderdevelopedCounts = (geojson) => {
    const counts = { developed: 0, underdeveloped: 0, nonDeveloped: 0, total: 0 };
    const features = Array.isArray(geojson?.features) ? geojson.features : [];
    features.forEach((feature) => {
      const label = String(feature?.properties?.classification || "").toLowerCase();
      if (label === "developed") counts.developed += 1;
      else if (label === "underdeveloped") counts.underdeveloped += 1;
      else if (label === "non-developed") counts.nonDeveloped += 1;
      counts.total += 1;
    });
    return counts;
  };
  const buildEncroachmentTotals = (zones) => {
    const rows = Array.isArray(zones) ? zones : [];
    const totals = rows.reduce(
      (acc, row) => {
        acc.totalRoads += Number(row?.total_roads) || 0;
        acc.encroachedRoads += Number(row?.encroached_roads) || 0;
        return acc;
      },
      { totalRoads: 0, encroachedRoads: 0 }
    );
    const encroachmentPercentage =
      totals.totalRoads > 0 ? (totals.encroachedRoads * 100) / totals.totalRoads : 0;
    return { ...totals, encroachmentPercentage };
  };
  const handleUnauthorized = (res) => {
    if (res?.status === 401) {
      navigate("/");
      return true;
    }
    return false;
  };
  const [streetLightVisible, setStreetLightVisible] = useState(false);
  const [streetLightGeojson, setStreetLightGeojson] = useState(null);
  const [streetLightCounts, setStreetLightCounts] = useState(null);
  const [streetLightFilters, setStreetLightFilters] = useState({
    illuminated: true,
    nonIlluminated: true,
    others: true,
  });
  const [underdevelopedVisible, setUnderdevelopedVisible] = useState(false);
  const [underdevelopedGeojson, setUnderdevelopedGeojson] = useState(null);
  const [underdevelopedCounts, setUnderdevelopedCounts] = useState(null);
  const [underdevelopedFilters, setUnderdevelopedFilters] = useState({
    developed: true,
    underdeveloped: true,
    nonDeveloped: true,
  });
  const [encroachmentVisible, setEncroachmentVisible] = useState(false);
  const [encroachmentLoading, setEncroachmentLoading] = useState(false);
  const [encroachmentSummary, setEncroachmentSummary] = useState([]);
  const [encroachmentOwnershipCode, setEncroachmentOwnershipCode] = useState("");
  const [selectedEncroachmentZone, setSelectedEncroachmentZone] = useState("");
  const [encroachmentError, setEncroachmentError] = useState("");
  const [selectedFeature, setSelectedFeature] = useState("");
  const lastFeatureRef = useRef("");
  const [infoOpen, setInfoOpen] = useState(false);
  const infoConfig = {
    streetLight: { label: "Street Light", src: streetLightImage },
    underdeveloped: { label: "Underdeveloped Zones", src: underdevelopedImage },
    roadMaintenance: { label: "Road Maintenance", src: roadMaintenanceImage },
    encroachment: { label: "Encroachment", src: encroachmentImage },
  };
  const activeInfo = selectedFeature ? infoConfig[selectedFeature] : null;
  const selectFeature = (featureKey) => {
    lastFeatureRef.current = featureKey;
    setSelectedFeature(featureKey);
  };

  useEffect(() => {
    if (!streetLightVisible) {
      setStreetLightGeojson(null);
      setStreetLightCounts(null);
      return;
    }
    const controller = new AbortController();
    const url = `/api/road-networks/${city}/street-light`;
    fetch(url, { credentials: "include", signal: controller.signal })
      .then((res) => (handleUnauthorized(res) ? null : res.ok ? res.json() : null))
      .then((data) => {
        if (controller.signal.aborted) return;
        if (data?.features) {
          setStreetLightGeojson(data);
          setStreetLightCounts((prev) => prev ?? buildStreetLightCounts(data));
        } else {
          setStreetLightGeojson(null);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setStreetLightGeojson(null);
        }
      });
    fetch(`/api/road-networks/${city}/street-light/counts`, {
      credentials: "include",
      signal: controller.signal,
    })
      .then((res) => (handleUnauthorized(res) ? null : res.ok ? res.json() : null))
      .then((data) => {
        if (controller.signal.aborted) return;
        if (data && typeof data === "object") {
          setStreetLightCounts(data);
        } else {
          setStreetLightCounts(null);
        }
      })
      .catch(() => {
        if (!controller.signal.aborted) {
          setStreetLightCounts(null);
        }
      });
    return () => controller.abort();
  }, [streetLightVisible, city]);

  const handleUnderdevelopedToggle = async () => {
    if (underdevelopedVisible) {
      setUnderdevelopedVisible(false);
      setUnderdevelopedGeojson(null);
      return;
    }
    setUnderdevelopedVisible(true);
    setUnderdevelopedGeojson(null);
    setUnderdevelopedCounts(null);
    try {
      const res = await fetch(`/api/road-networks/${city}/underdeveloped-analysis/refresh`, {
        method: "POST",
        credentials: "include",
      });
      if (handleUnauthorized(res)) return;
    } catch { }
    try {
      const res = await fetch(`/api/road-networks/${city}/underdeveloped-analysis`, {
        credentials: "include",
      });
      if (handleUnauthorized(res)) return;
      if (res.ok) {
        const data = await res.json();
        if (data?.features) {
          setUnderdevelopedGeojson(data);
          setUnderdevelopedCounts((prev) => prev ?? buildUnderdevelopedCounts(data));
        }
      }
    } catch {
      setUnderdevelopedGeojson(null);
    }
    try {
      const res = await fetch(`/api/road-networks/${city}/underdeveloped-analysis/counts`, {
        credentials: "include",
      });
      if (handleUnauthorized(res)) return;
      if (res.ok) {
        const data = await res.json();
        if (data && typeof data === "object") {
          setUnderdevelopedCounts(data);
          return;
        }
      }
      setUnderdevelopedCounts(null);
    } catch {
      setUnderdevelopedCounts(null);
    }
  };
  const handleEncroachmentToggle = async () => {
    if (encroachmentVisible) {
      setEncroachmentVisible(false);
      setSelectedEncroachmentZone("");
      return;
    }
    setEncroachmentVisible(true);
    setEncroachmentLoading(true);
    setEncroachmentError("");
    setSelectedEncroachmentZone("");
    try {
      const res = await fetch(`/api/road-networks/${city}/encroachment-analysis/summary`, {
        credentials: "include",
      });
      if (handleUnauthorized(res)) return;
      if (!res.ok) {
        const text = await res.text();
        throw new Error(text || "Failed to load encroachment summary");
      }
      const payload = await res.json();
      const zones = Array.isArray(payload?.zones) ? payload.zones : [];
      setEncroachmentSummary(zones);
      setEncroachmentOwnershipCode(String(payload?.ownership_code || "").toUpperCase());
    } catch (err) {
      setEncroachmentSummary([]);
      setEncroachmentOwnershipCode("");
      setEncroachmentError(err?.message || "Failed to load encroachment summary");
    } finally {
      setEncroachmentLoading(false);
    }
  };

  useEffect(() => {
    setEncroachmentVisible(false);
    setEncroachmentLoading(false);
    setEncroachmentSummary([]);
    setEncroachmentOwnershipCode("");
    setSelectedEncroachmentZone("");
    setEncroachmentError("");
  }, [city]);

  const encroachmentTotals = buildEncroachmentTotals(encroachmentSummary);
  const handleBaseMapChange = (selectedBaseMap) => {
    const map =
      mapRef.current?.instance || mapRef.current?.map || mapRef.current;
    if (!map || typeof map.getLayers !== "function") {
      setBaseMap(selectedBaseMap);
      return;
    }

    const baseGroup = map
      .getLayers()
      .getArray()
      .find((layer) => layer?.get?.("title") === "Base Maps");
    const baseLayers = baseGroup?.getLayers?.()?.getArray?.() || map
      .getLayers()
      .getArray()
      .filter((layer) => layer?.get?.("type") === "base");

    baseLayers.forEach((layer) => layer?.setVisible?.(false));

    baseLayers.forEach((layer) => {
      const title = layer?.get?.("title");
      if (selectedBaseMap === "osm" && title === "OpenStreetMap") {
        layer.setVisible(true);
      } else if (selectedBaseMap === "satellite" && title === "Satellite + Labels") {
        layer.setVisible(true);
      } else if (selectedBaseMap === "positron" && title === "CartoDB Positron") {
        layer.setVisible(true);
      } else if (selectedBaseMap === "toner" && title === "Toner") {
        layer.setVisible(true);
      } else if (selectedBaseMap === "topo" && title === "Topo") {
        layer.setVisible(true);
      }
    });

    if (baseGroup?.setVisible) baseGroup.setVisible(true);
    map.renderSync?.();
    setBaseMap(selectedBaseMap);
  };

  return (
    <div
      className="dashboard-page"
      style={{ display: "flex", flexDirection: "column", minHeight: "100vh" }}
    >
      <Header city={city} backTarget={backTarget} />
      <div
        style={{
          flex: 1,
          position: "relative",
          display: "flex",
          flexDirection: "column",
        }}
      >
        <MapContainer
          ref={mapRef}
          city={city}
          baseMap={baseMap}
          layerVisibility={layerVisibility}
          streetViewVisible={false}
          streetLightVisible={streetLightVisible}
          streetLightGeojson={streetLightGeojson}
          streetLightCounts={streetLightCounts}
          streetLightFilters={streetLightFilters}
          onStreetLightFilterChange={setStreetLightFilters}
          underdevelopedVisible={underdevelopedVisible}
          underdevelopedGeojson={underdevelopedGeojson}
          underdevelopedCounts={underdevelopedCounts}
          underdevelopedFilters={underdevelopedFilters}
          onUnderdevelopedFilterChange={setUnderdevelopedFilters}
          encroachmentVisible={encroachmentVisible}
          encroachmentZone={selectedEncroachmentZone}
          encroachmentTotals={encroachmentTotals}
          onRoadFilterChange={() => {}}
          onDrainFilterChange={() => {}}
        />
        <div className="map-toolbar left-toolbar">
          <button
            className="map-btn wide-btn"
            onClick={() => {
              setStreetLightVisible((prev) => !prev);
              selectFeature("streetLight");
            }}
          >
            <i className="fas fa-lightbulb" /> <span>Street Light</span>
          </button>
          <button
            className="map-btn wide-btn"
            onClick={() => {
              handleUnderdevelopedToggle();
              selectFeature("underdeveloped");
            }}
          >
            <i className="fas fa-city" /> <span>Underdeveloped Zones</span>
          </button>
          <button
            className="map-btn wide-btn"
            onClick={() => {
              selectFeature("roadMaintenance");
            }}
          >
            <i className="fas fa-road" /> <span>Road maintenace</span>
          </button>
          <button
            className="map-btn wide-btn"
            onClick={() => {
              handleEncroachmentToggle();
              selectFeature("encroachment");
            }}
          >
            <i className="fas fa-ban" /> <span>Encrochment</span>
          </button>
        </div>
        {encroachmentVisible && (
          <div
            style={{
              position: "absolute",
              left: "18px",
              top: "170px",
              width: "340px",
              maxHeight: "calc(100vh - 250px)",
              overflow: "auto",
              padding: "12px",
              borderRadius: "10px",
              background: "rgba(255,255,255,0.94)",
              zIndex: 1200,
              boxShadow: "0 8px 24px rgba(0,0,0,0.18)",
              border: "1px solid rgba(0,0,0,0.08)",
            }}
          >
            <div style={{ fontWeight: 700, fontSize: "14px", marginBottom: "8px" }}>
              Encroachment Analysis {encroachmentOwnershipCode ? `(${encroachmentOwnershipCode})` : ""}
            </div>
            <div style={{ fontSize: "12px", marginBottom: "8px", color: "#334155" }}>
              Total Roads: <strong>{encroachmentTotals.totalRoads}</strong> | Encroached:{" "}
              <strong>{encroachmentTotals.encroachedRoads}</strong> | %:{" "}
              <strong>{encroachmentTotals.encroachmentPercentage.toFixed(2)}</strong>
            </div>
            {encroachmentLoading && (
              <div style={{ fontSize: "12px", color: "#475569" }}>Loading encroachment summary...</div>
            )}
            {!encroachmentLoading && encroachmentError && (
              <div style={{ fontSize: "12px", color: "#dc2626" }}>{encroachmentError}</div>
            )}
            {!encroachmentLoading && !encroachmentError && encroachmentSummary.length === 0 && (
              <div style={{ fontSize: "12px", color: "#475569" }}>No zone-wise encroachment records found.</div>
            )}
            {!encroachmentLoading && !encroachmentError && encroachmentSummary.length > 0 && (
              <>
                <button
                  className="map-btn"
                  style={{ marginBottom: "8px", width: "100%" }}
                  onClick={() => setSelectedEncroachmentZone("")}
                >
                  Show All Zones
                </button>
                <div style={{ display: "flex", flexDirection: "column", gap: "8px" }}>
                  {encroachmentSummary.map((row) => {
                    const zoneNo = String(row?.zone_no ?? "UNKNOWN");
                    const isSelected = selectedEncroachmentZone === zoneNo;
                    return (
                      <button
                        key={zoneNo}
                        onClick={() => setSelectedEncroachmentZone(zoneNo)}
                        style={{
                          textAlign: "left",
                          border: isSelected ? "1px solid #2563eb" : "1px solid rgba(0,0,0,0.15)",
                          borderRadius: "8px",
                          padding: "8px",
                          background: isSelected ? "rgba(37,99,235,0.08)" : "rgba(248,250,252,0.95)",
                          cursor: "pointer",
                        }}
                      >
                        <div style={{ fontSize: "12px", fontWeight: 700, marginBottom: "3px" }}>
                          Zone {zoneNo}
                        </div>
                        <div style={{ fontSize: "11px", color: "#1e293b" }}>
                          Total: {Number(row?.total_roads) || 0} | Encroached: {Number(row?.encroached_roads) || 0} |
                          %: {Number(row?.encroachment_percentage || 0).toFixed(2)}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}
        <div className="map-toolbar right-toolbar">
          <div style={{ position: "relative" }}>
            <button
              className="map-btn"
              onClick={() => setControlsVisible((value) => !value)}
              title="Switch Basemap"
            >
              <i className="fas fa-layer-group" />
            </button>
            {controlsVisible && (
              <div className="controls-panel">
                <h4 style={{ margin: "0 0 10px 0", fontSize: "14px", borderBottom: "1px solid #eee", paddingBottom: "5px" }}>
                  Base Maps
                </h4>
                <div className="basemap-controls">
                  <label>
                    <input
                      type="radio"
                      name="basemap"
                      value="osm"
                      checked={baseMap === "osm"}
                      onChange={() => handleBaseMapChange("osm")}
                    />{" "}
                    OpenStreetMap
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="basemap"
                      value="satellite"
                      checked={baseMap === "satellite"}
                      onChange={() => handleBaseMapChange("satellite")}
                    />{" "}
                    Satellite
                  </label>
                  <label>
                    <input
                      type="radio"
                      name="basemap"
                      value="positron"
                      checked={baseMap === "positron"}
                      onChange={() => handleBaseMapChange("positron")}
                    />{" "}
                    CartoDB Positron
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
                </div>
              </div>
            )}
          </div>
          <button
            className="map-btn wide-btn"
            onClick={() => {
              const featureKey = lastFeatureRef.current || selectedFeature;
              if (featureKey && infoConfig[featureKey]) {
                setSelectedFeature(featureKey);
                setInfoOpen(true);
              }
            }}
          >
            <i className="fas fa-circle-info" /> <span>Info</span>
          </button>
          <button className="map-btn wide-btn" onClick={() => {}}>
            <i className="fas fa-eraser" /> <span>Clear</span>
          </button>
        </div>
        {infoOpen && activeInfo && (
          <div className="dss-info-overlay" onClick={() => setInfoOpen(false)}>
            <div className="dss-info-panel" onClick={(event) => event.stopPropagation()}>
              <div className="dss-info-header">
                <span>{activeInfo.label}</span>
                <button className="dss-info-close" onClick={() => setInfoOpen(false)}>
                  ×
                </button>
              </div>
              <img className="dss-info-image" src={activeInfo.src} alt={activeInfo.label} />
            </div>
          </div>
        )}
      </div>
      <Footer />
    </div>
  );
};

export default DSS;
