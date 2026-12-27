// Madavi exposes archives by the chip ID; Sensor.Community's map/API IDs
// are different and must not be inferred from this number.
export const PERSONAL_SENSOR_SOURCE = Object.freeze({
  chipId: "esp8266-13753058",
  name: "SDS011 + BME280",
  archiveBase: "https://api-rrd.madavi.de/",
  // Verified against matching Madavi observation times and PM values.
  pmStationId: "101311",
  pmLiveBase: "https://data.sensor.community/airrohr/v1/sensor/",
  pmArchiveBase: "https://archive.sensor.community/",
  retentionDays: 730,
  bucketMinutes: 10,
  maxArchivesPerRun: 16,
});
