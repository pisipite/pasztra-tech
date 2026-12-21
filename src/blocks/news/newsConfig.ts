import type { NewsArea } from "../../types";

export type AreaFilter = "all" | NewsArea;
export const INITIAL_NEWS_LIMIT = 8;
export const NEWS_LOAD_STEP = 6;

export const NEWS_AREAS: { key: AreaFilter; label: string; description: string }[] = [
  { key: "all", label: "Mind", description: "Az összes környékbeli találat, a legújabbtól kezdve." },
  { key: "local", label: "Rila és környéke", description: "Rila város, Szmocsevo, Pasztra, Padala, Kocserinovo, Sztob és Porominovo." },
  { key: "mountain", label: "Rila-hegység", description: "A hegység, a Rilai kolostor, a tavak és a hegyi útvonalak hírei." },
  { key: "kyustendil", label: "Kjusztendil megye", description: "Kjusztendil, Dupnica és a megye többi térsége, Rila városát is beleértve." },
  { key: "blagoevgrad", label: "Blagoevgrad megye", description: "Blagoevgrad és a megye települései, köztük Banszko, Petrics és Szandanszki." },
];
