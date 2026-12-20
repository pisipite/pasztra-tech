import type { CSSProperties } from "react";
import { RILA_BOUNDS } from "../../../shared/rila.mjs";
import { formatNumber } from "../../formatUtils";
import { metricColor, type Metric, type Town } from "./airQualityData";

// Only the town labels have fixed positions, so they don't overlap near the
// valley. The pins and leader lines always follow the reported coordinates.
const labels: Record<string, [number, number]> = {
  "malo-selo": [132, 108], dupnitsa: [326, 163], "shiroki-dol": [510, 63],
  samokov: [547, 187], podgorie: [849, 60], slatino: [264, 304],
  boboshevo: [132, 440], pastra: [393, 478], blagoevgrad: [169, 610],
  yakoruda: [848, 595], razlog: [442, 648], bansko: [777, 707],
  rila: [370, 376], belitsa: [623, 559], "dolna-banya": [868, 237],
  "sapareva-banya": [376, 242], borovets: [705, 307],
};

function project({ latitude, longitude }: { latitude: number; longitude: number }) {
  const { west, east, south, north } = RILA_BOUNDS;
  return { x: 55 + (longitude - west) / (east - west) * 890, y: 66 + (north - latitude) / (north - south) * 648 };
}
const position = (x: number, y: number): CSSProperties => ({ left: `${x / 10}%`, top: `${y / 7.8}%` });
function labelPosition(town: Town): [number, number] {
  const { x, y } = project(town);
  return labels[town.id] ?? [x, y];
}

type Props = {
  towns: Town[];
  selectedId?: string;
  metric?: Metric;
  visible: Metric[];
  onSelect: (id: string) => void;
  onMetric: (key: Metric["key"]) => void;
};

export function RilaMap({ towns, selectedId, metric, visible, onSelect, onMetric }: Props) {
  const sites = towns.flatMap((town) => {
    const places = new Map<string, { x: number; y: number; readings: number[] }>();
    for (const station of town.stations) {
      const pin = places.get(station.site) ?? { ...project(station), readings: [] };
      const reading = metric && station.values[metric.key];
      if (reading?.count) pin.readings.push(reading.sum / reading.count);
      places.set(station.site, pin);
    }
    return [...places.entries()].map(([site, { x, y, readings }]) => ({
      site, town, x, y, value: readings.length ? readings.reduce((a, b) => a + b) / readings.length : null,
    }));
  });
  const describe = (value: number | null) => !metric ? "" : ` · ${metric.label}: ${value === null ? "Nincs adat" : `${formatNumber(value, 1)} ${metric.unit}`}`;
  return <section className="air-quality__geography" aria-label="Mérőhelyek térképe">
    <div className="air-quality__map">
      <svg viewBox="0 0 1000 780" preserveAspectRatio="none" aria-hidden="true">
        <defs>
          <pattern id="air-map-grid" width="50" height="50" patternUnits="userSpaceOnUse">
            <path d="M50 0H0V50" fill="none" stroke="currentColor" opacity=".13" />
          </pattern>
          <path id="air-map-ridge" d="M255 330 Q303 246 397 234 T556 232 Q648 263 694 240 T826 265 Q928 350 850 439 T699 538 Q587 587 472 536 T361 434 Q364 393 269 385 Q228 362 255 330Z" />
        </defs>
        <rect width="1000" height="780" fill="url(#air-map-grid)" />
        {Array.from({ length: 10 }, (_, index) =>
          <use key={index} href="#air-map-ridge" className="air-quality__contour"
            transform={`translate(610 371) scale(${1 - index * .085}) translate(-610 -371)`} />)}
        <path className="air-quality__road" d="M224 0 179 143 213 244 156 293 130 391 193 521 206 617 148 721 M213 244 380 209 513 142 682 167 887 196 M682 167 732 245 M204 613 Q268 587 352 613 L554 682 604 710 M554 682 688 577 798 515 983 401" />
        <path className="air-quality__river" d="M-5 331 Q54 363 87 365 T138 397 Q157 425 138 449 T158 525 Q214 574 181 644 T178 783 M138 449 Q181 409 223 392 T330 395 Q370 404 390 381 T491 357" />
        {sites.map(({ site, town, x, y }) => {
          const [lx, ly] = labelPosition(town);
          return <line key={site} x1={x} y1={y} x2={lx} y2={ly} stroke="currentColor" opacity={town.id === selectedId ? .85 : .49} strokeWidth="1" vectorEffect="non-scaling-stroke" />;
        })}
      </svg>
      <span className="air-quality__compass" aria-hidden="true">↑ É</span>
      <span className="air-quality__ridge" aria-hidden="true">Rila</span>
      {!towns.some((town) => town.id === "rila") && <span className="air-quality__landmark" aria-hidden="true">· Rila</span>}
      {sites.map(({ site, town, x, y, value }) =>
        <button key={site} type="button" className="air-quality__pin" tabIndex={-1}
          style={{ ...position(x, y), backgroundColor: metric ? metricColor(metric, value) : "currentColor" }}
          aria-label={`${town.name}, mérőhely${describe(value)}`} title={`${town.name}${describe(value)}`} onClick={() => onSelect(town.id)} />)}
      {towns.map((town) => {
        const value = metric ? town.metrics[metric.key].value : null;
        return <button key={town.id} type="button" className="air-quality__town"
          style={{ ...position(...labelPosition(town)), borderLeftColor: metric ? metricColor(metric, value) : "transparent" }}
          aria-label={`${town.name} környéke${describe(value)}`} aria-pressed={town.id === selectedId} onClick={() => onSelect(town.id)}>
          <strong>{town.name}</strong>{metric && <span>{value === null ? "—" : formatNumber(value, 1)}</span>}
        </button>;
      })}
    </div>
    <div className="air-quality__legend">
      {metric ? <>
        {visible.length > 1 ? <div role="group" aria-label="A térképen megjelenő adatsor">
          Térkép:
          {visible.map(({ key, label }) => <button key={key} type="button" aria-pressed={metric.key === key}
            onClick={() => onMetric(key)}>{label}</button>)}
          {metric.unit}
        </div> : <strong>{metric.label} · {metric.unit}</strong>}
        {metric.colors.map((color, i) => <span key={color}><i style={{ backgroundColor: color }} />
          {i === 0 ? `< ${metric.limits[0]}` : i === metric.limits.length ? `≥ ${metric.limits[i - 1]}` : `${metric.limits[i - 1]}–${metric.limits[i]}`}</span>)}
        <span><i style={{ backgroundColor: metricColor(metric, null) }} />Nincs adat</span>
      </> : <strong>Mérőhelyek · minden adatsor kikapcsolva</strong>}
    </div>
  </section>;
}
