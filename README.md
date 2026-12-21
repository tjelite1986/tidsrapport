# Tidsrapport

Webbaserad tidsrapporteringsapp för anställda inom Handels-avtalet. Hanterar tidsregistrering, OB-tillägg, övertid, löneuträkning och semesterersättning.

## Demo

Prova appen live: **[demotidrapport.mecloud.win](https://demotidrapport.mecloud.win)**

| Konto | E-post | Lösenord |
|-------|--------|----------|
| Admin | admin@example.com | admin123 |
| Användare | anna@example.com | user123 |

Demo-databasen återställs automatiskt varje natt kl 03:00.

---

## Funktioner

- **Tidsregistrering** — Stämpla in/ut med start- och sluttid, rast och projektval
- **Löpande tidtagning** — Realtidstimer som sparas i webbläsaren
- **Löneuträkning** — Automatisk beräkning av bruttolön, OB, övertid och skatt per månad
- **Skattetabeller** — Stöd för kommunal skattetabell (tabell 29–42) eller fast procentsats
- **Semesterersättning** — Spårning av intjänandeår, semesterpott och uttag med dagersättning
- **Semesterdagar** — Registrera semesterdagar i kalendern; bara vardagar (mån–fre) drar en semesterdag, så en hel vecka kostar 5 dagar och inte 7. Semesterlönen per dag räknas ur föregående års pott, eller sätts manuellt från lönebeskedets A-pris
- **Veckoschema** — A/B- eller A/B/C/D-veckosystem med förhandsvisning
- **Arbetsmallar** — Återanvändbara pass-mallar
- **Statistik** — Diagram och sammanfattningar per period
- **Lönespecar** — Ladda upp arbetsgivarens lönespec (PDF eller foto) per utbetalningsmånad, öppna eller ladda ner den senare, och fyll i brutto/skatt/netto för att jämföra mot appens egen beräkning. Med en API-nyckel kan beloppen läsas av automatiskt från specen
- **CSV/PDF-export** — Exportera rapporter
- **PWA** — Installerbar som app på mobil med hårdladdningsknapp för att tvinga uppdatering
- **AI-bildanalys** — Importera schema från foto via Anthropic API (valfritt)
- **Flerbrukarstöd** — Varje användare ser bara sin egen data; admin hanterar konton
- **Schemaimport** — Importera pass från foto av schemat eller via ipool-kalenderlänk (.ics), med automatisk synk som följer ändringar
- **Kalenderhändelser** — Egna händelser (även återkommande) i kalendern bredvid passen
- **Meddelanden och notiser** — Skicka meddelanden mellan användare; klocka för schemaändringar och appuppdateringar
- **Calendar Connect** — Personlig prenumerationslänk (.ics) så passen syns i mobilens kalenderapp

## Stack

- **Next.js 14** (App Router, standalone output)
- **SQLite** via better-sqlite3 + Drizzle ORM
- **NextAuth v4** (JWT-sessioner)
- **Tailwind CSS**
- **Docker** — multi-stage build, stöd för `amd64` och `arm64`

---

## Snabbstart med Docker (rekommenderat)

### Krav

- Docker och Docker Compose
- En domän eller lokal IP att nå appen på

### 1. Klona repot och konfigurera miljövariabler

```bash
git clone https://github.com/tjelite1986/tidsrapport.git
cd tidsrapport
cp .env.example .env
```

Öppna `.env` och fyll i åtminstone `NEXTAUTH_SECRET` och `NEXTAUTH_URL`:

```bash
# Generera en säker nyckel
openssl rand -base64 32
```

### 2. Starta

```bash
docker compose up -d
```

Appen är nu tillgänglig på [http://localhost:3000](http://localhost:3000) (eller den URL du angav i `NEXTAUTH_URL`).

Porten är bara bunden till `127.0.0.1` och nås alltså bara från samma dator. Ska appen nås från andra enheter krävs HTTPS via en reverse proxy, se [Calendar Connect: HTTPS and network requirements](#calendar-connect-https-and-network-requirements) nedan.

### 3. Skapa första admin-användaren

Vid första uppstarten skapas databasen automatiskt. Kör sedan seed-skriptet för att skapa en admin-användare:

```bash
docker exec tidsrapport npx tsx scripts/seed.ts
```

Seed skapar:
- Admin: `admin@example.com` / `admin123`
- Testanvändare: `anna@example.com` / `user123`

**Byt lösenord direkt efter första inloggning.**

---

## Calendar Connect: HTTPS and network requirements

Calendar Connect publishes a personal subscription link whose secret key is the only credential
for the feed. These requirements are **mandatory** for any installation reachable from another
machine:

1. **Serve the app over HTTPS only.** Set `NEXTAUTH_URL` to the public `https://` URL and
   terminate TLS in a reverse proxy (for example the Traefik setup below) that sets
   `X-Forwarded-Proto: https`. The app only reveals the subscription link when `NEXTAUTH_URL` is
   `https://` and the request arrived over HTTPS, or when both the URL and the request are
   loopback-only (`http://localhost` / `127.0.0.1`) for local testing. Otherwise the link card
   stays disabled.
2. **Never publish port 3000 in production.** With a reverse proxy, do not add a `ports:`
   mapping at all (`docker-compose.traefik.yml` has none); the proxy reaches the container on
   the Docker network.
3. **Bind any local port to `127.0.0.1`.** The quick start above maps `127.0.0.1:3000:3000`.
   Do not change it to `3000:3000` or `0.0.0.0:3000:3000`.

Known residual risks, accepted on these conditions:

- A reverse proxy on the LAN that talks plain HTTP to the app and rewrites `Host` to `localhost`
  makes the app treat the request as local and reveal the link. Requirement 1 (HTTPS end to end
  from the client, proxy sets `X-Forwarded-Proto: https`) and requirement 2 rule this setup out.
- On plain HTTP, an active on-path attacker can forge `X-Forwarded-Proto`. Such an attacker
  already sees the password and session cookie, so HTTPS (requirement 1) is the fix.

Verify after install: `curl -sI http://<host>:3000` from another machine must fail to connect,
and the Calendar Connect settings page must show the link only when opened via `https://`.

## Calendar Connect: who may create links

`CALENDAR_LINK_USER_IDS` decides which accounts may create or regenerate a subscription link.
The check is fail-closed and runs on the server, in the settings API and in the feed itself:

| Value | Effect |
|-------|--------|
| unset, empty or only whitespace | nobody may create a link (the default) |
| `12` or `12, 15,40` | only those user ids; whitespace around each id is ignored |
| `*` | every user: the switch for opening the feature to all accounts |
| anything else (`12,abc`, `12,,15`, `0`, `-3`, `12,*`, ...) | invalid: nobody, and the server logs one warning |

One malformed id invalidates the whole value rather than being skipped, so a typo can never
grant access to a different set of accounts than intended.

- A user who is not allowed sees the create button disabled with the text
  "Kalenderprenumeration är ännu inte tillgänglig för ditt konto." An attempt through the API
  answers 403 before anything is written.
- Removing an id cuts off that user's existing link at once: the feed answers the same 404 as an
  unknown key, also for conditional requests (`If-None-Match` never gets a 304). The link is not
  deleted; adding the id back makes it work again.
- A user can always revoke their own link, whether or not they are on the list.
- To open the feature for everyone later, set `CALENDAR_LINK_USER_IDS=*` and recreate the
  container (`docker compose up -d`). No account has to be registered by hand.

## Miljövariabler

Se `.env.example` för alla tillgängliga variabler.

| Variabel | Obligatorisk | Beskrivning |
|----------|:---:|-------------|
| `NEXTAUTH_SECRET` | Ja | Hemlig nyckel för JWT-signering. Generera med `openssl rand -base64 32` |
| `NEXTAUTH_URL` | Ja | Appens fullständiga URL, t.ex. `https://tidrapport.example.com` |
| `ANTHROPIC_API_KEY` | Nej | API-nyckel för Anthropic Claude — AI-schemaigenkänning och avläsning av lönespecar |
| `OPENROUTER_API_KEY` | Nej | Alternativ nyckel för lönespec-avläsningen via OpenRouter; används före `ANTHROPIC_API_KEY` när båda är satta |
| `OPENROUTER_MODEL` | Nej | Modell för lönespec-avläsningen, standard `anthropic/claude-opus-5` |
| `CALENDAR_LINK_USER_IDS` | Nej | Who may create calendar subscription links; unset = nobody. See [Calendar Connect: who may create links](#calendar-connect-who-may-create-links) |
| `CALENDAR_FEED_ORIGIN` | Nej | Public origin the calendar feed is served from, e.g. `https://cal.example.com`; unset = feed links disabled |
| `PAYSLIP_AI_PROVIDER` | Nej | Force payslip AI provider: `openrouter` (default) or `anthropic` |
| `CLAUDE_MODEL` | Nej | Anthropic model for AI reading, standard `claude-opus-5` |
| `DEMO_MODE` | Nej | Demo instances only, never on a real installation: makes `/api/demo` hand out the seeded demo credentials |

---

## Tillgängliga taggar

| Tagg | Beskrivning |
|------|-------------|
| `latest` | Senaste stabila bygget från `master` |
| `sha-<commit>` | Specifikt commit-bygge |
| `v1.0.0` | Semantisk versionstagg (vid release) |

Stöd för `linux/amd64` och `linux/arm64` (t.ex. Raspberry Pi).

---

## Bakom en reverse proxy med Traefik

Använd den medföljande `docker-compose.traefik.yml` istället för standard `docker-compose.yml`.

Se [docs/traefik-setup.md](docs/traefik-setup.md) för en komplett guide om hur du sätter upp Traefik med TLS-certifikat (Let's Encrypt / Cloudflare DNS-challenge), skapar `acme.json` och konfigurerar `traefik.yml`.

### Snabbstart (förutsätter att Traefik redan körs)

Fyll i Traefik-specifika variabler i `.env`:

```env
NEXTAUTH_URL=https://tidrapport.example.com
DOMAIN=tidrapport.example.com
CERT_RESOLVER=letsencrypt   # eller cloudflare, beroende på din Traefik-config
```

Starta med Traefik-compose-filen:

```bash
docker compose -f docker-compose.traefik.yml up -d
```

**Förutsättningar:**
- Traefik måste köra på samma Docker-nätverk (externt nätverk vid namn `traefik`)
- En HTTP→HTTPS redirect-middleware måste finnas definierad i Traefik (refereras som `https-redirect@docker` — justera namnet om din middleware heter något annat)
- TLS-certifikat hanteras av Traefik via den certresolver du anger

---

## Databasmigrering

Databasen uppgraderas med versionerade migreringsscript. Vid uppgradering till en ny version av appen kan migrering krävas — se release-noterna för vilken version som gäller.

```bash
docker exec tidsrapport npx tsx scripts/migrate-v31.ts /app/data/tidsrapport.db
```

Migreringarna körs i ordning: v2 → v3 → ... → v17. Kör bara de versioner som är nyare än din nuvarande installation.

---

## Uppgradering

```bash
docker compose pull
docker compose up -d
# Kör eventuell ny migration (se release-noterna)
docker exec tidsrapport npx tsx scripts/migrate-vX.ts /app/data/tidsrapport.db
```

---

## Bygga från källkod

### Krav

- Node.js 20+
- npm

```bash
git clone https://github.com/tjelite1986/tidsrapport.git
cd tidsrapport
npm install
npm run build
```

### Köra lokalt (utveckling)

```bash
cp .env.example .env.local
# Redigera .env.local med dina värden
npm run dev
```

### Bygga Docker-imagen lokalt

```bash
docker build -t tidsrapport .
```

---

## Databassäkerhetskopiering

SQLite-databasen lagras i Docker-volymen `tidsrapport_data` på sökvägen `/app/data/tidsrapport.db`. Ta backup med:

```bash
docker exec tidsrapport sqlite3 /app/data/tidsrapport.db ".backup '/app/data/backup.db'"
docker cp tidsrapport:/app/data/backup.db ./tidsrapport-backup.db
```

Uppladdade lönespecar ligger som filer i samma volym (`/app/data/payslips/<användar-id>/`) och ingår **inte** i databasbackupen ovan — ta hela katalogen:

```bash
docker cp tidsrapport:/app/data/payslips ./payslips-backup
```

---

## CI/CD

GitHub Actions bygger och pushar Docker-imagen automatiskt till `ghcr.io` vid varje push till `master` och vid publicering av en release. Stöd för `linux/amd64` och `linux/arm64`.

---

## Licens

ISC
