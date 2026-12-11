import { Fragment, useCallback, useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { AtlasArea, AtlasHatch, AtlasPlotFrame } from "../../components/AtlasPlot";
import { BackToTop } from "../../components/BackToTop";
import { DATA_FILES } from "../../config/dataFiles";
import { dataFileUrl, fetchFreshJson } from "../../dashboardApi";
import { dateInputValue, isCurrentPeriod, periodLabel } from "../../dateUtils";
import { formatNumber } from "../../formatUtils";
import { observationSegments } from "../../observationQuality";
import { dateParts, dateTimeFormatter, dayTicks } from "../../timeZone";
import type { PeriodKey } from "../../types";
import { usePeriodSelection } from "../../usePeriodSelection";
import { goveeSensorPoints, recentSensorTrend, sensorChartData, sensorChartReadout, thermostatSensorPoints } from "./sensorData";
import { SensorClimateHighlights } from "./SensorClimateHighlights";
import { lastDailyParticulate, PARTICULATE_LIMITS, PARTICULATE_SOURCES, pm10DailyLimit, pm10LimitForDay, WHO_PM25_DAILY_GUIDELINE } from "./particulateReference";
import type { OutdoorSensorMetric, PersonalSensorData, SensorMetric } from "./types";
import "./personalSensor.css";

type Metric<Key extends SensorMetric = SensorMetric> = { key: Key; label: string; unit: string; color: string; decimals: number };
const METRICS: Metric<OutdoorSensorMetric>[] = [
  { key: "pm25", label: "PM2,5", unit: "µg/m³", color: "var(--personal-pm25)", decimals: 1 },
  { key: "pm10", label: "PM10", unit: "µg/m³", color: "var(--personal-pm10)", decimals: 1 },
  { key: "temperature", label: "Hőmérséklet", unit: "°C", color: "var(--personal-pm25)", decimals: 1 },
  { key: "humidity", label: "Páratartalom", unit: "%", color: "var(--personal-humidity)", decimals: 1 },
  { key: "pressure", label: "Légnyomás", unit: "hPa", color: "var(--personal-pressure)", decimals: 1 },
];
const THERMOSTAT_METRIC: Metric = { key: "indoorTemperature", label: "Benti hőmérséklet", unit: "°C", color: "var(--atlas-plum)", decimals: 1 };
const GOVEE_TEMPERATURE: Metric = { key: "goveeTemperature", label: "Govee hőmérséklet", unit: "°C", color: "var(--atlas-teal)", decimals: 1 };
const GOVEE_HUMIDITY: Metric = { key: "goveeHumidity", label: "Govee páratartalom", unit: "%", color: "var(--atlas-teal)", decimals: 1 };
const metricGroup = (key: SensorMetric) => {
  if (key === "pm25" || key === "pm10") return "particulate";
  if (key === "indoorTemperature" || key === "goveeTemperature") return "temperature";
  return key === "goveeHumidity" ? "humidity" : key;
};
const EXPLANATIONS: Record<SensorMetric, string> = {
  pm25: "A legfeljebb 2,5 mikrométeres lebegő részecskék tömege egy köbméter levegőben. A szenzor tájékoztató mérést ad, nem hatósági minősítést.",
  pm10: "A legfeljebb 10 mikrométeres lebegő részecskék tömege egy köbméter levegőben. Ebbe a PM2,5 részecskék is beletartoznak, ezért a két értéket nem kell összeadni.",
  temperature: "A BME280 szenzor közelében mért levegő hőmérséklete. Az elhelyezés és a napsütés is befolyásolhatja az értéket.",
  humidity: "A levegő relatív páratartalma: azt mutatja, mennyire van közel a levegő a telítettséghez. A hőmérséklet változásával is módosulhat.",
  pressure: "A szenzor helyén mért légnyomás hektopascalban. Ez nem a tengerszintre átszámított időjárási érték.",
  indoorTemperature: "A Smart Life termosztát által jelentett hőmérséklet. Ez a mért érték, nem a beállított célhőmérséklet; az oldal nem vezérli a termosztátot.",
  goveeTemperature: "A Govee mérő helyén mért levegő hőmérséklete. Az időpont azt mutatja, mikor kérdeztük le az értéket.",
  goveeHumidity: "A Govee mérő helyén mért relatív páratartalom. Az eredmény a kültéri BME280 méréstől független.",
};
const PERIODS: Array<{ key: PeriodKey; label: string }> = [
  { key: "day", label: "Nap" }, { key: "week", label: "Hét" }, { key: "month", label: "Hónap" },
  { key: "year", label: "Év" }, { key: "custom", label: "Egyéb" },
];
const measuredTime = dateTimeFormatter({ month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const shortDate = dateTimeFormatter({ month: "short", day: "numeric" });
const fullDate = dateTimeFormatter({ year: "numeric", month: "short", day: "numeric" });
const safeTime = (value?: string | null) => value && Number.isFinite(Date.parse(value)) ? measuredTime.format(new Date(value)) : "—";

type Props = { endpoint: string; loading: boolean; refreshLabel: string; onRefresh: () => void };

export function PersonalSensor({ endpoint, loading, refreshLabel, onRefresh }: Props) {
  const hatchId = useId();
  const selection = usePeriodSelection();
  const { period, anchor, customStart, customEnd } = selection;
  const [data, setData] = useState<PersonalSensorData | null>(null);
  const [selected, setSelected] = useState<SensorMetric>("pm25");
  const [openInfo, setOpenInfo] = useState<SensorMetric | null>(null);
  const [hovered, setHovered] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [clock, setClock] = useState(() => Date.now());
  const [viewWidth, setViewWidth] = useState(1000);
  const chartRef = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    try {
      const url = import.meta.env.DEV
        ? new URL(`${import.meta.env.BASE_URL}data/${DATA_FILES.personalSensor}`, window.location.href)
        : dataFileUrl(endpoint || "./data/dashboard-{range}.json", DATA_FILES.personalSensor);
      const next = await fetchFreshJson<PersonalSensorData>(url);
      if (typeof next.sensorId !== "string" || !Array.isArray(next.points)) throw new Error("Érvénytelen szenzoradat.");
      setData(next);
      setMessage("");
    } catch { setMessage("A saját szenzor adatai most nem érhetők el; az utolsó ismert értékek maradnak láthatók."); }
  }, [endpoint]);

  useEffect(() => {
    const initial = window.setTimeout(() => { void load(); }, 0);
    const timer = window.setInterval(() => { setClock(Date.now()); void load(); }, 60_000);
    return () => { window.clearTimeout(initial); window.clearInterval(timer); };
  }, [load]);

  const refresh = async () => {
    if (!import.meta.env.DEV) { onRefresh(); return; }
    setBusy(true);
    try {
      const response = await fetch(`${import.meta.env.BASE_URL}__personal-sensor/refresh`, { method: "POST" });
      if (!response.ok) throw new Error("A helyi lekérdezés nem sikerült.");
      await load();
      setClock(Date.now());
    } catch { setMessage("A szenzor most nem frissíthető; az utolsó ismert értékek maradnak láthatók."); }
    finally { setBusy(false); }
  };

  const chart = useMemo(() => sensorChartData(data?.points ?? [], period, anchor, customStart, customEnd, clock), [data, period, anchor, customStart, customEnd, clock]);
  const thermostat = data?.thermostat;
  const thermostatReadings = thermostat?.points;
  const thermostatLatest = thermostatReadings?.at(-1);
  const indoorPoints = useMemo(() => thermostatSensorPoints(thermostatReadings ?? [], clock), [thermostatReadings, clock]);
  const indoorChart = useMemo(() => sensorChartData(indoorPoints, period, anchor, customStart, customEnd, clock), [indoorPoints, period, anchor, customStart, customEnd, clock]);
  const govee = Array.isArray(data?.govee?.points) ? data.govee : undefined;
  const goveeReadings = govee?.points;
  const goveeLatest = goveeReadings?.at(-1);
  const goveePoints = useMemo(() => goveeSensorPoints(goveeReadings ?? [], clock), [goveeReadings, clock]);
  const goveeChart = useMemo(() => sensorChartData(goveePoints, period, anchor, customStart, customEnd, clock), [goveePoints, period, anchor, customStart, customEnd, clock]);
  const dailyParticulate = useMemo(() => ({
    pm25: lastDailyParticulate(data?.points ?? [], "pm25", chart.start, chart.end, clock, data?.bucketMinutes ?? 10),
    pm10: lastDailyParticulate(data?.points ?? [], "pm10", chart.start, chart.end, clock, data?.bucketMinutes ?? 10),
  }), [data, chart.start, chart.end, clock]);
  const trends = useMemo(() => Object.fromEntries(METRICS.map((metric) => [metric.key,
    recentSensorTrend(data?.points ?? [], metric.key, data?.latest?.[metric.key], clock),
  ])) as Record<OutdoorSensorMetric, ReturnType<typeof recentSensorTrend>>, [data, clock]);
  const group = metricGroup(selected);
  const isParticulate = group === "particulate";
  const showThermostat = Boolean(thermostat && group === "temperature");
  const showGovee = Boolean(govee && (group === "temperature" || group === "humidity"));
  const metricCards = METRICS.flatMap<Metric>((metric) => {
    if (metric.key === "temperature" && (thermostat || govee)) return [
      { ...metric, label: "Kinti hőmérséklet" }, ...(thermostat ? [THERMOSTAT_METRIC] : []), ...(govee ? [GOVEE_TEMPERATURE] : []),
    ];
    if (metric.key === "humidity" && govee) return [{ ...metric, label: "Kinti páratartalom" }, GOVEE_HUMIDITY];
    return [metric];
  });
  const visible = metricCards.filter(({ key }) => metricGroup(key) === group);
  const plotFor = (key: SensorMetric) => key === "indoorTemperature" ? indoorChart
    : key === "goveeTemperature" || key === "goveeHumidity" ? goveeChart : chart;
  const series = visible.map(({ key, color }) => {
    const { data: points, gapMs, resolution } = plotFor(key);
    const slowerSource = key === "indoorTemperature" || key === "goveeTemperature" || key === "goveeHumidity";
    const maxGap = slowerSource && resolution === "sample" ? 30 * 60_000 : gapMs;
    return { key, color, data: points, segments: observationSegments(points, (point) => point[key], maxGap) };
  });
  const hasIndoorGaps = series.some(({ key, segments }) => key === "indoorTemperature" && segments.length > 1);
  const hoverPoints = sensorChartReadout(series);
  const indoorTrend = thermostat?.status === "ok" ? recentSensorTrend(indoorPoints, "indoorTemperature", thermostatLatest, clock) : null;
  const amounts = series.flatMap(({ key, data: points }) => points.flatMap((point) => {
    const range = point.ranges?.[key], value = point[key];
    return range ? [range.min, range.max] : value === undefined ? [] : [value];
  }));
  const hasMeasurements = amounts.length > 0;
  useEffect(() => {
    const surface = chartRef.current;
    if (!hasMeasurements || !surface) return;
    // Fit the SVG coordinates to the paper on narrow screens so the text is
    // drawn at a readable size instead of scaling a desktop plot down.
    const observer = new ResizeObserver(() => setViewWidth(Math.max(260, Math.min(1000, surface.clientWidth))));
    observer.observe(surface);
    return () => observer.disconnect();
  }, [hasMeasurements]);
  const compactPlot = viewWidth < 580;
  const width = viewWidth, height = compactPlot ? 221 : 285;
  const left = selected === "pressure" ? (compactPlot ? 50 : 64) : (compactPlot ? 38 : 64);
  const right = compactPlot ? 12 : 24, top = compactPlot ? 19 : 27, bottom = height - 57;
  const span = Math.max(1, chart.end - chart.start);
  const x = (timestamp: string) => left + (Date.parse(timestamp) - chart.start) / span * (width - left - right);
  const low = amounts.length ? Math.min(...amounts) : 0, high = amounts.length ? Math.max(...amounts) : 1;
  const margin = Math.max((high - low) * .12, selected === "pressure" ? .5 : 1);
  const minimum = isParticulate ? 0 : low - margin;
  const maximum = Math.max(minimum + 1, high + margin);
  const y = (value: number) => bottom - (value - minimum) / (maximum - minimum) * (bottom - top);
  const active = hoverPoints.find((point) => point.timestamp === hovered);
  const pointerMove = (event: PointerEvent<SVGSVGElement>) => {
    if (!hoverPoints.length) return;
    const transform = event.currentTarget.getScreenCTM();
    if (!transform) return;
    const cursor = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse()).x;
    const closest = hoverPoints.reduce((best, point) => Math.abs(x(point.timestamp) - cursor) < Math.abs(x(best.timestamp) - cursor) ? point : best);
    setHovered(Math.abs(x(closest.timestamp) - cursor) < (width - left - right) * .02 ? closest.timestamp : null);
  };
  const dateIntervals = compactPlot ? 3 : 4;
  const ticks = period === "day" ? dayTicks(anchor).filter((_, index, all) => !compactPlot || index % 2 === 0 || index === all.length - 1)
    : Array.from({ length: dateIntervals + 1 }, (_, index) => {
      const ratio = index / dateIntervals;
      return { ratio, label: shortDate.format(new Date(chart.start + span * ratio - (ratio === 1 ? 1 : 0))) };
    });
  const columns = ticks.map(({ ratio }) => left + ratio * (width - left - right));
  const lastUpdate = data?.updatedAt && Number.isFinite(Date.parse(data.updatedAt)) ? Date.parse(data.updatedAt) : NaN;
  const fresh = Number.isFinite(lastUpdate) && clock - lastUpdate <= 30 * 60_000 && clock >= lastUpdate;
  const dailyLimit = dailyParticulate.pm10.dayStart === null ? pm10DailyLimit(dateParts(chart.start).year) : pm10LimitForDay(dailyParticulate.pm10.dayStart);
  const particulateRows = [
    { label: "PM2,5", result: dailyParticulate.pm25, referenceLabel: "WHO-ajánlás · 24 óra", reference: WHO_PM25_DAILY_GUIDELINE, note: "Nem jogszabályi határérték." },
    { label: "PM10", result: dailyParticulate.pm10, referenceLabel: "EU-határérték · 24 óra", reference: dailyLimit.pm10Daily, note: "A határérték évente korlátozott számú napon léphető túl." },
  ];

  return <article className="personal-sensor card" id="sajat-szenzor">
    <div className="section-header">
      <div className="section-header__lead"><div className="section-kicker"><p className="eyebrow">Saját szenzor</p><BackToTop /></div><h2>Környezeti mérések</h2><p className="personal-sensor__status"><span className={fresh ? "is-fresh" : ""} />{data ? fresh ? "Friss mérés" : "Korábbi mérés" : "Adatkapcsolat ellenőrzése"} · {data?.sensorName ?? "SDS011 + BME280"}</p></div>
      <div className="period-control-stack section-header__tools">
        <div className="period-tabs" role="tablist" aria-label="A szenzor időszaka">{PERIODS.map((item) => <button key={item.key} role="tab" aria-selected={period === item.key} className={period === item.key ? "active" : ""} onClick={() => { selection.selectPeriod(item.key); setHovered(null); }}>{item.label}</button>)}</div>
        <div className="period-stepper"><button onClick={() => { selection.step(-1); setHovered(null); }} aria-label="Előző időszak">←</button><strong>{periodLabel(period, anchor, customStart, customEnd)}</strong><button onClick={() => { selection.step(1); setHovered(null); }} disabled={period !== "custom" && isCurrentPeriod(period, anchor)} aria-label="Következő időszak">→</button></div>
        {period === "custom" && <div className="custom-range period-control-stack__custom"><label><span>Kezdőnap</span><input type="date" value={customStart} max={customEnd} onChange={(event) => selection.setCustomRange(event.target.value, customEnd)} /></label><span aria-hidden="true">→</span><label><span>Zárónap</span><input type="date" value={customEnd} min={customStart} max={dateInputValue(new Date())} onChange={(event) => selection.setCustomRange(customStart, event.target.value)} /></label></div>}
      </div>
    </div>
    <div className="personal-sensor__intro"><button className="refresh-button" disabled={busy || loading} onClick={() => void refresh()}><span aria-hidden="true">↻ </span>{busy ? "Frissítés…" : import.meta.env.DEV ? "Frissítés" : refreshLabel}</button></div>
    {(message || data?.error) && <p className="personal-sensor__message" role="status">{message || "A forrás nem válaszolt teljesen; a korábban rögzített mérések láthatók."}</p>}
    <SensorClimateHighlights data={data} clock={clock} />
    <div className={`personal-sensor__metrics${thermostat ? " has-thermostat" : ""}${govee ? " has-govee" : ""}`} aria-label="Mért értékek">
      {metricCards.map((metric) => {
        const { key } = metric;
        const isIndoor = key === "indoorTemperature";
        const isGovee = key === "goveeTemperature" || key === "goveeHumidity";
        const latest = isGovee ? goveeLatest && { timestamp: goveeLatest.timestamp, value: key === "goveeTemperature" ? goveeLatest.temperature : goveeLatest.humidity }
          : isIndoor ? thermostatLatest : data?.latest?.[key];
        const timestamp = latest && Number.isFinite(Date.parse(latest.timestamp)) ? Date.parse(latest.timestamp) : NaN;
        const valid = latest && Number.isFinite(latest.value) && Number.isFinite(timestamp) && timestamp <= clock;
        const maxAge = isGovee ? 45 : isIndoor ? thermostat?.maxAgeMinutes ?? 45 : 30;
        const old = valid && (clock - timestamp > maxAge * 60_000 || (isIndoor && thermostat?.status !== "ok") || (isGovee && govee?.status !== "ok"));
        const isSelected = visible.some(({ key }) => key === metric.key);
        const trend = isGovee ? null : isIndoor ? indoorTrend : trends[key];
        const rounded = trend ? Number(trend.delta.toFixed(1)) : 0;
        const trendUnit = metric.key === "humidity" ? "százalékpont" : metric.unit;
        const trendText = !trend ? "— Nincs elég friss adat · kb. 1 óra"
          : rounded === 0 ? "→ Közel változatlan · kb. 1 óra"
            : `${rounded > 0 ? "↑ +" : "↓ −"}${formatNumber(Math.abs(rounded), 1)} ${trendUnit} · kb. 1 óra`;
        const trendLabel = !trend ? "Nincs elegendő friss mérés az egyórás változáshoz."
          : rounded === 0 ? "Az utóbbi körülbelül egy órában közel változatlan."
            : `${rounded > 0 ? "Emelkedett" : "Csökkent"} ${formatNumber(Math.abs(rounded), 1)} ${trendUnit} értékkel körülbelül egy óra alatt.`;
        const infoId = `sensor-info-${metric.key}`;
        return <div key={metric.key} className={`personal-sensor__metric${isSelected ? " is-selected" : ""}${openInfo === metric.key ? " is-info-open" : ""}`} onKeyDown={(event) => { if (event.key === "Escape") setOpenInfo(null); }}>
          <button type="button" className="personal-sensor__metric-select" aria-pressed={isSelected} onClick={() => { setSelected(metric.key); setHovered(null); setOpenInfo(null); }}>
            <span><i style={{ backgroundColor: metric.color }} />{metric.label}</span>
            <strong>{valid ? formatNumber(latest.value, metric.decimals) : "—"}<small>{metric.unit}</small></strong>
            <small>{valid ? `${old ? "Korábbi · " : isGovee ? "Lekérdezve · " : isIndoor ? "Jelentve · " : "Mérés · "}${measuredTime.format(new Date(timestamp))}` : isGovee ? "Nincs Govee-adat" : isIndoor ? "Nincs termosztátjelentés" : "Nincs mérés"}</small>
            {isGovee ? <small>{govee?.room || govee?.model}</small> : <small className={`personal-sensor__trend${trend ? "" : " is-unavailable"}`} aria-label={trendLabel} title={trend ? `Összehasonlított mérések: ${safeTime(trend.from)} – ${safeTime(trend.to)} (bolgár idő).` : undefined}>{trendText}</small>}
          </button>
          <button type="button" className="personal-sensor__metric-info" aria-label={`${metric.label} magyarázata`} aria-expanded={openInfo === metric.key} aria-controls={openInfo === metric.key ? infoId : undefined} onClick={() => setOpenInfo(openInfo === metric.key ? null : metric.key)}>i</button>
          {openInfo === metric.key && <div className="personal-sensor__info-panel" id={infoId} role="note"><strong>{metric.label}</strong><p>{EXPLANATIONS[metric.key]}</p>{!isGovee && <p>Az egyórás nyíl két tényleges mérés különbségét jelzi.</p>}</div>}
        </div>;
      })}
    </div>
    <div className="personal-sensor__chart-head"><div><h3>{isParticulate ? "Szálló por" : group === "temperature" ? showThermostat && !govee ? "Kinti és benti hőmérséklet" : "Hőmérséklet" : group === "humidity" ? "Páratartalom" : "Légnyomás"} alakulása</h3><span>{period === "month" ? "Napi átlag · sáv: mért minimum–maximum" : chart.resolution === "sample" ? "10 perces idősávok utolsó értéke" : chart.resolution === "hour" ? "Óránkénti átlag" : "Napi átlag"}</span></div><div className="personal-sensor__legend">{visible.map((metric) => <span key={metric.key}><i style={{ backgroundColor: metric.color }} />{metric.label}</span>)}</div></div>
    {!hasMeasurements ? <div className="personal-sensor__empty atlas-chart">Erre az időszakra nincs mért adat.</div> : <div ref={chartRef} className="personal-sensor__chart atlas-chart">
      <div className="personal-sensor__readout">{active ? <>
        <strong>{chart.resolution === "day" ? fullDate.format(new Date(active.timestamp)) : `Idősáv kezdete: ${safeTime(active.timestamp)}`}</strong>
        {visible.map(({ key, label, unit }) => {
          const value = active[key], range = active.ranges?.[key];
          return <span key={key}>{label}: {value === undefined ? "nincs mérés" : range
            ? `átlag ${formatNumber(value, 1)} ${unit} · min. ${formatNumber(range.min, 1)} / max. ${formatNumber(range.max, 1)} ${unit}`
            : `${formatNumber(value, 1)} ${unit}`}</span>;
        })}
      </> : <span>Mutass vagy érints az ábrára a részletekért.</span>}</div>
      <svg className={compactPlot ? "personal-sensor__plot--compact" : undefined} viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`${visible.map((metric) => metric.label).join(" és ")} időbeli alakulása; ${hasIndoorGaps ? "a szaggatott benti szakaszok mérési hézagok" : "az adathiányok üresek"}`} onPointerMove={pointerMove} onPointerDown={pointerMove} onPointerLeave={() => setHovered(null)}>
        {period === "month" && <AtlasHatch id={hatchId} />}
        <AtlasPlotFrame left={left} top={top} right={width - right} bottom={bottom} columns={columns} />
        {[0, .5, 1].map((ratio) => { const value = minimum + (maximum - minimum) * ratio; return <g key={ratio}><line x1={left} x2={width - right} y1={y(value)} y2={y(value)} className="personal-sensor__grid" /><text x={left - 12} y={y(value) + 4} textAnchor="end" className="personal-sensor__axis">{formatNumber(value, 1)}</text></g>; })}
        {series.map(({ key, color, segments }) => <Fragment key={key}>
          {key === "indoorTemperature" && segments.slice(1).map(([next], index) => {
            // Connect only existing endpoints. Hover, min–max bands and summaries
            // continue to use measured data, with no samples added in the gaps.
            const previous = segments[index].at(-1)!;
            return <line key={`gap-${index}`} x1={x(previous.point.timestamp)} y1={y(previous.value)} x2={x(next.point.timestamp)} y2={y(next.value)} stroke={color} strokeWidth="2" strokeDasharray="5 4" opacity=".65" vectorEffect="non-scaling-stroke" aria-hidden="true" />;
          })}
          {segments.map((segment, index) => {
            const range = segment[0].point.ranges?.[key];
            const firstX = x(segment[0].point.timestamp);
            const polygon = (edge: "min" | "max", entries: typeof segment) => entries.map(({ point, value }) => `${x(point.timestamp)},${y(point.ranges?.[key]?.[edge] ?? value)}`).join(" ");
            return <g key={index}>
              {range && (segment.length > 1
                ? <AtlasArea shape={{ points: `${polygon("max", segment)} ${polygon("min", [...segment].reverse())}` }} color={color} hatchId={hatchId} />
                : <line x1={firstX} x2={firstX} y1={y(range.min)} y2={y(range.max)} stroke={color} strokeWidth="5" opacity=".25" vectorEffect="non-scaling-stroke" />)}
              {segment.length > 1
                ? <polyline points={segment.map(({ point, value }) => `${x(point.timestamp)},${y(value)}`).join(" ")} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                : <circle cx={firstX} cy={y(segment[0].value)} r="4" fill={color} />}
            </g>;
          })}
        </Fragment>)}
        {active && <line x1={x(active.timestamp)} x2={x(active.timestamp)} y1={top} y2={bottom} className="personal-sensor__cursor" />}
        {ticks.map((tick, index) => <text key={index} x={columns[index]} y={bottom + 25} textAnchor={index === 0 ? "start" : index === ticks.length - 1 ? "end" : "middle"} className="personal-sensor__axis">{tick.label}</text>)}
        <text x={left} y={height - 9} className="personal-sensor__axis">{visible[0].unit} · bolgár idő</text>
      </svg>
    </div>}
    {isParticulate && <section className="personal-sensor__reference" aria-label="Szálló por napi átlagai és viszonyítási értékei">
      <div className="personal-sensor__reference-summary">
        {particulateRows.map((row) => <Fragment key={row.label}>
          <div className="personal-sensor__reference-reading">
            <span>{row.label} · becsült napi átlag</span>
            {row.result.average === null ? <strong>Nem számítható</strong> : <strong>{formatNumber(row.result.average, 1)} <small>µg/m³</small></strong>}
            <small>{row.result.dayStart === null ? "Az időszakban még nincs lezárt nap." : `${fullDate.format(new Date(row.result.dayStart))} · ${formatNumber(row.result.coverage * 100, 0)}% adatlefedettség`}</small>
          </div>
          <div className="personal-sensor__reference-limit">
            <span>{row.label} · {row.referenceLabel}</span>
            <strong>{formatNumber(row.reference, 0)} <small>µg/m³</small></strong>
            <small>{row.result.average === null ? "Az összevetéshez legalább 75% lefedettség kell." : `A becsült napi átlag ${row.result.average > row.reference ? "felette van" : row.result.average === row.reference ? "eléri" : "alatta van"}.`} {row.note}</small>
          </div>
        </Fragment>)}
      </div>
      <details className="personal-sensor__reference-details">
        <summary>Határértékek és értelmezés</summary>
        <div className="personal-sensor__reference-content">
          <h4>Mit mutatnak a fenti értékek?</h4>
          <p>A bal oldalon a kiválasztott időszak utolsó lezárt bolgár naptári napjának becsült átlaga látható. A jobb oldalon a PM2,5-höz a WHO napi ajánlása, a PM10-hez az EU napi határértéke szerepel. A pillanatnyi mérés, a napi átlag és az éves átlag nem ugyanaz.</p>
          <p>Az átlag a rendelkezésre álló 10 perces mérésekből készül. Csak akkor jelenítjük meg, ha az adott napon az idősávok legalább 75%-ában van mérés. Ez az oldal saját, tájékoztató szabálya, nem helyettesíti a hatósági adatminőségi követelményeket; a folyamatban lévő nap még nem kap napi átlagot.</p>

          <h4>Uniós határértékek</h4>
          <p>A táblázat napi és naptári éves átlagokra vonatkozik, nem egy-egy pillanatnyi értékre. Minden szám µg/m³-ben értendő.</p>
          <table className="personal-sensor__limits">
            <caption>Az uniós határértékek összehasonlítása</caption>
            <thead><tr><th scope="col">Szennyező és időtáv</th><th scope="col">2029 végéig</th><th scope="col">2030-tól</th></tr></thead>
            <tbody>
              <tr><th scope="row">PM2,5 · napi átlag</th><td>Nincs uniós napi határérték</td><td><strong>{PARTICULATE_LIMITS.from2030.pm25Daily}</strong><small>Legfeljebb {PARTICULATE_LIMITS.from2030.pm10Days} nap/év lehet felette.</small></td></tr>
              <tr><th scope="row">PM2,5 · éves átlag</th><td><strong>{PARTICULATE_LIMITS.current.pm25Annual}</strong></td><td><strong>{PARTICULATE_LIMITS.from2030.pm25Annual}</strong></td></tr>
              <tr><th scope="row">PM10 · napi átlag</th><td><strong>{PARTICULATE_LIMITS.current.pm10Daily}</strong><small>Legfeljebb {PARTICULATE_LIMITS.current.pm10Days} nap/év lehet felette.</small></td><td><strong>{PARTICULATE_LIMITS.from2030.pm10Daily}</strong><small>Legfeljebb {PARTICULATE_LIMITS.from2030.pm10Days} nap/év lehet felette.</small></td></tr>
              <tr><th scope="row">PM10 · éves átlag</th><td><strong>{PARTICULATE_LIMITS.current.pm10Annual}</strong></td><td><strong>{PARTICULATE_LIMITS.from2030.pm10Annual}</strong></td></tr>
            </tbody>
          </table>
          <p>A bolgár hatóság a PM2,5-re külön {PARTICULATE_LIMITS.bulgarianIndicativePm25Annual} µg/m³-es indikatív éves értéket is feltüntet. Ez tájékoztató érték, nem azonos a {PARTICULATE_LIMITS.current.pm25Annual} µg/m³-es uniós éves határértékkel.</p>
          <p>A napi határérték feletti napok száma egész évre vonatkozik: egyetlen magas napi átlag önmagában nem jelenti az éves megengedett napok számának túllépését.</p>

          <h4>WHO-ajánlás a PM2,5-re</h4>
          <p>A WHO 24 órás ajánlása {WHO_PM25_DAILY_GUIDELINE} µg/m³. Ez egészségügyi irányérték, nem jogszabályi határérték. Az ajánlás az év napi átlagainak 99. percentilisét használja: ez nagyjából évi 3–4 ennél magasabb napnak felel meg. Egyetlen nap átlaga nem az éves percentilis.</p>
          <p>A saját szenzor tájékoztató mérése nem hatósági értékelés vagy riasztás. Egy érték alatt sem feltétlenül kockázatmentes a levegő.</p>
          <p>Forrás: <a href={PARTICULATE_SOURCES.bulgaria} target="_blank" rel="noreferrer">bolgár légminőségi rendelet</a> · <a href={PARTICULATE_SOURCES.eu} target="_blank" rel="noreferrer">EU 2024/2881 irányelv</a> · <a href={PARTICULATE_SOURCES.who} target="_blank" rel="noreferrer">WHO-ajánlás</a>.</p>
        </div>
      </details>
    </section>}
    {showThermostat && <p className="personal-sensor__footnote">Termosztát: Smart Life / Tuya. {hasIndoorGaps && "A szaggatott vonal két mérés közötti adathiányt jelöl. "}Lekérdezés: {safeTime(thermostat?.checkedAt)} · bolgár idő.</p>}
    {showGovee && <p className="personal-sensor__footnote">Govee{govee?.model ? ` ${govee.model}` : ""}{govee?.room ? ` · ${govee.room}` : ""}. Az ábrán a Govee-lekérdezés ideje szerepel; a mérési időpontot az API nem közli. {govee?.status !== "ok" && (govee?.status === "stale" ? "A korábbi értékek látszanak. " : "Még nincs elérhető adat. ")}</p>}
    <p className="personal-sensor__footnote">Forrás: <a href={data?.sourceUrl ?? "https://sensor.community/"} target="_blank" rel="noreferrer">Madavi{data?.sensorId ? ` · ${data.sensorId}` : ""}</a>. A Sensor.Community érzékelő saját mérései; a légnyomás nem tengerszintre átszámított. {chart.resolution !== "sample" && "Az átlagok a rendelkezésre álló mintákból készülnek. "}{showThermostat ? "A kinti adathiányok helye üres. " : "Az adathiányokat nem kötjük össze. "}{data?.points.length ? `Az első tárolt idősáv: ${safeTime(data.points[0].timestamp)}. ` : ""}Lekérdezés: {safeTime(data?.checkedAt)} · bolgár idő.</p>
  </article>;
}
