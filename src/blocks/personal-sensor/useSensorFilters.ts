import { useState } from "react";
import type { SensorPlotGroup } from "./sensorPlot";
import type { SensorMetric } from "./types";

// Each block owns its selection. A series keeps its visibility when moving
// between groups, dates or towns, and new channels start visible.
export function useSensorFilters(initialGroup: SensorPlotGroup = "particulate") {
  const [group, setGroup] = useState<SensorPlotGroup>(initialGroup);
  const [hidden, setHidden] = useState<SensorMetric[]>([]);
  function toggleMetric(key: SensorMetric) {
    setHidden((keys) => keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key]);
  }
  function showMetric(key: SensorMetric) {
    setHidden((keys) => keys.filter((item) => item !== key));
  }
  return { group, setGroup, hidden, toggleMetric, showMetric };
}
