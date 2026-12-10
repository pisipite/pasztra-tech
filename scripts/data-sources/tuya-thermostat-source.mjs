export const TUYA_THERMOSTAT_SOURCE = Object.freeze({
  endpoint: "https://openapi.tuyaeu.com", // Central Europe
  property: "temp_current",
  scale: 1, // The paired thermostat reports 93 for 9.3 °C.
  maxAgeMinutes: 45,
  retentionDays: 730,
});
