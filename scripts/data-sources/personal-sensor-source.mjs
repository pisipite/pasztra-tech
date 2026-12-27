// Madavi exposes archives by the chip ID; Sensor.Community's map/API IDs
// are different and must not be inferred from this number.
export const PERSONAL_SENSOR_SOURCE = Object.freeze({
  chipId: "esp8266-13753058",
  name: "SDS011 + BME280",
  archiveBase: "https://api-rrd.madavi.de/",
  // Verified against this chip's Madavi times and values, not inferred from the chip ID.
  pm: { id: "101311", sensorType: "SDS011", fields: ["pm10", "pm25"] },
  climate: { id: "101312", sensorType: "BME280", fields: ["temperature", "humidity", "pressure"] },
  communityLiveBase: "https://data.sensor.community/airrohr/v1/sensor/",
  communityArchiveBase: "https://archive.sensor.community/",
  retentionDays: 730,
  bucketMinutes: 10,
  maxArchivesPerRun: 16,
});
