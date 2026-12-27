import { parseAirQualityApi, parseAirQualityArchive } from "./air-quality.mjs";
import { PERSONAL_SENSOR_SOURCE as source } from "./data-sources/personal-sensor-source.mjs";

const dayMs = 86_400_000;
const dayOf = (time) => new Date(time).toISOString().slice(0, 10);
function stationPoints(points, fields, now, day) {
  return points.flatMap((p) => {
    if (Date.parse(p.timestamp) > now || (day && !p.timestamp.startsWith(day + "T"))) return [];
    const values = fields.filter((key) => p[key] != null).map((key) => [key, p[key]]);
    return values.length ? [{ timestamp: p.timestamp, ...Object.fromEntries(values) }] : [];
  });
}

// Keep live acquisition independent of both archives. Failed/empty closed days
// stay pending; a missing file must neither erase measurements nor block newer days.
export async function collectPersonalStation(station, now, read, previous, lastObservationAt) {
  const { id, sensorType, fields } = station;
  const liveTask = (async () => {
    const url = new URL(id + "/", source.communityLiveBase);
    const rows = parseAirQualityApi(await (await read(url)).json());
    return stationPoints(rows.filter((s) => s.id === id && s.sensorType.toLowerCase() === sensorType.toLowerCase())
      .flatMap((s) => s.points), fields, now);
  })().catch((err) => { console.warn("Sensor.Community élő %s: %s", sensorType, err.message); return []; });

  const midnight = Date.parse(dayOf(now) + "T00:00:00Z");
  const last = Date.parse(lastObservationAt);
  const initial = Math.min(midnight - 7 * dayMs, Number.isFinite(last) ? last : midnight);
  // Legacy BME exports were marked done after importing just temperature and RH.
  const previousFields = previous?.fields ?? (id === source.climate.id ? ["temperature", "humidity"] : fields);
  const replay = fields.some((field) => !previousFields.includes(field));
  const priorStart = Date.parse(previous?.since) || Date.parse(dayOf(initial));
  const start = Math.max(midnight - (source.retentionDays - 1) * dayMs,
    replay ? Math.min(priorStart, Date.parse(dayOf(initial))) : priorStart);
  const since = dayOf(start);
  const days = Object.fromEntries(Object.entries(replay ? {} : previous?.days ?? {}).filter(([day]) => day >= since && day < dayOf(now)));
  const pending = [];
  for (let time = midnight - dayMs; time >= start; time -= dayMs) {
    const day = dayOf(time);
    if (days[day] !== "done" && !(Date.parse(days[day]) > now)) pending.push(day);
  }
  // At most two closed UTC days per run. Prioritize untried days over retries.
  pending.sort((a, b) => Number(!!days[a]) - Number(!!days[b]));
  const archives = await Promise.all(pending.slice(0, 2).map(async (day) => {
    const url = new URL(`${day}/${day}_${sensorType.toLowerCase()}_sensor_${id}.csv`, source.communityArchiveBase);
    try {
      const { points } = parseAirQualityArchive(await (await read(url)).text(), station);
      const accepted = stationPoints(points, fields, now, day);
      if (!accepted.length) throw new Error("Nincs érvényes mérés.");
      days[day] = "done";
      return accepted;
    } catch (err) {
      days[day] = new Date(now.getTime() + 6 * 3_600_000).toISOString();
      console.warn("Sensor.Community %s-archívum (%s): %s", sensorType, day, err.message);
      return [];
    }
  }));
  return { live: await liveTask, archived: archives.flat(), state: { since, days, fields } };
}
