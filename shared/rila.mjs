// Reference settlements for the map and the collector, not sensor locations.
// Approximate settlement centres: GeoNames (BG), https://www.geonames.org/
export const RILA_BOUNDS = { south: 41.83, north: 42.43, west: 22.97, east: 23.8 };
export const RILA_TOWNS = [
  { id: "pastra", name: "Pasztra", latitude: 42.128, longitude: 23.224 },
  { id: "dupnitsa", name: "Dupnica", latitude: 42.265, longitude: 23.117 },
  { id: "blagoevgrad", name: "Blagoevgrad", latitude: 42.011, longitude: 23.098 },
  { id: "sapareva-banya", name: "Szapareva banja", latitude: 42.289, longitude: 23.263 },
  { id: "samokov", name: "Szamokov", latitude: 42.337, longitude: 23.553 },
  { id: "rila", name: "Rila", latitude: 42.134, longitude: 23.133 },
  { id: "borovets", name: "Borovec", latitude: 42.266, longitude: 23.607 },
  { id: "belitsa", name: "Belica", latitude: 41.954, longitude: 23.560 },
  { id: "razlog", name: "Razlog", latitude: 41.886, longitude: 23.467 },
  { id: "bansko", name: "Banszko", latitude: 41.836, longitude: 23.489 },
  { id: "dolna-banya", name: "Dolna banja", latitude: 42.310, longitude: 23.764 },
  { id: "podgorie", name: "Podgorie", latitude: 42.375, longitude: 23.767 },
  { id: "shiroki-dol", name: "Siroki dol", latitude: 42.425, longitude: 23.522 },
  { id: "boboshevo", name: "Bobosevo", latitude: 42.153, longitude: 23.001 },
  { id: "slatino", name: "Szlatino", latitude: 42.161, longitude: 23.056 },
  { id: "malo-selo", name: "Malo szelo", latitude: 42.312, longitude: 23.042 },
  { id: "yakoruda", name: "Jakoruda", latitude: 42.025, longitude: 23.684 },
];

export function nearestRilaTown(latitude, longitude) {
  const scale = Math.cos(latitude * Math.PI / 180);
  const distance = (town) => (town.latitude - latitude) ** 2 + ((town.longitude - longitude) * scale) ** 2;
  return RILA_TOWNS.reduce((best, town) => distance(town) < distance(best) ? town : best);
}

export function validRilaValue(key, value) {
  if (!Number.isFinite(value)) return false;
  if (key === "temperature") return value >= -60 && value <= 60;
  if (key === "humidity") return value >= 0 && value <= 100;
  // Local plausibility window for station pressure (hPa), not a sea-level correction.
  if (key === "pressure") return value >= 650 && value <= 1100;
  return value >= 0;
}

// Older PM-only snapshots and short histories are plain JSON. For a full
// year, the uncompressed station array can exceed the static asset limit.
export async function decodeRilaSnapshot(snapshot) {
  if (typeof snapshot?.stationsGzip !== "string") return snapshot;
  const { stationsGzip, ...metadata } = snapshot;
  const raw = atob(stationsGzip);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < bytes.length; i++) bytes[i] = raw.charCodeAt(i);
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return { ...metadata, stations: await new Response(stream).json() };
}
