export type RangeKey = "today" | "7d" | "30d" | "year";
export type PeriodKey = "day" | "week" | "month" | "year" | "custom";

export interface ChartPoint {
  label: string;
  value: number;
}

export interface EnergyChartPoint {
  label: string;
  estimated?: boolean;
  timestamp?: string;
  pv?: number;
  grid?: number;
  gridPurchase?: number;
  gridFeedIn?: number;
  battery?: number;
  batteryCharge?: number;
  batteryDischarge?: number;
  load?: number;
  batterySoc?: number;
  temperature?: number;
  humidity?: number;
}

export interface ClimatePoint {
  label: string;
  timestamp?: string;
  temperature: number;
  humidity: number;
  temperatureMean?: number;
  temperatureMin?: number;
  temperatureMax?: number;
  humidityMean?: number;
  humidityMin?: number;
  humidityMax?: number;
  sampleCount?: number;
}

export interface SolarForecastPoint {
  label: string;
  timestamp: string;
  expectedPowerKw: number;
  irradianceWm2: number;
  cloudCoverPct: number;
  precipitationProbabilityPct: number | null;
}

export interface SolarForecastDay {
  date: string;
  label: string;
  expectedKwh: number;
  bestWindow: string;
  points: SolarForecastPoint[];
}

export interface SolarForecast {
  updatedAt: string;
  systemKwp: number;
  tiltDeg: number;
  azimuthDeg: number;
  performanceRatio: number;
  days: SolarForecastDay[];
}

export interface BulgariaEnergyMixPoint {
  timestamp: string;
  nuclear: number;
  coal: number;
  gas: number;
  hydro: number;
  solar: number;
  wind: number;
  other: number;
  imports: number;
  load: number;
  renewableSharePct: number;
}

export type BulgariaPowerPlantType = "nuclear" | "coal" | "gas" | "hydro" | "solar" | "wind" | "other";

export interface BulgariaPowerPlantDay {
  date: string;
  energyMwh: number;
  averageMw: number;
  peakMw: number;
  hourlyMw: number[];
  hourlyCoverage?: number[];
  observedHours?: number;
}

export interface BulgariaPowerPlant {
  id: string;
  name: string;
  type: BulgariaPowerPlantType;
  latitude: number;
  longitude: number;
  capacityMw?: number;
  days: BulgariaPowerPlantDay[];
}

export interface BulgariaEnergyMixData {
  source: "live" | "demo";
  stale?: boolean;
  updatedAt: string;
  availableFrom?: string;
  availableUntil?: string;
  unit: "MW";
  resolutionMinutes: number;
  license: string;
  sourceUrl: string;
  sourceName?: string;
  points: BulgariaEnergyMixPoint[];
  plants?: BulgariaPowerPlant[];
  plantsUpdatedAt?: string;
  plantDataFrom?: string;
  plantDataUntil?: string;
  household?: {
    hourly: EnergyChartPoint[];
    daily: EnergyChartPoint[];
    monthly: EnergyChartPoint[];
  };
}

export type NewsArea = "local" | "mountain" | "kyustendil" | "blagoevgrad";

export interface EnergyNewsSource {
  id: string;
  name: string;
  url: string;
  faviconUrl: string;
  scope: "national" | "regional" | "provider";
  status: "online" | "offline" | "setup-required" | "stale";
  latestAt?: string;
  checkedAt: string;
  itemCount: number;
}

export interface EnergyNewsItem {
  id: string;
  sourceId: string;
  sourceName: string;
  sourceUrl: string;
  url: string;
  publishedAt: string;
  title: string;
  summary: string;
  titleHu?: string;
  summaryHu?: string;
  areas: NewsArea[];
  places: string[];
  placeMatches?: Array<{ place: string; term: string; field: "title" | "summary" | "category" }>;
  kind: "news" | "outage";
  language: "bg";
}

export interface EnergyNewsData {
  source: "live" | "demo";
  updatedAt: string;
  items: EnergyNewsItem[];
  sources: EnergyNewsSource[];
  outage?: {
    configured: boolean;
    checkedAt: string;
    alert: boolean;
    sourceUrl: string;
  };
  translation?: {
    provider: string;
    updatedAt?: string;
    status: "not-configured" | "manual" | "translated" | "error";
    translatedCount?: number;
    requestedUrl?: string;
    error?: string;
  };
}

export interface SolarData {
  status: "online" | "offline" | "warning";
  currentPowerKw: number;
  batteryTemperatureC?: number;
  batteryVoltageV?: number;
  todayKwh: number;
  monthKwh: number;
  lifetimeMwh: number;
  selfConsumptionPct: number;
  co2SavedKg: number;
  houseLoadKw: number;
  gridPowerKw: number;
  chart: ChartPoint[];
  energyChart?: EnergyChartPoint[];
  batteryTemperatureChart?: BatteryTemperaturePoint[];
}

export interface BatteryTemperaturePoint {
  timestamp: string;
  valueC: number;
}

export interface GoveeDevice {
  id: string;
  name: string;
  room: string;
  temperatureC: number;
  humidityPct: number;
  batteryPct: number;
  updatedAt: string;
}

export interface DataConnection {
  connected: boolean;
  stale?: boolean;
  updatedAt?: string;
}

export interface DashboardData {
  source?: "demo" | "live" | "partial";
  updatedAt: string;
  refreshedAt?: string;
  warnings?: Array<{ source: string; message: string; updatedAt?: string }>;
  connections?: {
    solar: DataConnection;
    climate: DataConnection;
  };
  solar: SolarData;
  govee: {
    devices: GoveeDevice[];
    chart: ClimatePoint[];
  };
  forecast?: SolarForecast;
}

declare global {
  interface Window {
    SOLAR_HOME_CONFIG?: {
      mode?: "demo" | "live";
      endpoint?: string;
      refreshSeconds?: number;
    };
  }
}
