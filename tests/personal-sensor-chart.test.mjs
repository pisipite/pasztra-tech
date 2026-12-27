import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import ts from "typescript";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { calendarDate } from "../shared/timeZone.mjs";

async function moduleUrl(path, replacements) {
  const source = await readFile(new URL(path, import.meta.url), "utf8");
  let output = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } }).outputText;
  for (const [key, value] of Object.entries(replacements)) output = output.replaceAll(`"${key}"`, JSON.stringify(value));
  return `data:text/javascript;base64,${Buffer.from(output).toString("base64")}`;
}
const timeUrl = new URL("../shared/timeZone.mjs", import.meta.url).href;
const climateUrl = new URL("../shared/climateValidity.mjs", import.meta.url).href;
const insightsUrl = new URL("../shared/climateInsights.mjs", import.meta.url).href;
const humidityUrl = await moduleUrl("../src/blocks/personal-sensor/humidity.ts", { "../../../shared/climateInsights.mjs": insightsUrl });
const { absoluteHumidityPoints, currentHumidity } = await import(humidityUrl);
const dateUrl = await moduleUrl("../src/dateUtils.ts", { "./timeZone": timeUrl });
const sensorUrl = await moduleUrl("../src/blocks/personal-sensor/sensorData.ts", {
  "../../timeZone": timeUrl, "../../dateUtils": dateUrl, "../../../shared/climateValidity.mjs": climateUrl,
});
const { currentTemperatures, sensorChartData, recentSensorTrend, thermostatSensorPoints, goveeSensorPoints, batterySensorPoints, sensorChartReadout, sensorMetricGroup, temperatureSlotReadout } = await import(sensorUrl);
const plotHelpers = await moduleUrl("../src/blocks/personal-sensor/sensorPlot.ts", {
  "../../observationQuality": await moduleUrl("../src/observationQuality.ts", {}),
});
const { closestSensorPoint, finishSensorGesture, moveSensorGesture, panSensorPlot, sensorPlotSeries, sensorValueAxis, startSensorGesture, timeAt, zoomSensorPlot } = await import(plotHelpers);
const jsxModules = { "react": import.meta.resolve("react"), "react/jsx-runtime": import.meta.resolve("react/jsx-runtime") };
const csvUrl = await moduleUrl("../src/chartCsv.ts", { "./timeZone": timeUrl });
const { csvColumn, chartCsvText } = await import(csvUrl);
const buttonUrl = await moduleUrl("../src/components/ChartCsvButton.tsx", { ...jsxModules, "../chartCsv": csvUrl });
const { SensorGroupPicker, personalSensorGroups } = await import(await moduleUrl("../src/blocks/personal-sensor/SensorGroupPicker.tsx", jsxModules));
const formatUrl = await moduleUrl("../src/formatUtils.ts", { "./timeZone": timeUrl });
const { SensorClimateHighlights } = await import(await moduleUrl("../src/blocks/personal-sensor/SensorClimateHighlights.tsx", {
  ...jsxModules, "./humidity": humidityUrl, "../../../shared/climateInsights.mjs": insightsUrl, "../../formatUtils": formatUrl,
}));
const { PersonalSensorPlot, SensorReadoutFields } = await import(await moduleUrl("../src/blocks/personal-sensor/PersonalSensorPlot.tsx", {
  ...jsxModules,
  "../../components/ChartCsvButton": buttonUrl, "../../chartCsv": csvUrl,
  "../../components/AtlasPlot": await moduleUrl("../src/components/AtlasPlot.tsx", jsxModules),
  "../../formatUtils": formatUrl,
  "../../timeZone": timeUrl, "./sensorData": sensorUrl, "./sensorPlot": plotHelpers,
}));
const points = [
  { timestamp: "2026-10-30T10:00:00Z", pm25: 0, temperature: 0, pressure: 1000 },
  { timestamp: "2026-10-30T10:10:00Z", pm25: 6, temperature: 2 },
  { timestamp: "2026-10-30T12:00:00Z", humidity: 50 },
  { timestamp: "2026-10-31T10:00:00Z", pm25: 99 },
];
const anchor = calendarDate(2026, 10, 30, 12);
const now = Date.parse("2026-10-30T13:00:00Z");

test("chart CSV aligns visible columns by actual instant, including the repeated Sofia hour", () => {
  const first = "2026-10-25T00:15:00Z", second = "2026-10-25T01:15:00Z";
  const value = (p) => p.value;
  const contents = chartCsvText([
    csvColumn("T (°C)", [{ timestamp: second, value: -1.25 }, { timestamp: first, value: 0 }], value),
    csvColumn('Pára; "mért" (%)', [{ timestamp: second, value: NaN }, { timestamp: first, value: 84.5 }], value),
    csvColumn("Akku (%)", [{ timestamp: "2026-10-25T00:16:00Z", value: 47 }], value),
  ]);
  assert.equal(contents, '\uFEFFIdőpont (bolgár idő);UTC-eltolás;T (°C);"Pára; ""mért"" (%)";Akku (%)\r\n'
    + '2026-10-25 03:15:00;GMT+03:00;0;84,5;\r\n2026-10-25 03:16:00;GMT+03:00;;;47\r\n'
    + '2026-10-25 03:15:00;GMT+02:00;-1,25;;\r\n');
});

test("ventilation compares dew points, not relative humidity, and skips unreliable pairs", () => {
  const date = (minutes) => new Date(now - minutes * 60_000).toISOString();
  const sample = (value) => ({ timestamp: date(4), value });
  const data = {
    status: "ok", latest: { temperature: sample(0), humidity: sample(90) },
    govee: { status: "ok", points: [{ timestamp: date(6), temperature: 20, humidity: 50 }] },
  };
  const { readings, ventilation } = currentHumidity(data, now);
  assert.equal(ventilation.effect, "dry");
  assert.ok(readings.absoluteHumidity.value < readings.goveeAbsoluteHumidity.value);
  assert.equal(readings.goveeAbsoluteHumidity.timestamp, date(6));
  const check = (inside) => currentHumidity({ ...data, govee: { ...data.govee, points: [{ ...data.govee.points[0], ...inside }] } }, now).ventilation;
  assert.equal(check({ temperature: 0, humidity: 50 }).effect, "humidify");
  assert.equal(check({ temperature: 1, humidity: 89 }).effect, "neutral");
  assert.equal(check({ timestamp: date(20) }), null);
  assert.equal(check({ timestamp: date(-1) }), null);
  assert.equal(check({ humidity: 0 }), null);
  assert.equal(currentHumidity(data, now + 31 * 60_000).ventilation, null);
  assert.equal(currentHumidity({ ...data, status: "stale" }, now).ventilation, null);
  assert.equal(currentHumidity({ ...data, status: "stale", climateFresh: true }, now).ventilation.effect, "dry");
  assert.equal(currentHumidity({ ...data, status: "ok", climateFresh: false }, now).ventilation, null);
  assert.equal(currentHumidity({ ...data, govee: { ...data.govee, status: "stale" } }, now).ventilation, null);
  assert.equal(currentHumidity({ ...data, govee: undefined }, now).ventilation, null);
  assert.equal(currentHumidity(null, now).ventilation, null);
  const incomplete = currentHumidity({ ...data, latest: { ...data.latest, humidity: { value: 90, timestamp: date(8) } } }, now);
  assert.equal(incomplete.readings.absoluteHumidity, undefined);
  assert.equal(incomplete.ventilation, null);
});

test("the dew point dropdown shows the Kisház estimate independently of outdoor readings", () => {
  const date = (minutes) => new Date(now - minutes * 60_000).toISOString();
  const inside = { temperature: 20, humidity: 50, timestamp: date(5) };
  const data = { status: "unavailable", latest: {}, govee: { status: "ok", points: [inside] } };
  const render = (snapshot) => renderToStaticMarkup(createElement(SensorClimateHighlights, {
    data: snapshot, clock: now, ...currentHumidity(snapshot, now),
  })).split("</details>")[0];
  assert.equal(currentHumidity(data, now).ventilation, null);
  assert.match(render(data), /Kint: <strong>Nincs friss adat<\/strong> · Kisház: <strong>9,3 °C/);
  const check = (point, status = "ok") => render({ ...data, govee: { status, points: [point] } });
  assert.match(check({ ...inside, temperature: 0, humidity: 100 }), /Kisház: <strong>0(?:,0)? °C/);
  for (const timestamp of [date(46), date(-1)]) {
    assert.match(check({ ...inside, timestamp }), /Kisház: <strong>Nincs friss adat/);
  }
  assert.match(check(inside, "stale"), /Kisház: <strong>Nincs friss adat/);
  assert.match(render({ latest: { temperature: { value: 20, timestamp: date(1) }, humidity: { value: 50, timestamp: date(1) } } }),
    /Kint: <strong>9,3 °C<\/strong> · Kisház: <strong>Nincs friss adat/);
});

test("the cover uses the temperature and clock from each source without treating absence as zero", () => {
  const outsideAt = "2026-10-30T12:50:00Z", largeHouseAt = "2026-10-30T12:05:00Z", smallHouseAt = "2026-10-30T12:55:00Z";
  const snapshot = {
    checkedAt: "2026-10-30T13:00:00Z",
    latest: { temperature: { value: 0, timestamp: outsideAt } },
    thermostat: { status: "ok", maxAgeMinutes: 45, points: [{ value: 9.3, timestamp: largeHouseAt }] },
    govee: { status: "stale", points: [{ temperature: 7.3, humidity: 62, timestamp: smallHouseAt }] },
  };
  assert.deepEqual(currentTemperatures(snapshot, now), {
    outside: { value: 0, timestamp: outsideAt, stale: false },
    largeHouse: { value: 9.3, timestamp: largeHouseAt, stale: true },
    smallHouse: { value: 7.3, timestamp: smallHouseAt, stale: true },
  });
  assert.deepEqual(currentTemperatures(null, now), { outside: null, largeHouse: null, smallHouse: null });
  assert.equal(currentTemperatures(snapshot, Date.parse(outsideAt) - 1).outside, null, "future readings stay empty");
  assert.equal(currentTemperatures({ ...snapshot, govee: { ...snapshot.govee, status: "ok" } }, now).smallHouse.stale, false);
});

test("daily chart keeps real zero values and never adds missing or future points", () => {
  const result = sensorChartData(points, "day", anchor, "", "", now);
  assert.equal(result.resolution, "sample");
  assert.equal(result.data.length, 3);
  assert.equal(result.data[0].pm25, 0);
  assert.equal(result.data[0].temperature, 0);
  assert.equal(result.data[2].pm25, undefined);
});

test("weekly and monthly averages only use the available values", () => {
  const week = sensorChartData(points, "week", anchor, "", "", now);
  assert.equal(week.resolution, "hour");
  assert.equal(week.data[0].pm25, 3);
  assert.equal(week.data[0].temperature, 1);
  assert.equal(week.data[1].pm25, undefined);
  assert.equal(week.data[0].ranges, undefined);
  const month = sensorChartData(points, "month", anchor, "", "", now);
  assert.equal(month.resolution, "day");
  assert.equal(month.data[0].humidity, 50);
  assert.equal(month.data[0].pm25, 3);
  assert.deepEqual(month.data[0].ranges, {
    pm25: { min: 0, max: 6 }, temperature: { min: 0, max: 2 },
    humidity: { min: 50, max: 50 }, pressure: { min: 1000, max: 1000 },
  });
});

test("one-hour change compares matching real samples and accepts zero Celsius", () => {
  const end = Date.parse("2026-10-30T12:00:00Z");
  const history = Array.from({ length: 7 }, (_, index) => {
    const timestamp = new Date(end - (6 - index) * 10 * 60_000).toISOString();
    return { timestamp, temperature: index, humidity: 60 - index, observedAt: { temperature: timestamp, humidity: timestamp } };
  });
  const latestTemp = { value: 6, timestamp: history.at(-1).observedAt.temperature };
  const latestHumidity = { value: 54, timestamp: history.at(-1).observedAt.humidity };
  assert.equal(recentSensorTrend(history, "temperature", latestTemp, end).delta, 6);
  assert.equal(recentSensorTrend(history, "humidity", latestHumidity, end).delta, -6);
  assert.equal(recentSensorTrend(history, "temperature", { ...latestTemp, value: 0 }, end), null, "the displayed value must match the latest stored measurement");
  assert.equal(recentSensorTrend(history, "temperature", latestTemp, end + 31 * 60_000), null, "stale measurements do not get a current arrow");
  assert.equal(recentSensorTrend(history, "temperature", latestTemp, end - 1), null, "future samples are rejected");
  assert.equal(recentSensorTrend(history.filter((_, index) => index < 2 || index > 4), "temperature", latestTemp, end), null, "large gaps suppress the trend");
  assert.equal(recentSensorTrend(history.slice(2), "temperature", latestTemp, end), null, "the baseline must be close to an hour ago");
  assert.equal(recentSensorTrend(history.map(({ observedAt, ...point }) => point), "temperature", latestTemp, end), null, "bucket time is not the real measurement time");
});

test("monthly ranges use Bulgarian calendar boundaries and skip future observations", () => {
  const data = [
    { timestamp: "2026-10-15T20:50:00Z", temperature: -1 },
    { timestamp: "2026-10-15T21:00:00Z", temperature: 0, humidity: 55 },
    { timestamp: "2026-10-15T21:10:00Z", temperature: 3, humidity: 45, observedAt: { humidity: "2026-10-15T21:19:00Z" } },
  ];
  const month = sensorChartData(data, "month", anchor, "", "", Date.parse("2026-10-15T21:12:00Z"));
  assert.deepEqual(month.data.map((point) => [point.timestamp, point.temperature, point.ranges]), [
    ["2026-10-14T21:00:00.000Z", -1, { temperature: { min: -1, max: -1 } }],
    ["2026-10-15T21:00:00.000Z", 1.5, { temperature: { min: 0, max: 3 }, humidity: { min: 55, max: 55 } }],
  ]);
});

test("outdoor and indoor data use a common display time without filling the other source's gaps", () => {
  const indoors = thermostatSensorPoints([
    { timestamp: "2026-10-30T10:01:30Z", value: 9.3 },
    { timestamp: "2026-10-30T10:08:00Z", value: 9.7 },
    { timestamp: "2026-10-30T11:03:00Z", value: 0 },
    { timestamp: "2026-10-30T13:03:00Z", value: 50 },
  ], now);
  assert.equal(indoors.length, 2);
  assert.equal(indoors[0].timestamp, "2026-10-30T10:00:00.000Z");
  assert.equal(indoors[0].observedAt.indoorTemperature, "2026-10-30T10:08:00Z");
  const show = (rows, period) => sensorChartData(rows, period, anchor, "", "", now).data;
  const readout = (period) => sensorChartReadout([
    { key: "temperature", data: show(points, period) }, { key: "indoorTemperature", data: show(indoors, period) },
  ]);
  const day = readout("day");
  assert.deepEqual(day.map((row) => [row.temperature, row.indoorTemperature]), [[0, 9.7], [2, undefined], [undefined, 0]]);
  const month = readout("month");
  assert.deepEqual(month[0].ranges.temperature, { min: 0, max: 2 });
  assert.deepEqual(month[0].ranges.indoorTemperature, { min: 0, max: 9.7 });
});

test("Govee temperatures and humidity share a chart with the right units, preserving each source's gaps", () => {
  const govee = goveeSensorPoints([
    { timestamp: "2026-10-30T10:05:00Z", temperature: 9.3, humidity: 63.6 },
    { timestamp: "2026-10-30T10:09:00Z", temperature: 9.4, humidity: 64 },
    { timestamp: "2026-10-30T11:05:00Z", temperature: 0, humidity: 65 },
    { timestamp: "2026-10-30T12:05:00Z", temperature: 20, humidity: null },
    { timestamp: "2026-10-30T13:05:00Z", temperature: 50, humidity: 70 },
  ], now);
  const show = (rows, period) => sensorChartData(rows, period, anchor, "", "", now).data;
  const outdoorDay = show(points, "day");
  const goveeDay = show(govee, "day");
  assert.deepEqual(sensorChartReadout([
    { key: "temperature", data: outdoorDay }, { key: "goveeTemperature", data: goveeDay },
  ]).map((row) => [row.temperature, row.goveeTemperature, row.goveeHumidity]), [[0, 9.4, undefined], [2, undefined, undefined], [undefined, 0, undefined]]);
  assert.deepEqual(sensorChartReadout([
    { key: "humidity", data: outdoorDay }, { key: "goveeHumidity", data: goveeDay },
  ]).map((row) => [row.humidity, row.goveeHumidity, row.goveeTemperature]), [[undefined, 64, undefined], [undefined, 65, undefined], [50, undefined, undefined]]);
  const month = show(govee, "month");
  assert.deepEqual(month[0].ranges, { goveeTemperature: { min: 0, max: 9.4 }, goveeHumidity: { min: 64, max: 65 } });
});

test("absolute humidity is calculated per original pair, then averaged and plotted on a common axis", () => {
  const outside = absoluteHumidityPoints([
    { timestamp: "2026-10-30T10:00:00.000Z", temperature: 0, humidity: 100 },
    { timestamp: "2026-10-30T10:10:00.000Z", temperature: 20, humidity: 50 },
    { timestamp: "2026-10-30T10:20:00.000Z", temperature: 9, humidity: 40,
      observedAt: { temperature: "2026-10-30T10:21:00Z", humidity: "2026-10-30T10:28:00Z" } },
    { timestamp: "2026-10-30T10:30:00.000Z", humidity: 30 },
    { timestamp: "2026-10-30T10:40:00.000Z", temperature: 10, humidity: 70,
      observedAt: { temperature: "2026-10-30T10:40:00.000Z" } },
    { timestamp: "2026-10-30T13:10:00.000Z", temperature: 10, humidity: 45 },
  ], "absoluteHumidity", now);
  const inside = absoluteHumidityPoints(goveeSensorPoints([
    { timestamp: "2026-10-30T10:02:00Z", temperature: 10, humidity: 70 },
    { timestamp: "2026-10-30T11:05:00Z", temperature: 12, humidity: 75 },
  ], now), "goveeAbsoluteHumidity", now);
  assert.equal(outside.length, 2);
  const chart = (points, period) => sensorChartData(points, period, anchor, "", "", now).data;
  const readout = sensorChartReadout([
    { key: "absoluteHumidity", data: chart(outside, "day") },
    { key: "goveeAbsoluteHumidity", data: chart(inside, "day") },
  ]);
  assert.equal(readout.length, 3);
  assert.ok(Math.abs(readout[0].absoluteHumidity - 4.85) < 0.02);
  assert.ok(Math.abs(readout[0].goveeAbsoluteHumidity - 6.56) < 0.02);
  assert.equal(readout[1].goveeAbsoluteHumidity, undefined);
  assert.equal(readout[2].absoluteHumidity, undefined);
  const [monthly] = chart(outside, "month");
  assert.equal(monthly.absoluteHumidity, (outside[0].absoluteHumidity + outside[1].absoluteHumidity) / 2);
  assert.deepEqual(monthly.ranges.absoluteHumidity, { min: outside[0].absoluteHumidity, max: outside[1].absoluteHumidity });
  assert.equal(sensorMetricGroup("absoluteHumidity"), sensorMetricGroup("goveeAbsoluteHumidity"));
  assert.notEqual(sensorMetricGroup("absoluteHumidity"), sensorMetricGroup("humidity"));
  assert.equal(sensorValueAxis("absoluteHumidity", [0.3, 1]).minimum, 0);
});

test("the value axis includes and labels nearby zero Celsius and 1,000 hPa without duplicate ticks", () => {
  for (const [group, values, reference] of [
    ["temperature", [1.5, 1.9], 0],
    ["temperature", [-1.9, -1.5], 0],
    ["temperature", [0], 0],
    ["pressure", [1004.9, 1006], 1000],
    ["pressure", [994, 995.1], 1000],
    ["pressure", [998, 1005], 1000],
  ]) {
    const axis = sensorValueAxis(group, values);
    assert.equal(axis.reference, reference);
    assert.ok(axis.minimum <= Math.min(reference, ...values) && axis.maximum >= Math.max(reference, ...values));
    assert.equal(axis.ticks.filter((value) => value === reference).length, 1);
    const span = axis.maximum - axis.minimum;
    assert.ok(axis.ticks.every((value) => value === reference || Math.abs(value - reference) >= span * .13));
  }
  assert.equal(sensorValueAxis("temperature", [8, 10]).reference, null);
  assert.equal(sensorValueAxis("pressure", [1014, 1018]).reference, null);
  assert.equal(sensorValueAxis("humidity", [0, 3]).reference, null);
  assert.equal(sensorValueAxis("particulate", [2, 4]).minimum, 0);
  assert.equal(sensorValueAxis("temperature", []).reference, null);
});

test("the zoom keeps its anchor, caps its scale and never pans past the selected period", () => {
  const bounds = { start: 100, end: 3300 };
  const zoomed = zoomSensorPlot(bounds, bounds, 2, .25);
  assert.equal(zoomed.end - zoomed.start, 1600);
  assert.equal(timeAt(zoomed, .25), timeAt(bounds, .25));
  assert.equal(panSensorPlot(bounds, zoomed, -1e6).start, bounds.start);
  assert.equal(panSensorPlot(bounds, zoomed, 1e6).end, bounds.end);
  const maximum = zoomSensorPlot(bounds, zoomed, 1e6);
  assert.equal(maximum.end - maximum.start, 100);
  assert.deepEqual(zoomSensorPlot(bounds, maximum, .01), bounds);
});

test("lifting a tapping finger selects a real nearby observation, while scrolling and cancellation do not select", () => {
  const bounds = { start: 1000, end: 2000 };
  const down = { id: 1, x: 120, y: 120, ratio: .4 };
  const touching = startSensorGesture(null, bounds, down);
  const selection = finishSensorGesture(touching, down, false);
  const readings = [{ time: 1300, temperature: 0 }, { time: 1600, temperature: 2 }];
  assert.deepEqual(selection, { gesture: null, tap: .4 });
  assert.deepEqual(closestSensorPoint(readings, timeAt(bounds, selection.tap)), readings[0]);
  assert.equal(closestSensorPoint(readings, 1400, 30), null); // Mouse hover still respects gaps.
  assert.equal(closestSensorPoint([], 1400), null);
  assert.equal(finishSensorGesture(touching, down, true).tap, null);
  const scrolled = { ...down, y: 160 };
  const moving = moveSensorGesture(touching, bounds, scrolled);
  assert.deepEqual(moving.window, bounds);
  assert.equal(finishSensorGesture(moving, scrolled, false).tap, null);
});

test("a pinch zooms around the two fingers and releasing either one does not select a sample", () => {
  const bounds = { start: 0, end: 3200 };
  const first = { id: 1, x: 100, y: 100, ratio: 1 / 3 };
  const second = { id: 2, x: 200, y: 100, ratio: 2 / 3 };
  const moved = { ...second, x: 300, ratio: 1 };
  const gripping = startSensorGesture(startSensorGesture(null, bounds, first), bounds, second);
  const pinch = moveSensorGesture(gripping, bounds, moved);
  assert.equal(pinch.window.end - pinch.window.start, 1600);
  assert.ok(Math.abs(timeAt(pinch.window, 2 / 3) - timeAt(bounds, .5)) < 1);
  const release = finishSensorGesture(pinch, moved, false);
  assert.equal(release.tap, null);
  assert.equal(finishSensorGesture(release.gesture, first, false).tap, null);
  const drag = moveSensorGesture(startSensorGesture(null, pinch.window, first), bounds, { ...first, x: 160, ratio: 8 / 15 });
  assert.ok(drag.window.start < pinch.window.start);
  assert.equal(finishSensorGesture(drag, { ...first, x: 160, ratio: 8 / 15 }, false).tap, null);
});

test("the battery curve keeps exact times and uses all available readings for the monthly range", () => {
  const first = { timestamp: "2026-10-30T10:02:43.000Z", valueC: -5 }, second = { timestamp: "2026-10-30T10:07:17.000Z", valueC: 0 };
  const battery = batterySensorPoints([first, second, { timestamp: "2026-10-30T13:03:00.000Z", valueC: 12 }], now);
  const day = sensorChartData(battery, "day", anchor, "", "", now);
  assert.deepEqual(day.data.map(({ timestamp, batteryTemperature }) => [timestamp, batteryTemperature]), [[first.timestamp, -5], [second.timestamp, 0]]);
  const month = sensorChartData(battery, "month", anchor, "", "", now);
  assert.equal(month.data[0].batteryTemperature, -2.5);
  assert.deepEqual(month.data[0].ranges.batteryTemperature, { min: -5, max: 0 });
});

test("all four temperatures share a chart with real measurements from the same time slot", () => {
  const [outdoor, largeHouse, smallHouse, battery] = ["temperature", "indoorTemperature", "goveeTemperature", "batteryTemperature"];
  const visible = [
    { key: outdoor, label: "Kinti hőmérséklet", unit: "°C" },
    { key: largeHouse, label: "Nagyház hőmérséklet", unit: "°C" },
    { key: smallHouse, label: "Kisház hőmérséklet", unit: "°C" },
    { key: battery, label: "Akkumulátor-hőmérséklet", unit: "°C" },
  ];
  assert.ok(visible.every(({ key }) => sensorMetricGroup(key) === "temperature"));
  const slot = "2026-10-30T10:00:00.000Z", first = "2026-10-30T10:02:43.000Z", second = "2026-10-30T10:07:17.000Z", later = "2026-10-30T10:10:00.000Z";
  const readings = sensorChartReadout([
    { key: outdoor, data: [{ timestamp: slot, temperature: -2 }, { timestamp: later, temperature: -1 }] },
    { key: largeHouse, data: [{ timestamp: slot, indoorTemperature: 8.5 }] },
    { key: smallHouse, data: [{ timestamp: slot, goveeTemperature: 1.6 }] },
    { key: battery, data: [{ timestamp: first, batteryTemperature: -5 }, { timestamp: second, batteryTemperature: 0 }] },
  ]).map((point) => ({ point, time: Date.parse(point.timestamp) }));
  const readout = temperatureSlotReadout(readings[0], readings);
  assert.deepEqual(visible.map(({ key }) => readout[key]), [-2, 8.5, 1.6, 0]);
  assert.equal(readout.observedAt.batteryTemperature, second);
  assert.equal(temperatureSlotReadout(readings[1], readings).batteryTemperature, -5, "a selected original battery reading wins");
  assert.equal(temperatureSlotReadout(readings[0], readings.slice(0, 2)).batteryTemperature, -5, "the zoom does not read measurements beyond its window");
  assert.equal(temperatureSlotReadout(readings[3], readings).batteryTemperature, undefined, "adjacent slots do not fill a gap");
  assert.equal(readings[0].point.batteryTemperature, undefined, "the merged readout never moves points on the plot");
  const html = renderToStaticMarkup(createElement(SensorReadoutFields, { point: readout, visible, period: "day", resolution: "sample" }));
  assert.match(html, /Idősáv kezdete<\/dt><dd><time[^>]+>okt\. 30\. 12:00<\/time>/);
  assert.match(html, /Akkumulátor-hőmérséklet<\/dt><dd><strong[^>]*>0 °C<\/strong><small[^>]*>Mérés: <time[^>]+>12:07<\/time>/);
});

test("the readout keeps a separate cell for each series, even when a value is missing", () => {
  const visible = [
    { key: "temperature", label: "Kinti hőmérséklet", unit: "°C" },
    { key: "indoorTemperature", label: "Nagyház hőmérséklet", unit: "°C" },
    { key: "goveeTemperature", label: "Kisház hőmérséklet", unit: "°C" },
  ];
  const first = { timestamp: "2026-12-16T08:00:00Z", temperature: -6.5, indoorTemperature: 8.5, goveeTemperature: 1.6 };
  const next = { timestamp: "2026-12-16T08:10:00Z", temperature: 10.1, goveeTemperature: 0 };
  const htmlFor = (point) => renderToStaticMarkup(createElement(SensorReadoutFields, { point, visible, period: "day", resolution: "sample" }));
  const fieldLabels = (html) => Array.from(html.matchAll(/class="personal-sensor__readout-field"><dt>([^<]+)<\/dt>/g), (match) => match[1]);
  const labels = ["Idősáv kezdete", ...visible.map(({ label }) => label)];
  assert.deepEqual(fieldLabels(htmlFor(first)), labels);
  const sparse = htmlFor(next);
  assert.deepEqual(fieldLabels(sparse), labels);
  assert.match(sparse, /dec\. 16\. 10:10<\/time>/);
  assert.match(sparse, /Nagyház hőmérséklet<\/dt><dd><strong[^>]*>Nincs mérés<\/strong>/);
  assert.match(sparse, /Kisház hőmérséklet<\/dt><dd><strong[^>]*>0 °C<\/strong>/);

  const point = { ...next, ranges: { temperature: { min: -2.5, max: 12.4 } } };
  const monthly = renderToStaticMarkup(createElement(SensorReadoutFields, { point, visible, period: "month", resolution: "day" }));
  assert.match(monthly, /min\. -2,5 °C<\/span><span>max\. 12,4 °C/);
  assert.match(monthly, /Nincs mérés<\/strong><div class="personal-sensor__readout-range"><\/div>/);
});

test("personal readings open with temperature; the regional picker keeps dust first", () => {
  const order = (group, groups) => {
    const markup = renderToStaticMarkup(createElement(SensorGroupPicker, { group, groups, onSelect: () => {} }));
    const inputs = markup.match(/<input[^>]+>/g);
    assert.match(inputs[0], /checked/);
    return inputs.map((input) => input.match(/value="([^"]+)"/)[1]);
  };
  assert.deepEqual(order(personalSensorGroups[0].key, personalSensorGroups),
    ["temperature", "humidity", "absoluteHumidity", "pressure", "particulate"]);
  assert.equal(order("particulate")[0], "particulate");
});

test("the sensor picker has five named options, each selecting a single group of compatible measurements", () => {
  const groups = {
    particulate: ["pm25", "pm10"],
    temperature: ["temperature", "indoorTemperature", "goveeTemperature", "batteryTemperature"],
    humidity: ["humidity", "goveeHumidity"],
    absoluteHumidity: ["absoluteHumidity", "goveeAbsoluteHumidity"],
    pressure: ["pressure"],
  };
  for (const [group, metrics] of Object.entries(groups)) {
    assert.ok(metrics.every((key) => sensorMetricGroup(key) === group));
    const html = renderToStaticMarkup(createElement(SensorGroupPicker, { group, onSelect: () => {} }));
    const options = html.match(/<input[^>]+>/g);
    assert.equal(options.length, 5);
    assert.ok(options.every((input) => input.includes('type="radio"') && input.includes('aria-label=')));
    assert.equal(options.filter((input) => input.includes("checked")).length, 1);
    assert.ok(options.find((input) => input.includes("checked")).includes(`value="${group}"`));
  }
});

test("turning off the last curve is different from having no measurements", () => {
  const chart = sensorChartData([], "day", anchor, "", "", now);
  const render = (visible) => renderToStaticMarkup(createElement(PersonalSensorPlot, {
    period: "day", anchor, bounds: chart, resolution: chart.resolution, group: "pressure",
    hasBridgedGaps: false, visible, series: [],
  }));
  assert.match(render([]), /Minden görbe ki van kapcsolva/);
  assert.match(render([{ key: "pressure", label: "Légnyomás", unit: "hPa" }]), /nincs mért adat/);
});

test("outdoor temperature, RH and pressure bridge only missing intervals between real observations", () => {
  for (const [key, unit] of [["temperature", "°C"], ["humidity", "%"], ["pressure", "hPa"]]) {
    const readings = ["10:00", "10:10", "10:30"].map((hhmm, i) => ({
      timestamp: `2026-10-30T${hhmm}:00Z`, [key]: i + 1,
    }));
    const chart = sensorChartData(readings, "day", anchor, "", "", now);
    const line = sensorPlotSeries(key, "blue", chart);
    assert.deepEqual(line.segments.map((seg) => seg.map((p) => p.value)), [[1, 2], [3]]);
    const html = renderToStaticMarkup(createElement(PersonalSensorPlot, {
      period: "day", anchor, bounds: chart, resolution: chart.resolution, group: key,
      visible: [{ key, label: key, unit }], series: [line], hasBridgedGaps: line.bridgeGaps,
    }));
    assert.equal((html.match(/<line[^>]*stroke="blue"[^>]*stroke-dasharray="5 4"/g) ?? []).length, 1);
    assert.match(html, /<polyline[^>]*stroke="blue"/);
    assert.equal(line.data.length, 3, "the dashed connector is not a measurement");
  }
});

test("the idle chart shows zoom controls and reference labels without a measurement banner", () => {
  for (const [group, value, reference, unit] of [["temperature", 1.8, 0, "°C"], ["pressure", 1004, 1000, "hPa"]]) {
    const point = { timestamp: "2026-10-30T10:00:00Z", [group]: value };
    const chart = sensorChartData([point], "day", anchor, "", "", now);
    const html = renderToStaticMarkup(createElement(PersonalSensorPlot, {
      period: "day", anchor, bounds: chart, resolution: chart.resolution, group, hasBridgedGaps: false,
      visible: [{ key: group, label: "Mért érték", unit }],
      series: [{ key: group, color: "blue", data: chart.data, segments: [[{ point, value, index: 0 }]], bridgeGaps: false }],
    }));
    assert.match(html, /aria-label="Nagyítás"/);
    assert.match(html, /<line[^>]*personal-sensor__grid is-reference/);
    assert.match(html, new RegExp(`personal-sensor__axis is-reference">${reference}</text>`));
    assert.match(html, /<\/svg><div class="personal-sensor__readout"><div aria-live="polite"><\/div><\/div>/);
  }
});
