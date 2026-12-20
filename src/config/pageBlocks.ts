export interface PageBlockDefinition {
  id: string;
  navigationLabel: string;
  codeLocation: string;
  dataFile?: string;
}

// Order here is the order in the sticky page navigation. The codeLocation and
// dataFile fields are documentation for maintainers and intentionally do not
// couple rendering to file-system paths.
export const PAGE_BLOCKS: PageBlockDefinition[] = [
  { id: "energia", navigationLabel: "Energiafolyam", codeLocation: "blocks/energy-flow", dataFile: "dashboard-{range}.json" },
  { id: "elojelzes", navigationLabel: "Előrejelzés", codeLocation: "blocks/forecast", dataFile: "dashboard-{range}.json" },
  { id: "sajat-szenzor", navigationLabel: "Saját szenzor", codeLocation: "blocks/personal-sensor", dataFile: "personal-sensor.json" },
  { id: "fogyasztasi-proba", navigationLabel: "Interaktív próba", codeLocation: "blocks/planner", dataFile: "dashboard-{range}.json" },
  { id: "napallas", navigationLabel: "Napállás", codeLocation: "blocks/sun-position" },
  { id: "szallo-por", navigationLabel: "Rila és környéke", codeLocation: "blocks/air-quality", dataFile: "air-quality.json" },
  { id: "kozlekedes", navigationLabel: "Közlekedés", codeLocation: "blocks/transport", dataFile: "transport-live.json" },
  { id: "hirek", navigationLabel: "Hírek", codeLocation: "blocks/news", dataFile: "energy-news.json" },
  { id: "energiamix", navigationLabel: "Bulgária", codeLocation: "blocks/bulgaria-energy", dataFile: "bulgaria-energy-mix.json" },
];
