import { currentTemperatures } from "../blocks/personal-sensor/sensorData";
import type { PersonalSensorData } from "../blocks/personal-sensor/types";
import { formatNumber } from "../formatUtils";
import { dateTimeFormatter } from "../timeZone";
import "./coverTemperatures.css";

const timeLabel = dateTimeFormatter({ month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
const places = [
  { key: "outside", label: "Kint", timeKind: "Mérés" },
  { key: "largeHouse", label: "Nagyház", timeKind: "Jelentve" },
  { key: "smallHouse", label: "Kisház", timeKind: "Lekérdezve" },
] as const;

export function CoverTemperatures({ data, clock }: { data: PersonalSensorData | null; clock: number }) {
  const readings = currentTemperatures(data, clock);
  return <div className="intro__climate">
    <dl className="intro__temperature-map" aria-label="Hőmérsékletek a háznál">
      {places.map(({ key, label, timeKind }) => {
        const reading = readings[key];
        return <div key={key} className={`intro__temperature intro__temperature--${key}`} title={reading
          ? `${timeKind}: ${timeLabel.format(new Date(reading.timestamp))} · bolgár idő`
          : "Nincs hőmérsékleti adat"}>
          <dt>{label}</dt>
          <dd>
            <span className="intro__temperature-value">{reading ? <>{formatNumber(reading.value, 1)} <small>°C</small></> : "—"}</span>
            {(!reading || reading.stale) && <small className="intro__temperature-status">{reading ? "Korábbi" : "Nincs adat"}</small>}
          </dd>
        </div>;
      })}
    </dl>
  </div>;
}
