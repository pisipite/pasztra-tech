import { parseAirQualityApi, parseAirQualityArchive } from "./air-quality.mjs";
import { PERSONAL_SENSOR_SOURCE as source } from "./data-sources/personal-sensor-source.mjs";

const dayMs = 86_400_000;
const dayOf = (time) => new Date(time).toISOString().slice(0, 10);
const station = { id: source.pmStationId, sensorType: "SDS011" };

function pmPoints(points, now, day) {
  return points.filter((p) => (p.pm10 != null || p.pm25 != null)
    && Date.parse(p.timestamp) <= now && (!day || p.timestamp.startsWith(day + "T")))
    .map(({ timestamp, pm10, pm25 }) => ({ timestamp, pm10, pm25 }));
}

// Keep live acquisition independent of both archives. Failed/empty closed days
// stay pending; a missing file must neither erase measurements nor block newer days.
export async function collectPersonalPm(now, read, previous, lastPmAt) {
  const liveTask = (async () => {
    const url = new URL(station.id + "/", source.pmLiveBase);
    const rows = parseAirQualityApi(await (await read(url)).json());
    return pmPoints(rows.filter((s) => s.id === station.id && s.sensorType.toLowerCase() === "sds011")
      .flatMap((s) => s.points), now);
  })().catch((err) => { console.warn("Sensor.Community élő PM:", err.message); return []; });

  const midnight = Date.parse(dayOf(now) + "T00:00:00Z");
  const last = Date.parse(lastPmAt);
  const initial = Math.min(midnight - 7 * dayMs, Number.isFinite(last) ? last : midnight);
  const start = Math.max(midnight - (source.retentionDays - 1) * dayMs,
    Date.parse(previous?.since) || Date.parse(dayOf(initial)));
  const since = dayOf(start);
  const days = Object.fromEntries(Object.entries(previous?.days ?? {}).filter(([day]) => day >= since && day < dayOf(now)));
  const pending = [];
  for (let time = midnight - dayMs; time >= start; time -= dayMs) {
    const day = dayOf(time);
    if (days[day] !== "done" && !(Date.parse(days[day]) > now)) pending.push(day);
  }
  // At most two closed UTC days per run. Prioritize untried days over retries.
  pending.sort((a, b) => Number(!!days[a]) - Number(!!days[b]));
  const archives = await Promise.all(pending.slice(0, 2).map(async (day) => {
    const url = new URL(day + "/" + day + "_sds011_sensor_" + station.id + ".csv", source.pmArchiveBase);
    try {
      const { points } = parseAirQualityArchive(await (await read(url)).text(), station);
      const accepted = pmPoints(points, now, day);
      if (!accepted.length) throw new Error("Nincs érvényes PM-mérés.");
      days[day] = "done";
      return accepted;
    } catch (err) {
      days[day] = new Date(now.getTime() + 6 * 3_600_000).toISOString();
      console.warn("Sensor.Community PM-archívum (%s): %s", day, err.message);
      return [];
    }
  }));
  return { live: await liveTask, archived: archives.flat(), state: { since, days } };
}
