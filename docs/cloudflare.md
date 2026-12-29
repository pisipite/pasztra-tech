# Pasztra – Cloudflare Access és átállás

A forráskód maradhat a GitHubon; a ház élő adatait a megfelelő Cloudflare Access-szabályokkal védett Worker szolgálja ki. A GitHub Pages még az első sikeres Cloudflare-közzétételig szükséges az előzmények egyszeri átvételéhez.

## 1. Cloudflare

1. A **Workers & Pages** menüben hozz létre egy **Hello World** próba-Workert. Az **Access → All traffic** védelmet kapcsold be magára erre a Workerre, ne csak a preview címekre.
2. A Worker Access-alkalmazásában legyen külön **Allow → Emails** szabály az engedélyezett címekre, a belépési mód **One-time PIN**. Ne adj hozzá **Bypass** szabályt vagy nyilvános útvonalat.
3. Az **Account API tokens** részen készíts fiókra szűkített **Edit Cloudflare Workers** tokent. Ez a közzétételhez kell.
4. A **Zero Trust → Access controls → Service credentials → Service Tokens** alatt készíts külön szolgáltatási tokent. A Worker Access-alkalmazásában add hozzá **Service Auth → Include → Service Token** szabállyal. Ez a GitHub számára a védett előzmények olvasására szolgál; nem helyettesíti az e-mailes szabályt.

## 2. GitHub Actions beállításai

A repositoryban a **Settings → Secrets and variables → Actions** felületen:

| Fül | Név | Érték |
|---|---|---|
| Variables | `CLOUDFLARE_WORKER_URL` | A próba-Worker teljes `https://<worker>.<fiók>.workers.dev` címe, útvonal és paraméterek nélkül |
| Variables | `CLOUDFLARE_ACCOUNT_ID` | **Workers & Pages → Account Details → Account ID** |
| Secrets | `CLOUDFLARE_API_TOKEN` | Az **Edit Cloudflare Workers** token |
| Secrets | `CF_ACCESS_CLIENT_ID` | A Service Token **Client ID** értéke |
| Secrets | `CF_ACCESS_CLIENT_SECRET` | A Service Token **Client Secret** értéke |
| Secrets | `PASZTRA_HISTORY_KEY` | Külön, véletlen 32 bájtos, Base64 formátumú kulcs a gyűjtési előzményekhez |

PowerShellben a következő parancs közvetlenül a vágólapra teszi a friss titkosítási kulcsot, képernyőre nem írja ki:

```powershell
node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('base64'))" | Set-Clipboard
```

Illeszd be a GitHub Secret értékeként, tartsd meg jelszókezelőben, utána ürítsd a vágólapot (`Set-Clipboard -Value ''`). Ne generáld újra futtatásonként: a korábban mentett csomag csak azzal a kulccsal fejthető vissza, amellyel készült. A Cloudflare Service Token lejárata esetén a két Service Token Secretet cseréld, az előzménykulcsot ne.

## Automatikus adatgyűjtés látogató nélkül

1. A GitHub személyes **Settings → Developer settings → Personal access tokens → Fine-grained tokens** menüjében készíts külön tokent. **Repository access:** csak `pisipite/pasztra-tech`; **Repository permissions → Actions: Read and write**. Nem kell kódírási jogosultság. Jegyezd fel a lejáratot; lejárat előtt cseréld a tokent.
2. **Cloudflare → Workers & Pages → az oldalt kiszolgáló Worker → Settings → Variables and Secrets → Add**. Típus: **Secret**, név: `PASZTRA_DISPATCH_TOKEN`, érték: az új GitHub-token. Mentsd és alkalmazd (**Deploy**). A tokennek a Workerben van a helye, nem a böngészőben vagy a GitHub Actions Secretsben.
3. Pushold a módosítást a `main` ágra. A sikeres közzététel után a Worker **Settings → Triggers / Cron Triggers** részében keresd ezt: `8,23,38,53 * * * *` (UTC). Nem kell kézzel második triggert létrehozni. Az első beállítás terjedése akár 15 perc lehet.
4. Hagyd bezárva az oldalt. A GitHub **Actions → Deploy to Cloudflare Workers** listájában az **Automatikus adatfrissítés (Cloudflare)** nevű futás a Worker kérése; a GitHub eseménytípusa ilyenkor `workflow_dispatch`, nem `schedule`. Ha a GitHub saját ütemezése rendben gyűjt, helyes, hogy nem jelenik meg külön Cloudflare-indítás.

Az ellenőrzés a teljes adatgyűjtések állapotát figyeli, nem a látogatásokat vagy a hírfordítások idejét. Ha 30 perc telt el a legutóbbi sikeres gyűjtés kezdete óta, a következő ellenőrzés normál frissítést kér; nem szakít meg futó gyűjtést. Ez rendes működés mellett 30–45 perces indítási időközt céloz akkor is, ha a GitHub ütemezése késik. Nem garancia új mérésre: a GitHub-futtatógép, az érzékelő és a külső API is lehet elérhetetlen. Ha nincs automatikus futás és az adatok régiek, a Worker cron-eseményeinél ellenőrizd a hibát (pl. lejárt token: HTTP 401; jogosultsághiány: HTTP 403).

## Átállás és ellenőrzés

1. A fenti változókat és titkokat a push előtt add meg. A push után a **Deploy to Cloudflare Workers** workflow indul. Nem áll vissza a GitHub Pagesre, ha a védett útvonal vagy bármelyik hitelesítés hibás.
2. Az első futás mérési adatok nélküli statikus oldalt tesz ki. A valódi közzététel csak akkor indul, ha a próba-JSON belépés nélkül nem érhető el, a szolgáltatási token viszont hozzáfér. Ezután a folyamat a régi `publication.json` alapján egyszer átveszi a Pages előzményeit és, ha még létezik, az előző gyűjtési gyorsítótárat. Egy már működő Cloudflare-oldal frissítése nem olvas a Pages címről.
3. Sikeres futás után ellenőrizd az új címet: engedélyezett e-maillel jelenjenek meg a korábbi mérések, a `/data/dashboard-today.json` és a `/data/personal-sensor.json` inkognitóablakban kérjen belépést. Próbálj ki egy frissítést is; a kézi gombhoz a másik domain miatt újra meg kell adni az eddigi GitHub-tokent.
4. **Csak ezután** vedd le a régi GitHub Pages oldalt (**Settings → Pages → a régi oldal melletti menü → Unpublish site**). Ellenőrizd, hogy egy korábbi Pages-deploy sem fut, illetve hogy a régi oldal és JSON-címei nem érhetők el.
5. Az új futás nem készít GitHub Pages-csomagot és nem ment élő mérést GitHub Actions-gyorsítótárba. A korábbi nyilvános `github-pages` csomagokat, valamint a `pages-publication-v1-`, `measurement-history-` és `govee-history-` előtagú gyorsítótárakat külön kell átnézni és a sikeres költözés után eltávolítani. A korábban már letöltött másolatokat a költözés nem tudja visszavonni.

Sikeres futáskor az **Actions → Summary** oldalon megtalálod az Access-ellenőrzés eredményét, az adatfájlok számát, valamint hogy a kész oldal és a közzétételi eszköz gyorsítótárból érkezett-e. Az első futás rögzíti az eszköz gyorsítótárát; utána csak hiányzó cache vagy verzióváltás esetén telepíti újra.

Kapcsolódó dokumentáció: [Worker védelme](https://developers.cloudflare.com/workers/configuration/cloudflare-access/), [szolgáltatási token](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/), [GitHub Pages lekapcsolása](https://docs.github.com/en/pages/getting-started-with-github-pages/unpublishing-a-github-pages-site).
