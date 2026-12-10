import { useId, useMemo, useState, type MouseEvent } from "react";
import { AtlasArea, AtlasHatch, AtlasPlotFrame } from "../../components/AtlasPlot";
import { dateFromInput, dateInputValue, DAY_MS, isCurrentPeriod, periodLabel, timestampInPeriod } from "../../dateUtils";
import { householdSummary } from "./householdSummary";
import { latestObservation, observedPoints, observationSegments } from "../../observationQuality";
import { DataFreshness } from "../../components/DataFreshness";
import { ENERGY_SOURCE_COLORS } from "../../config/energyColors";
import { BackToTop } from "../../components/BackToTop";
import { BulgariaPowerPlantMap } from "./BulgariaPowerPlantMap";
import type { BulgariaEnergyMixData, BulgariaEnergyMixPoint, EnergyChartPoint, PeriodKey } from "../../types";
import { usePeriodSelection } from "../../usePeriodSelection";
import { dateKey, dateTimeFormatter, dayFraction, dayTicks as makeDayTicks } from "../../timeZone";

type MixSeriesKey = "nuclear" | "coal" | "gas" | "hydro" | "solar" | "wind" | "other" | "imports";

type Props = {
  data: BulgariaEnergyMixData;
  householdFallback?: EnergyChartPoint[];
};

const periods: { key: PeriodKey; label: string }[] = [
  { key: "day", label: "Nap" },
  { key: "week", label: "Hét" },
  { key: "month", label: "Hónap" },
  { key: "year", label: "Év" },
  { key: "custom", label: "Egyéb" },
];

const series: { key: MixSeriesKey; label: string; color: string; renewable?: boolean }[] = [
  { key: "nuclear", label: "Nukleáris", color: ENERGY_SOURCE_COLORS.nuclear },
  { key: "coal", label: "Szén", color: ENERGY_SOURCE_COLORS.coal },
  { key: "gas", label: "Földgáz", color: ENERGY_SOURCE_COLORS.gas },
  { key: "hydro", label: "Vízenergia", color: ENERGY_SOURCE_COLORS.hydro, renewable: true },
  { key: "solar", label: "Napenergia", color: ENERGY_SOURCE_COLORS.solar, renewable: true },
  { key: "wind", label: "Szélenergia", color: ENERGY_SOURCE_COLORS.wind, renewable: true },
  { key: "other", label: "Egyéb", color: ENERGY_SOURCE_COLORS.other },
  { key: "imports", label: "Import", color: ENERGY_SOURCE_COLORS.imports },
];

const mixKeys = series.map((item) => item.key);
const generationKeys = series.filter((item) => item.key !== "imports").map((item) => item.key);
const loadColor = "var(--atlas-ink)";
const compactNumber = new Intl.NumberFormat("hu-HU", { maximumFractionDigits: 1 });
const hourFormatter = dateTimeFormatter({ hour: "2-digit", minute: "2-digit" });
const dayFormatter = dateTimeFormatter({ month: "short", day: "numeric" });
const weekdayFormatter = dateTimeFormatter({ weekday: "short", day: "numeric" });
const monthFormatter = dateTimeFormatter({ month: "short" });
const fullTimeFormatter = dateTimeFormatter({ year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit" });

function averageMixPoints(points: BulgariaEnergyMixPoint[], bucket: "day" | "month") {
  const groups = new Map<string, { timestamp: string; count: number; values: Record<string, number> }>();
  for (const point of points) {
    const key = dateKey(point.timestamp).slice(0, bucket === "month" ? 7 : 10);
    const group = groups.get(key) ?? { timestamp: point.timestamp, count: 0, values: {} };
    for (const field of [...mixKeys, "load", "renewableSharePct"] as const) group.values[field] = (group.values[field] ?? 0) + point[field];
    group.count += 1;
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => ({
    timestamp: group.timestamp,
    ...Object.fromEntries(Object.entries(group.values).map(([key, value]) => [key, value / group.count])),
  })) as BulgariaEnergyMixPoint[];
}

function isCompleteMixPoint(point: BulgariaEnergyMixPoint) {
  return Number.isFinite(point.load) && generationKeys.every((key) => Number.isFinite(point[key]))
    && point.load > 0 && generationKeys.reduce((sum, key) => sum + point[key], 0) > 0;
}

function selectedMixPoints(data: BulgariaEnergyMixData, period: PeriodKey, anchor: Date, customStart: string, customEnd: string) {
  const filtered = rawMixPoints(data, period, anchor, customStart, customEnd);
  if (period === "day") return filtered;
  if (period === "year") return averageMixPoints(filtered, "month");
  if (period === "custom" && customStart && customEnd) {
    const days = Math.max(1, Math.round((dateFromInput(customEnd).getTime() - dateFromInput(customStart).getTime()) / DAY_MS) + 1);
    if (days <= 2) return filtered;
    if (days > 90) return averageMixPoints(filtered, "month");
  }
  return averageMixPoints(filtered, "day");
}

function rawMixPoints(data: BulgariaEnergyMixData, period: PeriodKey, anchor: Date, customStart: string, customEnd: string) {
  return observedPoints(data.points, data.updatedAt).filter((point) => isCompleteMixPoint(point) && timestampInPeriod(point.timestamp, period, anchor, customStart, customEnd));
}

function householdPoints(data: BulgariaEnergyMixData, period: PeriodKey, anchor: Date, customStart: string, customEnd: string, fallback: EnergyChartPoint[] = []) {
  const sources = period === "day"
    ? [data.household?.daily ?? [], data.household?.hourly ?? []]
    : period === "year"
      ? [data.household?.monthly ?? []]
      : period === "custom" && customStart && customEnd && (dateFromInput(customEnd).getTime() - dateFromInput(customStart).getTime()) / DAY_MS > 90
        ? [data.household?.monthly ?? []]
        : [data.household?.daily ?? []];
  for (const source of sources) {
    const measured = source === data.household?.hourly ? observedPoints(source, data.updatedAt) : source;
    const filtered = measured.filter((point) => timestampInPeriod(point.timestamp, period, anchor, customStart, customEnd));
    if (filtered.some((point) => Number.isFinite(point.load))) return { points: filtered, powerValues: source === data.household?.hourly };
  }
  const fallbackPoints = (period === "day" ? observedPoints(fallback, data.updatedAt) : fallback).filter((point) => timestampInPeriod(point.timestamp, period, anchor, customStart, customEnd));
  if (fallbackPoints.length) {
    const powerValues = period === "day";
    return { points: fallbackPoints, powerValues };
  }
  return { points: [] as EnergyChartPoint[], powerValues: false };
}

function formatPower(value: number, unit: "MW" | "GW") {
  const scaled = unit === "GW" ? value / 1000 : value;
  const maximumFractionDigits = unit === "MW" || Math.abs(scaled) >= 1 ? 1 : Math.abs(scaled) >= .1 ? 2 : 3;
  return `${new Intl.NumberFormat("hu-HU", { maximumFractionDigits }).format(scaled)} ${unit}`;
}

function formatEnergyMwh(value: number) {
  if (value >= 1_000_000) return `${compactNumber.format(value / 1_000_000)} TWh`;
  if (value >= 1000) return `${compactNumber.format(value / 1000)} GWh`;
  return `${compactNumber.format(value)} MWh`;
}

function formatKwh(value: number) {
  return `${compactNumber.format(value)} kWh`;
}

function axisLabel(point: BulgariaEnergyMixPoint, period: PeriodKey, customStart: string, customEnd: string) {
  const date = new Date(point.timestamp);
  if (period === "day") return hourFormatter.format(date);
  if (period === "week") return weekdayFormatter.format(date);
  if (period === "year") return monthFormatter.format(date);
  if (period === "custom" && customStart && customEnd && (dateFromInput(customEnd).getTime() - dateFromInput(customStart).getTime()) / DAY_MS > 90) return monthFormatter.format(date);
  return dayFormatter.format(date);
}

export function BulgariaEnergyMix({ data, householdFallback = [] }: Props) {
  const hatchId = useId();
  const selection = usePeriodSelection();
  const { period, anchor, customStart, customEnd } = selection;
  const [hiddenSeries, setHiddenSeries] = useState<Set<MixSeriesKey>>(() => new Set());
  const [showConsumption, setShowConsumption] = useState(true);
  const [hovered, setHovered] = useState<number | null>(null);
  const [hoveredDonut, setHoveredDonut] = useState<MixSeriesKey | null>(null);
  const [mapOpen, setMapOpen] = useState(false);

  const effectiveAnchor = useMemo(() => {
    if (period !== "day" || !isCurrentPeriod("day", anchor) || !data.points.length) return anchor;
    const hasCurrentDay = data.points.some((point) => timestampInPeriod(point.timestamp, "day", anchor, customStart, customEnd));
    return hasCurrentDay ? anchor : new Date(data.points.at(-1)!.timestamp);
  }, [data.points, period, anchor, customStart, customEnd]);
  const rawPoints = useMemo(() => rawMixPoints(data, period, effectiveAnchor, customStart, customEnd), [data, period, effectiveAnchor, customStart, customEnd]);
  const points = useMemo(() => selectedMixPoints(data, period, effectiveAnchor, customStart, customEnd), [data, period, effectiveAnchor, customStart, customEnd]);
  const availableSeries = series.filter((item) => item.key !== "imports" && points.some((point) => point[item.key] > 0));
  const visibleSeries = availableSeries.filter((item) => !hiddenSeries.has(item.key));
  const generationSeries = series.filter((item) => item.key !== "imports");
  const intervalHours = Math.max(1 / 60, data.resolutionMinutes / 60);
  const energyTotals = Object.fromEntries(mixKeys.map((key) => [key, rawPoints.reduce((sum, point) => sum + point[key] * intervalHours, 0)])) as Record<MixSeriesKey, number>;
  const generation = generationSeries.reduce((sum, item) => sum + energyTotals[item.key], 0);
  const consumption = rawPoints.reduce((sum, point) => sum + Math.max(0, point.load) * intervalHours, 0);
  const renewableGeneration = rawPoints.reduce((sum, point) => {
    const pointGeneration = generationKeys.reduce((total, key) => total + Math.max(0, point[key] ?? 0), 0);
    const share = Math.max(0, Math.min(100, point.renewableSharePct ?? 0));
    return sum + pointGeneration * share / 100 * intervalHours;
  }, 0);
  const renewableShare = generation > 0 ? renewableGeneration / generation * 100 : 0;
  const renewableShareDisplay = Math.max(0, Math.min(100, renewableShare));

  const donutSeries = [...generationSeries].sort((a, b) => Number(Boolean(b.renewable)) - Number(Boolean(a.renewable)));
  const donutValues = donutSeries.map((item) => {
    const value = energyTotals[item.key];
    const percentage = generation > 0 ? value / generation * 100 : 0;
    return { ...item, value, percentage };
  }).filter((item) => item.value > 0);
  const donutItems = donutValues.map((item, index) => ({
    ...item,
    offset: donutValues.slice(0, index).reduce((sum, previous) => sum + previous.percentage, 0),
  }));
  const activeDonut = donutItems.find((item) => item.key === hoveredDonut);

  const width = 1000;
  const height = 320;
  const margin = { top: 32, right: 20, bottom: 48, left: 64 };
  const plotWidth = width - margin.left - margin.right;
  const plotHeight = height - margin.top - margin.bottom;
  const x = (index: number) => period === "day"
    ? margin.left + dayFraction(points[index].timestamp) * plotWidth
    : margin.left + (points.length <= 1 ? plotWidth / 2 : index / (points.length - 1) * plotWidth);
  const stacks = points.map(() => 0);
  const areaSeries = visibleSeries.map((item) => {
    const lower = [...stacks];
    const upper = lower.map((value, index) => value + points[index][item.key]);
    upper.forEach((value, index) => { stacks[index] = value; });
    return { ...item, lower, upper };
  });
  const observedMax = Math.max(1, ...stacks, ...(showConsumption ? points.map((point) => point.load) : []));
  const upper = Math.max(1000, Math.ceil(observedMax / 1000) * 1000);
  const powerUnit: "MW" | "GW" = upper >= 1000 ? "GW" : "MW";
  const powerDivisor = powerUnit === "GW" ? 1000 : 1;
  const y = (value: number) => margin.top + (1 - value / upper) * plotHeight;
  const tickValues = Array.from({ length: 5 }, (_, index) => upper - index * upper / 4);
  const tickStep = Math.max(1, Math.ceil(points.length / 8));
  const axisTicks: { x: number; label: string; align: "start" | "middle" | "end" }[] = period === "day"
    ? makeDayTicks(effectiveAnchor).map((tick) => ({ x: margin.left + tick.ratio * plotWidth, label: tick.label, align: tick.ratio === 0 ? "start" : tick.ratio === 1 ? "end" : "middle" }))
    : points.flatMap((point, index) => index % tickStep === 0 || index === points.length - 1
      ? [{ x: x(index), label: axisLabel(point, period, customStart, customEnd), align: index === 0 ? "start" : index === points.length - 1 ? "end" : "middle" }] : []);
  const mixSegments = observationSegments(points, (point) => point.load,
    period === "day" ? data.resolutionMinutes * 60_000 * 1.5 : period === "year" ? 32 * DAY_MS : 36 * 3_600_000);
  const active = hovered === null ? undefined : points[hovered];

  const selectedHousehold = useMemo(() => householdPoints(data, period, anchor, customStart, customEnd, householdFallback), [data, period, anchor, customStart, customEnd, householdFallback]);
  const home = useMemo(() => householdSummary(selectedHousehold.points, selectedHousehold.powerValues), [selectedHousehold]);
  const homeSegments = [
    { label: "Hálózat", value: home.grid, color: ENERGY_SOURCE_COLORS.grid },
    { label: "Saját PV", value: home.directPv, color: ENERGY_SOURCE_COLORS.solar },
    { label: "Akkumulátor", value: home.battery, color: ENERGY_SOURCE_COLORS.battery },
  ];
  const periodSupply = mixKeys.map((key) => ({ key, value: energyTotals[key] }));
  const supplyTotal = periodSupply.reduce((sum, item) => sum + item.value, 0);
  const gridMix = periodSupply.filter((item) => item.value > 0).map((item) => {
    const definition = series.find((candidate) => candidate.key === item.key)!;
    return { ...definition, value: supplyTotal ? home.grid * item.value / supplyTotal : 0 };
  });

  const onChartMove = (event: MouseEvent<SVGSVGElement>) => {
    if (!points.length) return;
    const transform = event.currentTarget.getScreenCTM();
    if (!transform) return;
    const cursorX = new DOMPoint(event.clientX, event.clientY).matrixTransform(transform.inverse()).x;
    const closest = points.reduce((best, _point, index) => Math.abs(x(index) - cursorX) < Math.abs(x(best) - cursorX) ? index : best, 0);
    if (period === "day" && Math.abs(x(closest) - cursorX) > plotWidth / 48) setHovered(null);
    else setHovered(closest);
  };

  return (
    <article className="bulgaria-mix card" id="energiamix">
      <div className="bulgaria-mix__head section-header">
        <div className="section-header__lead">
          <div className="section-kicker"><p className="eyebrow">Bulgária</p><BackToTop /></div>
          <h2>Bulgária energiamixe</h2>
          <p className="bulgaria-mix__freshness"><i className={data.source === "live" && !data.stale ? "is-live" : ""} />{data.stale ? "Korábbi adat · a frissítés nem sikerült" : data.source === "live" ? "ENTSO-E adatok" : "Mintaadat"}</p>
          <button
            type="button"
            className={`bulgaria-mix__map-toggle${mapOpen ? " is-open" : ""}`}
            aria-expanded={mapOpen}
            aria-controls="bulgaria-power-plant-map"
            onClick={() => setMapOpen((current) => !current)}
          >
            <span aria-hidden="true">⌖</span>
            Térkép
            <i aria-hidden="true">⌄</i>
          </button>
        </div>
        <div className="period-control-stack section-header__tools">
          <div className="period-tabs bulgaria-mix__tabs" role="tablist" aria-label="Bulgária energiamix időszaka">
            {periods.map((item) => <button key={item.key} role="tab" aria-selected={period === item.key} className={period === item.key ? "active" : ""} onClick={() => selection.selectPeriod(item.key)}>{item.label}</button>)}
          </div>
          <div className="period-stepper">
            <button onClick={() => selection.step(-1, effectiveAnchor)} aria-label="Előző energiamix-időszak">←</button>
            <strong>{periodLabel(period, effectiveAnchor, customStart, customEnd)}</strong>
            <button onClick={() => selection.step(1, effectiveAnchor)} disabled={period !== "custom" && isCurrentPeriod(period, effectiveAnchor)} aria-label="Következő energiamix-időszak">→</button>
          </div>
          {period === "custom" && <div className="custom-range period-control-stack__custom"><label><span>Kezdőnap</span><input type="date" value={customStart} max={customEnd} onChange={(event) => selection.setCustomRange(event.target.value, customEnd)} /></label><span aria-hidden="true">→</span><label><span>Zárónap</span><input type="date" value={customEnd} min={customStart} max={dateInputValue(new Date())} onChange={(event) => selection.setCustomRange(customStart, event.target.value)} /></label></div>}
        </div>
      </div>

      {mapOpen && <div id="bulgaria-power-plant-map">
        <BulgariaPowerPlantMap
          plants={data.plants ?? []}
          nationalPoints={data.points}
          resolutionMinutes={data.resolutionMinutes}
          period={period}
          anchor={effectiveAnchor}
          customStart={customStart}
          customEnd={customEnd}
          dataFrom={data.plantDataFrom}
          dataUntil={data.plantDataUntil}
        />
      </div>}

      <div className="bulgaria-mix__main">
        <section className="bulgaria-mix__now" aria-label="A kiválasztott időszak összesített energiamixe">
          <p>A kiválasztott időszak</p>
          <div className="bulgaria-mix__donut">
            <svg viewBox="0 0 100 100" role="img" aria-label={`Összes termelés: ${formatEnergyMwh(generation)}; megújuló részarány: ${compactNumber.format(renewableShareDisplay)}%`}>
              <circle className="mix-donut__track" cx="50" cy="50" r="39" pathLength="100" />
              {donutItems.map((item) => <circle key={item.key} className="mix-donut__slice" cx="50" cy="50" r="39" pathLength="100" stroke={item.color} strokeDasharray={`${item.percentage} ${100 - item.percentage}`} strokeDashoffset={-item.offset} tabIndex={0} onMouseEnter={() => setHoveredDonut(item.key)} onMouseLeave={() => setHoveredDonut(null)} onFocus={() => setHoveredDonut(item.key)} onBlur={() => setHoveredDonut(null)}><title>{item.label}: {formatEnergyMwh(item.value)}</title></circle>)}
            </svg>
            <div className="mix-donut__center">
              <strong>{rawPoints.length ? `${compactNumber.format(renewableShareDisplay)}%` : "–"}</strong><span>{rawPoints.length ? "megújuló" : "nincs adat"}</span>
            </div>
            {activeDonut && <div className="mix-donut__tooltip"><span>{activeDonut.label}</span><strong>{formatEnergyMwh(activeDonut.value)}</strong></div>}
          </div>
          <strong>Országos fogyasztás: {rawPoints.length ? formatEnergyMwh(consumption) : "nincs adat"}</strong>
          <span>Beérkezett termelési összeg: {rawPoints.length ? formatEnergyMwh(generation) : "nincs adat"} · {periodLabel(period, effectiveAnchor, customStart, customEnd)}</span>
          <ol className="mix-value-list" aria-label="Termelési források csökkenő sorrendben">
            {[...donutItems].sort((a, b) => b.value - a.value).map((item) => <li key={item.key}><i style={{ background: item.color }} /><span>{item.label}</span><strong>{compactNumber.format(item.value)} MWh</strong><small>{compactNumber.format(item.percentage)}%</small></li>)}
          </ol>
        </section>

        <section className="bulgaria-mix__history" aria-label="A bolgár energiamix alakulása">
          <div className="bulgaria-mix__chart-head"><strong>Termelési mix alakulása</strong><span>{period === "day" ? "óránként" : period === "year" ? "havi átlag" : "napi átlag"}</span></div>
          <div className="bulgaria-mix__chart atlas-chart">
            {points.length ? <>
              <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={`Rétegezett területdiagram, ${periodLabel(period, effectiveAnchor, customStart, customEnd)}`} onMouseMove={onChartMove} onMouseLeave={() => setHovered(null)}>
                <AtlasHatch id={hatchId} />
                <AtlasPlotFrame left={margin.left} top={margin.top} right={width - margin.right} bottom={height - margin.bottom} columns={axisTicks.map((tick) => tick.x)} />
                {tickValues.map((value) => <g key={value}><line className="mix-gridline" x1={margin.left} x2={width - margin.right} y1={y(value)} y2={y(value)} /><text className="mix-axis" x={margin.left - 10} y={y(value) + 4} textAnchor="end">{compactNumber.format(value / powerDivisor)}</text></g>)}
                <text className="mix-axis mix-axis__title" x={margin.left} y={20}>{powerUnit}</text>
                {areaSeries.flatMap((item) => mixSegments.map((segment, key) => {
                  const upperPoints = segment.map(({ index }) => `${x(index)},${y(item.upper[index])}`);
                  const lowerPoints = [...segment].reverse().map(({ index }) => `${x(index)},${y(item.lower[index])}`);
                  return <AtlasArea key={`${item.key}-${key}`} shape={{ points: [...upperPoints, ...lowerPoints].join(" ") }} color={item.color} hatchId={hatchId} tone="solid" />;
                }))}
                {showConsumption && mixSegments.map((segment, key) => {
                  const line = segment.map(({ point, index }) => `${x(index)},${y(point.load)}`).join(" ");
                  return <g key={key}><polyline className="mix-load-line mix-load-halo" points={line} aria-hidden="true" /><polyline className="mix-load-line" points={line} /></g>;
                })}
                {axisTicks.map((tick) => <text key={tick.x} className="mix-axis" x={tick.x} y={height - 14} textAnchor={tick.align}>{tick.label}</text>)}
                {hovered !== null && <line className="mix-hover-line" x1={x(hovered)} x2={x(hovered)} y1={margin.top} y2={height - margin.bottom} />}
              </svg>
              {active && <div className="bulgaria-mix__tooltip"><strong>{fullTimeFormatter.format(new Date(active.timestamp))}</strong>{visibleSeries.map((item) => <span key={item.key}><i style={{ background: item.color }} />{item.label}<b>{formatPower(active[item.key], powerUnit)}</b></span>)}{showConsumption && <span><i className="mix-legend-line" style={{ borderColor: loadColor }} />Fogyasztás<b>{formatPower(active.load, powerUnit)}</b></span>}</div>}
            </> : <div className="bulgaria-mix__empty">Erre az időszakra még nincs energiamix-adat.</div>}
          </div>
          <div className="bulgaria-mix__legend" aria-label="Kapcsolható energiaforrások">{availableSeries.map((item) => <button type="button" key={item.key} className={hiddenSeries.has(item.key) ? "is-hidden" : ""} aria-pressed={!hiddenSeries.has(item.key)} onClick={() => setHiddenSeries((current) => { const next = new Set(current); if (next.has(item.key)) next.delete(item.key); else next.add(item.key); return next; })}><i style={{ background: item.color }} />{item.label}</button>)}<button type="button" className={showConsumption ? "" : "is-hidden"} aria-pressed={showConsumption} onClick={() => setShowConsumption((current) => !current)}><i className="mix-legend-line" style={{ borderColor: loadColor }} />Fogyasztás</button></div>
        </section>
      </div>

      <div className="chart-footnotes"><DataFreshness collectedAt={data.updatedAt} observedAt={latestObservation(rawPoints, isCompleteMixPoint)}
        observationLabel="A kiválasztott időszak utolsó mintája"
        note={period === "day" && isCurrentPeriod("day", effectiveAnchor) ? "Részleges nap · csak a beérkezett időszak összege." : "Az összesítés a rendelkezésre álló mintákból készült."} /></div>

      <section className="bulgaria-mix__home">
        <div className="bulgaria-mix__home-head"><div><p className="eyebrow">Kapcsolat az otthonoddal</p><h3>A házfogyasztás eredete</h3></div><strong>{home.hasLoad ? formatKwh(home.load) : "–"}</strong></div>
        {home.hasLoad && <p className="bulgaria-mix__note">{home.estimated ? "Becsült fogyasztás a megfigyelt időszakaszokból; a hézagokat nem pótoljuk." : "Fogyasztás a rendelkezésre álló energiaszámlálókból."}</p>}
        {home.hasBreakdown && home.load > 0 ? <div className="bulgaria-mix__home-grid">
          <div className="bulgaria-mix__home-supply">
            <div className="bulgaria-mix__bar-title"><span>Mi látta el a házat?</span><b>teljes fogyasztás</b></div>
            <div className="bulgaria-mix__stack">{homeSegments.filter((item) => item.value > 0).map((item) => <i key={item.label} style={{ width: `${item.value / home.load * 100}%`, background: item.color }} />)}</div>
            <div className="bulgaria-mix__source-list">{homeSegments.map((item) => <span key={item.label}><i style={{ background: item.color }} />{item.label} {formatKwh(item.value)}</span>)}</div>
          </div>
          {home.grid > 0 && supplyTotal > 0 && <div className="bulgaria-mix__grid-detail">
            <div className="bulgaria-mix__bar-title"><span>A hálózatból vett {formatKwh(home.grid)} becsült összetétele</span><b>időszaki mix</b></div>
            <div className="bulgaria-mix__grid-scale" style={{ width: `${home.grid / home.load * 100}%` }}><div className="bulgaria-mix__stack">{gridMix.map((item) => <i key={item.key} style={{ width: `${item.value / home.grid * 100}%`, background: item.color }} />)}</div></div>
            <div className="bulgaria-mix__source-list">{gridMix.map((item) => <span key={item.key}><i style={{ background: item.color }} />{item.label} {formatKwh(item.value)}</span>)}</div>
          </div>}
        </div> : <p className="bulgaria-mix__home-empty">{!home.hasLoad ? "Erre az időszakra még nincs házfogyasztási adat." : !home.hasBreakdown ? "A forrásmegoszlás nem állapítható meg: hiányos a fogyasztási, hálózati vagy akkumulátoros adatsor. A hiányzó érték nem nulla." : "A rendelkezésre álló mérések szerint nincs fogyasztás."}</p>}
        <p className="bulgaria-mix__note">A hálózati bontás az időszak országos mixével súlyozott becslés. Az akkumulátor töltési eredetének naplózását egy következő adatgyűjtési lépésben pontosítjuk.</p>
      </section>

      <p className="bulgaria-mix__credit">Forrás: <a href={data.sourceUrl} target="_blank" rel="noreferrer">{data.sourceName ?? "Energy-Charts.info"}</a> · {data.license}</p>
    </article>
  );
}
