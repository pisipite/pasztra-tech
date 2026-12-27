import { connectedSampleGap, observationSegments } from "../../observationQuality";
import type { SensorChart } from "./sensorData";
import type { SensorMetric } from "./types";

export type SensorPlotGroup = "particulate" | "temperature" | "humidity" | "absoluteHumidity" | "pressure";
export type PlotWindow = { start: number; end: number };

export function sensorPlotSeries(key: SensorMetric, color: string, { data, gapMs, resolution }: SensorChart) {
  const indoor = key === "indoorTemperature" || key === "goveeTemperature" || key === "goveeHumidity" || key === "goveeAbsoluteHumidity";
  const bridgeGaps = indoor || key === "temperature" || key === "humidity" || key === "pressure" || key === "absoluteHumidity";
  // Outdoor measurements use 10-minute slots: one missed slot already needs a dashed link.
  const maxGap = resolution !== "sample" ? gapMs : key === "batteryTemperature" ? connectedSampleGap(data, 5 * 60_000, 15 * 60_000)
    : indoor ? 30 * 60_000 : gapMs;
  return { key, color, data, segments: observationSegments(data, (point) => point[key], maxGap), bridgeGaps };
}

const maxZoom = 32;
const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function timeAt(window: PlotWindow, ratio: number) {
  return window.start + (window.end - window.start) * ratio;
}

function frameWindow(bounds: PlotWindow, left: number, span: number): PlotWindow {
  const start = clamp(Math.round(left), bounds.start, bounds.end - span);
  return { start, end: start + span };
}

/** Hold an observed time under the same point, or under a moving pinch centre. */
export function zoomSensorPlot(bounds: PlotWindow, current: PlotWindow, factor: number, from = .5, to = from) {
  const fullSpan = bounds.end - bounds.start;
  const span = clamp(Math.round((current.end - current.start) / factor), Math.ceil(fullSpan / maxZoom), fullSpan);
  return frameWindow(bounds, timeAt(current, from) - span * to, span);
}

export function panSensorPlot(bounds: PlotWindow, current: PlotWindow, distance: number) {
  return frameWindow(bounds, current.start + distance, current.end - current.start);
}

export type PlotPointer = { id: number; x: number; y: number; ratio: number };
type SensorPlotGesture = {
  pointers: PlotPointer[];
  initialPointers: PlotPointer[];
  initialWindow: PlotWindow;
  window: PlotWindow;
  moved: boolean;
};
const gestureDistance = (a: PlotPointer, b: PlotPointer) => Math.hypot(a.x - b.x, a.y - b.y);
const tapSlop = 8;

function gestureAt(pointers: PlotPointer[], window: PlotWindow, moved: boolean): SensorPlotGesture {
  return { pointers, initialPointers: pointers, initialWindow: window, window, moved };
}

export function startSensorGesture(gesture: SensorPlotGesture | null, window: PlotWindow, pointer: PlotPointer) {
  if (gesture && (gesture.pointers.length === 2 || gesture.pointers.some(({ id }) => id === pointer.id))) return gesture;
  return gestureAt([...(gesture?.pointers ?? []), pointer], window, Boolean(gesture));
}

export function moveSensorGesture(gesture: SensorPlotGesture | null, bounds: PlotWindow, pointer: PlotPointer) {
  if (!gesture?.pointers.some(({ id }) => id === pointer.id)) return gesture;
  const pointers = gesture.pointers.map((contact) => contact.id === pointer.id ? pointer : contact);
  const [first, second] = gesture.initialPointers;
  // Keep the original time under the moving midpoint, including during pinch/pan combinations.
  if (second) {
    const [a, b] = pointers;
    const factor = Math.max(.25, gestureDistance(a, b) / Math.max(tapSlop, gestureDistance(first, second)));
    const window = zoomSensorPlot(bounds, gesture.initialWindow, factor, (first.ratio + second.ratio) / 2, (a.ratio + b.ratio) / 2);
    return { ...gesture, pointers, window };
  }
  if (!gesture.moved && gestureDistance(first, pointer) >= tapSlop && Math.abs(first.y - pointer.y) >= Math.abs(first.x - pointer.x)) {
    return { ...gesture, pointers, moved: true };
  }
  if (Math.abs(first.x - pointer.x) < tapSlop) return { ...gesture, pointers };
  const window = zoomSensorPlot(bounds, gesture.initialWindow, 1, first.ratio, pointer.ratio);
  return { ...gesture, pointers, window, moved: true };
}

export function finishSensorGesture(gesture: SensorPlotGesture | null, pointer: PlotPointer, cancelled: boolean) {
  if (!gesture?.pointers.some(({ id }) => id === pointer.id)) return { gesture, tap: null };
  const remaining = gesture.pointers.filter(({ id }) => id !== pointer.id);
  const tap = !cancelled && !gesture.moved && gestureDistance(gesture.initialPointers[0], pointer) < tapSlop
    ? pointer.ratio : null;
  return { gesture: remaining.length ? gestureAt(remaining, gesture.window, true) : null, tap };
}

/** Look up a genuine visible sample; never synthesize one in a gap. */
export function closestSensorPoint<T extends { time: number }>(points: readonly T[], time: number, maxDistance = Infinity) {
  let low = 0, high = points.length;
  while (low < high) {
    const midpoint = (low + high) >>> 1;
    if (points[midpoint].time < time) low = midpoint + 1;
    else high = midpoint;
  }
  const before = points[low - 1], after = points[low];
  const closest = !before ? after : !after || time - before.time <= after.time - time ? before : after;
  return closest && Math.abs(closest.time - time) <= maxDistance ? closest : null;
}

export function sensorValueAxis(group: SensorPlotGroup, values: readonly number[]) {
  let low = Infinity, high = -Infinity;
  for (const value of values) {
    if (!Number.isFinite(value)) continue;
    low = Math.min(low, value);
    high = Math.max(high, value);
  }
  const hasData = low <= high;
  if (!hasData) { low = 0; high = 1; }
  const padding = Math.max((high - low) * .12, group === "pressure" ? .5 : 1);
  let minimum = group === "particulate" ? 0 : low - padding;
  if (group === "absoluteHumidity") minimum = Math.max(0, minimum);
  let maximum = Math.max(minimum + 1, high + padding);

  const candidate = group === "temperature" ? { value: 0, near: 2 }
    : group === "pressure" ? { value: 1_000, near: 5 } : null;
  const reference = hasData && candidate && candidate.value >= Math.min(minimum, low - candidate.near)
    && candidate.value <= Math.max(maximum, high + candidate.near) ? candidate.value : null;
  if (reference !== null) {
    minimum = Math.min(minimum, reference);
    maximum = Math.max(maximum, reference);
  }
  const span = maximum - minimum;
  const ticks = [minimum, minimum + span / 2, maximum]
    .filter((value) => reference === null || Math.abs(value - reference) >= span * .13);
  if (reference !== null) ticks.push(reference);
  return { minimum, maximum, reference, ticks: ticks.sort((a, b) => a - b) };
}
