// src/pages/Dashboard.jsx
/* Dashboard feature hub: header/menu, sidebar layer toggles, map/toolbar, table, exports, summaries. */
import React, { useState, useEffect, useRef, useCallback, useMemo } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import html2canvas from "html2canvas";
import jsPDF from "jspdf";
import autoTable from "jspdf-autotable";
import * as XLSX from "xlsx";
import { saveAs } from "file-saver";

import "../assets/styles/Dashboard.css";
import rsacBanner from "../assets/Login/rsac_banner.png";
import Header from "../components/Header";
import Sidebar from "../components/Sidebar";
import MapContainer from "../components/MapContainer";
import MapToolbar from "../components/MapToolbar";
import Footer from "../components/Footer";
import SummaryTable from "../components/SummaryTable";
import ChartPanel from "../components/ChartPanel";

import { cityConfig } from "../assets/configs/cityConfig.js";
const GEOSERVER_BASE =
  process.env.REACT_APP_GEOSERVER_BASE || "http://localhost:8080/geoserver";

// ⭐ Internal Component for Filter Dropdown
const FilterDropdown = ({ column, currentFilters, onApply, onClose, position, city, baseFilter, columnFilters, tableContext }) => {
  const [selected, setSelected] = useState(currentFilters || []);
  const [distinctValues, setDistinctValues] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [searchTerm, setSearchTerm] = useState("");
  const sortDistinctValues = (values) => {
    return values.slice().sort((a, b) => {
      const aNum = Number(a);
      const bNum = Number(b);
      const aIsNum = Number.isFinite(aNum);
      const bIsNum = Number.isFinite(bNum);
      if (aIsNum && bIsNum) return aNum - bNum;
      if (aIsNum) return -1;
      if (bIsNum) return 1;
      return String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: "base" });
    });
  };

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    // 1. Fetch distinct values WITH CONTEXT FILTER
    // We want the dropdown to show values that exist within the current filtered view (e.g. Zone 2),
    // BUT we must NOT filter by the current column itself (so the user can see other options).

    // Build filter string from other columns
    const otherFilters = { ...columnFilters };
    delete otherFilters[column.key]; // Exclude self

    const colParts = Object.entries(otherFilters).map(([colKey, vals]) => {
      if (!vals || vals.length === 0) return null;
      const numericColumns = tableContext === "drain" ? [] : ["road_id", "yoc", "row_meter", "carriage_w", "length_km"];
      const isNumeric = numericColumns.includes(colKey);
      if (isNumeric) {
        const inClause = vals.map(v => String(v)).join(",");
        return `${colKey} IN (${inClause})`;
      } else {
        const inClause = vals.map(v => `'${String(v).replace(/'/g, "''")}'`).join(",");
        return `${colKey} IN (${inClause})`;
      }
    }).filter(Boolean);

    const parts = [];
    // Only add baseFilter if it's not "INCLUDE" (which is a special frontend keyword)
    if (baseFilter && baseFilter !== "INCLUDE") parts.push(baseFilter);
    if (colParts.length > 0) parts.push(colParts.join(" AND "));

    const filterStr = parts.join(" AND ");

    const basePath = tableContext === "drain" ? "drain/distinct" : "distinct";
    const url = `/api/road-networks/${city}/${basePath}/${column.key}?filter=${encodeURIComponent(filterStr)}`;

    fetch(url)
      .then(res => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then(data => {
        if (active) {
          if (data.error) {
            setError(data.error);
            setLoading(false);
            return;
          }
          // Ensure values are strings for display
          const valid = (Array.isArray(data) ? data : [])
            .filter((v) => v !== null && v !== undefined && v !== "")
            .map((v) => {
              if (["row_meter", "carriage_w", "length_km"].includes(column.key)) {
                return Number(v).toFixed(2);
              }
              return String(v);
            })
          setDistinctValues(sortDistinctValues(valid));
          setLoading(false);
        }
      })
      .catch(err => {
        console.error("Error fetching distinct values:", err);
        if (active) {
          setError(err.message);
          setLoading(false);
        }
      });

    return () => { active = false; };
  }, [column.key, city, baseFilter, columnFilters, tableContext]); // Added dependencies

  // Filter values by search term
  const filteredValues = distinctValues.filter(val =>
    val.toLowerCase().includes(searchTerm.toLowerCase())
  );

  const toggleValue = (val) => {
    setSelected((prev) =>
      prev.includes(val) ? prev.filter((v) => v !== val) : [...prev, val]
    );
  };

  return (
    <div
      className="filter-dropdown"
      style={{
        position: "fixed",
        zIndex: 100002, // Increased to be above bottom-table (100001)
        top: position.top,
        bottom: position.bottom,
        left: position.left,
        maxHeight: position.maxHeight ? `${position.maxHeight}px` : "300px",
        display: "flex",
        flexDirection: "column",
        backgroundColor: "white",
        boxShadow: "0 4px 12px rgba(0,0,0,0.15)",
        borderRadius: "4px",
        border: "1px solid #e0e0e0",
        minWidth: "200px"
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div style={{ padding: "8px", borderBottom: "1px solid #eee" }}>
        <input
          type="text"
          placeholder={`Search ${column.label}...`}
          value={searchTerm}
          onChange={e => setSearchTerm(e.target.value)}
          style={{ width: "100%", padding: "4px" }}
          autoFocus
        />
      </div>

      <div style={{ overflowY: "auto", flex: 1, padding: "8px" }}>
        {loading ? (
          <div style={{ padding: "8px", color: "#666" }}>Loading...</div>
        ) : error ? (
          <div style={{ padding: "8px", color: "red" }}>Error: {error}</div>
        ) : filteredValues.length > 0 ? (
          filteredValues.map((val) => (
            <label key={val} style={{ display: "block", marginBottom: "4px", cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={selected.includes(val)}
                onChange={() => toggleValue(val)}
              />{" "}
              {val}
            </label>
          ))
        ) : (
          <div style={{ padding: "8px", color: "#999" }}>No options found</div>
        )}
      </div>

      <div className="filter-actions" style={{ borderTop: "1px solid #eee", padding: "8px", display: "flex", justifyContent: "space-between", background: "#fff" }}>
        <button
          className="filter-btn clear-btn"
          onClick={() => {
            setSelected([]);
            onApply([]);
            onClose();
          }}
        >
          Clear
        </button>
        <button
          className="filter-btn apply-btn"
          onClick={() => {
            onApply(selected);
            onClose();
          }}
        >
          Apply
        </button>
      </div>
    </div>
  );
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

const DashboardPage = () => {
  const location = useLocation();
  const navigate = useNavigate();
  const queryParams = new URLSearchParams(location.search);
  const cityParam = queryParams.get("city") || "Lucknow";
  const [authUser, setAuthUser] = useState(null);
  const [authReady, setAuthReady] = useState(false);
  const role = String(authUser?.role || "").toLowerCase();
  const userCity = String(authUser?.city || "").toLowerCase();
  const rawCity = role && role !== "admin" ? (userCity || cityParam) : cityParam;
  const city = resolveCityKey(rawCity);

  const [showRoadSearch, setShowRoadSearch] = useState(false);
  // const [roadOptions, setRoadOptions] = useState([]);
  const [selectedRoad, setSelectedRoad] = useState("");

  const [roadFilter, setRoadFilter] = useState(""); // ⭐ FILTER FOR WMS LAYER
  const [zoomFilter, setZoomFilter] = useState(""); // ⭐ FILTER FOR AUTO-ZOOM
  const [baseFilter, setBaseFilter] = useState(""); // ⭐ NEW: Base filter from Sidebar/Search
  const [queryVersion, setQueryVersion] = useState(0);

  // ⭐ NEW: Generic Layer Filters (for Attribute Query)
  const [layerFilters, setLayerFilters] = useState({});

  // ⭐ NEW: Draw Mode State (for Spatial Query)
  const [drawMode, setDrawMode] = useState(null); // { layer: "...", type: "Polygon" }

  // ⭐ Lifted state for LayerSwitcher target to ensure it exists before Map uses it
  const mapRef = useRef(null);
  const [baseMap, setBaseMap] = useState("osm");
  const [overlayVisibility, setOverlayVisibility] = useState({
    zoneBoundary: true,
    wardBoundary: true,
  });
  const [layerVisibility, setLayerVisibility] = useState({
    amenities: {},
    others: {},
    network: {},
    analysis: {},
    roadClassifications: {},
    drain: {},
    drainClassifications: {},
  });
  const [currentPage, setCurrentPage] = useState(1);
  const [recordsPerPage] = useState(100);
  const [isTableMinimized, setIsTableMinimized] = useState(false);
  const [selectedRoadId, setSelectedRoadId] = useState(null);
  const [selectedRoadIds, setSelectedRoadIds] = useState([]);
  const [isMultiSelectMode, setIsMultiSelectMode] = useState(false);

  // ⭐ NEW: table data state
  const [tableRows, setTableRows] = useState([]);
  const [tableContext, setTableContext] = useState("road");
  const [shouldFetchTable, setShouldFetchTable] = useState(true);
  const [columnFilters, setColumnFilters] = useState({});
  const [activeFilterColumn, setActiveFilterColumn] = useState(null);
  const [filterPosition, setFilterPosition] = useState(null);
  const prevTableStateRef = useRef(null);
  const lastStableStateRef = useRef(null);
  const mapFilterActiveRef = useRef(false);
  const lastFilterSourceRef = useRef(null);
  const tableFetchIdRef = useRef(0);
  const [isSidebarOpen, setIsSidebarOpen] = useState(false);
  const [showRoadNetworkPanel, setShowRoadNetworkPanel] = useState(false);
  const [showDrainPanel, setShowDrainPanel] = useState(false);
  const [showSummary, setShowSummary] = useState(false);
  const [showChartPanel, setShowChartPanel] = useState(false);
  const [streetViewVisible, setStreetViewVisible] = useState(false);
  const [drainBaseFilter, setDrainBaseFilter] = useState("");
  const [drainFilter, setDrainFilter] = useState("");
  const [showChainage, setShowChainage] = useState(false); //chainage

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
        setAuthUser(data?.user || null);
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
  }, [navigate]);
  const capturePrevState = useCallback(() => {
    const map =
      mapRef.current?.instance || mapRef.current?.map || mapRef.current;
    const view = map?.getView ? map.getView() : null;
    return {
      baseFilter,
      columnFilters,
      roadFilter,
      zoomFilter,
      tableRows,
      currentPage,
      selectedRoad,
      selectedRoadId,
      selectedRoadIds,
      isMultiSelectMode,
      layerVisibility,
      mapView: view
        ? {
          center: view.getCenter(),
          zoom: view.getZoom(),
          rotation: view.getRotation(),
        }
        : null,
    };
  }, [
    baseFilter,
    columnFilters,
    roadFilter,
    zoomFilter,
    tableRows,
    currentPage,
    selectedRoad,
    selectedRoadId,
    selectedRoadIds,
    isMultiSelectMode,
    layerVisibility,
  ]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = () => {
      setActiveFilterColumn(null);
      setFilterPosition(null);
    };
    window.addEventListener("click", handleClickOutside);
    return () => window.removeEventListener("click", handleClickOutside);
  }, []);

  useEffect(() => {
    setActiveFilterColumn(null);
    setFilterPosition(null);
  }, [tableContext]);

  const roadTableColumns = [
    { label: "Road Id", key: "road_id" },
    { label: "Zone No.", key: "zone_no", filterable: true },
    { label: "Zone Name", key: "zone_name" },
    { label: "Ward No.", key: "ward_no", filterable: true },
    { label: "Ward Name", key: "ward_name" },
    { label: "Ownership", key: "ownership", filterable: true },
    { label: "Road Name", key: "road_name" },
    { label: "Condition", key: "condition", filterable: true },
    { label: "Category", key: "category", filterable: true },
    { label: "Material", key: "material", filterable: true },
    { label: "Years Of Constructions", key: "yoc", filterable: true },
    { label: "Scheme", key: "cus_class", filterable: true },
    { label: "Row(m)", key: "row_meter", filterable: true },
    { label: "Carriage Way", key: "carriage_w", filterable: true },
    { label: "Length (km)", key: "length_km", filterable: true },
  ];
  const drainTableColumns = [
    { label: "Zone Name", key: "zone_name", filterable: true },
    { label: "Ward No.", key: "ward_no", filterable: true },
    { label: "Ward Name", key: "ward_name" },
    { label: "Drain Type", key: "type", filterable: true },
    { label: "Condition", key: "condition", filterable: true },
    { label: "Material", key: "material", filterable: true },
    { label: "Status", key: "status", filterable: true },
  ];
  const analysisTableColumns = useMemo(() => {
    const rows = tableRows || [];
    if (!rows.length) return [];
    const keys = Object.keys(rows[0] || {});
    return keys.map((key) => ({
      label: String(key || "")
        .replace(/_/g, " ")
        .replace(/\b\w/g, (c) => c.toUpperCase()),
      key,
    }));
  }, [tableRows]);
  const tableColumns =
    tableContext === "drain"
      ? drainTableColumns
      : tableContext === "analysis"
        ? analysisTableColumns
        : roadTableColumns;

  // ⭐ NEW: Combine Base Filter + Column Filters
  useEffect(() => {
    if (tableContext !== "road") return;
    // 1. Build CQL from column filters
    const colParts = Object.entries(columnFilters).map(([colKey, vals]) => {
      if (!vals || vals.length === 0) return null;

      const numericColumns = ["road_id", "yoc", "row_meter", "carriage_w", "length_km"];
      const isNumeric = numericColumns.includes(colKey);

      if (isNumeric) {
        const inClause = vals.map(v => String(v)).join(",");
        return `${colKey} IN (${inClause})`;
      } else {
        const inClause = vals.map(v => `'${String(v).replace(/'/g, "''")}'`).join(",");
        return `${colKey} IN (${inClause})`;
      }
    }).filter(Boolean);

    const colCql = colParts.length > 0 ? colParts.join(" AND ") : "";

    // 2. Combine with Base Filter
    const parts = [];
    if (baseFilter) parts.push(baseFilter);
    if (colCql) parts.push(colCql);

    const finalFilter = parts.join(" AND ");

    setRoadFilter(finalFilter);

    // Sync zoom filter if main filter changes (except when clicking rows which handles zoom separately)
    // Note: We check if finalFilter differs to avoid loops, though setRoadFilter does that too.
    if (finalFilter !== roadFilter && lastFilterSourceRef.current !== "map") {
      setZoomFilter(finalFilter);
    }
  }, [baseFilter, columnFilters, queryVersion, tableContext]); // Removed roadFilter from dependency to avoid loop

  useEffect(() => {
    if (tableContext !== "drain") return;
    const colParts = Object.entries(columnFilters).map(([colKey, vals]) => {
      if (!vals || vals.length === 0) return null;
      const inClause = vals.map(v => `'${String(v).replace(/'/g, "''")}'`).join(",");
      return `${colKey} IN (${inClause})`;
    }).filter(Boolean);
    const colCql = colParts.length > 0 ? colParts.join(" AND ") : "";
    const parts = [];
    const base = drainBaseFilter && drainBaseFilter !== "INCLUDE" ? drainBaseFilter : "";
    if (base) parts.push(base);
    if (colCql) parts.push(colCql);
    const finalFilter = parts.join(" AND ");
    const mapFilter = drainBaseFilter === "INCLUDE" && !colCql ? "INCLUDE" : finalFilter;
    setDrainFilter(mapFilter);
  }, [columnFilters, drainBaseFilter, tableContext]);

  const handleColumnFilterChange = (key, selectedValues) => {
    lastFilterSourceRef.current = "table";
    const newFilters = { ...columnFilters };
    if (selectedValues && selectedValues.length > 0) {
      newFilters[key] = selectedValues;
    } else {
      delete newFilters[key];
    }
    if (Object.keys(columnFilters).length === 0 && Object.keys(newFilters).length > 0 && !prevTableStateRef.current) {
      prevTableStateRef.current = capturePrevState();
    }
    if (Object.keys(newFilters).length === 0) {
      prevTableStateRef.current = null;
    }
    setColumnFilters(newFilters);
    setActiveFilterColumn(null); // Close dropdown
    setFilterPosition(null);
  };

  useEffect(() => {
    if (!mapFilterActiveRef.current) {
      lastStableStateRef.current = capturePrevState();
    }
  }, [capturePrevState]);

  // ⭐ NEW: Store analysis results per layer
  const [analysisResults, setAnalysisResults] = useState({});

  const handleAnalysisDataLoaded = (id, data) => {
    setAnalysisResults(prev => {
      const next = { ...prev };
      if (data) {
        next[id] = data;
      } else {
        delete next[id];
      }
      return next;
    });
  };

  // ⭐ NEW: Effect to update tableRows when analysisResults change
  useEffect(() => {
    const analysisRows = Object.values(analysisResults).flat();
    if (tableContext === "analysis") {
      if (analysisRows.length > 0) {
        setTableRows(analysisRows);
        setCurrentPage(1);
      } else {
        setTableRows([]);
      }
      return;
    }
    if (tableContext !== "road") return;

    // Only update if we are NOT using a road filter (search mode)
    // If roadFilter is active, it takes precedence in the other effect
    if (!roadFilter) {
      if (analysisRows.length > 0) {
        setTableRows(analysisRows);
        setCurrentPage(1);
        // Automatically open table if it was closed/empty
        // But respect minimized state if user minimized it?
        // Let's just ensure it shows data.
      } else {
        setTableRows([]);
      }
    }
  }, [analysisResults, roadFilter, tableContext]);

  useEffect(() => {
    const analysisVis = layerVisibility?.analysis || {};
    const hasSlum = !!analysisVis.slumBoundary || !!analysisVis.slumRoad;
    if (hasSlum) {
      if (tableContext !== "analysis") {
        setTableContext("analysis");
        setIsTableMinimized(false);
        setCurrentPage(1);
      }
      return;
    }
    if (tableContext === "analysis") {
      setTableContext("road");
    }
  }, [layerVisibility, tableContext]);

  const toggleSidebar = () => {
    setIsSidebarOpen((prev) => !prev);
  };

  const handleLayerToggle = (group, id, checked) => {
    console.log(
      "[Sidebar] Layer toggle",
      "city:",
      city,
      "group:",
      group,
      "id:",
      id,
      "checked:",
      checked
    );
    if (group === "roadClassifications") {
      setLayerVisibility((prev) => ({
        ...prev,
        roadClassifications: checked ? { [id]: true } : {},
      }));
      return;
    }
    if (checked && group !== "network") {
      lastFilterSourceRef.current = null;
      mapFilterActiveRef.current = false;
      prevTableStateRef.current = null;
      setBaseFilter("");
      setColumnFilters({});
      setZoomFilter("");
      setSelectedRoad("");
      setSelectedRoadId(null);
      setTableRows([]);
      setCurrentPage(1);
    }
    setLayerVisibility((prev) => ({
      ...prev,
      [group]: {
        ...(prev[group] || {}),
        [id]: checked,
      },
    }));
    if (group === "network" && id === "roads") {
      if (checked) {
        setBaseFilter("INCLUDE");
        setShowRoadNetworkPanel(false);
      } else {
        setBaseFilter("");
        setShowRoadNetworkPanel(false);
        setTableRows([]);
        setCurrentPage(1);
      }
    }
  };

  const handleSearchClick = () => {
    const cfg = cityConfig[city.toLowerCase()];
    if (!cfg || !(cfg.roadSearchEnabled || cfg.roadLayer)) {
      alert("Road search is not enabled for this city.");
      return;
    }
    setShowRoadSearch(true);
  };

  const handleLatLngSearch = (coords) => {
    if (!coords) return;
    mapRef.current?.zoomToLatLng?.(coords.lat, coords.lng);
  };

  const handlePlaceSearch = (place) => {
    if (!place) return;
    mapRef.current?.zoomToPlace?.(place);
  };

  // ⭐ LOAD ROAD NAMES FOR SEARCH
  useEffect(() => {
    if (!showRoadSearch) return;

    const cfg = cityConfig[city.toLowerCase()];
    if (!cfg) return;
    const typeName =
      cfg.roadLayer ||
      `Road_Network:${city.charAt(0).toUpperCase() + city.slice(1).toLowerCase()
      }_Road_Network`;
    const wfsUrl = `${GEOSERVER_BASE}/wfs?service=WFS&version=1.1.0&request=GetFeature&typeName=${encodeURIComponent(
      typeName
    )}&propertyName=road_name&outputFormat=application/json`;

    fetch(wfsUrl)
      .then((res) => res.json())
      .then((data) => {
        const names = (data.features || [])
          .map((f) => f.properties?.road_name)
          .filter(Boolean);

        // const unique = Array.from(new Set(names)).sort();
        // setRoadOptions(unique);
      })
      .catch((err) => console.error("Error loading road names:", err));
  }, [showRoadSearch, city]);

  useEffect(() => {
    if (tableContext !== "road") return;
    console.log("Table filter effect triggered. roadFilter:", roadFilter);

    if (!roadFilter || roadFilter.trim() === "") {
      console.log("No filter provided, clearing table");
      tableFetchIdRef.current += 1;
      // ⭐ Only clear if no analysis results are present
      if (Object.keys(analysisResults).length === 0) {
        setTableRows([]);
        setCurrentPage(1); // Reset to first page
      }
      return;
    }

    // Skip table fetch for spatial filters (INTERSECTS)
    // The MapContainer handles spatial query results directly via handleSpatialQueryResults
    if (roadFilter.includes("INTERSECTS")) {
      console.log("Skipping table fetch for spatial filter (handled by MapContainer)");
      return;
    }

    if (!shouldFetchTable) {
      console.log("Skipping table fetch as shouldFetchTable is false");
      // Ensure table is cleared if we are hiding it
      setTableRows([]);
      return;
    }

    console.log("Fetching table data with filter:", roadFilter);

    const fetchId = tableFetchIdRef.current + 1;
    tableFetchIdRef.current = fetchId;
    const controller = new AbortController();

    fetch(
      `/api/road-networks/${city}/details?filter=${encodeURIComponent(
        roadFilter
      )}`,
      { signal: controller.signal }
    )
      .then((res) => res.json())
      .then((data) => {
        if (fetchId !== tableFetchIdRef.current) return;
        console.log("Table data received:", data);
        setTableRows(data);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error("Table load error:", err);
      });
    return () => controller.abort();
  }, [roadFilter, city, shouldFetchTable, analysisResults, tableContext]);

  useEffect(() => {
    if (tableContext !== "drain") return;
    const fetchAll = drainFilter === "INCLUDE";
    if ((!drainFilter || drainFilter.trim() === "") && !fetchAll) {
      tableFetchIdRef.current += 1;
      setTableRows([]);
      setCurrentPage(1);
      return;
    }
    if (!shouldFetchTable) {
      setTableRows([]);
      return;
    }
    const fetchId = tableFetchIdRef.current + 1;
    tableFetchIdRef.current = fetchId;
    const controller = new AbortController();
    const effectiveFilter = fetchAll ? "" : drainFilter;
    fetch(
      `/api/road-networks/${city}/drain/details?filter=${encodeURIComponent(
        effectiveFilter || ""
      )}`,
      { signal: controller.signal }
    )
      .then((res) => res.json())
      .then((data) => {
        if (fetchId !== tableFetchIdRef.current) return;
        setTableRows(data);
      })
      .catch((err) => {
        if (controller.signal.aborted) return;
        console.error("Drain table load error:", err);
      });
    return () => controller.abort();
  }, [drainFilter, city, shouldFetchTable, tableContext]);

  // Pagination calculations
  const indexOfLastRecord = currentPage * recordsPerPage;
  const indexOfFirstRecord = indexOfLastRecord - recordsPerPage;
  const currentRecords = tableRows.slice(indexOfFirstRecord, indexOfLastRecord);
  const totalPages = Math.ceil(tableRows.length / recordsPerPage);
  const activeColumn = tableColumns.find((col) => col.key === activeFilterColumn);

  // Pagination controls
  // const paginate = (pageNumber) => setCurrentPage(pageNumber);
  const goToPreviousPage = () =>
    setCurrentPage((prev) => Math.max(prev - 1, 1));
  const goToNextPage = () =>
    setCurrentPage((prev) => Math.min(prev + 1, totalPages));

  const getRowSelectionId = (row) =>
    row?.gis_id ?? null;

  const handleRowClick = (row) => {
    if (tableContext !== "road") return;
    if (!prevTableStateRef.current) {
      prevTableStateRef.current = capturePrevState();
    }

    const rowId = row?.gis_id ?? null;
    if (isMultiSelectMode) {
      if (!rowId) return;
      setSelectedRoadIds((prev) => {
        const idStr = String(rowId);
        return prev.includes(idStr)
          ? prev.filter((id) => id !== idStr)
          : [...prev, idStr];
      });
      return;
    }

    setSelectedRoadIds([]);
    setSelectedRoadId(row.gis_id);

    setSelectedRoad(row.road_name);

    if (row.gis_id) {
      const filter = `gis_id='${row.gis_id}'`;
      setZoomFilter(filter);
    } else if (row.road_id) {
      const filter = `road_id='${row.road_id}'`;
      setZoomFilter(filter);
    }

    // The selected row is highlighted via CSS.
  };

  const restorePrevTableState = () => {
    const isMapSelection =
      mapFilterActiveRef.current ||
      /gis_id\s*=|INTERSECTS\(/i.test(
        String(baseFilter || "")
      );
    const prev = isMapSelection
      ? prevTableStateRef.current ||
      lastStableStateRef.current
      : prevTableStateRef.current;
    if (prev) {
      setBaseFilter(prev.baseFilter);
      setColumnFilters(prev.columnFilters);
      setRoadFilter(prev.roadFilter);
      setZoomFilter(prev.zoomFilter);
      setTableRows(prev.tableRows);
      setCurrentPage(prev.currentPage);
      setSelectedRoad(prev.selectedRoad);
      setSelectedRoadId(prev.selectedRoadId);
      setSelectedRoadIds(prev.selectedRoadIds || []);
      setIsMultiSelectMode(!!prev.isMultiSelectMode);
      setLayerVisibility(prev.layerVisibility);
      setShouldFetchTable(true);
      mapFilterActiveRef.current = false;
      if (prev.mapView) {
        const map =
          mapRef.current?.instance ||
          mapRef.current?.map ||
          mapRef.current;
        const view = map?.getView ? map.getView() : null;
        if (view) {
          view.setCenter(prev.mapView.center);
          view.setZoom(prev.mapView.zoom);
          view.setRotation(prev.mapView.rotation);
        }
      }
      if (mapRef.current?.clearPopup) {
        mapRef.current.clearPopup();
      }
      prevTableStateRef.current = null;
      lastStableStateRef.current = null;
      return true;
    }
    return false;
  };


  const buildSelectionFilter = useCallback((ids) => {
    if (!ids || ids.length === 0) return "";
    const column = "gis_id";
    const quoted = ids.map((id) => `'${String(id).replace(/'/g, "''")}'`).join(",");
    return `${column} IN (${quoted})`;
  }, []);

  const applyMultiSelection = () => {
    if (!selectedRoadIds.length) return;
    if (!prevTableStateRef.current) {
      prevTableStateRef.current = capturePrevState();
    }
    const filter = buildSelectionFilter(selectedRoadIds);
    lastFilterSourceRef.current = "table";
    setBaseFilter(filter);
    setZoomFilter(filter);
    setSelectedRoadId(null);
    setSelectedRoad("");
    setCurrentPage(1);
    setIsTableMinimized(false);
    setShouldFetchTable(true);
  };

  const clearMultiSelection = () => {
    setSelectedRoadIds([]);
    if (isMultiSelectMode) {
      setSelectedRoadId(null);
      setSelectedRoad("");
    }
  };

  const toggleMultiSelectMode = () => {
    setIsMultiSelectMode((prev) => {
      const next = !prev;
      if (next) {
        if (selectedRoadId !== null && selectedRoadId !== undefined) {
          setSelectedRoadIds([String(selectedRoadId)]);
        }
      } else {
        setSelectedRoadIds([]);
      }
      return next;
    });
  };

  const inferClassificationKey = (filterText) => {
    const lower = String(filterText || "").toLowerCase();
    if (lower.includes("condition")) return "condition";
    if (lower.includes("category")) return "category";
    if (lower.includes("material")) return "material";
    if (lower.includes("ownership")) return "ownership";
    if (lower.includes("cus_class")) return "cus";
    if (lower.includes("zone_no")) return "zone";
    if (lower.includes("ward_no")) return "ward";
    return null;
  };

  const handleRoadFilterChange = (filter, source) => {
    setTableContext("road");
    lastFilterSourceRef.current = source || null;
    if (mapRef.current?.applyRoadFilterImmediate) {
      mapRef.current.applyRoadFilterImmediate(filter);
    }
    const filterText = String(filter || "");
    const isMapFilter =
      source === "map" || /gis_id\s*=|INTERSECTS\(/i.test(filterText);
    if (!isMapFilter) {
      const cfg = cityConfig[city.toLowerCase()] || {};
      const inferred = inferClassificationKey(filterText);
      if (inferred && cfg.roadClassifications?.[inferred]) {
        handleClassificationChange(inferred);
      }
    }
    if (!filter) {
      prevTableStateRef.current = null;
      mapFilterActiveRef.current = false;
      lastFilterSourceRef.current = null;
      setBaseFilter(filter);
      return;
    }
    if (isMapFilter && !prevTableStateRef.current) {
      mapFilterActiveRef.current = true;
      prevTableStateRef.current =
        lastStableStateRef.current || capturePrevState();
    }
    setBaseFilter(filter);
  };

  const handlePopupClosed = () => {
    if (restorePrevTableState()) return;
    handleRoadFilterChange("", "map");
    setZoomFilter("");
    setSelectedRoad("");
    setSelectedRoadId(null);
    setSelectedRoadIds([]);
    setIsMultiSelectMode(false);
    mapFilterActiveRef.current = false;
    setShouldFetchTable(true);
    setIsTableMinimized(false);
  };

  const handleRoadSelectedFromMap = useCallback((road) => {
    if (!road) return;
    if (!prevTableStateRef.current) {
      prevTableStateRef.current = capturePrevState();
    }
    const gisId = road.gis_id ?? null;
    const roadId = road.road_id ?? null;
    if (isMultiSelectMode) {
      const idValue = gisId ?? roadId;
      if (!idValue) return;
      const idStr = String(idValue);
      setSelectedRoadId(null);
      setSelectedRoadIds((prev) => {
        const next = prev.includes(idStr)
          ? prev.filter((id) => id !== idStr)
          : [...prev, idStr];
        const filter = next.length ? buildSelectionFilter(next) : "";
        setSelectedRoad(next.length === 1 && road.road_name ? road.road_name : next.length ? "Multiple roads" : "");
        setShouldFetchTable(true);
        setIsTableMinimized(false);
        setCurrentPage(1);
        handleRoadFilterChange(filter, "map");
        setZoomFilter(filter);
        return next;
      });
      return;
    }
    setIsMultiSelectMode(false);
    setSelectedRoadIds([]);
    const filter = gisId
      ? `gis_id='${gisId}'`
      : roadId
        ? `road_id='${roadId}'`
        : "";
    if (!filter) return;
    setSelectedRoadId(gisId);
    if (road.road_name) {
      setSelectedRoad(road.road_name);
    }
    setShouldFetchTable(true);
    setIsTableMinimized(false);
    setCurrentPage(1);
    handleRoadFilterChange(filter, "map");
    setZoomFilter(filter);
  }, [buildSelectionFilter, capturePrevState, handleRoadFilterChange, isMultiSelectMode]);

  // ⭐ ADDED: Handle zoom to filter for road network selections
  const handleZoomToFilter = useCallback((filter) => {
    setZoomFilter(filter);
  }, []);

  // ⭐ ADDED: Handle classification layer switch from Toolbar
  const handleClassificationChange = useCallback((classificationKey) => {
    console.log("Switching classification to:", classificationKey);
    setLayerVisibility((prev) => {
      // If null, we want NO classification layers (just base road)
      if (!classificationKey) {
        return {
          ...prev,
          roadClassifications: {}
        };
      }

      // Otherwise, enable ONLY the selected one
      return {
        ...prev,
        roadClassifications: {
          [classificationKey]: true
        }
      };
    });
  }, []);

  const handleDrainClassificationChange = useCallback((classificationKey) => {
    setLayerVisibility((prev) => {
      if (!classificationKey || classificationKey === "none") {
        return {
          ...prev,
          drain: { ...(prev.drain || {}), base: false },
          drainClassifications: {}
        };
      }
      if (classificationKey === "base") {
        return {
          ...prev,
          drain: { ...(prev.drain || {}), base: true },
          drainClassifications: {}
        };
      }
      return {
        ...prev,
        drain: { ...(prev.drain || {}), base: false },
        drainClassifications: {
          [classificationKey]: true
        }
      };
    });
  }, []);

  const handleApplyDrainFilter = useCallback((filter) => {
    const normalized = (() => {
      if (!filter) return "";
      const trimmed = String(filter).trim();
      if (trimmed.toUpperCase() === "INCLUDE") return "INCLUDE";
      return trimmed
        .replace(/\bINCLUDE\b\s*AND\s*/gi, "")
        .replace(/\s*AND\s*\bINCLUDE\b/gi, "")
        .trim();
    })();
    setTableContext("drain");
    setColumnFilters({});
    setDrainBaseFilter(normalized);
    setDrainFilter(normalized);
    setShouldFetchTable(true);
    setIsTableMinimized(false);
    setCurrentPage(1);
  }, []);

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

  const handleOverlayToggle = (key) => {
    setOverlayVisibility((prev) => {
      const next = { ...prev, [key]: !prev[key] };
      const map =
        mapRef.current?.instance || mapRef.current?.map || mapRef.current;
      if (!map || typeof map.getLayers !== "function") return next;

      const adminGroup = map
        .getLayers()
        .getArray()
        .find((layer) => layer?.get?.("title") === "Administrative Layers");
      const targetLayer = adminGroup
        ?.getLayers?.()
        ?.getArray?.()
        ?.find((layer) => {
          const title = layer?.get?.("title");
          if (key === "zoneBoundary") return title === "Zone Boundary";
          if (key === "wardBoundary") return title === "Ward Boundary";
          return false;
        });

      if (targetLayer?.setVisible) {
        targetLayer.setVisible(next[key]);
        map.renderSync?.();
      }

      return next;
    });
  };

  useEffect(() => {
    if (!mapRef.current) return;
    const timer = setTimeout(() => {
      handleBaseMapChange(baseMap);
    }, 0);
    return () => clearTimeout(timer);
  }, [city, baseMap]);

  useEffect(() => {
    const map =
      mapRef.current?.instance || mapRef.current?.map || mapRef.current;
    if (!map || typeof map.getLayers !== "function") return;

    const adminGroup = map
      .getLayers()
      .getArray()
      .find((layer) => layer?.get?.("title") === "Administrative Layers");
    const layers = adminGroup?.getLayers?.()?.getArray?.() || [];

    layers.forEach((layer) => {
      const title = layer?.get?.("title");
      if (title === "Zone Boundary") {
        layer.setVisible(overlayVisibility.zoneBoundary !== false);
      } else if (title === "Ward Boundary") {
        layer.setVisible(overlayVisibility.wardBoundary !== false);
      }
    });
    map.renderSync?.();
  }, [overlayVisibility, city]);

  const handleQuery = (queryData) => {
    console.log("Dashboard received query:", queryData);

    if (queryData.type === "attribute") {
      // Check if it's the road layer
      const cfg = cityConfig[city.toLowerCase()];
      if (cfg && queryData.layer === cfg.roadLayer) {
        setTableContext("road");
        setColumnFilters({});
        setBaseFilter(queryData.filter);
        setQueryVersion((prev) => prev + 1);
        setShouldFetchTable(true);
        setIsTableMinimized(false);
        setCurrentPage(1);
        // setZoomFilter(queryData.filter); // Handled by useEffect

        // ⭐ NEW: Switch classification layer based on attribute
        const attr = queryData.attribute;
        let classKey = null;
        if (attr === "category") classKey = "category";
        else if (attr === "condition") classKey = "condition";
        else if (attr === "material") classKey = "material";
        else if (attr === "ownership") classKey = "ownership";
        else if (attr === "cus_class") classKey = "cus";

        if (classKey) {
          handleClassificationChange(classKey);
        }
      } else {
        // For other layers, update generic filters
        setLayerFilters((prev) => ({
          ...prev,
          [queryData.layer]: queryData.filter,
        }));
      }
    } else if (queryData.type === "draw") {
      // Enable draw mode in MapContainer
      setDrawMode({
        layer: queryData.layer,
        type: queryData.shape,
      });
    }
  };

  // ⭐ ADDED: Handle Spatial Query Results from MapContainer
  const handleSpatialQueryResults = (features) => {
    console.log("Spatial query results:", features);
    const cfg = cityConfig[city.toLowerCase()];
    const isRoadLayer = drawMode && drawMode.layer === cfg.roadLayer;

    if (isRoadLayer) {
      setTableContext("road");
      // Normalize property keys to lowercase to avoid case-sensitivity issues (e.g., Length_km vs length_km)
      const rows = features.map(f => {
        const props = f.values_ || f.properties || {};
        const normalized = {};
        Object.keys(props).forEach(key => {
          normalized[key.toLowerCase()] = props[key];
        });
        return normalized;
      });
      setTableRows(rows);
      setIsTableMinimized(false);
    } else {
      alert(`Found ${features.length} features.`);
    }

    setDrawMode(null);
  };

  // ⭐ NEW: Handle Download Actions
  const handleDownloadAction = async (action) => {
    console.log("Download action triggered:", action);

    // Helper to fetch full data (ignoring pagination)
    const fetchFullData = async (includeGeom = false) => {
      try {
        const isDrain = tableContext === "drain";
        const effectiveDrainFilter = drainFilter === "INCLUDE" ? "" : drainFilter;
        const url = isDrain
          ? `/api/road-networks/${city}/drain/details?filter=${encodeURIComponent(
            effectiveDrainFilter || ""
          )}${includeGeom ? "&include_geom=true" : ""}`
          : `/api/road-networks/${city}/details?filter=${encodeURIComponent(
            roadFilter || ""
          )}${includeGeom ? "&include_geom=true" : ""}`;
        const res = await fetch(url);
        if (!res.ok) {
          const errText = await res.text();
          throw new Error(errText || "Failed to fetch data");
        }
        return await res.json();
      } catch (err) {
        console.error("Error fetching full data:", err);
        alert(`Failed to download data: ${err.message}`);
        return null;
      }
    };

    if (action === "print") {
      // Print Map (Screenshot)
      const mapElement = document.getElementById("map-root");
      if (mapElement) {
        try {
          // Force synchronous render to ensure canvas is up-to-date
          const mapInstance = mapRef.current?.instance || mapRef.current?.map || mapRef.current;
          if (mapInstance && typeof mapInstance.renderSync === 'function') {
            mapInstance.renderSync();
          }

          // Wait a moment for any re-renders
          await new Promise(resolve => setTimeout(resolve, 800));

          // 1. Capture Map Canvas
          const canvas = await html2canvas(mapElement, {
            useCORS: true,
            allowTaint: false,
            foreignObjectRendering: false,
            logging: false,
            ignoreElements: (element) => {
              // Ignore controls (zoom, etc)
              return element.classList.contains('ol-control') ||
                (element.className && typeof element.className === 'string' && element.className.includes('ol-control'));
            }
          });

          // 2. Add Legends Overlay to Canvas
          const ctx = canvas.getContext('2d');

          // 3. Add Attribution / Timestamp
          ctx.font = "12px sans-serif";
          ctx.fillStyle = "#555";
          ctx.fillText(`Generated on: ${new Date().toLocaleString()}`, 10, canvas.height - 10);
          ctx.fillText(`City: ${city.toUpperCase()}`, 10, canvas.height - 25);

          const watermark = new Image();
          watermark.src = rsacBanner;
          await new Promise((resolve) => {
            watermark.onload = resolve;
            watermark.onerror = resolve;
          });
          if (watermark.naturalWidth > 0) {
            const maxWidth = canvas.width * 0.38;
            const maxHeight = canvas.height * 0.08;
            const scale = Math.min(maxWidth / watermark.width, maxHeight / watermark.height, 1);
            const w = watermark.width * scale;
            const h = watermark.height * scale;
            const x = (canvas.width - w) / 2;
            const y = canvas.height - h - 12;
            ctx.save();
            ctx.globalAlpha = 0.28;
            ctx.drawImage(watermark, x, y, w, h);
            ctx.restore();
          }

          const openedLayers = [
            ...Object.entries(layerVisibility.amenities || {}).filter(([_, v]) => v).map(([k]) => `amenity_${k}`),
            ...Object.entries(layerVisibility.others || {}).filter(([_, v]) => v).map(([k]) => `other_${k}`),
            ...(overlayVisibility.zoneBoundary ? ['zoneBoundary'] : []),
            ...(overlayVisibility.wardBoundary ? ['wardBoundary'] : []),
          ];
          const layerSuffix = openedLayers.length > 0 ? openedLayers.join('_') : 'none';
          const fileName = `sitemap_${new Date().toISOString().slice(0, 10)}_${layerSuffix}.png`;

          canvas.toBlob((blob) => {
            if (blob) {
              saveAs(blob, fileName);
            } else {
              throw new Error("Canvas to Blob failed");
            }
          });
        } catch (err) {
          console.error("Screenshot error:", err);
          alert(`Failed to take screenshot: ${err.message}`);
        }
      }
    } else if (action === "excel") {
      // Excel Download
      const data = await fetchFullData(false);
      if (!data) return;

      const ws = XLSX.utils.json_to_sheet(data);
      const wb = XLSX.utils.book_new();
      const sheetName = tableContext === "drain" ? "Drain Data" : "Road Data";
      XLSX.utils.book_append_sheet(wb, ws, sheetName);
      const prefix = tableContext === "drain" ? "drain" : "road";
      XLSX.writeFile(wb, `${prefix}_data_${city}_${new Date().toISOString().slice(0, 10)}.xlsx`);

    } else if (action === "pdf") {
      // PDF Download
      const data = await fetchFullData(false);
      if (!data) return;

      const doc = new jsPDF('l', 'pt', 'a4'); // Landscape

      const columns = tableColumns.map(col => ({ header: col.label, dataKey: col.key }));
      const rows = data.map(row => {
        // Format numeric values
        const r = { ...row };
        if (r.length_km) r.length_km = Number(r.length_km).toFixed(2);
        if (r.row_meter) r.row_meter = Number(r.row_meter).toFixed(2);
        if (r.carriage_w) r.carriage_w = Number(r.carriage_w).toFixed(2);
        return r;
      });

      autoTable(doc, {
        columns: columns,
        body: rows,
        styles: { fontSize: 8 },
        margin: { top: 40 },
        didDrawPage: (data) => {
          const title = tableContext === "drain" ? "Drain Report" : "Road Network Report";
          doc.text(`${title} - ${city.toUpperCase()}`, 40, 30);
        }
      });

      const prefix = tableContext === "drain" ? "drain" : "road";
      doc.save(`${prefix}_data_${city}_${new Date().toISOString().slice(0, 10)}.pdf`);

    } else if (action === "kml") {
      // KML Download
      const data = await fetchFullData(true); // Include geometry
      if (!data) return;

      // Helper to convert GeoJSON geom to KML coords
      const geoJsonToKmlCoords = (geom) => {
        if (!geom || !geom.coordinates) return "";

        const coordsToString = (coords) => {
          // coords is [lon, lat]
          return `${coords[0]},${coords[1]},0`;
        };

        if (geom.type === "LineString") {
          return `<LineString><coordinates>${geom.coordinates.map(coordsToString).join(" ")}</coordinates></LineString>`;
        } else if (geom.type === "MultiLineString") {
          return `<MultiGeometry>${geom.coordinates.map(line =>
            `<LineString><coordinates>${line.map(coordsToString).join(" ")}</coordinates></LineString>`
          ).join("")}</MultiGeometry>`;
        }
        return "";
      };

      // Escape XML characters
      const escapeXml = (unsafe) => {
        if (unsafe === null || unsafe === undefined) return "";
        return String(unsafe).replace(/[<>&'"]/g, (c) => {
          switch (c) {
            case '<': return '&lt;';
            case '>': return '&gt;';
            case '&': return '&amp;';
            case '\'': return '&apos;';
            case '"': return '&quot;';
            default: return c;
          }
        });
      };

      const docName = tableContext === "drain" ? "Drain Data" : "Road Data";
      let kml = `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
<name>${docName} - ${city}</name>
`;

      data.forEach(row => {
        if (row.geom) {
          const geomXml = geoJsonToKmlCoords(row.geom);
          let description = "<table border='1'>";
          tableColumns.forEach(col => {
            description += `<tr><td><b>${col.label}</b></td><td>${escapeXml(row[col.key])}</td></tr>`;
          });
          description += "</table>";

          kml += `
<Placemark>
<name>${escapeXml(tableContext === "drain" ? (row.type || row.zone_name || "Drain") : (row.road_name || row.road_id))}</name>
<description><![CDATA[${description}]]></description>
${geomXml}
</Placemark>`;
        }
      });

      kml += `
</Document>
</kml>`;

      const blob = new Blob([kml], { type: "application/vnd.google-earth.kml+xml;charset=utf-8" });
      const prefix = tableContext === "drain" ? "drain" : "road";
      saveAs(blob, `${prefix}_data_${city}_${new Date().toISOString().slice(0, 10)}.kml`);
    }
  };

  return (
    <div
      className="dashboard-page"
      style={{ display: "flex", flexDirection: "column", minHeight: "100vh" }}
    >
      <Header
        city={city}
        onMenuClick={toggleSidebar}
        onSearchClick={handleSearchClick}
        onDownloadAction={handleDownloadAction}
      />

      {isSidebarOpen && (
        <Sidebar
          isOpen={isSidebarOpen}
          onClose={() => {
            setIsSidebarOpen(false);
          }}
          city={city}
          onLayerToggle={handleLayerToggle}
          layerVisibility={layerVisibility}
          tableVisible={tableRows.length > 0 && !isTableMinimized}
          tableMinimized={isTableMinimized}
          tableHasRows={tableRows.length > 0}
        />
      )}

      <div
        style={{
          flex: 1,
          position: "relative",
          display: "flex",
          flexDirection: "column",
        }}
      >
        {/* <div style={{ flex: 1, position: "relative" }}> */}
        {/* ⭐ MAP WITH FILTER + ZOOM */}
        <MapContainer
          ref={mapRef}
          city={city}
          baseMap={baseMap} // ⭐ Passed for adaptive colors
          layerVisibility={layerVisibility}
          streetViewVisible={streetViewVisible}
          selectedRoadName={selectedRoad}
          roadFilter={roadFilter}
          drainFilter={drainFilter}
          zoomFilter={zoomFilter} // ⭐ Passed for auto-zoom
          selectedRoadId={selectedRoadId} // Add this
          tableFilterActive={Object.keys(columnFilters || {}).length > 0}
          isSidebarOpen={isSidebarOpen}
          tableHasRows={tableRows.length > 0}
          tableMinimized={isTableMinimized}
          onRoadFilterChange={handleRoadFilterChange}
          onDrainFilterChange={handleApplyDrainFilter}
          layerFilters={layerFilters} // ⭐ NEW
          drawMode={drawMode} // ⭐ NEW
          onSpatialQueryResults={handleSpatialQueryResults} // ⭐ NEW
          onAnalysisDataLoaded={handleAnalysisDataLoaded} // ⭐ NEW
          onRoadSelected={handleRoadSelectedFromMap}
          onPopupClosed={handlePopupClosed}
          showChainage={showChainage}//chainage
        />

        {/* ⭐ TOOLBAR — updated */}
        <MapToolbar
          city={city}
          showRoadNetworkPanel={showRoadNetworkPanel} // ⭐ Pass state
          onToggleRoadNetworkPanel={setShowRoadNetworkPanel} // ⭐ Pass setter
          showDrainPanel={showDrainPanel}
          onToggleDrainPanel={setShowDrainPanel}
          baseMap={baseMap}
          overlayVisibility={overlayVisibility}
          roadNetworkVisible={!!layerVisibility?.network?.roads}
          onBaseMapChange={handleBaseMapChange}
          onOverlayToggle={handleOverlayToggle}
          onRoadNetworkToggle={(checked) => handleLayerToggle("network", "roads", checked)}
          streetViewVisible={streetViewVisible}
          onStreetViewToggle={setStreetViewVisible}
          onRoadSelected={(road) => {
            console.log("Road selected:", road);
            setSelectedRoad(road);
          }}
          onApplyRoadFilter={(filter) => {
            console.log("APPLY FILTER:", filter);
            setTableContext("road");
            setColumnFilters({});
            lastFilterSourceRef.current = "toolbar";
            if (mapRef.current?.applyRoadFilterImmediate) {
              mapRef.current.applyRoadFilterImmediate(filter);
            }
            const cfg = cityConfig[city.toLowerCase()] || {};
            const inferred = inferClassificationKey(filter);
            if (inferred && cfg.roadClassifications?.[inferred]) {
              handleClassificationChange(inferred);
            }
            setShouldFetchTable(true);
            setBaseFilter(filter);
            setIsTableMinimized(false);
            setCurrentPage(1);
          }}
          onZoomToFilter={handleZoomToFilter} // ⭐ ADDED: Pass zoom handler
          onClassificationChange={handleClassificationChange} // ⭐ ADDED: Pass classification handler
          onDrainClassificationChange={handleDrainClassificationChange}
          onApplyDrainFilter={handleApplyDrainFilter}
          onClear={() => {
            console.log("Clearing road selection");
            setSelectedRoad("");
            setBaseFilter("");
            setStreetViewVisible(false);
            // setZoomFilter(""); // ⭐ Handled by useEffect
            setColumnFilters({}); // ⭐ Clear column filters
            setTableRows([]); // ⭐ Clear table
            setShowRoadSearch(false);
            setShowRoadNetworkPanel(false); // ⭐ Ensure Road Network panel and its legend are closed
            setLayerFilters({}); // ⭐ Clear generic filters

            // ⭐ NEW: Clear classifications and hide base layer to prevent "full layer" load
            setLayerVisibility(prev => ({
              ...prev,
              roadClassifications: {},
              network: {
                ...prev.network,
                roads: false
              }
            }));
            setDrainBaseFilter("");
            setDrainFilter("");
            setTableContext("road");
            setLayerVisibility(prev => ({
              ...prev,
              drain: { ...(prev.drain || {}), base: false },
              drainClassifications: {}
            }));
          }}
          onSearch={handleSearchClick}
          onCloseSearch={() => setShowRoadSearch(false)}
          onLatLngSearch={handleLatLngSearch}
          onPlaceSearch={handlePlaceSearch}
          onRoadNetwork={() => alert("Road Network clicked")}
          onDataAnalysis={() => setShowChartPanel((prev) => !prev)}
          onDssRoad={() => navigate(`/dss?city=${encodeURIComponent(city)}`)}
          onQuery={handleQuery}
          onSummary={() => setShowSummary(true)}
        />
        {showChartPanel && (
          <ChartPanel
            city={city}
            isOpen={showChartPanel}
            onClose={() => setShowChartPanel(false)}
            panelSide="left"
            onFilterChange={(filter) => {
              setTableContext("road");
              setColumnFilters({});
              setShouldFetchTable(true);
              setBaseFilter(filter);
              setIsTableMinimized(false);
              setCurrentPage(1);
            }}
            onClassificationChange={handleClassificationChange}
            roadWmsSource={mapRef.current?.getRoadWmsSource?.()}
          />
        )}
      </div>

      {/* ⭐ NEW BOTTOM TABLE */}
      {tableRows.length > 0 && (
        <div
          className={`bottom-table ${isTableMinimized ? "minimized" : ""}`}
        >
          {/* ADD PAGINATION CONTROLS HERE */}
          {/* Simplified Pagination Controls */}
          <div
            className="pagination-controls"
            style={{
              order: 0,
              borderTop: isTableMinimized ? "none" : "1px solid rgba(0,0,0,0.1)",
              borderBottom: "1px solid rgba(0,0,0,0.1)",
            }}
          >
            <div className="pagination-info">
              Showing {indexOfFirstRecord + 1} to{" "}
              {Math.min(indexOfLastRecord, tableRows.length)} of{" "}
              {tableRows.length} entries
            </div>
            <div className="pagination-buttons">
              <button
                onClick={goToPreviousPage}
                disabled={currentPage === 1}
                className="pagination-btn"
              >
                Previous
              </button>

              <span className="page-numbers">
                Page {currentPage} of {totalPages}
              </span>

              <button
                onClick={goToNextPage}
                disabled={currentPage === totalPages}
                className="pagination-btn"
              >
                Next
              </button>
            </div>
            {/* Close Button */}
            <div className="table-controls">
              <button
                className="table-back-btn"
                disabled={!prevTableStateRef.current && !lastStableStateRef.current}
                onClick={() => {
                  restorePrevTableState();
                }}
              >
                Back
              </button>
              <button
                className="table-multi-btn"
                onClick={toggleMultiSelectMode}
              >
                {isMultiSelectMode ? "Single" : "Multi"}
              </button>
              <button
                className="table-apply-btn"
                disabled={!selectedRoadIds.length}
                onClick={applyMultiSelection}
              >
                Apply
              </button>
              <button
                className="table-clear-btn"
                disabled={!selectedRoadIds.length}
                onClick={clearMultiSelection}
              >
                Clear
              </button>
              <button
                className="table-maximize-btn"
                // Add this debugging line to your maximize button onClick
                onClick={() => {
                  console.log(
                    "Current isTableMinimized:",
                    isTableMinimized
                  );
                  setIsTableMinimized(!isTableMinimized);
                }}
              >
                {isTableMinimized ? "▲" : "▼"}
              </button>
              <button
                className="table-close-btn"
                onClick={() => {
                  if (restorePrevTableState()) return;
                  setTableRows([]);
                  setCurrentPage(1);
                  setBaseFilter("");
                  setColumnFilters({});
                  setShouldFetchTable(true);
                  setZoomFilter("");
                  setSelectedRoad("");
                  setSelectedRoadId(null);
                  setSelectedRoadIds([]);
                  setIsMultiSelectMode(false);
                  mapFilterActiveRef.current = false;
                  lastStableStateRef.current = null;
                  if (mapRef.current?.clearPopup) {
                    mapRef.current.clearPopup();
                  }
                  setLayerVisibility((prevState) => ({
                    ...prevState,
                    roadClassifications: {},
                  }));
                }}
              >
                ×
              </button>
            </div>
          </div>

          <div className="table-wrapper" style={{
            order: 1,
            maxHeight: isTableMinimized ? "35px" : "none",
            overflow: isTableMinimized ? "hidden" : "auto"
          }}>
            <table>
              <thead>
                <tr>
                  {isMultiSelectMode && (
                    <th>Select</th>
                  )}
                  {tableColumns.map((col) => (
                    <th key={col.key}>
                      <div
                        className={`column-header ${col.filterable ? 'filterable' : ''}`}
                        onClick={(e) => {
                          if (!col.filterable) return;
                          e.stopPropagation();
                          if (activeFilterColumn === col.key) {
                            setActiveFilterColumn(null);
                            setFilterPosition(null);
                          } else {
                            const rect = e.currentTarget.getBoundingClientRect();
                            const viewportHeight = window.innerHeight;
                            const spaceBelow = viewportHeight - rect.bottom;
                            const spaceAbove = rect.top;
                            const dropdownHeight = 300; // Approximate max height

                            let pos = { left: rect.left };

                            // Decide whether to place below or above
                            if (spaceBelow < dropdownHeight && spaceAbove > spaceBelow) {
                              // Position above
                              pos.bottom = viewportHeight - rect.top;
                              pos.maxHeight = Math.min(dropdownHeight, spaceAbove - 20); // 20px buffer
                            } else {
                              // Position below
                              pos.top = rect.bottom;
                              pos.maxHeight = Math.min(dropdownHeight, spaceBelow - 20);
                            }

                            setFilterPosition(pos);
                            setActiveFilterColumn(col.key);
                          }
                        }}
                      >
                        {col.label}
                        {col.filterable && (
                          <span className={`filter-icon ${columnFilters[col.key] ? 'active' : ''}`}>
                            ▼
                          </span>
                        )}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {currentRecords.map((row, i) => (
                  <tr
                    key={indexOfFirstRecord + i}
                    onClick={() => handleRowClick(row)}
                    className={
                      tableContext === "road" && (isMultiSelectMode
                        ? selectedRoadIds.includes(String(getRowSelectionId(row)))
                        : selectedRoadId === row.gis_id)
                        ? "selected-row"
                        : ""
                    }
                    style={{ cursor: tableContext === "road" ? "pointer" : "default" }}
                  >
                    {isMultiSelectMode && (
                      <td>
                        <input
                          type="checkbox"
                          checked={selectedRoadIds.includes(String(getRowSelectionId(row)))}
                          onClick={(e) => e.stopPropagation()}
                          onChange={() => handleRowClick(row)}
                        />
                      </td>
                    )}
                    {tableColumns.map((col) => (
                      <td key={col.key}>
                        {["row_meter", "carriage_w", "length_km"].includes(col.key) &&
                          row[col.key] !== null &&
                          row[col.key] !== undefined
                          ? Number(row[col.key]).toFixed(2)
                          : row[col.key]}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

<button
  className="chainage-btn"
  onClick={() => navigate(`/chainage?city=${city?.toLowerCase()}&mode=CHAINAGE`)}
  title="Chainage"
>
  :link:
</button>  //chainage


      {/* ⭐ FILTER DROPDOWN PORTAL (Fixed Position) */}
      {activeFilterColumn && filterPosition && activeColumn && (
        <FilterDropdown
          column={activeColumn}
          // data={tableRows} // Removed
          currentFilters={columnFilters[activeFilterColumn]}
          onApply={(vals) => handleColumnFilterChange(activeFilterColumn, vals)}
          onClose={() => {
            setActiveFilterColumn(null);
            setFilterPosition(null);
          }}
          position={filterPosition}
          city={city}
          baseFilter={tableContext === "drain" ? drainBaseFilter : baseFilter}
          columnFilters={columnFilters}
          tableContext={tableContext}
        />
      )}
      {showSummary && (
        <SummaryTable
          city={city}
          onClose={() => {
            setShowSummary(false);
            setBaseFilter("");
            // setZoomFilter("");
            setLayerVisibility({
              amenities: {},
              others: {},
              roadClassifications: {},
              network: {},
              analysis: {},
              drain: {},
              drainClassifications: {}
            });
          }}
          onApplyFilter={async (filter, fetchTable = true) => {
            if (!filter || String(filter).trim() === "") {
              lastFilterSourceRef.current = null;
              setBaseFilter("");
              // setZoomFilter("");
              setTableRows([]);
              setCurrentPage(1);
              setSelectedRoad("");
              setSelectedRoadId(null);
              setShouldFetchTable(true); // Reset to default
              return;
            }

            lastFilterSourceRef.current = "summary";
            setTableContext("road");
            setColumnFilters({});
            setShouldFetchTable(fetchTable);
            setBaseFilter(filter);
            // setZoomFilter(filter);

            // Note: useEffect handles the actual data fetching based on roadFilter and shouldFetchTable
            if (fetchTable) {
              setIsTableMinimized(false);
              setCurrentPage(1);
            }
          }}
          onClassificationChange={handleClassificationChange}
        />
      )}
      <Footer />
    </div>
  );
};

export default DashboardPage;
