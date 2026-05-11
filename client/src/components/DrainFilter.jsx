import React, { useEffect, useMemo, useState } from "react";
import { cityConfig } from "../assets/configs/cityConfig";

const DrainFilter = ({
  city,
  zones = [],
  showDrainPanel,
  onToggleDrainPanel,
  onDrainClassificationChange,
  onApplyDrainFilter,
}) => {
  const [selectedDrainZone, setSelectedDrainZone] = useState(null);
  const [selectedDrainWard, setSelectedDrainWard] = useState(null);
  const [isAllDrainSelected, setIsAllDrainSelected] = useState(false);
  const [drainNestedList, setDrainNestedList] = useState([]);
  const [drainNestedTitle, setDrainNestedTitle] = useState("");
  const [drainZones, setDrainZones] = useState([]);
  const [isDrainZonesLoading, setIsDrainZonesLoading] = useState(false);
  const [drainOptions, setDrainOptions] = useState({
    type: [],
    condition: [],
    material: [],
    status: [],
  });
  const [isDrainOptionsLoading, setIsDrainOptionsLoading] = useState(false);

  const cityKey = String(city || "").toLowerCase().trim();
  const cityData = useMemo(() => cityConfig[cityKey] || {}, [cityKey]);
  const hasDrainLayers = useMemo(
    () => !!(cityData.drainLayer || (cityData.drainClassifications && Object.keys(cityData.drainClassifications).length)),
    [cityData]
  );
  const defaultDrainTypes = useMemo(() => {
    const cfg = cityData.drainOptions || {};
    return cfg.type && cfg.type.length ? cfg.type : ["Primary Drain", "Secondary Drain", "Tertiary Drain"];
  }, [cityData]);
  const mergedDrainZones = useMemo(() => {
    const map = new Map();
    const list = [];
    const normalize = (zone) => {
      if (!zone) return null;
      const zoneNo = zone.zone_no ?? zone.zone ?? zone.zoneno;
      const zoneNameRaw = zone.zone_name ?? "";
      const zoneName = String(zoneNameRaw).trim();
      if (!zoneName || /^\d+$/.test(zoneName)) {
        return null;
      }
      return { ...zone, zone_no: zoneNo, name: zoneName };
    };
    const addZone = (zone) => {
      const normalized = normalize(zone);
      if (!normalized) return;
      const key = String(
        normalized.zone_name ?? normalized.name ?? normalized.zone_no ?? normalized.zone ?? ""
      ).trim();
      if (!key) return;
      if (map.has(key)) {
        const existing = map.get(key);
        if (!existing.name && normalized.name) {
          existing.name = normalized.name;
        }
        return;
      }
      map.set(key, normalized);
      list.push(normalized);
    };
    (zones || []).forEach(addZone);
    (drainZones || []).forEach(addZone);
    return list;
  }, [zones, drainZones]);
  const drainZonesAvailable = mergedDrainZones.length > 0;
  const cityLabel = city
    ? `${city.charAt(0).toUpperCase()}${city.slice(1)}`
    : "City";

  useEffect(() => {
    const fetchDrainZones = async () => {
      if (!city) {
        return;
      }
      const cityLower = city.toLowerCase().trim();
      setIsDrainZonesLoading(true);
      try {
        const endpoint = `/api/road-networks/${cityLower}/drain/zones`;
        const response = await fetch(endpoint, {
          method: "GET",
          headers: {
            "Content-Type": "application/json",
            Accept: "application/json",
          },
        });
        if (!response.ok) {
          setDrainZones([]);
          return;
        }
        const data = await response.json();
        const validZones = (Array.isArray(data) ? data : []).filter((z) => {
          const zoneName = String(z?.zone_name ?? "").trim();
          const v = zoneName.toLowerCase();
          if (!zoneName || /^\d+$/.test(zoneName)) return false;
          return v && v !== "na" && v !== "n/a" && v !== "null" && v !== "0" && v !== "0.0";
        });
        setDrainZones(validZones);
        setSelectedDrainZone(null);
        setSelectedDrainWard(null);
        setDrainNestedList([]);
        setDrainNestedTitle("");
      } catch (err) {
        setDrainZones([]);
      } finally {
        setIsDrainZonesLoading(false);
      }
    };
    fetchDrainZones();
  }, [city]);

  useEffect(() => {
    const fetchDrainOptions = async () => {
      if (!city) {
        return;
      }
      const cityLower = city.toLowerCase().trim();
      setIsDrainOptionsLoading(true);
      try {
        const fetchDistinct = async (key) => {
          const endpoint = `/api/road-networks/${cityLower}/drain/distinct/${key}`;
          const response = await fetch(endpoint, {
            method: "GET",
            headers: {
              "Content-Type": "application/json",
              Accept: "application/json",
            },
          });
          if (!response.ok) return [];
          const data = await response.json();
          return Array.isArray(data) ? data : [];
        };
        const [typeValues, conditionValues, materialValues, statusValues] = await Promise.all([
          fetchDistinct("type"),
          fetchDistinct("condition"),
          fetchDistinct("material"),
          fetchDistinct("status"),
        ]);
        setDrainOptions({
          type: typeValues.length ? typeValues : defaultDrainTypes,
          condition: conditionValues,
          material: materialValues,
          status: statusValues,
        });
      } catch (err) {
        setDrainOptions({
          type: defaultDrainTypes,
          condition: [],
          material: [],
          status: [],
        });
      } finally {
        setIsDrainOptionsLoading(false);
      }
    };
    fetchDrainOptions();
  }, [city, defaultDrainTypes]);

  useEffect(() => {
    if (showDrainPanel) {
      setSelectedDrainZone(null);
      setSelectedDrainWard(null);
      setIsAllDrainSelected(true);
      setDrainNestedList([]);
      setDrainNestedTitle("");
      onDrainClassificationChange?.("base");
      onApplyDrainFilter?.("INCLUDE");
      return;
    }
    setSelectedDrainZone(null);
    setSelectedDrainWard(null);
    setIsAllDrainSelected(false);
    setDrainNestedList([]);
    setDrainNestedTitle("");
    onApplyDrainFilter?.("");
    onDrainClassificationChange?.("none");
  }, [showDrainPanel, onApplyDrainFilter, onDrainClassificationChange]);

  const sortDrainList = (title, list) => {
    if (!Array.isArray(list)) return [];
    const normalize = (v) => String(v ?? "").toLowerCase();
    if (title === "Drain Wards") {
      return [...list].sort((a, b) => {
        const aVal =
          typeof a === "object" && a !== null ? a.ward_no ?? a.name : a;
        const bVal =
          typeof b === "object" && b !== null ? b.ward_no ?? b.name : b;
        const aNum = Number(String(aVal).replace(/[^0-9]/g, ""));
        const bNum = Number(String(bVal).replace(/[^0-9]/g, ""));
        if (!Number.isNaN(aNum) && !Number.isNaN(bNum)) {
          return aNum - bNum;
        }
        return normalize(aVal).localeCompare(normalize(bVal));
      });
    }
    return [...list].sort((a, b) => {
      const aLabel =
        typeof a === "object" && a !== null
          ? a.label ?? a.name ?? a.ward_name ?? a.ward_no
          : a;
      const bLabel =
        typeof b === "object" && b !== null
          ? b.label ?? b.name ?? b.ward_name ?? b.ward_no
          : b;
      return normalize(aLabel).localeCompare(normalize(bLabel));
    });
  };

  const escapeCqlValue = (value) => String(value ?? "").replace(/'/g, "''");
  const formatCqlValue = (value, numeric = false) => {
    const raw = String(value ?? "").trim();
    if (numeric && /^\d+(\.\d+)?$/.test(raw)) {
      return raw;
    }
    return `'${escapeCqlValue(raw)}'`;
  };
  const activateDrainClassification = (key) => {
    if (!key) {
      onDrainClassificationChange?.("base");
      return;
    }
    const classifications = cityData?.drainClassifications || {};
    if (Object.prototype.hasOwnProperty.call(classifications, key)) {
      onDrainClassificationChange?.(key);
      return;
    }
    onDrainClassificationChange?.("base");
  };

  const buildDrainFilter = ({ field, value, wardValue } = {}) => {
    const parts = [];
    if (drainZonesAvailable && selectedDrainZone) {
      const zoneNameRaw = selectedDrainZone.zone_name ?? selectedDrainZone.name;
      const zoneNoRaw =
        selectedDrainZone.zone_no ?? selectedDrainZone.zone ?? selectedDrainZone.zoneno;
      const zoneNameSafe = zoneNameRaw ? escapeCqlValue(zoneNameRaw) : "";
      const zoneNoSafe =
        zoneNoRaw !== undefined && zoneNoRaw !== null ? String(zoneNoRaw).trim() : "";
      if (zoneNameSafe && zoneNoSafe) {
        parts.push(
          `(zone_name='${zoneNameSafe}' OR zone_no=${formatCqlValue(zoneNoSafe, true)})`
        );
      } else if (zoneNameSafe) {
        parts.push(`zone_name='${zoneNameSafe}'`);
      } else if (zoneNoSafe) {
        parts.push(`zone_no=${formatCqlValue(zoneNoSafe, true)}`);
      }
    }
    const effectiveWard = wardValue ?? selectedDrainWard;
    if (effectiveWard) {
      parts.push(`ward_no=${formatCqlValue(effectiveWard, true)}`);
    }
    if (field && value !== undefined && value !== null && String(value) !== "") {
      parts.push(`${field}=${formatCqlValue(value)}`);
    }
    return parts.join(" AND ");
  };
  const getBaseDrainFilter = () => {
    const filter = buildDrainFilter();
    if (filter) return filter;
    if (isAllDrainSelected) return "INCLUDE";
    return "";
  };

  const closeDrainPanel = () => {
    onToggleDrainPanel?.(false);
  };

  const loadDrainWards = async () => {
    onDrainClassificationChange?.("base");
    onApplyDrainFilter?.(getBaseDrainFilter());
    try {
      const cityLower = city.toLowerCase();
      const zoneNameRaw = selectedDrainZone?.zone_name ?? selectedDrainZone?.name;
      const zoneNoRaw =
        selectedDrainZone?.zone_no ?? selectedDrainZone?.zone ?? selectedDrainZone?.zoneno;
      const params = new URLSearchParams();
      if (zoneNameRaw) params.set("zone_name", zoneNameRaw);
      if (zoneNoRaw !== undefined && zoneNoRaw !== null && String(zoneNoRaw).trim() !== "") {
        params.set("zone_no", String(zoneNoRaw));
      }
      const query = params.toString();
      const url = query
        ? `/api/road-networks/${cityLower}/drain/wards?${query}`
        : `/api/road-networks/${cityLower}/drain/wards`;
      setDrainNestedTitle("Drain Wards");
      const res = await fetch(url);
      const data = await res.json();
      const list = Array.isArray(data) ? data : [];
      setDrainNestedList(sortDrainList("Drain Wards", list));
    } catch (err) {
      setDrainNestedList([]);
    }
  };

  const applyDrainFilter = (item) => {
    if (!drainNestedTitle) return;
    const map = {
      "Drain Wards": "ward_no",
      "Drain Type": "type",
      "Drain Conditions": "condition",
      "Drain Material": "material",
      "Drain Status": "status",
    };
    const field = map[drainNestedTitle];
    if (!field) return;
    const raw =
      field === "ward_no"
        ? (typeof item === "object" && item !== null ? item.ward_no ?? item.name : item)
        : (typeof item === "string" ? item : String(item?.label ?? item ?? ""));
    if (raw === undefined || raw === null || String(raw).trim() === "") return;
    if (field === "ward_no") {
      const wardValue = String(raw);
      setSelectedDrainWard(wardValue);
      onDrainClassificationChange?.("base");
      const filter = buildDrainFilter({ wardValue });
      onApplyDrainFilter?.(filter);
      return;
    }
    activateDrainClassification(field);
    const filter = buildDrainFilter({ field, value: raw });
    onApplyDrainFilter?.(filter);
  };

  const handleDrainZoneClick = (zone) => {
    setSelectedDrainZone(zone);
    setSelectedDrainWard(null);
    setIsAllDrainSelected(false);
    setDrainNestedList([]);
    setDrainNestedTitle("");
    onDrainClassificationChange?.("base");
    if (!drainZonesAvailable || !zone) {
      onApplyDrainFilter?.("");
      return;
    }
    const filter = buildDrainFilter();
    onApplyDrainFilter?.(filter || "");
  };

  const handleDrainRootClick = () => {
    setSelectedDrainZone(null);
    setSelectedDrainWard(null);
    setIsAllDrainSelected(true);
    setDrainNestedList([]);
    setDrainNestedTitle("");
    onDrainClassificationChange?.("base");
    onApplyDrainFilter?.("INCLUDE");
  };

  const handleDrainCategoryClick = (key) => {
    const titleMap = {
      type: "Drain Type",
      condition: "Drain Conditions",
      material: "Drain Material",
      status: "Drain Status",
    };
    const title = titleMap[key] || "Drain";
    setDrainNestedTitle(title);
    setDrainNestedList(drainOptions[key] || []);
    activateDrainClassification(key);
    onApplyDrainFilter?.(getBaseDrainFilter());
  };

  if (!showDrainPanel) {
    return null;
  }

  return (
    <div className="modern-panel drain-panel">
      <div className="panel-header">
        <span>Drain</span>
        <button className="close-btn" onClick={closeDrainPanel}>
          ×
        </button>
      </div>

      {!hasDrainLayers ? (
        <div className="text">No drain layers available</div>
      ) : (
        <>
          <ul className="menu-list">
            <li className="menu-item" onClick={handleDrainRootClick}>
              {cityLabel} All Drain »
            </li>

            {drainZonesAvailable &&
              (isDrainZonesLoading && mergedDrainZones.length === 0 ? (
                <li className="menu-item">Loading zones...</li>
              ) : (
                mergedDrainZones.map((zone, index) => (
                  <li
                    key={index}
                    className="menu-item"
                    onClick={() => handleDrainZoneClick(zone)}
                  >
                    {zone.name} »
                  </li>
                ))
              ))}
          </ul>

          {(drainZonesAvailable ? (!!selectedDrainZone || isAllDrainSelected) : true) && (
            <div className="submenu-column">
              <div className="modern-submenu">
                <div className="submenu-header">
                  {drainZonesAvailable
                    ? (selectedDrainZone?.name || (isAllDrainSelected ? "All Drain" : "Drain Network"))
                    : "Drain Network"}
                </div>

                <ul className="submenu-list">
                  <li onClick={loadDrainWards}>Drain Wards »</li>
                  <li onClick={() => handleDrainCategoryClick("type")}>Drain Type »</li>
                  <li onClick={() => handleDrainCategoryClick("condition")}>Drain Conditions »</li>
                  <li onClick={() => handleDrainCategoryClick("material")}>Drain Material »</li>
                  <li onClick={() => handleDrainCategoryClick("status")}>Drain Status »</li>
                </ul>
              </div>

              {drainNestedList.length > 0 && (
                <div className="modern-submenu nested-list">
                  <div className="submenu-header">{drainNestedTitle}</div>
                  <ul className="submenu-list">
                    {drainNestedList.map((item, i) => (
                      <li key={i} onClick={() => applyDrainFilter(item)}>
                        {typeof item === "object" && item !== null
                          ? (item.name || item.ward_name || item.ward_no || item.label || item)
                          : item}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
              {isDrainOptionsLoading && drainNestedTitle && drainNestedList.length === 0 && (
                <div className="modern-submenu nested-list">
                  <div className="submenu-header">{drainNestedTitle}</div>
                  <ul className="submenu-list">
                    <li>Loading...</li>
                  </ul>
                </div>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
};

export default DrainFilter;
