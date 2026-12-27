import { Fragment, useEffect, useId, useMemo, useRef, useState, type PointerEvent } from "react";
import { AtlasArea, AtlasHatch, AtlasPlotFrame } from "../../components/AtlasPlot";
import { ChartCsvButton } from "../../components/ChartCsvButton";
import { csvColumn } from "../../chartCsv";
import { formatNumber } from "../../formatUtils";
import type { observationSegments } from "../../observationQuality";
import { dateKey, dateTimeFormatter, dayTicks } from "../../timeZone";
import type { PeriodKey } from "../../types";
import { sensorChartReadout, temperatureSlotReadout, type SensorChart } from "./sensorData";
import { closestSensorPoint, finishSensorGesture, moveSensorGesture, panSensorPlot, sensorValueAxis, startSensorGesture, timeAt, zoomSensorPlot, type PlotWindow, type SensorPlotGroup } from "./sensorPlot";
import type { SensorChartPoint, SensorMetric } from "./types";

type PlotMetric = { key: SensorMetric; label: string; unit: string };
export type SensorPlotSeries = {
  key: SensorMetric;
  color: string;
  data: SensorChartPoint[];
  segments: ReturnType<typeof observationSegments<SensorChartPoint>>;
  bridgeGaps: boolean;
};
type Props = {
  csvEnabled?: boolean;
  period: PeriodKey;
  anchor: Date;
  bounds: PlotWindow;
  resolution: SensorChart["resolution"];
  group: SensorPlotGroup;
  visible: PlotMetric[];
  series: SensorPlotSeries[];
  hasBridgedGaps: boolean;
};

const shortDate = dateTimeFormatter({ month: "short", day: "numeric" });
const fullDate = dateTimeFormatter({ year: "numeric", month: "short", day: "numeric" });
const timeLabel = dateTimeFormatter({ hour: "2-digit", minute: "2-digit" });
const measuredTime = dateTimeFormatter({ month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });

export function SensorReadoutFields({ point, period, resolution, visible }: Pick<Props, "period" | "resolution" | "visible"> & { point: SensorChartPoint }) {
  const date = new Date(point.timestamp);
  const daily = resolution === "day";
  return <dl className="personal-sensor__readout-fields">
    <div className="personal-sensor__readout-field">
      <dt>{daily ? "Dátum" : "Idősáv kezdete"}</dt>
      <dd><time className="personal-sensor__readout-value" dateTime={point.timestamp}>{(daily ? fullDate : measuredTime).format(date)}</time></dd>
    </div>
    {visible.map(({ key, label, unit }) => {
      const value = point[key], range = point.ranges?.[key];
      const showMeasurementTime = key === "batteryTemperature" && resolution === "sample";
      const measuredAt = showMeasurementTime ? point.observedAt?.[key] : undefined;
      return <div className="personal-sensor__readout-field" key={key}>
        <dt>{label}{resolution !== "sample" && " · átlag"}</dt>
        <dd>
          <strong className="personal-sensor__readout-value">{value === undefined ? "Nincs mérés" : `${formatNumber(value, 1)} ${unit}`}</strong>
          {showMeasurementTime && <small className="personal-sensor__readout-measured">{measuredAt && <>Mérés: <time dateTime={measuredAt}>{timeLabel.format(new Date(measuredAt))}</time></>}</small>}
          {period === "month" && <div className="personal-sensor__readout-range">{range && <>
            <span>min. {formatNumber(range.min, 1)} {unit}</span>
            <span>max. {formatNumber(range.max, 1)} {unit}</span>
          </>}</div>}
        </dd>
      </div>;
    })}
  </dl>;
}

export function PersonalSensorPlot({ period, anchor, bounds, resolution, group, visible, series, hasBridgedGaps, csvEnabled }: Props) {
  const plotId = useId();
  const chartRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<ReturnType<typeof startSensorGesture> | null>(null);
  const [viewport, setViewport] = useState<PlotWindow | null>(null);
  const [hovered, setHovered] = useState<number | null>(null);
  const [pinned, setPinned] = useState<number | null>(null);
  const [width, setWidth] = useState(1000);
  const view = viewport ?? bounds;
  const span = view.end - view.start;

  const readings = useMemo(() => sensorChartReadout(series).map((point) => ({ point, time: Date.parse(point.timestamp) })), [series]);
  const shown = useMemo(() => readings.filter(({ time }) => time >= view.start && time <= view.end), [readings, view.start, view.end]);
  const axis = useMemo(() => sensorValueAxis(group, readings.flatMap(({ point }) => visible.flatMap(({ key }) => {
    const range = point.ranges?.[key], value = point[key];
    return range ? [range.min, range.max] : value === undefined ? [] : [value];
  }))), [group, readings, visible]);
  const hasMeasurements = readings.length > 0;
  useEffect(() => {
    const surface = chartRef.current;
    if (!hasMeasurements || !surface) return;
    const observer = new ResizeObserver(() => setWidth(Math.max(260, Math.min(1000, surface.clientWidth))));
    observer.observe(surface);
    return () => observer.disconnect();
  }, [hasMeasurements]);

  const compact = width < 580;
  const height = compact ? 221 : 285;
  const left = compact ? (group === "pressure" ? 50 : 38) : 64;
  const right = width - (compact ? 12 : 24), top = compact ? 19 : 27, bottom = height - 57;
  const plotWidth = right - left;
  const x = (time: number) => left + (time - view.start) / span * plotWidth;
  const y = (value: number) => bottom - (value - axis.minimum) / (axis.maximum - axis.minimum) * (bottom - top);
  const active = shown.find(({ time }) => time === hovered) ?? shown.find(({ time }) => time === pinned);
  const readoutPoint = active && group === "temperature" && resolution === "sample" ? temperatureSlotReadout(active, shown) : active?.point;
  const zoomFocus = active ?? closestSensorPoint(shown, timeAt(view, .5));
  const anchorRatio = zoomFocus ? (zoomFocus.time - view.start) / span : .5;
  const zoomIn = zoomSensorPlot(bounds, view, 2, anchorRatio);
  const zoomOut = zoomSensorPlot(bounds, view, .5, anchorRatio);

  function changeView(next: PlotWindow) {
    setHovered(null);
    setViewport((previous) => {
      const current = previous ?? bounds;
      if (current.start === next.start && current.end === next.end) return previous;
      return next.start === bounds.start && next.end === bounds.end ? null : next;
    });
  }

  function position(event: PointerEvent<SVGSVGElement>) {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return null;
    const point = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
    const ratio = (point.x - left) / plotWidth;
    return {
      id: event.pointerId, x: event.clientX, y: event.clientY, ratio,
      inside: ratio >= 0 && ratio <= 1 && point.y >= top && point.y <= bottom,
    };
  }

  function pointerDown(event: PointerEvent<SVGSVGElement>) {
    const contact = position(event);
    if (event.button !== 0 || !contact?.inside) return;
    const next = startSensorGesture(gesture.current, view, contact);
    if (next === gesture.current) return;
    gesture.current = next;
    setHovered(null);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function pointerMove(event: PointerEvent<SVGSVGElement>) {
    const contact = position(event);
    if (!contact) return;
    if (gesture.current) {
      const next = moveSensorGesture(gesture.current, bounds, contact);
      if (next && next !== gesture.current) {
        gesture.current = next;
        if (next.moved) changeView(next.window);
      }
    } else if (event.pointerType === "mouse") {
      setHovered(contact.inside ? closestSensorPoint(shown, timeAt(view, contact.ratio), span * .02)?.time ?? null : null);
    }
  }

  function finishPointer(event: PointerEvent<SVGSVGElement>, cancelled: boolean) {
    const contact = position(event);
    if (!contact) { gesture.current = null; return; }
    const result = finishSensorGesture(gesture.current, contact, cancelled || !contact.inside);
    gesture.current = result.gesture;
    if (result.tap !== null) {
      setHovered(null);
      setPinned(closestSensorPoint(shown, timeAt(view, result.tap))?.time ?? null);
    }
  }

  const showTimes = viewport !== null && span <= 36 * 3_600_000;
  const sameDay = showTimes && dateKey(view.start) === dateKey(view.end - 1);
  const formatter = showTimes ? (sameDay ? timeLabel : measuredTime) : shortDate;
  const divisions = compact ? (showTimes && !sameDay ? 2 : 3) : 4;
  const ticks = period === "day" && !viewport
    ? dayTicks(anchor).filter((_, index, all) => !compact || index % 2 === 0 || index === all.length - 1)
    : Array.from({ length: divisions + 1 }, (_, index) => {
      const ratio = index / divisions;
      return { ratio, label: formatter.format(new Date(timeAt(view, ratio) - (index === divisions && !showTimes ? 1 : 0))) };
    });
  const columns = ticks.map(({ ratio }) => left + ratio * plotWidth);
  const smallDots = group === "temperature" || group === "humidity" || group === "absoluteHumidity";
  const showReadout = Boolean(active) || pinned !== null || shown.length === 0;

  if (!hasMeasurements) return <div className="personal-sensor__empty atlas-chart" role="status">
    {visible.length ? "Erre az időszakra nincs mért adat." : "Minden görbe ki van kapcsolva. Válassz egy csempét a grafikon alatt."}
  </div>;
  return <div ref={chartRef} className={`personal-sensor__chart atlas-chart${viewport ? " is-zoomed" : ""}`}>
    <div className="personal-sensor__zoom" role="group" aria-label="Diagram nagyítása és mozgatása">
      <button type="button" aria-label="Kicsinyítés" title="Kicsinyítés" disabled={!viewport} onClick={() => changeView(zoomOut)}>−</button>
      <button type="button" aria-label="Nagyítás" title="Nagyítás" disabled={zoomIn.end - zoomIn.start === span} onClick={() => changeView(zoomIn)}>+</button>
      <button type="button" aria-label="Teljes időszak visszaállítása" title="Teljes időszak" disabled={!viewport} onClick={() => changeView(bounds)}>↺</button>
      <div className="personal-sensor__zoom-pan">
        <button type="button" aria-label="Korábbi mérések a nagyított ábrán" title="Korábbi mérések" disabled={view.start === bounds.start} onClick={() => changeView(panSensorPlot(bounds, view, -span / 2))}>←</button>
        <button type="button" aria-label="Későbbi mérések a nagyított ábrán" title="Későbbi mérések" disabled={view.end === bounds.end} onClick={() => changeView(panSensorPlot(bounds, view, span / 2))}>→</button>
      </div>
      <span className="personal-sensor__zoom-level">{formatNumber((bounds.end - bounds.start) / span, 1)}×</span>
    </div>
    <svg className={compact ? "personal-sensor__plot--compact" : undefined} viewBox={`0 0 ${width} ${height}`} role="img"
      aria-label={`${visible.map((metric) => metric.label).join(", ")} időbeli alakulása; ${hasBridgedGaps ? "a szaggatott szakaszok adathiányt jelölnek" : "az adathiányok üresek"}`}
      onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={(event) => finishPointer(event, false)}
      onPointerCancel={(event) => finishPointer(event, true)} onLostPointerCapture={(event) => finishPointer(event, true)} onPointerLeave={() => setHovered(null)}>
      {period === "month" && <AtlasHatch id={`${plotId}-hatch`} />}
      <defs><clipPath id={`${plotId}-view`}><rect x={left} y={top} width={plotWidth} height={bottom - top} /></clipPath></defs>
      <AtlasPlotFrame left={left} top={top} right={right} bottom={bottom} columns={columns} />
      {axis.ticks.map((value) => {
        const reference = value === axis.reference;
        return <g key={value}>
          <line x1={left} x2={right} y1={y(value)} y2={y(value)} className={`personal-sensor__grid${reference ? " is-reference" : ""}`} />
          <text x={left - 8} y={y(value) + 4} textAnchor="end" className={`personal-sensor__axis${reference ? " is-reference" : ""}`}>{formatNumber(value, reference ? 0 : 1)}</text>
        </g>;
      })}
      <g clipPath={`url(#${plotId}-view)`}>
        {series.map(({ key, color, segments, bridgeGaps }) => <Fragment key={key}>
          {bridgeGaps && segments.slice(1).map(([next], index) => {
            const previous = segments[index].at(-1)!;
            const from = Date.parse(previous.point.timestamp), to = Date.parse(next.point.timestamp);
            if (from > view.end || to < view.start) return null;
            return <line key={`gap-${index}`} x1={x(from)} y1={y(previous.value)} x2={x(to)} y2={y(next.value)} stroke={color} strokeWidth="2" strokeDasharray="5 4" opacity=".65" vectorEffect="non-scaling-stroke" aria-hidden="true" />;
          })}
          {segments.map((segment, index) => {
            const first = Date.parse(segment[0].point.timestamp), last = Date.parse(segment.at(-1)!.point.timestamp);
            if (first > view.end || last < view.start) return null;
            const range = segment[0].point.ranges?.[key], firstX = x(first);
            const polygon = (edge: "min" | "max", entries: typeof segment) => entries
              .map(({ point, value }) => `${x(Date.parse(point.timestamp))},${y(point.ranges?.[key]?.[edge] ?? value)}`).join(" ");
            return <g key={index}>
              {range && (segment.length > 1
                ? <AtlasArea shape={{ points: `${polygon("max", segment)} ${polygon("min", [...segment].reverse())}` }} color={color} hatchId={`${plotId}-hatch`} />
                : <line x1={firstX} x2={firstX} y1={y(range.min)} y2={y(range.max)} stroke={color} strokeWidth="5" opacity=".25" vectorEffect="non-scaling-stroke" />)}
              {segment.length > 1
                ? <polyline points={segment.map(({ point, value }) => `${x(Date.parse(point.timestamp))},${y(value)}`).join(" ")} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
                : <circle cx={firstX} cy={y(segment[0].value)} r={smallDots ? 2.5 : 4} fill={color} />}
            </g>;
          })}
        </Fragment>)}
      </g>
      {active && <line x1={x(active.time)} x2={x(active.time)} y1={top} y2={bottom} className="personal-sensor__cursor" />}
      {ticks.map((tick, index) => <text key={index} x={columns[index]} y={bottom + 25} textAnchor={index === 0 ? "start" : index === ticks.length - 1 ? "end" : "middle"} className="personal-sensor__axis">{tick.label}</text>)}
      <text x={left} y={height - 9} className="personal-sensor__axis">{visible[0].unit} · bolgár idő</text>
    </svg>
    <div className={`personal-sensor__readout${showReadout ? " is-visible" : ""}`}>
      <div aria-live={hovered === null ? "polite" : "off"}>
        {readoutPoint ? <SensorReadoutFields point={readoutPoint} period={period} resolution={resolution} visible={visible} />
          : shown.length === 0 && <span>A nagyított időszakban nincs mért adat.</span>}
      </div>
      {pinned !== null && <button type="button" className="personal-sensor__unpin" aria-label="Kiválasztott mérés törlése" title="Kijelölés törlése" onClick={() => { setHovered(null); setPinned(null); }}>×</button>}
    </div>
    {csvEnabled && <ChartCsvButton filename={`sajat-szenzor-${group}-${period}-${dateKey(view.start)}_${dateKey(view.end - 1)}`}
      disabled={!shown.length} columns={() => {
        const points = shown.map(({ point }) => point);
        return visible.flatMap(({ key, label, unit }) => [
          csvColumn(`${label}${resolution === "sample" ? "" : " · átlag"} (${unit})`, points, (p) => p[key]),
          ...(period === "month" ? [
            csvColumn(`${label} · minimum (${unit})`, points, (p) => p.ranges?.[key]?.min),
            csvColumn(`${label} · maximum (${unit})`, points, (p) => p.ranges?.[key]?.max),
          ] : []),
        ]);
      }} />}
  </div>;
}
