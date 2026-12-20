import { Fragment, useMemo, useState, type CSSProperties } from "react";
import { BackToTop } from "../../components/BackToTop";
import { dateInputValue, isCurrentPeriod, periodLabel } from "../../dateUtils";
import { formatNumber } from "../../formatUtils";
import { connectedSampleGap, observationSegments } from "../../observationQuality";
import { dateParts, dateTimeFormatter } from "../../timeZone";
import type { PeriodKey } from "../../types";
import { usePeriodSelection } from "../../usePeriodSelection";
import { batterySensorPoints, goveeSensorPoints, recentSensorTrend, sensorChartData, sensorMetricGroup, thermostatSensorPoints } from "./sensorData";
import { PersonalSensorPlot } from "./PersonalSensorPlot";
import { SensorGroupPicker } from "./SensorGroupPicker";
import type { SensorPlotGroup } from "./sensorPlot";
import { SensorClimateHighlights } from "./SensorClimateHighlights";
import { absoluteHumidityPoints, currentHumidity } from "./humidity";
import { lastDailyParticulate, PARTICULATE_LIMITS, PARTICULATE_SOURCES, pm10DailyLimit, pm10LimitForDay, WHO_PM25_DAILY_GUIDELINE } from "./particulateReference";
import type { OutdoorSensorMetric, SensorMetric } from "./types";
import type { PersonalSensorFeed } from "./usePersonalSensor";
import "./personalSensor.css";

type Metric<Key extends SensorMetric = SensorMetric> = { key: Key; label: string; shortLabel?: string; unit: string; color: string; decimals: number };
const METRICS: Metric<OutdoorSensorMetric>[] = [
  { key: "pm25", label: "PM2,5", unit: "µg/m³", color: "var(--personal-pm25)", decimals: 1 },
  { key: "pm10", label: "PM10", unit: "µg/m³", color: "var(--personal-pm10)", decimals: 1 },
  { key: "temperature", label: "Kinti hőmérséklet", shortLabel: "Kint", unit: "°C", color: "var(--personal-pm25)", decimals: 1 },
  { key: "humidity", label: "Kinti páratartalom", shortLabel: "Kint", unit: "%", color: "var(--personal-humidity)", decimals: 1 },
  { key: "pressure", label: "Légnyomás", unit: "hPa", color: "var(--personal-pressure)", decimals: 1 },
];
const THERMOSTAT_METRIC: Metric = { key: "indoorTemperature", label: "Nagyház hőmérséklet", shortLabel: "Nagyház", unit: "°C", color: "var(--atlas-plum)", decimals: 1 };
const GOVEE_TEMPERATURE: Metric = { key: "goveeTemperature", label: "Kisház hőmérséklet", shortLabel: "Kisház", unit: "°C", color: "var(--atlas-teal)", decimals: 1 };
const GOVEE_HUMIDITY: Metric = { key: "goveeHumidity", label: "Kisház páratartalom", shortLabel: "Kisház", unit: "%", color: "var(--atlas-teal)", decimals: 1 };
const ABSOLUTE_HUMIDITY: Metric[] = [
  { key: "absoluteHumidity", label: "Kinti abszolút páratartalom", shortLabel: "Kint", unit: "g/m³", color: "var(--atlas-slate)", decimals: 1 },
  { key: "goveeAbsoluteHumidity", label: "Kisház abszolút páratartalom", shortLabel: "Kisház", unit: "g/m³", color: "var(--atlas-clay)", decimals: 1 },
];
const BATTERY_TEMPERATURE: Metric = { key: "batteryTemperature", label: "Akkumulátor-hőmérséklet", shortLabel: "Akku", unit: "°C", color: "var(--atlas-ochre)", decimals: 1 };
const EXPLANATIONS: Record<SensorMetric, string> = {
  pm25: "A legfeljebb 2,5 mikrométeres lebegő részecskék tömege egy köbméter levegőben. A szenzor tájékoztató mérést ad, nem hatósági minősítést.",
  pm10: "A legfeljebb 10 mikrométeres lebegő részecskék tömege egy köbméter levegőben. Ebbe a PM2,5 részecskék is beletartoznak, ezért a két értéket nem kell összeadni.",
  temperature: "A BME280 szenzor közelében mért levegő hőmérséklete. Az elhelyezés és a napsütés is befolyásolhatja az értéket.",
  humidity: "A levegő relatív páratartalma: azt mutatja, mennyire van közel a levegő a telítettséghez. A hőmérséklet változásával is módosulhat.",
  pressure: "A szenzor helyén mért légnyomás hektopascalban. Ez nem a tengerszintre átszámított időjárási érték.",
  indoorTemperature: "A Smart Life termosztát által jelentett hőmérséklet. Ez a mért érték, nem a beállított célhőmérséklet; az oldal nem vezérli a termosztátot.",
  goveeTemperature: "A Govee mérő helyén mért levegő hőmérséklete. Az időpont azt mutatja, mikor kérdeztük le az értéket.",
  goveeHumidity: "A Govee mérő helyén mért relatív páratartalom. Az eredmény a kültéri BME280 méréstől független.",
  absoluteHumidity: "Egy köbméter kinti levegőben lévő vízgőz tömege. A BME280 egyszerre mért hőmérsékletéből és relatív páratartalmából számoljuk.",
  goveeAbsoluteHumidity: "Egy köbméter levegőben lévő vízgőz tömege a Kisházban. A Govee hőmérsékletéből és relatív páratartalmából számoljuk. Az időpont a lekérdezésé.",
  batteryTemperature: "A Sungrow akkumulátor iSolarCloudban jelentett hőmérséklete, nem a helyiség levegőjéé. A napi görbe a mérési időpontokat használja, a részleteknél az időpont külön látszik.",
};
const PERIODS: Array<{ key: PeriodKey; label: string }> = [
  { key: "day", label: "Nap" }, { key: "week", label: "Hét" }, { key: "month", label: "Hónap" },
  { key: "year", label: "Év" }, { key: "custom", label: "Egyéb" },
];
const CHART_TITLES = {
  particulate: "Szálló por", temperature: "Hőmérséklet", humidity: "Relatív páratartalom",
  absoluteHumidity: "Abszolút páratartalom", pressure: "Légnyomás",
};
const measuredTime = dateTimeFormatter({ month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const fullDate = dateTimeFormatter({ year: "numeric", month: "short", day: "numeric" });
const safeTime = (value?: string | null) => value && Number.isFinite(Date.parse(value)) ? measuredTime.format(new Date(value)) : "—";

type Props = { sensor: PersonalSensorFeed; loading: boolean; refreshLabel: string; onRefresh: () => void };

export function PersonalSensor({ sensor, loading, refreshLabel, onRefresh }: Props) {
  const { data, clock, busy, message, refreshLocal } = sensor;
  const selection = usePeriodSelection();
  const { period, anchor, customStart, customEnd } = selection;
  const [group, setGroup] = useState<SensorPlotGroup>("particulate");
  const [hidden, setHidden] = useState<SensorMetric[]>([]);
  const [openInfo, setOpenInfo] = useState<SensorMetric | null>(null);
  function toggleMetric(key: SensorMetric) {
    setOpenInfo(null);
    setHidden((keys) => keys.includes(key) ? keys.filter((item) => item !== key) : [...keys, key]);
  }
  const isTemperatureView = group === "temperature";
  const isAbsolute = group === "absoluteHumidity";
  const { readings, ventilation } = currentHumidity(data, clock);
  const chart = useMemo(() => sensorChartData(
    isAbsolute ? absoluteHumidityPoints(data?.points ?? [], "absoluteHumidity", clock) : data?.points ?? [],
    period, anchor, customStart, customEnd, clock), [isAbsolute, data, period, anchor, customStart, customEnd, clock]);
  const thermostat = data?.thermostat;
  const thermostatReadings = thermostat?.points;
  const thermostatLatest = thermostatReadings?.at(-1);
  const indoorPoints = useMemo(() => thermostatSensorPoints(thermostatReadings ?? [], clock), [thermostatReadings, clock]);
  const indoorChart = useMemo(() => sensorChartData(indoorPoints, period, anchor, customStart, customEnd, clock), [indoorPoints, period, anchor, customStart, customEnd, clock]);
  const govee = Array.isArray(data?.govee?.points) ? data.govee : undefined;
  const goveeReadings = govee?.points;
  const goveeLatest = goveeReadings?.at(-1);
  const goveePoints = useMemo(() => goveeSensorPoints(goveeReadings ?? [], clock), [goveeReadings, clock]);
  const goveeChart = useMemo(() => sensorChartData(
    isAbsolute ? absoluteHumidityPoints(goveePoints, "goveeAbsoluteHumidity", clock) : goveePoints,
    period, anchor, customStart, customEnd, clock), [isAbsolute, goveePoints, period, anchor, customStart, customEnd, clock]);
  const batteryReadings = data?.batteryTemperatureChart;
  const batteryPoints = useMemo(() => batterySensorPoints(Array.isArray(batteryReadings) ? batteryReadings : [], clock), [batteryReadings, clock]);
  const batteryChart = useMemo(() => sensorChartData(isTemperatureView ? batteryPoints : [], period, anchor, customStart, customEnd, clock),
    [isTemperatureView, batteryPoints, period, anchor, customStart, customEnd, clock]);
  const lastBatteryPoint = batteryPoints.at(-1);
  const batteryLatest = lastBatteryPoint?.batteryTemperature === undefined ? undefined
    : { timestamp: lastBatteryPoint.timestamp, value: lastBatteryPoint.batteryTemperature };
  const dailyParticulate = useMemo(() => ({
    pm25: lastDailyParticulate(data?.points ?? [], "pm25", chart.start, chart.end, clock, data?.bucketMinutes ?? 10),
    pm10: lastDailyParticulate(data?.points ?? [], "pm10", chart.start, chart.end, clock, data?.bucketMinutes ?? 10),
  }), [data, chart.start, chart.end, clock]);
  const trends = useMemo(() => Object.fromEntries(METRICS.map((metric) => [metric.key,
    recentSensorTrend(data?.points ?? [], metric.key, data?.latest?.[metric.key], clock),
  ])) as Record<OutdoorSensorMetric, ReturnType<typeof recentSensorTrend>>, [data, clock]);
  const isParticulate = group === "particulate";
  const metricCards = [
    ...METRICS, ...(thermostat ? [THERMOSTAT_METRIC] : []),
    ...(govee ? [GOVEE_TEMPERATURE, GOVEE_HUMIDITY] : []), BATTERY_TEMPERATURE, ...ABSOLUTE_HUMIDITY,
  ].filter(({ key }) => sensorMetricGroup(key) === group);
  const visible = metricCards.filter(({ key }) => !hidden.includes(key));
  const chartByMetric: Partial<Record<SensorMetric, typeof chart>> = {
    indoorTemperature: indoorChart, goveeTemperature: goveeChart, goveeHumidity: goveeChart,
    goveeAbsoluteHumidity: goveeChart, batteryTemperature: batteryChart,
  };
  const series = visible.map(({ key, color }) => {
    const { data: points, gapMs, resolution } = chartByMetric[key] ?? chart;
    const bridgeGaps = key === "indoorTemperature" || key === "goveeTemperature" || key === "goveeHumidity" || isAbsolute;
    const maxGap = resolution !== "sample" ? gapMs : key === "batteryTemperature" ? connectedSampleGap(points, 5 * 60_000, 15 * 60_000)
      : bridgeGaps && key !== "absoluteHumidity" ? 30 * 60_000 : gapMs;
    return { key, color, data: points, segments: observationSegments(points, (point) => point[key], maxGap), bridgeGaps };
  });
  const hasBridgedGaps = series.some(({ bridgeGaps, segments }) => bridgeGaps && segments.length > 1);
  const indoorTrend = thermostat?.status === "ok" ? recentSensorTrend(indoorPoints, "indoorTemperature", thermostatLatest, clock) : null;
  const batteryTrend = recentSensorTrend(batteryPoints, "batteryTemperature", batteryLatest, clock);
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
        <div className="period-tabs" role="tablist" aria-label="A szenzor időszaka">{PERIODS.map((item) => <button key={item.key} role="tab" aria-selected={period === item.key} className={period === item.key ? "active" : ""} onClick={() => selection.selectPeriod(item.key)}>{item.label}</button>)}</div>
        <div className="period-stepper"><button onClick={() => selection.step(-1)} aria-label="Előző időszak">←</button><strong>{periodLabel(period, anchor, customStart, customEnd)}</strong><button onClick={() => selection.step(1)} disabled={period !== "custom" && isCurrentPeriod(period, anchor)} aria-label="Következő időszak">→</button></div>
        {period === "custom" && <div className="custom-range period-control-stack__custom"><label><span>Kezdőnap</span><input type="date" value={customStart} max={customEnd} onChange={(event) => selection.setCustomRange(event.target.value, customEnd)} /></label><span aria-hidden="true">→</span><label><span>Zárónap</span><input type="date" value={customEnd} min={customStart} max={dateInputValue(new Date())} onChange={(event) => selection.setCustomRange(customStart, event.target.value)} /></label></div>}
      </div>
    </div>
    {(message || data?.error) && <p className="personal-sensor__message" role="status">{message || "A forrás nem válaszolt teljesen; a korábban rögzített mérések láthatók."}</p>}
    <div className="personal-sensor__summary">
      <SensorClimateHighlights data={data} clock={clock} ventilation={message ? null : ventilation} />
      <button className="refresh-button" disabled={busy || loading} onClick={import.meta.env.DEV ? refreshLocal : onRefresh}><span aria-hidden="true">↻ </span>{busy ? "Frissítés…" : import.meta.env.DEV ? "Frissítés" : refreshLabel}</button>
    </div>
    <div className="personal-sensor__chart-head">
      <h3>{CHART_TITLES[group]} alakulása</h3>
      <SensorGroupPicker group={group} onSelect={(next) => { setGroup(next); setOpenInfo(null); }} />
    </div>
    <PersonalSensorPlot key={`${group}:${period}:${chart.start}:${chart.end}`} period={period} anchor={anchor}
      bounds={chart} resolution={chart.resolution} group={group} visible={visible} series={series} hasBridgedGaps={hasBridgedGaps} />
    <div className="personal-sensor__metrics" role="group" aria-label="Adatsorok be- és kikapcsolása">
      {metricCards.map((metric) => {
        const { key } = metric;
        const isBattery = key === "batteryTemperature";
        const isIndoor = key === "indoorTemperature";
        const derived = key === "absoluteHumidity" || key === "goveeAbsoluteHumidity";
        const isGovee = key === "goveeTemperature" || key === "goveeHumidity" || key === "goveeAbsoluteHumidity";
        const latest = derived ? readings[key]
          : isGovee ? goveeLatest && { timestamp: goveeLatest.timestamp, value: key === "goveeTemperature" ? goveeLatest.temperature : goveeLatest.humidity }
          : isIndoor ? thermostatLatest : isBattery ? batteryLatest : data?.latest?.[key];
        const timestamp = latest && Number.isFinite(Date.parse(latest.timestamp)) ? Date.parse(latest.timestamp) : NaN;
        const valid = latest && Number.isFinite(latest.value) && Number.isFinite(timestamp) && timestamp <= clock;
        const maxAge = isGovee ? 45 : isIndoor ? thermostat?.maxAgeMinutes ?? 45 : 30;
        const old = valid && (clock - timestamp > maxAge * 60_000 || (isIndoor && thermostat?.status !== "ok")
          || (isGovee && govee?.status !== "ok") || (key === "absoluteHumidity" && data?.status !== "ok"));
        const timeLabel = old ? "Korábbi" : isGovee ? "Lekérdezve" : isIndoor ? "Jelentve" : derived ? "Számított" : "Mérés";
        const missing = isBattery ? "Nincs iSolarCloud-mérés" : isGovee ? "Nincs Govee-adat"
          : isIndoor ? "Nincs termosztátjelentés" : derived ? "Nincs mérési pár" : "Nincs mérés";
        const isSelected = !hidden.includes(key);
        const trend = derived || isGovee ? null : isIndoor ? indoorTrend : isBattery ? batteryTrend : trends[key];
        const rounded = trend ? Number(trend.delta.toFixed(1)) : 0;
        const trendUnit = metric.key === "humidity" ? "százalékpont" : metric.unit;
        const trendText = !trend ? "— Nincs elég friss adat · kb. 1 óra"
          : rounded === 0 ? "→ Közel változatlan · kb. 1 óra"
            : `${rounded > 0 ? "↑ +" : "↓ −"}${formatNumber(Math.abs(rounded), 1)} ${trendUnit} · kb. 1 óra`;
        const trendLabel = !trend ? "Nincs elegendő friss mérés az egyórás változáshoz."
          : rounded === 0 ? "Az utóbbi körülbelül egy órában közel változatlan."
            : `${rounded > 0 ? "Emelkedett" : "Csökkent"} ${formatNumber(Math.abs(rounded), 1)} ${trendUnit} értékkel körülbelül egy óra alatt.`;
        const infoId = `sensor-info-${metric.key}`;
        return <div key={key} className={`personal-sensor__metric${isSelected ? " is-selected" : ""}${openInfo === key ? " is-info-open" : ""}`}
          style={{ "--series-color": metric.color } as CSSProperties} onKeyDown={(event) => { if (event.key === "Escape") setOpenInfo(null); }}>
          <button type="button" className="personal-sensor__metric-select" aria-pressed={isSelected}
            title={isSelected ? "Elrejtés a grafikonon" : "Megjelenítés a grafikonon"} onClick={() => toggleMetric(key)}>
            <span>
              <i aria-hidden="true" />
              {metric.shortLabel ? <>
                <span className="personal-sensor__long-label">{metric.label}</span>
                <span className="personal-sensor__short-label" aria-hidden="true">{metric.shortLabel}</span>
              </> : metric.label}
            </span>
            <strong>{valid ? formatNumber(latest.value, metric.decimals) : "—"}<small>{metric.unit}</small></strong>
            <small>{valid ? `${timeLabel} · ${measuredTime.format(new Date(timestamp))}` : missing}</small>
            {!derived && !isGovee && (!isBattery || trend) && <small className={`personal-sensor__trend${trend ? "" : " is-unavailable"}`} aria-label={trendLabel} title={trend ? `Összehasonlított mérések: ${safeTime(trend.from)} – ${safeTime(trend.to)} (bolgár idő).` : undefined}>{trendText}</small>}
          </button>
          <button type="button" className="personal-sensor__metric-info" aria-label={`${metric.label} magyarázata`} aria-expanded={openInfo === metric.key} aria-controls={openInfo === metric.key ? infoId : undefined} onClick={() => setOpenInfo(openInfo === metric.key ? null : metric.key)}>i</button>
          {openInfo === metric.key && <div className="personal-sensor__info-panel" id={infoId} role="note"><strong>{metric.label}</strong><p>{EXPLANATIONS[metric.key]}</p>{!isGovee && !derived && <p>Az egyórás nyíl két tényleges mérés különbségét jelzi.</p>}</div>}
        </div>;
      })}
    </div>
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
    {hasBridgedGaps && <p className="personal-sensor__footnote">A szaggatott szakaszokon nincs mérési adat.</p>}
  </article>;
}
