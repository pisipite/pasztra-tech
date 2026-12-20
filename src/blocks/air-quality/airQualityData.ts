import { absoluteHumidityGm3 } from "../../../shared/climateInsights.mjs";
import { nearestRilaTown, RILA_TOWNS, validRilaValue } from "../../../shared/rila.mjs";
import { dateKey, startOfDay } from "../../timeZone";
import type { SensorChartPoint } from "../personal-sensor/types";
import type { AirMetric, AirQualityPoint, AirQualityStation } from "./types";

export const METRICS = [
  { key: "pm25", label: "PM2,5", unit: "µg/m³", color: "var(--atlas-clay)", group: "particulate",
    limits: [10, 20, 35, 50], colors: ["#398d84", "#b3a447", "#dd9237", "#bf633f", "#953a59"] },
  { key: "pm10", label: "PM10", unit: "µg/m³", color: "var(--atlas-ochre)", group: "particulate",
    limits: [20, 40, 60, 100], colors: ["#398d84", "#b3a447", "#dd9237", "#bf633f", "#953a59"] },
  { key: "temperature", label: "Hőmérséklet", unit: "°C", color: "var(--atlas-teal)", group: "temperature",
    limits: [0, 10, 20, 30], colors: ["#5169a1", "#429aa9", "#67a477", "#d9a137", "#ca6141"] },
  { key: "humidity", label: "Relatív pára", unit: "%", color: "var(--atlas-slate)", group: "humidity",
    limits: [30, 50, 70, 90], colors: ["#c18a48", "#96a04c", "#4d9e8d", "#4189ac", "#5a65a7"] },
  { key: "absoluteHumidity", label: "Abszolút pára", unit: "g/m³", color: "var(--atlas-slate)", group: "absoluteHumidity",
    limits: [3, 6, 9, 12], colors: ["#c18a48", "#96a04c", "#4d9e8d", "#4189ac", "#5a65a7"] },
  { key: "pressure", label: "Légnyomás", unit: "hPa", color: "var(--atlas-green)", group: "pressure",
    limits: [880, 910, 940, 970], colors: ["#655688", "#4e76ad", "#398d84", "#8d9d4b", "#bb8240"] },
] as const;
export type Metric = (typeof METRICS)[number];

export function metricColor(metric: Metric, value: number | null) {
  if (value === null) return "#89918b";
  const index = metric.limits.findIndex((limit) => value < limit);
  return metric.colors[index < 0 ? metric.limits.length : index];
}

const hour = 3_600_000;
const day = 24 * hour;
export function freshness(last: number | null, now: number) {
  if (last === null || last > now) return "Nincs mérés";
  if (now - last <= hour) return "Friss";
  if (now - last >= 7 * day) return "Legalább 7 napja nincs adat";
  if (now - last >= day) return "Legalább 24 órája nincs adat";
  return "Korábbi";
}

type Reading = { sum: number; count: number; last: number | null; latest: number | null };
const empty = (): Reading => ({ sum: 0, count: 0, last: null, latest: null });
const average = (reading: Reading) => reading.count ? reading.sum / reading.count : null;

// Never combine readings from different instruments or observations. Compute
// vapour density before either the station or town average, also for older data.
function metricValue(point: AirQualityPoint, key: AirMetric) {
  if (key === "absoluteHumidity") {
    const { temperature, humidity } = point;
    return validRilaValue("temperature", temperature) && validRilaValue("humidity", humidity)
      ? absoluteHumidityGm3(temperature, humidity) : null;
  }
  const value = point[key];
  return validRilaValue(key, value) ? value : null;
}

function summarizeStation(station: AirQualityStation, start: number, end: number, now: number) {
  const values = { pm25: empty(), pm10: empty(), temperature: empty(), humidity: empty(), absoluteHumidity: empty(), pressure: empty() };
  let last = 0;
  for (const point of station.points) {
    const time = Date.parse(point.timestamp);
    if (!Number.isFinite(time) || time > now) continue;
    for (const { key } of METRICS) {
      const value = metricValue(point, key);
      if (value === null) continue;
      const reading = values[key];
      last = Math.max(last, time);
      reading.latest = Math.max(reading.latest ?? 0, time);
      if (time < start || time >= end) continue;
      reading.count++;
      reading.sum += value;
      reading.last = Math.max(reading.last ?? 0, time);
    }
  }
  return {
    ...station, townId: nearestRilaTown(station.latitude, station.longitude).id, values, last,
    site: station.locationId ?? `${station.latitude}:${station.longitude}`,
  };
}

type Station = ReturnType<typeof summarizeStation>;
function townMetric(stations: Station[], key: AirMetric) {
  const reports = stations.flatMap((station) => {
    const reading = station.values[key];
    return reading.latest === null ? [] : [{ station, ...reading, value: average(reading) }];
  });
  const result = empty();
  for (const report of reports) {
    if (report.value === null) continue;
    result.sum += report.value;
    result.count++;
    result.last = Math.max(result.last ?? 0, report.last!);
  }
  return { ...result, value: average(result), reports };
}

export function summarizeRegion(input: AirQualityStation[], start: number, end: number, now: number) {
  const stations = input.map((station) => summarizeStation(station, start, end, now)).filter((station) => station.last);
  const towns = RILA_TOWNS.flatMap((town) => {
    const local = stations.filter((station) => station.townId === town.id);
    if (!local.length) return [];
    return [{ ...town, stations: local, metrics: {
      pm25: townMetric(local, "pm25"), pm10: townMetric(local, "pm10"),
      temperature: townMetric(local, "temperature"), humidity: townMetric(local, "humidity"),
      absoluteHumidity: townMetric(local, "absoluteHumidity"), pressure: townMetric(local, "pressure"),
    } }];
  });
  const sites = new Map<string, number>();
  for (const station of stations) sites.set(station.site, Math.max(sites.get(station.site) ?? 0, station.last));
  return { towns, sites: sites.size, freshSites: [...sites.values()].filter((last) => now - last <= hour).length };
}
export type Town = ReturnType<typeof summarizeRegion>["towns"][number];

// Within each time bin, first average each instrument's samples, then give
// instruments equal weight, just like the town values on the map and tiles.
export function townTrend(town: Town | undefined, key: AirMetric, start: number, end: number, now: number, minutes = 20) {
  const resolution = end - start <= 14.1 * day ? "hour" : "day";
  const interval = (minutes > 0 ? minutes : 20) * 60_000;
  const slots = new Set<number>();
  const bins = new Map<number, Reading>();
  const midnights = new Map<string, number>();
  let samples = 0;
  for (const { station, count } of town?.metrics[key].reports ?? []) {
    if (!count) continue;
    const readings = new Map<number, Reading>();
    for (const point of station.points) {
      const time = Date.parse(point.timestamp);
      if (!(time >= start && time < end && time <= now)) continue;
      const value = metricValue(point, key);
      if (value === null) continue;
      samples++;
      slots.add(Math.floor((time - start) / interval));
      let bucket = Math.floor(time / hour) * hour;
      if (resolution === "day") {
        const date = dateKey(time);
        if (!midnights.has(date)) midnights.set(date, startOfDay(time).getTime());
        bucket = midnights.get(date)!;
      }
      const reading = readings.get(bucket) ?? empty();
      reading.sum += value;
      reading.count++;
      readings.set(bucket, reading);
    }
    for (const [bucket, reading] of readings) {
      const bin = bins.get(bucket) ?? empty();
      bin.sum += reading.sum / reading.count;
      bin.count++;
      bins.set(bucket, bin);
    }
  }
  const points: SensorChartPoint[] = [...bins].sort(([a], [b]) => a - b).map(([time, bin]) => ({
    timestamp: new Date(time).toISOString(), [key]: bin.sum / bin.count,
  }));
  const possible = Math.ceil((Math.min(now + 1, end) - start) / interval);
  const coverage = possible > 0 && samples > 0 ? Math.min(100, 100 * slots.size / possible) : null;
  return { points, resolution, gap: resolution === "hour" ? 1.5 * hour : 1.5 * day, samples, coverage } as const;
}
