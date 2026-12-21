# Oldalblokkok

Az oldal felhasználói szakaszai külön mappákban vannak. Egy blokk felületét,
helyi segédfüggvényeit és mintaadatait ugyanabban a mappában kell tartani.

| Anchor | Mappa | Tartalom |
| --- | --- | --- |
| `#energia` | `energy-flow/` | Termelés és felhasználás grafikon |
| `#energiamix` | `bulgaria-energy/` | Országos energiamix és erőműtérkép |
| `#hirek` | `news/` | Rila és a két megye hírei, hely- és forrásszűrők, ERM Zapad |
| `#elojelzes` | `forecast/` | Napelemes termelési előrejelzés |
| `#szallo-por` | `air-quality/` | Rila és környéke: PM2,5, PM10, hőmérséklet, páratartalom, mérőhelyek és idősorok |
| `#kozlekedes` | `transport/` | Délnyugat-Bulgária közlekedési térképe és adatforrás-állapota |
| `#fogyasztasi-proba` | `planner/` | Interaktív fogyasztástervező |
| `#napallas` | `sun-position/` | Napállás és horizont |
| `#sajat-szenzor` | `personal-sensor/` | A saját SDS011/BME280 mérő öt adatsora; forrás: `scripts/data-sources/personal-sensor-source.mjs` |

A navigáció és a karbantartói blokklista a `src/config/pageBlocks.ts` fájlban
található. A blokkok publikus exportjait a `src/blocks/index.ts` gyűjti össze.

A vonal- és területdiagramok papírhatása a `src/atlas-chart.css` fájlban
állítható. Az `AtlasPlotFrame` rácsvonalait a blokkok saját tengelyeikhez
igazítják; az `AtlasHatch` és az `AtlasArea` az eredeti adatfelületre rajzolja
a nyomdai satírt.

Az adatforrás-végpontokat nem a komponensekben kell átírni. A szerveroldali
forrásjegyzék a `scripts/data-sources/` mappában, a böngésző által betöltött
publikus adatfájlok nevei a `src/config/dataFiles.ts` fájlban vannak. A
`src/config/pageBlocks.ts` az oldalsorrendet, a navigációt és a karbantartói
blokklistát írja le.
