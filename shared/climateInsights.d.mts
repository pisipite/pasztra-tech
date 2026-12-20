export interface ClimateHistorySample {
  timestamp?: string;
  temperature: number;
  humidity: number;
}

export interface CurrentClimateReading {
  temperatureC: number;
  humidityPct: number;
  updatedAt: string;
}

export type ClimateChange =
  | { status: "stale" | "insufficient" }
  | { status: "ok"; temperatureDeltaC: number; humidityDeltaPoints: number; from: string; to: string };

export function dewPointC(temperatureC: number, humidityPct: number): number | null;
export function absoluteHumidityGm3(temperatureC: number, humidityPct: number): number | null;
export function freshSensorClimate(latest: Partial<Record<"temperature" | "humidity", { value: number; timestamp: string }>> | undefined, nowMs?: number): Pick<CurrentClimateReading, "temperatureC" | "humidityPct"> | null;
export function recentClimateChange(history: ClimateHistorySample[], current: CurrentClimateReading, nowMs?: number): ClimateChange;
