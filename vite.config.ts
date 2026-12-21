import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fetchAirQuality } from "./scripts/air-quality.mjs";
import { fetchEnergyNews } from "./scripts/energy-news.mjs";

const runCollector = promisify(execFile);
const transportCollectorPath = fileURLToPath(new URL("./scripts/transport-collect.mjs", import.meta.url));
const personalSensorCollectorPath = fileURLToPath(new URL("./scripts/personal-sensor.mjs", import.meta.url));
let transportRefresh: Promise<unknown> | null = null;
let personalSensorRefresh: Promise<unknown> | null = null;
function collectPersonalSensor() {
  personalSensorRefresh ??= runCollector(process.execPath, [personalSensorCollectorPath], { timeout: 120_000, maxBuffer: 64 * 1024 })
    .finally(() => { personalSensorRefresh = null; });
  return personalSensorRefresh;
}

export default defineConfig({
  base: "./",
  plugins: [react(), {
    name: "local-rila",
    apply: "serve",
    configureServer(server) {
      // Public press only. Do not query or expose a household account in dev.
      let headlines: Promise<unknown> | undefined;
      let expires = 0;
      server.middlewares.use("/__regional-news", async (request, response, next) => {
        if (request.method !== "GET") return next();
        if (!headlines || Date.now() >= expires) {
          expires = Date.now() + 300_000;
          headlines = fetchEnergyNews(new Date(), { query: null });
        }
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        try {
          response.end(JSON.stringify(await headlines));
        } catch {
          response.statusCode = 502;
          response.end(JSON.stringify({ error: "A helyi hírgyűjtés nem sikerült." }));
        }
      });
      // Serve a local snapshot without modifying the checked-in, PM-only seed.
      const historyFile = ".data-history/rila-local.json";
      let refresh: Promise<unknown> | undefined;
      const update = () => {
        refresh ??= fetchAirQuality(new Date(), {
          historyFile, outputFile: null, historyUrl: "", archiveBudgetMs: 15_000,
        }).finally(() => { refresh = undefined; });
        return refresh;
      };
      server.middlewares.use("/__rila", async (request, response, next) => {
        if (request.method !== "GET") return next();
        try {
          const cached = await readFile(historyFile, "utf8").catch(() => "");
          const snapshot = cached && JSON.parse(cached);
          const fresh = snapshot && Date.now() - Date.parse(snapshot.checkedAt) < 5 * 60_000;
          if (!fresh && cached) {
            void update().catch((error) => server.config.logger.warn(String(error)));
          }
          const data = cached || JSON.stringify(await update());
          response.setHeader("Content-Type", "application/json; charset=utf-8");
          response.setHeader("Cache-Control", "no-store");
          response.end(data);
        } catch (error) { next(error); }
      });
    },
  }, {
    name: "local-transport-refresh",
    apply: "serve",
    configureServer(server) {
      const collect = () => void collectPersonalSensor().catch((error) => server.config.logger.warn(`[szenzor] ${error instanceof Error ? error.message : "Frissítési hiba"}`));
      collect();
      const sensorTimer = setInterval(collect, 5 * 60_000);
      server.httpServer?.once("close", () => clearInterval(sensorTimer));
      server.middlewares.use("/__personal-sensor/refresh", async (request, response) => {
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        if (request.method !== "POST") { response.statusCode = 405; response.end(JSON.stringify({ error: "Csak POST-kérés engedélyezett." })); return; }
        try {
          if (!request.headers.origin || new URL(request.headers.origin).host !== request.headers.host) throw new Error("Idegen eredet.");
          await collectPersonalSensor();
          response.end(JSON.stringify({ ok: true }));
        } catch (error) {
          server.config.logger.warn(`[szenzor] ${error instanceof Error ? error.message : "Frissítési hiba"}`);
          response.statusCode = 502;
          response.end(JSON.stringify({ error: "A helyi szenzorfrissítés nem sikerült." }));
        }
      });
      server.middlewares.use("/__transport/refresh", async (request, response) => {
        response.setHeader("Content-Type", "application/json; charset=utf-8");
        if (request.method !== "POST") {
          response.statusCode = 405;
          response.end(JSON.stringify({ error: "Csak POST-kérés engedélyezett." }));
          return;
        }
        try {
          if (!request.headers.origin || new URL(request.headers.origin).host !== request.headers.host) {
            response.statusCode = 403;
            response.end(JSON.stringify({ error: "Csak a helyi oldal indíthat frissítést." }));
            return;
          }
        } catch {
          response.statusCode = 403;
          response.end(JSON.stringify({ error: "Érvénytelen kérés." }));
          return;
        }
        transportRefresh ??= runCollector(process.execPath, [transportCollectorPath], { timeout: 90_000, maxBuffer: 64 * 1024 })
          .finally(() => { transportRefresh = null; });
        try {
          await transportRefresh;
          response.end(JSON.stringify({ ok: true }));
        } catch (error) {
          server.config.logger.error(`[transport] Helyi frissítés sikertelen: ${error instanceof Error ? error.message : String(error)}`);
          response.statusCode = 502;
          response.end(JSON.stringify({ error: "A közlekedési adatgyűjtés nem sikerült." }));
        }
      });
    },
  }],
  build: {
    target: "es2020",
  },
});
