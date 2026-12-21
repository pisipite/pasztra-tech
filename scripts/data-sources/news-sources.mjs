// The list, selection criteria and unavailable channels are documented in README.md.
function feed(scope, id, name, feedUrl, homeUrl = new URL("/", feedUrl).href) {
  return { scope, id, name, feedUrl, homeUrl, faviconUrl: new URL("/favicon.ico", homeUrl).href };
}

export const NEWS_FEEDS = Object.freeze([
  feed("national", "fakti", "Fakti.bg", "https://fakti.bg/feed"),
  feed("national", "dnes", "Dnes.bg", "https://www.dnes.bg/rss/c/1-bulgaria"),
  feed("national", "nova", "NOVA", "https://nova.bg/rss/latest"),
  feed("national", "24chasa", "24 часа", "https://www.24chasa.bg/rss"),
  feed("national", "bnt", "БНТ", "https://bntnews.bg/bg/rss/news.xml"),
  feed("national", "vesti", "Vesti.bg", "https://www.vesti.bg/rss"),
  feed("national", "offnews", "OFFNews", "https://feed.offnews.bg/rss/all", "https://offnews.bg/"),
  feed("national", "dnevnik", "Дневник", "https://www.dnevnik.bg/rss/"),
  feed("national", "dir", "Dir.bg", "https://dir.bg/feeds/rss"),
  feed("national", "focus", "Фокус", "https://www.focus-news.net/rss.php"),
  feed("national", "mediapool", "Mediapool", "https://www.mediapool.bg/feed/"),
  feed("national", "capital", "Capital", "https://www.capital.bg/rss/"),

  feed("regional", "rila", "RilaNews", "https://rilanews.com/feed/"),
  feed("regional", "kocherinovo", "Кочериново News", "https://kocherinovonews.com/feed/"),
  feed("regional", "kiustendil", "Кюстендил", "https://kiustendil.com/feed/"),
  feed("regional", "iug", "Юг News", "https://www.iug-news.bg/?feed=rss2"),
  feed("regional", "infomreja", "Инфомрежа", "https://infomreja.bg/feed"),
  feed("regional", "struma", "Струма", "https://www.struma.com/rss/"),
  feed("regional", "dennews", "DenNews", "https://www.dennews.bg/posts/rss"),
]);

export const ERM_ZAPAD_SOURCE = Object.freeze({
  id: "erm-zapad",
  name: "ERM Zapad",
  homeUrl: "https://ermzapad.bg/bg/za-klienta/prekusvania/",
  queryUrl: "https://info.ermzapad.bg/webint/vok/avplan.php",
  faviconUrl: "https://ermzapad.bg/favicon.ico",
});
