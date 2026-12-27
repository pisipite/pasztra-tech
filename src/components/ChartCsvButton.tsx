import { chartCsvText, type ChartCsvColumn } from "../chartCsv";

export function ChartCsvButton({ filename, columns, disabled = false }: {
  filename: string; columns: () => ChartCsvColumn[]; disabled?: boolean;
}) {
  function download() {
    const url = URL.createObjectURL(new Blob([chartCsvText(columns())], { type: "text/csv;charset=utf-8" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename + ".csv";
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return <div className="chart-csv-action"><button type="button" disabled={disabled} onClick={download}
    title="A látható adatsorok letöltése CSV-fájlként">↓ CSV letöltése</button></div>;
}
