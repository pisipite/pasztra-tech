import { RILA_BOUNDS } from "../../shared/rila.mjs";
export { RILA_TOWNS as AIR_QUALITY_TOWNS } from "../../shared/rila.mjs";

// A geographic query discovers new outdoor sensors without an ID allow-list.
const { south, west, north, east } = RILA_BOUNDS;
export const AIR_QUALITY_SOURCE = Object.freeze({
  name: "Sensor.Community",
  website: "https://sensor.community/",
  apiUrl: `https://data.sensor.community/airrohr/v1/filter/box=${south},${west},${north},${east}`,
  archiveUrl: "https://archive.sensor.community/",
  documentationUrl: "https://github.com/opendata-stuttgart/meta/wiki/APIs",
  retentionDays: 370,
  samplingIntervalMinutes: 20,
  initialArchiveDays: 7,
  archiveTypes: ["sds011", "bme280", "bmp180", "bmp280", "dht22", "ds18b20", "sht3x", "sht31"],
  bounds: RILA_BOUNDS,
});
