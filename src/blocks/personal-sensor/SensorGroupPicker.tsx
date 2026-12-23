import { useId } from "react";
import type { SensorPlotGroup } from "./sensorPlot";

const drop = <path d="M12 2C10 5 4.5 10 4.5 14.5a7.5 7.5 0 0 0 15 0C19.5 10 14 5 12 2Z" />;
const particulate = {
  key: "particulate", label: "Szálló por", short: "PM",
  icon: <>
    <circle cx="7" cy="7" r="3" /><circle cx="17.5" cy="10.5" r="2" /><circle cx="10.5" cy="17" r="3.5" />
    <path d="M15 4h.1M3 14h.1M19 18h.1" strokeWidth="2.8" />
  </>,
} as const;
const climateGroups = [
  {
    key: "temperature", label: "Hőmérséklet", short: "°C",
    icon: <>
      <path d="M8 13V5a3 3 0 0 1 6 0v8a5 5 0 1 1-6 0ZM11 9v8m6-11h3m-3 4h2" />
      <circle cx="11" cy="17" r="1.25" fill="currentColor" />
    </>,
  },
  {
    key: "humidity", label: "Relatív pára", short: "%",
    icon: <>{drop}<path d="m9.5 17 5-6M9.5 11.5h.1m4.8 5h.1" /></>,
  },
  {
    key: "absoluteHumidity", label: "Abszolút pára", short: "g/m³",
    icon: <>{drop}<path d="M5 13q3.5-2 7 0t7 0M9 17h6" /></>,
  },
  {
    key: "pressure", label: "Légnyomás", short: "hPa",
    icon: <>
      <circle cx="12" cy="12" r="9.5" />
      <path d="M5.5 12H7m.5-4.5 1 1M12 5.5V7m5 5h1.5M12 14l4.5-6M10 18h4" />
      <circle cx="12" cy="14" r="1" fill="currentColor" />
    </>,
  },
] as const;

export const personalSensorGroups = [...climateGroups, particulate] as const;
const regionalGroups = [particulate, ...climateGroups];

export function SensorGroupPicker({ group, onSelect, groups = regionalGroups, label = "Mérési adat típusa" }: {
  group: SensorPlotGroup; onSelect: (group: SensorPlotGroup) => void; label?: string;
  groups?: readonly (typeof regionalGroups)[number][];
}) {
  const name = useId();
  return <div className="personal-sensor__picker" role="radiogroup" aria-label={label}>
    {groups.map(({ key, label, short, icon }) => <label key={key} title={label}>
      <input type="radio" name={name} value={key} checked={group === key} aria-label={label} onChange={() => onSelect(key)} />
      <span aria-hidden="true">
        <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
        <span>{label}</span><b>{short}</b>
      </span>
    </label>)}
  </div>;
}
