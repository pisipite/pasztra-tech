import { absoluteHumidityGm3, dewPointC } from "../../../shared/climateInsights.mjs";
import type { PersonalSensorData, SensorPoint } from "./types";

type HumidityKey = "absoluteHumidity" | "goveeAbsoluteHumidity";

function measurement(temperature: number | undefined, humidity: number | undefined, timestamp: string, now: number) {
  if (temperature == null || humidity == null || !(Date.parse(timestamp) <= now)) return;
  const value = absoluteHumidityGm3(temperature, humidity);
  return value == null ? undefined : { timestamp, value };
}

// Compare only readings from the same instrument and the same observation.
// Outdoor 10-minute slots may hold values from different original samples.
// Govee always returns both values together, with the time of the request.
export function absoluteHumidityPoints(points: SensorPoint[], key: HumidityKey, now: number): SensorPoint[] {
  const govee = key === "goveeAbsoluteHumidity";
  return points.flatMap((point) => {
    const { timestamp, observedAt } = point;
    if (!govee && observedAt?.temperature !== observedAt?.humidity) return [];
    const temperatureTime = govee ? timestamp : observedAt?.temperature ?? timestamp;
    const sample = measurement(govee ? point.goveeTemperature : point.temperature,
      govee ? point.goveeHumidity : point.humidity, temperatureTime, now);
    return sample ? [{ timestamp, [key]: sample.value, observedAt: { [key]: sample.timestamp } }] : [];
  });
}

export const ventilationThresholdC = 2;
export const maxComparisonMinutes = 15;

// Older snapshots only report the status of the entire collector.
export function outdoorClimateAvailable(data: PersonalSensorData | null) {
  return data?.climateFresh ?? (data?.status === "ok");
}

export function currentHumidity(data: PersonalSensorData | null, now: number) {
  const { temperature, humidity } = data?.latest ?? {};
  const indoor = Array.isArray(data?.govee?.points) ? data.govee.points.at(-1) : undefined;
  const outside = temperature && humidity && temperature.timestamp === humidity.timestamp
    ? measurement(temperature.value, humidity.value, temperature.timestamp, now) : undefined;
  const inside = indoor && measurement(indoor.temperature, indoor.humidity, indoor.timestamp, now);
  const readings = { absoluteHumidity: outside, goveeAbsoluteHumidity: inside };
  const indoorDewPoint = indoor && inside && data?.govee?.status === "ok" && now - Date.parse(inside.timestamp) <= 45 * 60_000
    ? dewPointC(indoor.temperature, indoor.humidity) : null;

  if (!outside || !inside || !temperature || !humidity || indoorDewPoint == null || !outdoorClimateAvailable(data)
    || now - Date.parse(outside.timestamp) > 30 * 60_000
    || Math.abs(Date.parse(outside.timestamp) - Date.parse(inside.timestamp)) > maxComparisonMinutes * 60_000) {
    return { readings, indoorDewPoint, ventilation: null };
  }

  // At similar air pressure, the lower dew point identifies drier air even
  // if the temperatures differ. The deadband is a UI heuristic, not a limit.
  const outdoorDewPoint = dewPointC(temperature.value, humidity.value);
  if (outdoorDewPoint == null) return { readings, indoorDewPoint, ventilation: null };
  const difference = indoorDewPoint - outdoorDewPoint;
  const effect = difference >= ventilationThresholdC ? "dry" : difference <= -ventilationThresholdC ? "humidify" : "neutral";
  return { readings, indoorDewPoint, ventilation: { effect, outdoorDewPoint, indoorDewPoint } } as const;
}
