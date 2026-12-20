# Külső adatforrások

Az URL-ek és a források metaadatai ebben a mappában vannak, külön a lekérő és
normalizáló kódtól.

- `endpoints.mjs`: ENTSO-E, Energy-Charts, Open-Meteo, Govee és Sungrow
  végpontok.
- `news-sources.mjs`: bolgár sajtó RSS-forrásai, honlapjai és faviconjai,
  valamint az ERM Zapad szolgáltatói oldal.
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
nem kell hozzányúlni. Új hírforráshoz stabil `id`, név, `feedUrl`, `homeUrl` és
`faviconUrl` szükséges. Ha az RSS túl rövid, opcionális `categoryUrl` is adható.

Az egyedi hitelesítő adatok továbbra is GitHub Secrets/Variables értékekből
érkeznek; ezek soha ne kerüljenek ebbe a mappába.
