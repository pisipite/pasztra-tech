import { dateTimeFormatter } from "./timeZone";

type Value = number | null | undefined;
export type ChartCsvColumn = { label: string; samples: { time: number; value: Value }[] };

// Each chart supplies its own visible points and value accessors, never a full snapshot.
export function csvColumn<T extends { timestamp?: string }>(label: string, points: readonly T[], value: (point: T) => Value): ChartCsvColumn {
  return { label, samples: points.map((point) => ({ time: Date.parse(point.timestamp ?? ""), value: value(point) })) };
}

const clock = dateTimeFormatter({ year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit",
  minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZoneName: "longOffset" }, "sv-SE");
const cell = (text: string) => /[;"\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;

export function chartCsvText(columns: ChartCsvColumn[]) {
  const rows = new Map<number, string[]>();
  for (const [index, column] of columns.entries()) {
    for (const { time, value } of column.samples) {
      if (!Number.isFinite(time)) continue;
      const row = rows.get(time) ?? Array<string>(columns.length).fill("");
      if (typeof value === "number" && Number.isFinite(value)) row[index] = String(value).replace(".", ",");
      rows.set(time, row);
    }
  }
  const lines = [["Időpont (bolgár idő)", "UTC-eltolás", ...columns.map(({ label }) => label)].map(cell).join(";")];
  for (const [time, values] of [...rows].sort(([a], [b]) => a - b)) {
    const p = Object.fromEntries(clock.formatToParts(time).map(({ type, value }) => [type, value]));
    lines.push([`${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}:${p.second}`, p.timeZoneName, ...values].join(";"));
  }
  return "\uFEFF" + lines.join("\r\n") + "\r\n";
}
