import { ERM_ZAPAD_SOURCE, NEWS_FEEDS } from "./data-sources/news-sources.mjs";
import { dateKey, parseLocalDateTime } from "../shared/timeZone.mjs";
import { newsLocation } from "./data-sources/news-locations.mjs";

function decodeXml(value = "") {
  return value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_match, code) => String.fromCodePoint(Number(code) <= 0x10ffff ? Number(code) : 0xfffd))
    .replace(/&#x([\da-f]+);/gi, (_match, code) => String.fromCodePoint(Number.parseInt(code, 16) <= 0x10ffff ? Number.parseInt(code, 16) : 0xfffd))
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&apos;|&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">");
}

function cleanText(value = "") {
  return decodeXml(value)
    .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function firstTag(block, names) {
  for (const name of names) {
    const match = block.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${name}>`, "i"));
    if (match) return cleanText(match[1]);
  }
  return "";
}

function itemLink(block, baseUrl) {
  const alternate = [...block.matchAll(/<link\b[^>]*href=["']([^"']+)["'][^>]*>/gi)]
    .find(([tag]) => !/\brel=["'](?!alternate)/i.test(tag));
  const value = alternate ? decodeXml(alternate[1]) : firstTag(block, ["link", "guid"]);
  if (!value) return "";
  try {
    const url = new URL(value, baseUrl);
    if (!["http:", "https:"].includes(url.protocol)) return "";
    for (const key of [...url.searchParams.keys()]) {
      if (/^(utm_|fbclid$|gclid$)/i.test(key)) url.searchParams.delete(key);
    }
    url.hash = "";
    return url.href;
  } catch {
    return "";
  }
}

function trimSummary(value, maxLength = 260) {
  const text = cleanText(value);
  if (text.length <= maxLength) return text;
  const clipped = text.slice(0, maxLength + 1);
  const boundary = Math.max(clipped.lastIndexOf(". "), clipped.lastIndexOf(" "));
  return `${clipped.slice(0, boundary > maxLength * .62 ? boundary : maxLength).trim()}…`;
}

function stableId(sourceId, link, title) {
  const input = `${sourceId}|${link}|${title}`;
  let hash = 2166136261;
  for (let index = 0; index < input.length; index += 1) {
    hash ^= input.charCodeAt(index);
    hash = Math.imul(hash, 16777619);
  }
  return `${sourceId}-${(hash >>> 0).toString(36)}`;
}

function feedContents(xml, source) {
  const items = [];
  let latest = 0;
  let entries = 0;
  for (const [, block] of xml.matchAll(/<(?:item|entry)\b[^>]*>([\s\S]*?)<\/(?:item|entry)>/gi)) {
    const title = firstTag(block, ["title"]);
    const link = itemLink(block, source.homeUrl);
    const publishedAt = parseLocalDateTime(firstTag(block, ["pubDate", "published", "updated", "dc:date"]));
    if (!title || !link || !Number.isFinite(publishedAt.getTime())) continue;
    entries++;
    latest = Math.max(latest, publishedAt.getTime());
    const summary = firstTag(block, ["description", "summary", "content:encoded", "content"])
      .replace(/(?:The post|Публикацията|Записът) .*(?:appeared first on|публикувана първо|за първи път в).*/i, "").trim();
    const categories = [...block.matchAll(/<category\b[^>]*>([\s\S]*?)<\/category>/gi)]
      .map(([, category]) => cleanText(category)).join(" ");
    const location = newsLocation(title, summary, categories);
    if (!location) continue;
    items.push({
      id: stableId(source.id, link, title),
      sourceId: source.id,
      sourceName: source.name,
      sourceUrl: source.homeUrl,
      url: link,
      publishedAt: publishedAt.toISOString(),
      title,
      summary: trimSummary(summary) || title,
      ...location,
      kind: "news",
      language: "bg",
    });
  }
  return { items, latest, entries };
}

export function parseNewsFeed(xml, source) {
  return feedContents(xml, source).items;
}

async function fetchText(fetcher, url, options = {}) {
  const response = await fetcher(url, {
    ...options,
    headers: { "user-agent": "Pasztra-Tech-Napfeny/1.0 (+https://github.com/pisipite/pasztra-tech)", ...options.headers },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) throw new Error(`${response.status} ${response.statusText}`);
  const bytes = await response.arrayBuffer();
  const header = (response.headers.get("content-type") ?? "") + new TextDecoder().decode(bytes.slice(0, 170));
  return new TextDecoder(/(?:windows-|cp)1251/i.test(header) ? "windows-1251" : "utf-8").decode(bytes);
}

async function fetchFeed(source, fetcher) {
  const xml = await fetchText(fetcher, source.feedUrl, { headers: { accept: "application/rss+xml, application/atom+xml, application/xml, text/xml" } });
  const result = feedContents(xml, source);
  if (!result.entries) throw new Error("Nincs olvasható RSS-bejegyzés.");
  return result;
}

function outageQuery() {
  const pod = process.env.ERM_ZAPAD_POD?.trim();
  const itn = process.env.ERM_ZAPAD_ITN?.trim();
  if (pod) return { action: "viewpod_plan", pod };
  if (itn) return { action: "viewitn_plan", itn };
  return null;
}

async function fetchErmZapad(now, fetcher, query) {
  if (!query) return { items: [], configured: false };
  const html = await fetchText(fetcher, ERM_ZAPAD_SOURCE.queryUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(query),
  });
  const text = cleanText(html).replaceAll(query.pod ?? query.itn, "••••").replace(/\b\d{12,16}\b/g, "••••");
  const noOutage = /няма\s+планирани\s+прекъсвания/i.test(text);
  const hasOutage = !noOutage && /планирани\s+прекъсвания|прекъсване/i.test(text);
  if (!hasOutage && !noOutage) throw new Error("Ismeretlen ERM-válasz.");
  return {
    configured: true,
    items: hasOutage ? [{
      id: stableId(ERM_ZAPAD_SOURCE.id, dateKey(now), text),
      sourceId: ERM_ZAPAD_SOURCE.id,
      sourceName: ERM_ZAPAD_SOURCE.name,
      sourceUrl: ERM_ZAPAD_SOURCE.homeUrl,
      url: ERM_ZAPAD_SOURCE.homeUrl,
      publishedAt: now.toISOString(),
      title: "Tervezett áramszünet érintheti az otthont",
      summary: trimSummary(text, 300),
      areas: [],
      places: [],
      kind: "outage",
      language: "bg",
    }] : [],
  };
}

export async function fetchEnergyNews(now = new Date(), { feeds = NEWS_FEEDS, fetcher = fetch, query = outageQuery() } = {}) {
  const checkedAt = now.toISOString();
  const results = await Promise.allSettled([...feeds.map((source) => fetchFeed(source, fetcher)), fetchErmZapad(now, fetcher, query)]);
  const provider = results.pop();
  const outage = provider.status === "fulfilled" ? provider.value : { items: [], configured: Boolean(query) };
  const stories = results.flatMap((result) => result.status === "fulfilled" ? result.value.items : []);
  const seen = new Set();
  const headlines = new Set();
  const items = [...outage.items, ...stories]
    .filter((item) => Date.parse(item.publishedAt) <= now.getTime())
    .sort((a, b) => Date.parse(b.publishedAt) - Date.parse(a.publishedAt))
    .filter((item) => {
      const headline = [item.sourceId, dateKey(item.publishedAt), item.title.toLowerCase()].join("|");
      if (seen.has(item.url) || headlines.has(headline)) return false;
      seen.add(item.url);
      headlines.add(headline);
      return true;
    });
  const sources = feeds.map(({ id, name, scope, homeUrl, faviconUrl }, index) => {
    const result = results[index];
    const latest = result.status === "fulfilled" ? result.value.latest : null;
    const staleAfter = (scope === "regional" ? 14 : 2) * 86_400_000;
    return {
      id, name, scope, url: homeUrl, faviconUrl, checkedAt,
      status: !latest ? "offline" : now.getTime() - latest > staleAfter ? "stale" : "online",
      latestAt: latest ? new Date(latest).toISOString() : undefined,
      itemCount: items.filter((item) => item.sourceId === id).length,
    };
  });
  sources.push({
    id: ERM_ZAPAD_SOURCE.id, name: ERM_ZAPAD_SOURCE.name, scope: "provider",
    url: ERM_ZAPAD_SOURCE.homeUrl, faviconUrl: ERM_ZAPAD_SOURCE.faviconUrl, checkedAt,
    status: provider.status !== "fulfilled" ? "offline" : outage.configured ? "online" : "setup-required",
    itemCount: outage.items.length,
  });
  return {
    source: "live", updatedAt: checkedAt, items, sources,
    outage: {
      configured: outage.configured, checkedAt, alert: outage.items.length > 0, sourceUrl: ERM_ZAPAD_SOURCE.homeUrl,
    },
  };
}

export const energyNewsSources = [...NEWS_FEEDS, ERM_ZAPAD_SOURCE];
