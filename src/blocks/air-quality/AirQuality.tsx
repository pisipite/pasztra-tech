import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { decodeRilaSnapshot } from "../../../shared/rila.mjs";
import { BackToTop } from "../../components/BackToTop";
import { DATA_FILES } from "../../config/dataFiles";
import { dataFileUrl } from "../../dashboardApi";
import { dateInputValue, isCurrentPeriod, periodLabel } from "../../dateUtils";
import { formatNumber } from "../../formatUtils";
import { observationSegments } from "../../observationQuality";
import { usePeriodSelection } from "../../usePeriodSelection";
import { dateTimeFormatter } from "../../timeZone";
import type { PeriodKey } from "../../types";
import { PersonalSensorPlot } from "../personal-sensor/PersonalSensorPlot";
import { SensorGroupPicker } from "../personal-sensor/SensorGroupPicker";
import { useSensorFilters } from "../personal-sensor/useSensorFilters";
import { sensorPeriodBounds } from "../personal-sensor/sensorData";
import { freshness, METRICS, summarizeRegion, townTrend, type Metric, type Town } from "./airQualityData";
import { RilaMap } from "./RilaMap";
import type { AirMetric, AirQualityData } from "./types";
import "./airQuality.css";

const periods: { key: PeriodKey; label: string }[] = [
  { key: "day", label: "Nap" }, { key: "week", label: "Hét" }, { key: "month", label: "Hónap" },
  { key: "year", label: "Év" }, { key: "custom", label: "Egyéb" },
];
const time = dateTimeFormatter({ month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const dateLabel = (value: number | null) => value != null && Number.isFinite(value) ? time.format(value) : "—";

function RegionTable({ towns, onSelect }: { towns: Town[]; onSelect: (id: string, metric: Metric) => void }) {
  return <details className="air-quality__table-details">
    <summary>Települések összehasonlítása · {towns.length}</summary>
    <div className="air-quality__table-scroll">
      <table>
        <thead><tr><th scope="col">Időszakátlag</th>{METRICS.map(({ key, label, unit }) =>
          <th key={key} scope="col">{label} <small>{unit}</small></th>)}</tr></thead>
        <tbody>{towns.map((town) => <tr key={town.id}>
          <th scope="row">{town.name}</th>
          {METRICS.map((metric) => {
            const { key, label, unit } = metric;
            const { value } = town.metrics[key];
            return <td key={key}>{value === null ? "—" :
              <button type="button" onClick={() => onSelect(town.id, metric)}
                aria-label={`${town.name}, ${label}: ${formatNumber(value, 1)} ${unit}`}>{formatNumber(value, 1)}</button>}</td>;
          })}
        </tr>)}</tbody>
      </table>
    </div>
  </details>;
}

type Props = { endpoint: string; enabled: boolean; refreshSeconds: number; refreshVersion: number };

export function AirQuality({ endpoint, enabled, refreshSeconds, refreshVersion }: Props) {
  const selection = usePeriodSelection();
  const { period, anchor, customStart, customEnd } = selection;
  const { group, setGroup, hidden, toggleMetric, showMetric } = useSensorFilters();
  const [preferredMapKey, setPreferredMapKey] = useState<AirMetric>("pm25");
  const available = import.meta.env.DEV || (enabled && Boolean(endpoint));
  const [data, setData] = useState<AirQualityData | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [clock, setClock] = useState(() => Date.now());
  const [selectedTown, setSelectedTown] = useState("pastra");

  useEffect(() => {
    if (!available) return;
    const controller = new AbortController();
    let busy = false;
    const load = async () => {
      if (busy) return;
      busy = true;
      setClock(Date.now());
      try {
        const url = import.meta.env.DEV ? `${import.meta.env.BASE_URL}__rila` : dataFileUrl(endpoint, DATA_FILES.airQuality);
        const response = await fetch(url, { cache: "no-cache", signal: controller.signal });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const next = await decodeRilaSnapshot<AirQualityData>(await response.json());
        if (next.source !== "measured" || !Array.isArray(next.stations)
          || next.stations.some((station) => !Array.isArray(station.points))) throw new Error("Érvénytelen mérési adat.");
        if (!controller.signal.aborted) { setData(next); setClock(Date.now()); setError(""); }
      } catch {
        if (!controller.signal.aborted) setError("A mérések most nem tölthetők be. Ha van korábbi adat, az marad látható.");
      } finally {
        busy = false;
        if (!controller.signal.aborted) setLoading(false);
      }
    };
    void load();
    const timer = window.setInterval(() => void load(), Math.max(60, refreshSeconds || 300) * 1000);
    return () => { controller.abort(); window.clearInterval(timer); };
  }, [endpoint, available, refreshSeconds, refreshVersion]);

  const invalidRange = period === "custom" && (!customStart || !customEnd || customStart > customEnd);
  const [start, end] = sensorPeriodBounds(period, anchor, customStart, customEnd);
  const snapshot = available ? data : null;
  const { towns, sites, freshSites } = useMemo(() =>
    summarizeRegion(snapshot?.stations ?? [], start, invalidRange ? start : end, clock),
    [snapshot, start, end, invalidRange, clock]);
  const selected = towns.find((town) => town.id === selectedTown) ?? towns[0];
  const interval = snapshot?.samplingIntervalMinutes;
  const cards = useMemo(() => METRICS.filter((metric) => metric.group === group).map((metric) => {
    const trend = townTrend(selected, metric.key, start, end, clock, interval);
    const segments = observationSegments(trend.points, (point) => point[metric.key], trend.gap);
    return { metric, trend, segments };
  }), [selected, group, start, end, clock, interval]);
  const active = cards.filter(({ metric }) => !hidden.includes(metric.key));
  const visible = active.map(({ metric }) => metric);
  const mapMetric = visible.find(({ key }) => key === preferredMapKey) ?? visible[0];
  const series = active.map(({ metric, trend, segments }) => ({
    key: metric.key, color: metric.color, data: trend.points, segments, bridgeGaps: true,
  }));
  const hasBridgedGaps = series.some(({ segments }) => segments.length > 1);
  const resolution = cards[0].trend.resolution;
  const groupTitle = group === "particulate" ? "Szálló por" : cards[0].metric.label;
  function selectMeasurement(id: string, metric: Metric) {
    setSelectedTown(id);
    setGroup(metric.group);
    showMetric(metric.key);
    if (metric.group === "particulate") setPreferredMapKey(metric.key);
  }
  const problem = !available ? "A környék mérései élő adatkapcsolattal érhetők el."
    : loading ? "Mérések betöltése…" : error || (!sites ? "Nincs elérhető mérés a környékről."
      : !freshSites ? "Egy órán belül nem érkezett mérés. Az utolsó mentés látható."
      : snapshot?.status !== "ok" ? "A legutóbbi lekérés nem sikerült. A mentett mérések láthatók." : "");

  return (
    <article className="air-quality card" id="szallo-por">
      <div className="section-header">
        <div className="section-header__lead">
          <div className="section-kicker"><p className="eyebrow">Közösségi mérőhálózat</p><BackToTop /></div>
          <h2>Rila és környéke</h2>
          {sites > 0 && <p>{sites} mérőhely · ebből {freshSites} friss · időszakátlagok</p>}
        </div>
        <div className="period-control-stack section-header__tools">
          <div className="period-tabs" role="tablist" aria-label="Rila és környéke időszaka">
            {periods.map((item) => <button key={item.key} role="tab" aria-selected={period === item.key} className={period === item.key ? "active" : ""} onClick={() => selection.selectPeriod(item.key)}>{item.label}</button>)}
          </div>
          <div className="period-stepper">
            <button onClick={() => selection.step(-1)} aria-label="Előző időszak">←</button>
            <strong>{periodLabel(period, anchor, customStart, customEnd)}</strong>
            <button onClick={() => selection.step(1)} disabled={period !== "custom" && isCurrentPeriod(period, anchor)} aria-label="Következő időszak">→</button>
          </div>
          {period === "custom" && <div className="custom-range period-control-stack__custom">
            <label><span>Kezdőnap</span><input type="date" value={customStart} max={customEnd} onChange={(event) => selection.setCustomRange(event.target.value, customEnd)} /></label>
            <span aria-hidden="true">→</span>
            <label><span>Zárónap</span><input type="date" value={customEnd} min={customStart} max={dateInputValue(new Date())} onChange={(event) => selection.setCustomRange(customStart, event.target.value)} /></label>
          </div>}
        </div>
      </div>

      <div className="air-quality__status" role="status">
        {invalidRange ? "Adj meg érvényes kezdő- és zárónapot." : problem}
      </div>
      <div className="personal-sensor__chart-head">
        <h3>{groupTitle} · {cards[0].metric.unit}</h3>
        <SensorGroupPicker group={group} onSelect={setGroup} label="Rila és környéke · mérési adat típusa" />
      </div>
      {selected && <>
        <div className="air-quality__layout">
          <RilaMap towns={towns} metric={mapMetric} visible={visible} onMetric={setPreferredMapKey}
            selectedId={selected.id} onSelect={setSelectedTown} />
          <div className="air-quality__detail">
            <div className="air-quality__heading">
              <h3>{resolution === "hour" ? "Óránkénti" : "Napi"} átlag</h3>
              <select aria-label="Település környéke" value={selected.id} onChange={(event) => setSelectedTown(event.target.value)}>
                {towns.map((town) => <option key={town.id} value={town.id}>{town.name}</option>)}
              </select>
            </div>
            <div className="air-quality__trend">
              <PersonalSensorPlot key={`${selected.id}:${group}:${period}:${start}:${end}`}
                period={period} anchor={anchor} bounds={{ start, end }} resolution={resolution}
                group={group} visible={visible} hasBridgedGaps={hasBridgedGaps} series={series} />
            </div>
            <div className="air-quality__cards" role="group" aria-label={`${selected.name} · adatsorok be- és kikapcsolása`}>
              {cards.map(({ metric: { key, color, label, unit }, trend }) => {
                const { count, value, last, reports } = selected.metrics[key];
                const shown = !hidden.includes(key);
                return <div key={key} className={`personal-sensor__metric${shown ? " is-selected" : ""}`}
                  style={{ "--series-color": color } as CSSProperties}>
                  <button type="button" className="personal-sensor__metric-select" aria-pressed={shown}
                    title={shown ? "Elrejtés a grafikonon" : "Megjelenítés a grafikonon"} onClick={() => toggleMetric(key)}>
                    <span><i aria-hidden="true" />{label}</span>
                    <strong>{value === null ? "—" : formatNumber(value, 1)} <small>{unit}</small></strong>
                    {count ? <>
                      <small>{count} mérő · {dateLabel(last)}</small>
                      <small>{formatNumber(trend.samples)} minta{trend.coverage !== null && ` · ${formatNumber(trend.coverage, 1)}% lefedettség`}</small>
                    </> : <small>{reports.length ? "Nincs időszaki adat" : "Nincs ilyen mérés"}</small>}
                  </button>
                </div>;
              })}
            </div>
            {hasBridgedGaps && <p className="personal-sensor__footnote">A szaggatott szakaszokon nincs mérési adat.</p>}
            {active.map(({ metric: { key, label, unit } }) => {
              const { reports } = selected.metrics[key];
              return reports.length > 0 && <details key={key} className="air-quality__stations">
                <summary>{selected.name} · {label} · mérők állapota ({reports.length})</summary>
                {reports.map(({ station, value, count, latest }) => <div key={station.id}>
                  <a href={`https://maps.sensor.community/#16/${station.latitude}/${station.longitude}`} target="_blank" rel="noreferrer">#{station.id} · {station.sensorType}</a>
                  <strong>{value == null ? "—" : `${formatNumber(value, 1)} ${unit}`}</strong>
                  <small>{freshness(latest, clock)} · utolsó adat: {dateLabel(latest)} · {formatNumber(count)} időszaki minta</small>
                </div>)}
              </details>;
            })}
          </div>
        </div>
        <RegionTable towns={towns} onSelect={selectMeasurement} />
        <details className="air-quality__source">
          <summary>Forrás és számítás · Sensor.Community</summary>
          <p>Az abszolút páratartalmat mérőnként az egyszerre mért hőmérsékletből és relatív páratartalomból számítjuk, majd átlagoljuk. A légnyomás a mérőhelyen érvényes, nincs tengerszintre átszámítva. Az eltérő magasságú helyek értékei ezért különbözhetnek. A hibásnak tűnő, 650–1100 hPa tartományon kívüli adatokat kihagyjuk.</p>
          <p>Az időszakátlagban egy környék minden adatot adó kültéri mérője azonos súlyú. A csempék dátuma az adott időszak utolsó érvényes mérése, bolgár időben. A lefedettség azt mutatja, az eltelt {snapshot?.samplingIntervalMinutes ?? 20} perces idősávok mekkora részében volt mérés. Friss: legfeljebb egyórás adat.</p>
          <p>A vázlatos térképen a pontok a nyilvános, közelítő mérőhelyek. A címkék a legközelebbi jelölt település környékét mutatják. A színskála nem egészségügyi besorolás.</p>
          <p><a href="https://sensor.community/" target="_blank" rel="noreferrer">Sensor.Community</a> / <a href="https://airbg.info/en/" target="_blank" rel="noreferrer">AirBG</a> · <a href="https://archive.sensor.community/" target="_blank" rel="noreferrer">Archívum</a> · <a href="https://opendatacommons.org/licenses/dbcl/1-0/" target="_blank" rel="noreferrer">DbCL v1.0</a> · Települések: <a href="https://www.geonames.org/" target="_blank" rel="noreferrer">GeoNames</a> · Lekérdezés: {dateLabel(Date.parse(snapshot?.checkedAt ?? ""))}</p>
        </details>
      </>}
    </article>
  );
}
