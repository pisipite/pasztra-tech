export interface AirQualityPoint {
  timestamp: string;
  pm10?: number | null;
  pm25?: number | null;
  temperature?: number | null;
  humidity?: number | null;
  pressure?: number | null;
}

export interface AirQualityStation {
  id: string;
  name: string;
  latitude: number;
  longitude: number;
  sourceUrl?: string;
  sensorType?: string;
  locationId?: string;
  points: AirQualityPoint[];
}

export interface AirQualityData {
  source: "measured";
  checkedAt: string;
  updatedAt: string | null;
  status: "ok" | "stale" | "unavailable";
  sourceName: string;
  sourceUrl: string;
  samplingIntervalMinutes?: number;
  stations: AirQualityStation[];
}

export type AirMetric = "pm25" | "pm10" | "temperature" | "humidity" | "absoluteHumidity" | "pressure";
