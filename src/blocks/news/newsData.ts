import type { EnergyNewsData } from "../../types";

// Never present invented local events or outage notices while live data loads.
export function makeDemoEnergyNews(live = false): EnergyNewsData {
  return { source: live ? "live" : "demo", updatedAt: "", sources: [], items: [] };
}
