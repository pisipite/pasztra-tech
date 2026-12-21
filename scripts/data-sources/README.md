# Külső adatforrások

Az URL-ek és a források metaadatai ebben a mappában vannak, külön a lekérő és
normalizáló kódtól.

- `endpoints.mjs`: ENTSO-E, Energy-Charts, Open-Meteo, Govee és Sungrow
  végpontok.
- `news-sources.mjs`: országos és helyi bolgár RSS-források, valamint az ERM Zapad.
- `news-locations.mjs`: a hét kiemelt település, a Rila-hegység és a két
  megye névalakjai, illetve a kizárt energetikai témák.
- `air-quality-sources.mjs`: a Rila környéki Sensor.Community kültéri PM2,5-,
  PM10-, hőmérséklet-, páratartalom- és légnyomásmérései. A terület és a települések a
  `shared/rila.mjs` fájlban vannak. A területi lekérdezés automatikusan megtalálja
  az új mérőket; egy mérőhelyhez (`location.id`) több szenzor is tartozhat.
  A gyűjtő az utolsó 7 lezárt UTC-nap CSV-fájljait fokozatosan tölti vissza.
  A `pressure` mező a forrásban Pa, a mentésben hPa (650–1100 hPa közötti
  helyi nyomás, tengerszinti korrekció nélkül). A régebbi BME/BMP archívumokat
  a gyűjtő a megszokott időkereten belül újraolvassa (`pressureChecked`).
  Az abszolút párát a felület azonos mérő azonos időpontú hőmérsékletéből
  és relatív páratartalmából számolja, még az átlagolás előtt.
  370 napig őrzi a 20 perces idősávok utolsó érvényes mérését értékenként.
  Mentés: `.data-history/air-quality.json`, helyreállítás: `AIR_QUALITY_HISTORY_URL`,
  kimenet: `air-quality.json`. A nagyobb állomáslistát a gyűjtő tömörítve tárolja
  (`stationsGzip`); a `decodeRilaSnapshot` a régi formátumot is beolvassa.
  A helyi Vite előnézet saját gyorsítótárat használ
  (`.data-history/rila-local.json`), és nem írja felül a csomagolt adatokat.
- A Google Gemini fordítási végpontja az `endpoints.mjs` fájlban van; a fordító
  és annak publikus-hírfolyamos gyorsítótára a `news-translation.mjs` fájlban.

Forráscsere esetén először csak a megfelelő bejegyzést módosítsd. A kimeneti
JSON szerződését (`src/types.ts`) lehetőleg ne változtasd meg, így a felülethez
nem kell hozzányúlni. Új lapot a `feed(scope, id, név, feedUrl, homeUrl?)`
hívással lehet felvenni. A `homeUrl` csak eltérő RSS-domainnél kötelező.

Az egyedi hitelesítő adatok továbbra is GitHub Secrets/Variables értékekből
érkeznek; ezek soha ne kerüljenek ebbe a mappába.

## Környékbeli hírek

A 2026. december 21-i ellenőrzés kiindulópontja az
[AhrefsTop novemberi bolgár hírrangsora](https://ahrefstop.com/websites/bulgaria/news)
volt. A sorrend a becsült organikus keresőforgalmat méri, nem az összes olvasót.
Az első tízből Fakti, Dnes (Bulgária rovat), NOVA, 24 часа, БНТ, Vesti és OFFNews
adott olvasható hírcsatornát. A News.bg korábban hivatkozott címe 404-et,
a Blitz és a bTV lekérése 403-at adott. Helyettük Дневник, Фокус és Dir.bg
szerepel. A tíz lapot a [Mediapool](https://www.mediapool.bg/feed/) és a
[Capital](https://www.capital.bg/rss/) egészíti ki. Mind a 12 országos és
7 regionális forrásra ugyanaz a helynévszűrés érvényes.

Az RSS-ből a cím, a leírás és a kategóriák állnak rendelkezésre; a teljes cikket
nem töltjük le. A közlésnél használt nevek döntik el, melyik térséghez kerül
a hír. A címben és kivonatban nem említett helyek emiatt kimaradhatnak.
Az országos csatorna 2, a helyi 14 nap új közlés nélkül „régi” jelzést kap.
Ez a legutolsó közlésre vonatkozik, nem a legutóbbi találatra.

A normál adatgyűjtésben a `news-translation.mjs` legfeljebb 500 cikket és
370 napot őriz, a fordításokat is beleértve. A fájlnév a kiadás és a fordítás
kompatibilitása miatt továbbra is `energy-news.json`. A helyi Vite-kiszolgáló
csak az aktuális nyilvános hírcsatornákat olvassa, ötperces gyorsítótárral.
Az ERM-értesítés külön jelenik meg, nem archiváljuk lezárt hírként.
