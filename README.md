# Napfény / Otthon

Reszponzív otthoni dashboard, Cloudflare Access mögött közzétett mérési adatokkal.

Az oldal címét a **Workers & Pages** felületen találod; a dokumentáció nem tartalmazza a konkrét címet.

## Helyi futtatás

```bash
pnpm install
pnpm dev
```

## Közzététel és adatfrissítés

A GitHub Actions a mérési adatokat a **Cloudflare Access** által védett Workerre teszi közzé. Az e-mailes belépés az oldalra és a közvetlen adatfájlokra is vonatkozik. A [Cloudflare útmutató](docs/cloudflare.md) tartalmazza a beállításokat és a régi Pages oldal biztonságos lekapcsolását.

A gyűjtéshez nem kell nyitva lennie az oldalnak. A GitHub saját időzítése mellett a Cloudflare Worker negyedóránként ellenőrzi a gyűjtést. Ha a legutóbbi sikeres gyűjtés kezdete óta eltelt 30 perc, és nincs már aktív frissítés, a Worker elindítja a meglévő workflow-t. A hírfordítás nem számít adatgyűjtésnek. **Egyszeri beállítás:** [a Worker titkos GitHub-tokenje](docs/cloudflare.md#automatikus-adatgyűjtés-látogató-nélkül). Szolgáltatói hiba, lejárt token vagy elérhetetlen GitHub-futtatógép esetén a frissítés késhet.

### Gyors frissítési útvonalak

Az éles gyűjtés az óra 17., 37. és 57. percére van ütemezve, a böngészőt nem kell nyitva tartani. Megnyitott oldalon a Saját szenzor percenként, az Energiafolyam és az Előrejelzés alapbeállítással ötpercenként olvassa újra a közzétett adatfájlt. A helyi Vite szerver a saját szenzort induláskor és ötpercenként gyűjti.

Az Energiafolyam, az Előrejelzés és a Saját szenzor CSV-gombja a **megjelenített nézetet** menti: csak a kiválasztott időszakot és látható sorozatokat, a szenzornál a nagyítási ablakon belül. A CSV UTF-8-as, pontosvesszővel tagolt, tizedesvesszős; bolgár időpontot és UTC-eltolást tartalmaz. Az adathiány üres cella, a szaggatott átkötés nem új mérés.

- **Kódváltozás:** automatikus tesztek és TypeScript/Vite build → védett előzmények visszaállítása → adatgyűjtés → Cloudflare-közzététel.
- **Adatfrissítés:** kész oldal és védett előzmények visszaállítása → adatgyűjtés → JSON-fájlok cseréje → Cloudflare-közzététel. Változatlan kódnál nincs új build.
- **Cikkfordítás:** kész oldal és hírfolyam visszaállítása → csak a kért cikk fordítása → Cloudflare-közzététel. Nem kér le újra híreket, szenzorokat vagy közlekedési adatokat.

A GitHub-gyorsítótárba az **élő mérések nélkül** készített build és a rögzített verziójú Wrangler eszköz kerül. Az utolsó sikeres közzététel adatfájljai és a külön titkosított gyűjtési előzmények a védett címen maradnak. A letöltések legfeljebb hat adatfájlt és mellettük a titkosított előzménycsomagot olvassák párhuzamosan. Hiányos vagy sérült visszaállításnál a folyamat leáll. A repositoryban kezelt térképfájlokat a visszaállítás nem írja felül.

Az Actions futás összefoglalója jelzi, hogy melyik build és eszköz jött gyorsítótárból, hány adatfájl került ki, és sikerült-e az Access-ellenőrzés. Nem tartalmaz egyedi mérési értékeket.

Kapcsolódó fájlok: `wrangler.jsonc` (Cloudflare-célbeállítások), `scripts/cloudflare-publication.mjs` (Access-próba és közzététel), `scripts/publication-data.mjs` (adatjegyzék és visszaállítás), `scripts/private-history.mjs` (előzmények titkosítása), `src/githubRefresh.ts` (böngészős követés). Ellenőrzés: `pnpm test`, `pnpm lint`, `pnpm build`.

## Élő adatok

Minden megjelenített dátum, időpont, időszűrő és naptári összesítés a bolgár
`Europe/Sofia` időzónát használja, automatikus téli–nyári időszámítással.
A közös megvalósítás a `shared/timeZone.mjs` fájlban található; a frontend
a `src/timeZone.ts` modulon keresztül használja. Új blokkban dátumformázáshoz
`dateTimeFormatter`, napi kulcshoz `dateKey`, naptári léptetéshez
`addCalendarDays` / `addCalendarMonths` használandó, nem a böngésző helyi
`Date.getHours()` / `setDate()` metódusai. A JSON-időbélyegek továbbra is
valós, időzónaeltolást tartalmazó időpontok (jellemzően UTC ISO-formátumban).

Az oldal alapból bemutató adatokkal indul. A GitHub Actions a GoSungrow segítségével lekéri az iSolarCloud-adatokat, a Govee Developer API-ból pedig az otthonklíma-adatokat. Az induláshoz szükséges beállítások: [docs/setup.md](docs/setup.md).

Élő adatgyűjtési hiba esetén az utolsó valódi adat marad meg az eredeti időbélyegével és figyelmeztetéssel; nem kerül a helyére mintaadat. Ha még nincs korábbi mérés, a görbe üres, az adatkapcsolat pedig inaktív. A frissítési kísérlet ideje (`refreshedAt`) külön mező, ezért egy részleges frissítés figyelése is befejeződik.

API-kulcsot vagy jelszót ne írj a repositoryba: ezeket kizárólag GitHub Actions Secretsként add meg.

A rögzített menüsor **Adatok frissítése** gombja az összes adatforrás közös frissítését indítja, vagy megvárja a már futó adatgyűjtést. Az első használat előtt az Adatkapcsolat panelen egy kizárólag ehhez a repositoryhoz tartozó, **Actions: Read and write** jogosultságú finomhangolt GitHub-tokent kell megadni. A token a repositoryba és a közzétett fájlokba nem kerül be; csak az adott böngésző helyi tárhelyén marad.

A Vite fejlesztői szerveren beállított élő végpont és GitHub-token hiányában a gomb a helyi szenzor- és közlekedési gyűjtőt indítja párhuzamosan, majd újraolvassa az oldal adatait. Ilyenkor nem indul GitHub-futtatás.
