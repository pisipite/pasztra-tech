import assert from "node:assert/strict";
import test from "node:test";
import { fetchEnergyNews, parseNewsFeed } from "../scripts/energy-news.mjs";
import { newsLocation } from "../scripts/data-sources/news-locations.mjs";
import { NEWS_FEEDS } from "../scripts/data-sources/news-sources.mjs";
import { addHungarianNewsTranslations } from "../scripts/news-translation.mjs";

const now = new Date("2026-12-21T11:00:00Z");
const source = { scope: "regional", id: "local", name: "Teszt", homeUrl: "https://example.com/", feedUrl: "https://example.com/feed" };
const rss = (title, link = "/news", description = "", date = "Mon, 21 Dec 2026 10:00:00 +0200") =>
  `<item><title><![CDATA[${title}]]></title><link>${link}</link><pubDate>${date}</pubDate><description><![CDATA[${description}]]></description></item>`;
const collect = (xml, query = null, reply = "") => fetchEnergyNews(now, {
  feeds: [source], query,
  fetcher: async (url, options) => new Response(options.method === "POST" ? reply : xml),
});

test("az országos lapok között a Mediapool és a Capital is szerepel", () => {
  const national = NEWS_FEEDS.filter((s) => s.scope === "national");
  assert.ok(national.length >= 12);
  assert.ok(national.some((s) => s.id === "mediapool"));
  assert.ok(national.some((s) => s.id === "capital"));
  assert.ok(NEWS_FEEDS.filter((s) => s.scope === "regional").length >= 5);
});

test("mind a hét települést felismeri, és a hegyet külön kezeli", () => {
  for (const name of ["град Рила", "община Рила", "Смочево", "Пастра", "Падала", "Кочериново", "Стоб", "Пороминово"]) {
    assert.deepEqual(newsLocation("Ремонт в " + name)?.areas, ["local", "kyustendil"], name);
  }
  for (const name of ["Рилски манастир", "Седемте рилски езера", "Мусала", "Мальовица", "Сняг в Рила"]) {
    assert.deepEqual(newsLocation(name)?.areas, ["mountain"], name);
  }
  assert.deepEqual(newsLocation("От град Рила до Рилския манастир")?.areas, ["local", "kyustendil", "mountain"]);
  assert.deepEqual(newsLocation("Среща в Рила и Кочериново")?.areas, ["local", "kyustendil"]);
  assert.deepEqual(newsLocation("Събитие в Благоевград и Рила", "Жители от град Рила")?.areas, ["local", "kyustendil", "blagoevgrad"]);
  assert.deepEqual(newsLocation("В Дупнишко и Благоевградско")?.areas, ["kyustendil", "blagoevgrad"]);
  assert.deepEqual(newsLocation("Банско, Кресна, Разлог, Симитли и Петрич")?.areas, ["blagoevgrad"]);
});

test("nem találat egy szó belseje, hasonló név, sportcsapat, országos vagy energetikai hír", () => {
  for (const title of [
    "Полицията открила стобора", "Цената е падала", "Рилски спортист спечели", "Улица „Рила“ в София",
    "Събитие в памет на Гоце Делчев", "Новини от София", "Нова соларна централа в Рила",
    "Фотоволтаици в Дупница", "Енергетиката в Кюстендил", "Без ток в Пастра",
  ]) assert.equal(newsLocation(title), null, title);
});

test("RSS: a rövidítés előtti ajánló, rovat és a helyes abszolút link is számít", () => {
  const block = rss("Пътят", "/post?p=20&amp;utm_medium=feed", "<p>" + "дълъг ".repeat(55) + "Пастра</p>")
    .replace("</item>", "<category>Благоевград</category></item>");
  const [item] = parseNewsFeed(block, source);
  assert.equal(item.url, "https://example.com/post?p=20");
  assert.deepEqual(item.areas, ["local", "kyustendil", "blagoevgrad"]);
  assert.deepEqual(item.placeMatches, [
    { place: "Pasztra", term: "Пастра", field: "summary" },
    { place: "Blagoevgrad", term: "Благоевград", field: "category" },
  ]);
  assert.ok(!item.summary.includes("Пастра"));
  assert.equal(item.publishedAt, "2026-12-21T08:00:00.000Z");
  assert.ok(item.summary.length < 265);
  assert.deepEqual(parseNewsFeed(rss("Пастра", "javascript:void(0)"), source), []);
});

test("Atom: a cikkre mutató hivatkozás marad, nem a csatorna önhivatkozása", () => {
  const [item] = parseNewsFeed(`<feed><entry>
    <title>Туризъм</title><link rel="self" href="/feed" /><link href="/mountain" />
    <published>2026-09-14T09:00:00+03:00</published>
    <summary>Пътят до Рилския манастир.</summary></entry></feed>`, source);
  assert.equal(item.url, "https://example.com/mountain");
  assert.deepEqual(item.areas, ["mountain"]);
  assert.deepEqual(item.placeMatches, [{ place: "Rila-hegység", term: "Рилския манастир", field: "summary" }]);
});

test("a találat az eredeti névalakot őrzi meg, egy helyhez csak egy kifejezést ír ki", () => {
  const result = newsLocation("Пътят в Кюстендилско", "От Кюстендил до град Рила", ["Кюстендил"]);
  assert.deepEqual(result.placeMatches, [
    { place: "Rila", term: "град Рила", field: "summary" },
    { place: "Kjusztendil", term: "Кюстендилско", field: "title" },
  ]);
  assert.equal(newsLocation("Новини", "", ["Бобов", "дол"]), null);
});

test("régi cikkből csak az igazolható találatok állnak helyre, a magyar fordítás megmarad", async () => {
  const data = await collect(rss("Новини от Дупнишко"));
  const previous = {
    ...data.items[0], placeMatches: undefined, places: ["Dupnica", "Sztob"],
    titleHu: "Hírek Dupnicából", summaryHu: "Fordítás",
  };
  const result = await addHungarianNewsTranslations({ ...data, items: [] }, { previousItems: [previous], requestedUrl: "" });
  assert.deepEqual(result.items[0].placeMatches, [{ place: "Dupnica", term: "Дупнишко", field: "title" }]);
  assert.deepEqual(result.items[0].places, ["Dupnica", "Sztob"]);
  assert.equal(result.items[0].titleHu, previous.titleHu);
});

test("az üres találat, a régi csatorna és a hibás HTML-válasz külön állapot", async () => {
  const unrelated = await collect(rss("Новини от София"));
  assert.equal(unrelated.sources[0].status, "online");
  assert.equal(unrelated.items.length, 0);
  assert.equal((await collect(rss("Пастра", "/old", "", "2026-03-01"))).sources[0].status, "stale");
  assert.equal((await collect("<html>challenge</html>")).sources[0].status, "offline");
});

test("nincs kettős cikk, de a különböző azonosítójú WordPress-linkek megmaradnak", async () => {
  const data = await collect(rss("Пастра", "/?p=1") + rss("Пастра", "/copy") + rss("Рила", "/?p=2"));
  assert.equal(data.items.length, 2);
  assert.equal(data.sources[0].itemCount, 2);
  const old = { ...data.items[1], url: "https://example.com/archive", areas: undefined, category: "energy" };
  const result = await addHungarianNewsTranslations({ ...data, items: data.items.slice(1) }, {
    previousItems: [old, ...data.items], requestedUrl: "",
  });
  assert.deepEqual(result.items.map((item) => item.title).sort(), ["Пастра", "Рила"]);
});

test("ERM: a személyes azonosító rejtve marad, az ismeretlen válasz nem jelent negatív eredményt", async () => {
  const query = { action: "viewpod_plan", pod: "BG123456789" };
  const data = await collect("offline", query, "Планирани прекъсвания BG123456789 10:00");
  assert.equal(data.outage.alert, true);
  assert.equal(data.items[0].kind, "outage");
  assert.ok(!JSON.stringify(data).includes(query.pod));
  assert.equal((await collect("", query, "Грешка")).sources.at(-1).status, "offline");
  assert.equal((await collect("", query, "Няма планирани прекъсвания")).sources.at(-1).status, "online");
});

test("csak a még jelzett, változatlan ERM-értesítés őrzi meg a fordítást", async () => {
  const query = { action: "viewitn_plan", itn: "1234" };
  const data = await collect("", query, "Планирани прекъсвания 10:00");
  const previousItems = [{ ...data.items[0], titleHu: "Értesítés", summaryHu: "Áramszünet 10:00" }];
  const merge = (news) => addHungarianNewsTranslations(news, { previousItems, requestedUrl: "" });
  assert.equal((await merge(data)).items[0].summaryHu, "Áramszünet 10:00");
  assert.equal((await merge(await collect("", query, "Планирани прекъсвания 12:00"))).items[0].summaryHu, undefined);
  assert.deepEqual((await merge(await collect("", query, "Няма планирани прекъсвания"))).items, []);
});
