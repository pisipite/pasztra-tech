import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import test from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import ts from "typescript";

const modules = new Map();
function moduleUrl(path) {
  if (path.endsWith(".mjs")) return pathToFileURL(path).href;
  if (modules.has(path)) return modules.get(path);
  let { outputText } = ts.transpileModule(readFileSync(path, "utf8"), { compilerOptions: {
    module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX,
  } });
  const imports = new Set(Array.from(outputText.matchAll(/\bfrom "([^"]+)"/g), (match) => match[1]));
  for (const specifier of imports) {
    const target = resolve(dirname(path), specifier);
    const url = specifier.startsWith(".")
      ? moduleUrl([target, `${target}.ts`, `${target}.tsx`].find(existsSync)) : import.meta.resolve(specifier);
    outputText = outputText.replaceAll(JSON.stringify(specifier), JSON.stringify(url));
  }
  const url = `data:text/javascript;base64,${Buffer.from(outputText).toString("base64")}`;
  modules.set(path, url);
  return url;
}

const { EnergyAnalytics } = await import(moduleUrl(fileURLToPath(new URL("../src/blocks/energy-flow/EnergyAnalytics.tsx", import.meta.url))));
const at = (minute) => new Date(Date.UTC(2025, 0, 15, 8, minute)).toISOString();
const power = [{ timestamp: at(0), pv: 0.6, batterySoc: 0 }, { timestamp: at(5), pv: 1.1, batterySoc: 100 }];
const temperatures = [{ timestamp: at(1), valueC: -4.5 }, { timestamp: at(6), valueC: 0.5 }];
const render = (energyChart, batteryTemperatureChart, period = "day") => renderToStaticMarkup(createElement(EnergyAnalytics, {
  data: { updatedAt: at(20), solar: { energyChart, batteryTemperatureChart } },
  period, anchor: new Date(at(15)), customStart: "", customEnd: "", onStep() {}, onPeriodChange() {}, onCustomChange() {},
}));

test("the battery curves share one frame with % labels on the left and Celsius labels on the right", () => {
  const html = render(power, temperatures);
  const panel = html.split('<g aria-label="Akkumulátor, közös időtengellyel">')[1]?.split('<text class="energy-x-label"')[0];
  assert.ok(panel);
  assert.equal(Array.from(panel.matchAll(/class="atlas-plot"/g)).length, 1);
  const labels = Array.from(panel.matchAll(/<text\b[^>]*\bx="([\d.]+)" y="([\d.]+)"[^>]*>([^<]+)<\/text>/g), (match) => [match[3], [+match[1], +match[2]]]);
  const positions = Object.fromEntries(labels);
  const [left, top] = positions["Akkutöltöttség (%)"];
  const [right, rightTop] = positions["Akkuhőmérséklet (°C)"];
  assert.equal(top, rightTop);
  assert.ok(positions["100%"][0] < left && left < right && right < positions["-2,5 °C"][0]);
  assert.match(panel, /<path[^>]+stroke="var\(--atlas-teal\)"/);
  assert.match(panel, /<polyline[^>]+stroke="var\(--atlas-clay\)"/);
});

test("each battery axis is optional and neither is added to the weekly energy totals", () => {
  assert.ok(render(power, []).includes("Bal tengely: akkutöltöttség"));
  assert.ok(!render(power, []).includes("Jobb tengely:"));
  assert.ok(render([], temperatures).includes("Jobb tengely:"));
  assert.ok(!render([], temperatures).includes("Bal tengely:"));
  assert.ok(!render(power, temperatures, "week").includes("Akkumulátor, közös időtengellyel"));
});
