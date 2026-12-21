import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BackToTop } from "../../components/BackToTop";
import { dateInputValue, isCurrentPeriod, periodLabel, timestampInPeriod } from "../../dateUtils";
import { dateTimeFormatter } from "../../timeZone";
import type { EnergyNewsData, EnergyNewsItem, EnergyNewsSource, PeriodKey } from "../../types";
import { usePeriodSelection } from "../../usePeriodSelection";
import {
  INITIAL_NEWS_LIMIT,
  NEWS_AREAS,
  NEWS_LOAD_STEP,
  type AreaFilter,
} from "./newsConfig";
import {
  canTranslateInBrowser,
  loadLocalNewsTranslations,
  storeLocalNewsTranslation,
  translateNewsInBrowser,
} from "./browserTranslation";
import "./news.css";

const newsPeriods: Array<{ key: PeriodKey; label: string }> = [
  { key: "day", label: "Nap" },
  { key: "week", label: "Hét" },
  { key: "month", label: "Hónap" },
  { key: "custom", label: "Egyéb" },
];

const translationQueueKey = "pasztra-news-translation-queue-v1";
type QueuedTranslation = { item: EnergyNewsItem; phase: "queued" | "cloud-waiting"; runId?: number };

function readTranslationQueue(): QueuedTranslation[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(translationQueueKey) ?? "[]") as QueuedTranslation[];
    return Array.isArray(parsed) ? parsed.filter((entry) => entry?.item?.id && entry?.item?.url && Array.isArray(entry.item.areas)
      && (entry.phase === "queued" || entry.phase === "cloud-waiting")
      && (entry.runId === undefined || (Number.isSafeInteger(entry.runId) && entry.runId > 0))) : [];
  } catch { return []; }
}

function newsDate(value: string) {
  return dateTimeFormatter({ month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
}

const sourceStatus = {
  online: "friss",
  stale: "régi",
  offline: "nem elérhető",
  "setup-required": "beállítandó",
};

function MatchLabel({ item }: { item: EnergyNewsItem }) {
  if (item.kind === "outage") return <span>Szolgáltatói értesítés</span>;
  const matches = item.placeMatches ?? [];
  const match = matches.find(({ field }) => field === "title")
    ?? matches.find(({ field }) => field === "summary")
    ?? matches[0];
  return <span lang={match ? "bg" : "hu"}>{match?.term ?? item.places[0]}</span>;
}

type NewsCardProps = {
  item: EnergyNewsItem;
  source?: EnergyNewsSource;
  showOriginal: boolean;
  translationBusy: boolean;
  translationLabel?: string;
  translationDisabled: boolean;
  translationError?: string;
  onLanguageToggle: () => void;
};

function NewsCard({ item, source, showOriginal, translationBusy, translationLabel, translationDisabled, translationError, onLanguageToggle }: NewsCardProps) {
  const hasTranslation = Boolean(item.titleHu && item.summaryHu);
  const showingHungarian = hasTranslation && !showOriginal;
  return (
    <article className={`energy-news-card${item.areas.includes("local") ? " is-local" : ""}${item.kind === "outage" ? " is-outage" : ""}`}>
      <div className="energy-news-card__meta">
        <time dateTime={item.publishedAt}>{item.kind === "outage" ? "Ellenőrizve: " : ""}{newsDate(item.publishedAt)}</time>
        <span aria-hidden="true">·</span>
        <a className="energy-news-card__source" href={item.sourceUrl} target="_blank" rel="noreferrer">
          {source?.faviconUrl && <img src={source.faviconUrl} alt="" width="16" height="16" loading="lazy" onError={(event) => { event.currentTarget.hidden = true; }} />}
          <span>{item.sourceName}</span>
        </a>
      </div>
      <div className="energy-news-card__labels">
        <MatchLabel item={item} />
        {hasTranslation && <i>{showingHungarian ? "Magyar fordítás" : "Eredeti bolgár"}</i>}
      </div>
      <h3><a href={item.url} target="_blank" rel="noreferrer" lang={showingHungarian ? "hu" : "bg"}>{showingHungarian ? item.titleHu : item.title}</a></h3>
      {item.summary !== item.title && <p lang={showingHungarian ? "hu" : "bg"}>{showingHungarian ? item.summaryHu : item.summary}</p>}
      <div className="energy-news-card__actions">
        <a className="energy-news-card__link" href={item.url} target="_blank" rel="noreferrer">{item.kind === "outage" ? "Áramszünetek" : "Cikk megnyitása"} <span aria-hidden="true">↗</span></a>
        <button type="button" className="energy-news-card__translate" onClick={onLanguageToggle} disabled={translationDisabled} aria-pressed={showingHungarian}>
          {translationBusy ? translationLabel ?? "Fordítás…" : showingHungarian ? "Eredeti" : "Magyarra"}
        </button>
      </div>
      {translationError && <small className="energy-news-card__translation-error" role="status">{translationError}</small>}
    </article>
  );
}

export function EnergyNews({ data, onRequestTranslation, onCancelRun, onTranslationStatusChange }: {
  data: EnergyNewsData;
  onRequestTranslation?: (item: EnergyNewsItem, options?: { resume?: boolean; signal?: AbortSignal; onRunId?: (runId?: number) => void }) => Promise<void>;
  onCancelRun?: (runId: number) => Promise<void>;
  onTranslationStatusChange?: (status: { title: string; step: string; queued: number; cancel: () => void } | null) => void;
}) {
  const periodSelection = usePeriodSelection("week");
  const { period: newsPeriod, anchor: newsAnchor, customStart: newsCustomStart, customEnd: newsCustomEnd } = periodSelection;
  const [area, setArea] = useState<AreaFilter>("all");
  const [sourceId, setSourceId] = useState("all");
  const [visibleCount, setVisibleCount] = useState(INITIAL_NEWS_LIMIT);
  const [originalItems, setOriginalItems] = useState<Set<string>>(() => new Set());
  const [translationQueue, setTranslationQueue] = useState<QueuedTranslation[]>(readTranslationQueue);
  const translationQueueRef = useRef(translationQueue);
  const processingRef = useRef<{ id: string; controller: AbortController } | null>(null);
  const [translationLabel, setTranslationLabel] = useState("Fordítás…");
  const [translationErrors, setTranslationErrors] = useState<Record<string, string>>({});
  const [localTranslations, setLocalTranslations] = useState(loadLocalNewsTranslations);

  const commitTranslationQueue = useCallback((next: QueuedTranslation[]) => {
    translationQueueRef.current = next;
    try { localStorage.setItem(translationQueueKey, JSON.stringify(next)); } catch { /* Current tab still processes the queue. */ }
    setTranslationQueue(next);
  }, []);

  const cancelActiveTranslation = useCallback(() => {
    const active = translationQueueRef.current[0];
    if (!active) return;
    processingRef.current?.controller.abort();
    processingRef.current = null;
    commitTranslationQueue(translationQueueRef.current.filter((entry) => entry.item.id !== active.item.id));
    setTranslationLabel("Fordítás…");
    if (active.runId && onCancelRun) {
      void onCancelRun(active.runId).catch((error) => {
        setTranslationErrors((current) => ({ ...current, [active.item.id]: error instanceof Error ? error.message : "A távoli fordítás leállítása nem sikerült." }));
      });
    } else if (active.phase === "cloud-waiting") {
      setTranslationErrors((current) => ({ ...current, [active.item.id]: "A várakozás megszakadt; az azonosítatlan GitHub-futás még folytatódhat." }));
    }
  }, [commitTranslationQueue, onCancelRun]);

  useEffect(() => {
    const active = translationQueue[0];
    onTranslationStatusChange?.(active ? { title: active.item.title, step: translationLabel, queued: translationQueue.length - 1, cancel: cancelActiveTranslation } : null);
  }, [translationQueue, translationLabel, onTranslationStatusChange, cancelActiveTranslation]);

  useEffect(() => {
    const active = translationQueue[0];
    if (!active || processingRef.current) return;
    if (active.phase === "cloud-waiting" && !onRequestTranslation) {
      setTranslationLabel("Adatkapcsolat beállítandó");
      return;
    }
    const operation = { id: active.item.id, controller: new AbortController() };
    processingRef.current = operation;
    const item = active.item;
    void (async () => {
      try {
        const published = data.items.find((candidate) => candidate.url === item.url);
        if (published?.titleHu && published.summaryHu) {
          // A közzétett fordítás egy újratöltés alatt már megérkezhetett.
        } else if (active.phase === "cloud-waiting") {
          setTranslationLabel("Felhőben");
          if (!onRequestTranslation) throw new Error("A felhőfordítás nem érhető el.");
          await onRequestTranslation(item, { resume: true, signal: operation.controller.signal });
        } else {
          const cached = loadLocalNewsTranslations()[item.id];
          if (cached?.url === item.url && cached.titleHu && cached.summaryHu) {
            setLocalTranslations((current) => ({ ...current, [item.id]: cached }));
          } else if (canTranslateInBrowser()) {
            try {
              const translation = await translateNewsInBrowser(item, (label) => {
                if (!operation.controller.signal.aborted) setTranslationLabel(label);
              });
              if (!operation.controller.signal.aborted) setLocalTranslations(storeLocalNewsTranslation(item, translation));
            } catch (error) {
              if (!onRequestTranslation) throw error;
            }
          } else if (!onRequestTranslation) {
            throw new Error("A fordítás nem érhető el ebben a böngészőben.");
          }
          if (onRequestTranslation && !operation.controller.signal.aborted) {
            setTranslationLabel("Felhőben");
            commitTranslationQueue([{ item, phase: "cloud-waiting" }, ...translationQueueRef.current.slice(1)]);
            await onRequestTranslation(item, {
              signal: operation.controller.signal,
              onRunId: (runId) => {
                if (!runId || operation.controller.signal.aborted) return;
                commitTranslationQueue(translationQueueRef.current.map((entry) => entry.item.id === item.id ? { ...entry, runId } : entry));
              },
            });
          }
        }
        if (!operation.controller.signal.aborted) setOriginalItems((current) => { const next = new Set(current); next.delete(item.id); return next; });
      } catch (error) {
        if (!operation.controller.signal.aborted) setTranslationErrors((current) => ({ ...current, [item.id]: error instanceof Error ? error.message : "A fordítás nem sikerült." }));
      } finally {
        if (processingRef.current === operation) {
          processingRef.current = null;
          commitTranslationQueue(translationQueueRef.current.filter((entry) => entry.item.id !== item.id));
          setTranslationLabel("Fordítás…");
        }
      }
    })();
  }, [translationQueue, onRequestTranslation, data.items, commitTranslationQueue]);
  const press = data.sources.filter((source) => source.scope === "national" || source.scope === "regional");
  const sourceById = useMemo(() => new Map(data.sources.map((source) => [source.id, source])), [data.sources]);
  const selectedSource = press.find((source) => source.id === sourceId);
  const scope = sourceId === "national" || sourceId === "regional" ? sourceId : undefined;
  const effectiveSourceId = selectedSource?.id ?? scope ?? "all";
  const sourceItems = useMemo(() => data.items.filter((item) => (
    item.kind === "news" && item.areas?.length
    && (effectiveSourceId === "all" || item.sourceId === effectiveSourceId || sourceById.get(item.sourceId)?.scope === effectiveSourceId)
    && timestampInPeriod(item.publishedAt, newsPeriod, newsAnchor, newsCustomStart, newsCustomEnd)
  )), [data.items, newsPeriod, newsAnchor, newsCustomStart, newsCustomEnd, sourceById, effectiveSourceId]);
  const items = sourceItems.filter((item) => area === "all" || item.areas.includes(area));
  const sources = selectedSource ? [selectedSource] : press.filter((source) => !scope || source.scope === scope);
  const freshCount = sources.filter((source) => source.status === "online").length;
  const staleCount = sources.filter((source) => source.status === "stale").length;
  const offlineCount = sources.length - freshCount - staleCount;
  const provider = data.sources.find((source) => source.scope === "provider");
  const alert = data.outage?.alert && provider?.status === "online" ? data.items.find((item) => item.kind === "outage") : undefined;
  const visibleItems = items.slice(0, visibleCount);
  const remainingCount = items.length - visibleItems.length;

  function selectSource(nextSourceId: string) {
    setSourceId(nextSourceId);
    setVisibleCount(INITIAL_NEWS_LIMIT);
  }

  function selectPeriod(nextPeriod: PeriodKey) {
    periodSelection.selectPeriod(nextPeriod);
    setVisibleCount(INITIAL_NEWS_LIMIT);
  }

  function stepPeriod(direction: -1 | 1) {
    periodSelection.step(direction);
    setVisibleCount(INITIAL_NEWS_LIMIT);
  }

  function setCustomPeriod(start: string, end: string) {
    periodSelection.setCustomRange(start, end);
    setVisibleCount(INITIAL_NEWS_LIMIT);
  }

  function toggleLanguage(item: EnergyNewsItem) {
    const storedTranslation = localTranslations[item.id];
    const localTranslation = storedTranslation?.url === item.url ? storedTranslation : undefined;
    const hasTranslation = Boolean((item.titleHu && item.summaryHu) || (localTranslation?.titleHu && localTranslation.summaryHu));
    if (hasTranslation) {
      setOriginalItems((current) => {
        const next = new Set(current);
        if (next.has(item.id)) next.delete(item.id);
        else next.add(item.id);
        return next;
      });
      return;
    }
    if ((!canTranslateInBrowser() && !onRequestTranslation) || translationQueueRef.current.some((entry) => entry.item.id === item.id)) return;
    setTranslationErrors((current) => ({ ...current, [item.id]: "" }));
    commitTranslationQueue([...translationQueueRef.current, { item, phase: "queued" }]);
  }

  function renderCard(item: EnergyNewsItem) {
    const storedTranslation = localTranslations[item.id];
    const localTranslation = storedTranslation?.url === item.url ? storedTranslation : undefined;
    const translatedItem = item.titleHu && item.summaryHu || !localTranslation
      ? item
      : { ...item, titleHu: localTranslation.titleHu, summaryHu: localTranslation.summaryHu };
    const queueIndex = translationQueue.findIndex((entry) => entry.item.id === item.id);
    return <NewsCard item={translatedItem} source={sourceById.get(item.sourceId)} showOriginal={originalItems.has(item.id)} translationBusy={queueIndex >= 0 && !translatedItem.titleHu} translationLabel={queueIndex === 0 ? translationLabel : queueIndex > 0 ? `Sorban: ${queueIndex}.` : undefined} translationDisabled={(queueIndex >= 0 && !translatedItem.titleHu) || (!translatedItem.titleHu && !canTranslateInBrowser() && !onRequestTranslation)} translationError={translationErrors[item.id]} onLanguageToggle={() => toggleLanguage(item)} key={item.id} />;
  }

  return (
    <section className="energy-news card" id="hirek">
      <header className="section-header energy-news__head">
        <div className="section-header__lead">
          <div className="section-kicker"><p className="eyebrow">Hírek · bolgár sajtó</p><BackToTop /></div>
          <h2>Hírek a környékről</h2>
          <p>{data.updatedAt ? <>Frissítve: <time dateTime={data.updatedAt}>{newsDate(data.updatedAt)}</time> · bolgár idő</> : "Nincs betöltött hírfolyam."}</p>
        </div>
        <div className="energy-news__head-tools section-header__tools">
          <div className="period-control-stack">
            <div className="period-tabs" role="tablist" aria-label="Hírek időszaka">
              {newsPeriods.map((item) => <button type="button" key={item.key} role="tab" aria-selected={newsPeriod === item.key} className={newsPeriod === item.key ? "active" : ""} onClick={() => selectPeriod(item.key)}>{item.label}</button>)}
            </div>
            <div className="period-stepper">
              <button type="button" onClick={() => stepPeriod(-1)} aria-label="Előző hír-időszak">←</button>
              <strong>{periodLabel(newsPeriod, newsAnchor, newsCustomStart, newsCustomEnd)}</strong>
              <button type="button" onClick={() => stepPeriod(1)} disabled={newsPeriod !== "custom" && isCurrentPeriod(newsPeriod, newsAnchor)} aria-label="Következő hír-időszak">→</button>
            </div>
            {newsPeriod === "custom" && <div className="custom-range period-control-stack__custom"><label><span>Kezdőnap</span><input type="date" value={newsCustomStart} max={newsCustomEnd} onChange={(event) => setCustomPeriod(event.target.value, newsCustomEnd)} /></label><span aria-hidden="true">→</span><label><span>Zárónap</span><input type="date" value={newsCustomEnd} min={newsCustomStart} max={dateInputValue(new Date())} onChange={(event) => setCustomPeriod(newsCustomStart, event.target.value)} /></label></div>}
          </div>
        </div>
      </header>

      {alert ? renderCard(alert) : (
        <a className="energy-news-outage" href={data.outage?.sourceUrl ?? "https://ermzapad.bg/bg/za-klienta/prekusvania/"} target="_blank" rel="noreferrer">
          <strong>ERM Zapad · Áramszünetek</strong>
          <span>{provider?.status === "online" && data.outage?.configured && !data.outage.alert
            ? "Nincs jelzett tervezett áramszünet."
            : provider?.status === "setup-required"
              ? "Közvetlen ellenőrzés a szolgáltatónál"
              : "Az ellenőrzés eredménye nem elérhető."}</span>
          <b aria-hidden="true">↗</b>
        </a>
      )}

      <div className="energy-news-controls">
        <div className="news-areas" role="group" aria-label="Hírek helyszíne">
          {NEWS_AREAS.map(({ key, label, description }) => (
            <button type="button" key={key} aria-pressed={area === key} className={area === key ? "is-active" : ""}
              title={description} onClick={() => { setArea(key); setVisibleCount(INITIAL_NEWS_LIMIT); }}>
              {label} <span>{key === "all" ? sourceItems.length : sourceItems.filter((item) => item.areas.includes(key)).length}</span>
            </button>
          ))}
        </div>
        <label className="energy-news-source">
          <span>Forrás</span>
          <select value={effectiveSourceId} onChange={(event) => selectSource(event.target.value)}>
            <option value="all">Minden forrás</option>
            <option value="regional">Környékbeli lapok</option>
            <option value="national">Országos lapok</option>
            {(["regional", "national"] as const).map((group) => (
              <optgroup key={group} label={group === "regional" ? "Környékbeli" : "Országos"}>
                {press.filter((source) => source.scope === group).map((source) => (
                  <option key={source.id} value={source.id}>{source.name} · {sourceStatus[source.status]}</option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
      </div>
      <div className="news-result" role="status">
        <strong>{items.length} cikk</strong>
        <span>{selectedSource
          ? <>{selectedSource.name} · {sourceStatus[selectedSource.status]}{selectedSource.latestAt && ` · Legújabb közlés: ${newsDate(selectedSource.latestAt)}`}</>
          : <>{freshCount} friss forrás{staleCount > 0 && ` · ${staleCount} régi`}{offlineCount > 0 && ` · ${offlineCount} nem elérhető`}</>}
        </span>
      </div>

      {items.length > 0 ? (
        <>
          <div className="energy-news-grid">{visibleItems.map(renderCard)}</div>
          {remainingCount > 0 && (
            <button type="button" className="energy-news-load-more" onClick={() => setVisibleCount((current) => current + NEWS_LOAD_STEP)}>
              Továbbiak betöltése <span>+{Math.min(NEWS_LOAD_STEP, remainingCount)}</span>
            </button>
          )}
        </>
      ) : (
        <div className="energy-news-empty">
          <strong>{!freshCount ? "Nem érhető el friss hírforrás." : "Nincs találat a kiválasztott időszakban."}</strong>
          <span>{area !== "all" ? NEWS_AREAS.find((choice) => choice.key === area)?.description : "Válassz másik időszakot vagy forrást."}</span>
          {(area !== "all" || effectiveSourceId !== "all") && (
            <button type="button" onClick={() => { setArea("all"); selectSource("all"); }}>Minden helyszín és forrás</button>
          )}
        </div>
      )}

      <footer className="energy-news__foot">A találatok az RSS-ben szereplő helynevek alapján készülnek. Egy cikk több térséghez is tartozhat.</footer>
    </section>
  );
}
