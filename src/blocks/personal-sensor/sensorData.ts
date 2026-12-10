import { dateFromInput, endOfWeek, startOfWeek, timestampInPeriod } from "../../dateUtils";
import { addCalendarDays, addCalendarMonths, dateKey, startOfDay } from "../../timeZone";
import type { PeriodKey } from "../../types";
import type { SensorChartPoint, SensorMetric, SensorPoint, ThermostatReading } from "./types";

const SENSOR_METRICS: SensorMetric[] = ["pm25", "pm10", "temperature", "humidity", "pressure", "indoorTemperature"];

/** Match the outdoor chart's ten-minute slots while retaining Tuya's actual
 * report time for the measurement and freshness labels. */
export function thermostatSensorPoints(points: ThermostatReading[], now = Date.now()): SensorPoint[] {
  const slots = new Map<number, SensorPoint>();
  const slotMs = 10 * 60_000;
  for (const point of points) {
    const time = Date.parse(point.timestamp);
    if (!Number.isFinite(time) || time > now || !Number.isFinite(point.value)) continue;
    const slot = Math.floor(time / slotMs) * slotMs;
    const previous = slots.get(slot)?.observedAt?.indoorTemperature;
    if (!previous || time >= Date.parse(previous)) {
      slots.set(slot, {
        timestamp: new Date(slot).toISOString(),
        indoorTemperature: point.value,
        observedAt: { indoorTemperature: point.timestamp },
      });
    }
  }
  return [...slots.values()];
}

/** Only combine matching slots for the tooltip. The two line paths are drawn
 * from their own samples so that neither creates gaps in the other series. */
export function temperatureChartReadout(outdoor: SensorChartPoint[], indoor: SensorChartPoint[]) {
  const byTime = new Map(outdoor.filter(({ temperature }) => Number.isFinite(temperature)).map((point) => [point.timestamp, point]));
  for (const point of indoor) if (Number.isFinite(point.indoorTemperature)) {
    const sameSlot = byTime.get(point.timestamp);
    byTime.set(point.timestamp, sameSlot
      ? { ...sameSlot, ...point, ranges: { ...sameSlot.ranges, ...point.ranges } }
      : point);
  }
  return [...byTime.values()].sort((a, b) => a.timestamp.localeCompare(b.timestamp));
}

// The arrow represents the net change between two real measurements, not a
// claim that values moved continuously in the same direction for an hour.
export function recentSensorTrend(
  points: SensorPoint[], metric: SensorMetric,
  latest: { value: number; timestamp: string } | undefined, now = Date.now(),
): { delta: number; from: string; to: string } | null {
  const latestMs = Date.parse(latest?.timestamp ?? "");
  if (!latest || !Number.isFinite(latest.value) || !Number.isFinite(latestMs)
    || latestMs > now || now - latestMs > 30 * 60_000) return null;
  const target = latestMs - 60 * 60_000;
  const samples = points.flatMap((point) => {
    const timestamp = point.observedAt?.[metric];
    const time = Date.parse(timestamp ?? "");
    const value = point[metric];
    return timestamp && Number.isFinite(time) && time >= target - 15 * 60_000 && time <= latestMs
      && typeof value === "number" && Number.isFinite(value) ? [{ timestamp, time, value }] : [];
  }).sort((a, b) => a.time - b.time);
  const final = samples.at(-1);
  if (!final || final.time !== latestMs || final.value !== latest.value) return null;
  const baseline = samples.reduce<typeof samples[number] | null>((best, sample) =>
    Math.abs(sample.time - target) < Math.abs((best?.time ?? Infinity) - target) ? sample : best, null);
  if (!baseline || Math.abs(baseline.time - target) > 15 * 60_000 || baseline.time >= latestMs) return null;
  const interval = samples.filter((sample) => sample.time >= baseline.time);
  if (interval.length < 4 || interval.some((sample, index) => index > 0 && sample.time - interval[index - 1].time > 25 * 60_000)) return null;
  return { delta: latest.value - baseline.value, from: baseline.timestamp, to: latest.timestamp };
}

export function sensorPeriodBounds(period: PeriodKey, anchor: Date, from: string, to: string): [number, number] {
  if (period === "custom" && from && to) return [dateFromInput(from).getTime(), dateFromInput(to, true).getTime() + 1];
  if (period === "week") return [startOfWeek(anchor).getTime(), endOfWeek(anchor).getTime() + 1];
  const start = period === "year" ? dateFromInput(`${dateKey(anchor).slice(0, 4)}-01-01`)
    : period === "month" ? dateFromInput(`${dateKey(anchor).slice(0, 7)}-01`) : startOfDay(anchor);
  const end = period === "year" ? addCalendarMonths(start, 12) : period === "month" ? addCalendarMonths(start, 1) : addCalendarDays(start, 1);
  return [start.getTime(), end.getTime()];
}

export function sensorChartData(points: SensorPoint[], period: PeriodKey, anchor: Date, from: string, to: string, now = Date.now()) {
  const [start, end] = sensorPeriodBounds(period, anchor, from, to);
  const days = (end - start) / 86_400_000;
  const resolution = period === "day" || (period === "custom" && days <= 2.1) ? "sample"
    : period === "week" || (period === "custom" && days <= 14.1) ? "hour" : "day";
  const groups = new Map<number, Partial<Record<SensorMetric, { total: number; count: number; min: number; max: number }>>>();
  for (const point of points) {
    const time = Date.parse(point.timestamp);
    if (!Number.isFinite(time) || time > now || !timestampInPeriod(point.timestamp, period, anchor, from, to)) continue;
    const groupTime = resolution === "sample" ? time : resolution === "hour" ? Math.floor(time / 3_600_000) * 3_600_000 : startOfDay(point.timestamp).getTime();
    const group = groups.get(groupTime) ?? {};
    for (const metric of SENSOR_METRICS) {
      const value = point[metric];
      if (typeof value !== "number" || !Number.isFinite(value)) continue;
      const observedAt = point.observedAt?.[metric];
      if (observedAt && !(Date.parse(observedAt) <= now)) continue;
      const stats = group[metric];
      if (stats) {
        stats.total += value;
        stats.count++;
        stats.min = Math.min(stats.min, value);
        stats.max = Math.max(stats.max, value);
      } else group[metric] = { total: value, count: 1, min: value, max: value };
    }
    if (Object.keys(group).length) groups.set(groupTime, group);
  }
  const data = [...groups.entries()].sort(([a], [b]) => a - b).map(([groupTime, group]) => {
    const values: SensorChartPoint = { timestamp: new Date(groupTime).toISOString() };
    for (const metric of SENSOR_METRICS) {
      const stats = group[metric];
      if (!stats) continue;
      values[metric] = stats.total / stats.count;
      if (period === "month") (values.ranges ??= {})[metric] = { min: stats.min, max: stats.max };
    }
    return values;
  });
  return { data, start, end, resolution, gapMs: resolution === "sample" ? 15 * 60_000 : resolution === "hour" ? 90 * 60_000 : 36 * 3_600_000 };
}
