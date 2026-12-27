import type { BatteryTemperaturePoint } from "../../types";

export type OutdoorSensorMetric = "pm25" | "pm10" | "temperature" | "humidity" | "pressure";
export type SensorMetric = OutdoorSensorMetric | "indoorTemperature" | "goveeTemperature" | "goveeHumidity" | "batteryTemperature"
  | "absoluteHumidity" | "goveeAbsoluteHumidity";
export interface SensorPoint {
  timestamp: string;
  pm25?: number;
  pm10?: number;
  temperature?: number;
  humidity?: number;
  pressure?: number;
  indoorTemperature?: number;
  goveeTemperature?: number;
  goveeHumidity?: number;
  absoluteHumidity?: number;
  goveeAbsoluteHumidity?: number;
  batteryTemperature?: number;
  observedAt?: Partial<Record<SensorMetric, string>>;
}
export interface SensorChartPoint extends SensorPoint {
  ranges?: Partial<Record<SensorMetric, { min: number; max: number }>>;
}
export interface SensorWeatherTwin {
  city: string;
  country: string;
  locative: string;
  temperatureC: number;
  humidityPct: number;
  observedAt: number;
}
export interface ThermostatReading {
  timestamp: string;
  value: number;
}
export interface ThermostatData {
  checkedAt: string;
  status: "ok" | "stale" | "unavailable";
  maxAgeMinutes: number;
  points: ThermostatReading[];
}
export interface GoveeReading {
  /** Time of the status request, not the device's measurement time. */
  timestamp: string;
  temperature: number;
  humidity: number;
}
export interface GoveeSensorData {
  model: string | null;
  room: string | null;
  checkedAt: string;
  status: "ok" | "stale" | "unavailable";
  points: GoveeReading[];
}
export interface PersonalSensorData {
  sensorId: string;
  sensorName: string;
  source: string;
  sourceUrl: string;
  checkedAt: string;
  updatedAt: string | null;
  status: "ok" | "stale" | "unavailable";
  climateFresh?: boolean;
  error?: string | null;
  bucketMinutes: number;
  latest: Partial<Record<OutdoorSensorMetric, { value: number; timestamp: string }>>;
  points: SensorPoint[];
  weatherTwins?: SensorWeatherTwin[];
  thermostat?: ThermostatData;
  govee?: GoveeSensorData;
  batteryTemperatureChart?: BatteryTemperaturePoint[];
}
