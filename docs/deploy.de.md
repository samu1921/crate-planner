# crate-planner auf einem Server betreiben

[English](deploy.md) · **Deutsch**

Diese Anleitung bringt crate-planner auf einen kleinen Server neben anderen Anwendungen, mit eigenem Hostnamen, HTTPS, Backups und dem Claude-Connector. Als Beispiel dient der Hostname `getraenke.example.org`; setzen Sie überall Ihren eigenen ein.

## 1. Aufbau im Betrieb

crate-planner bindet nie die Ports 80 oder 443. Ein gemeinsamer **Edge-Proxy** (Caddy) besitzt sie, holt die Zertifikate und leitet nach Hostnamen über ein Docker-Netzwerk namens `edge` an die Anwendungen weiter.

```mermaid
flowchart LR
  I((Internet)) -- "80, 443" --> E
  subgraph edgenet [Docker-Netzwerk edge]
    E[Caddy<br/>Stack edge]
    CP[app<br/>Alias crate-planner:3000]
    DP[app<br/>Alias draw-and-play:3000]
  end
  E -- "getraenke.example.org" --> CP
  E -- "turnier.example.org" --> DP
  subgraph cpint [crate-planner, Netzwerk internal]
    CP --> DB1[(db)]
    CP --> GO[gotenberg]
    BK1[backup] --> DB1
  end
  subgraph dpint [draw-and-play, eigenes Netzwerk]
    DP --> DB2[(db)]
  end
```

- Der Dienst `app` hängt an zwei Netzwerken: `internal` (gemeinsam mit `db`, `gotenberg`, `backup`) und dem externen `edge`, in dem er den Alias **`crate-planner`** trägt. Der Proxy erreicht ihn als `crate-planner:3000`; der einfache Dienstname `app` würde mit anderen Stacks im selben Netzwerk kollidieren.
- `db` und `gotenberg` hängen nur an `internal`. Gotenberg veröffentlicht gar keinen Port.
- Zwei Ports werden veröffentlicht, beide nur auf der Loopback-Schnittstelle: `127.0.0.1:3100` (die App, `APP_PORT`) und `127.0.0.1:5433` (die Datenbank, `DB_PORT`; 5433, damit draw-and-play 5432 behalten kann). Sie sind für einen Proxy auf dem Host, Backups und die Entwicklung gedacht und von außen nie erreichbar.
- Auf dem Server liegen drei Ordner, jeder ein eigenes Compose-Projekt: `/opt/edge`, `/opt/crate-planner`, `/opt/draw-and-play`.

## 2. Was Sie brauchen

- Einen kleinen VPS (zum Beispiel 2 vCPU und 2 bis 4 GB RAM; der Chromium von Gotenberg ist auf 1 GB begrenzt), Ubuntu 24.04 LTS oder ähnlich, auf amd64 oder arm64 (das Image gibt es für beide).
- Eine Domain oder Subdomain, deren DNS Sie ändern können.
- Einen SSH-Schlüssel auf Ihrem Rechner.
- Docker mit **Docker Compose 2.24 oder neuer** (die Ergänzung `docker-compose.local.yml` nutzt `!override`; das offizielle Installationsskript liefert eine aktuelle Version).

### DNS und Hostname

Legen Sie für jeden Hostnamen einen **A-Record** (und einen **AAAA-Record**, wenn der Server IPv6 hat) an, der auf die IP des Servers zeigt. Caddy kann ein Zertifikat erst holen, wenn der Name auf diesen Server auflöst. Prüfen Sie auf dem Server:

```bash
curl -4 -s https://ifconfig.me; echo                       # die eigene IPv4 des Servers
getent ahostsv4 getraenke.example.org | head -1            # worauf der Name auflöst
```

Vorsicht bei einem Wildcard-Record (`*.example.org`), den viele Vereinsdomains für die Website haben: Solange Ihr eigener Record nicht aktiv ist, löst der Name trotzdem auf, nur eben auf den falschen Server. Starten Sie den Proxy erst, wenn beide Adressen übereinstimmen, sonst scheitert Caddy immer wieder und läuft in die Ratenbegrenzung von Let's Encrypt.

`PUBLIC_URL` muss die **öffentliche https-Origin** sein, genau so, wie Benutzer und Claude sie eintippen: `https://getraenke.example.org`, ohne abschließenden Schrägstrich, Pfad, Query oder Fragment. Sie ist der OAuth-Issuer, die Zielgruppe der Claude-Tokens (`${PUBLIC_URL}/mcp`), die Basis der PDF-Links, und sie entscheidet, ob Cookies das `Secure`-Flag bekommen (nur bei `https://`). Eine falsche `PUBLIC_URL` stört die Claude-Verbindung, nicht die Web-App.

## 3. Server vorbereiten

```bash
ssh root@<server-ip>
apt update && apt upgrade -y
apt install -y ufw unattended-upgrades git
# Nur SSH, HTTP und HTTPS (HTTP/3 nutzt UDP 443)
ufw allow OpenSSH && ufw allow 80/tcp && ufw allow 443/tcp && ufw allow 443/udp && ufw enable
dpkg-reconfigure -plow unattended-upgrades
# Docker (offizielles Skript)
curl -fsSL https://get.docker.com | sh
# Container-Logs rotieren, damit sie die Platte nicht füllen
printf '{ "log-driver": "json-file", "log-opts": { "max-size": "10m", "max-file": "5" } }\n' > /etc/docker/daemon.json
systemctl restart docker
```

**Docker umgeht ufw.** Ein von einem Container veröffentlichter Port ist aus dem Internet erreichbar, was ufw auch sagt. Deshalb werden Datenbank und App nur auf `127.0.0.1` veröffentlicht, und deshalb dürfen nur die Ports 80 und 443 des Edge-Caddys auf `0.0.0.0` lauschen. Hat Ihr Anbieter eine Firewall in der Verwaltungsoberfläche, öffnen Sie dort ebenfalls 22/tcp, 80/tcp, 443/tcp und 443/udp. Beschränken Sie eingehenden Verkehr nach Absenderadresse, kommen die Aufrufe des Claude-Connectors aus `160.79.104.0/21`.

Nutzen Sie statt root einen eigenen Benutzer mit sudo-Rechten und schalten Sie SSH-Passwort-Logins ab. Die Mitgliedschaft in der Gruppe `docker` kommt Root-Rechten gleich; geben Sie sie nur dem Konto, das die Stacks betreibt, zum Beispiel einem Systembenutzer ohne Passwort:

```bash
useradd --system --create-home --home-dir /var/lib/crateplanner --shell /bin/bash crateplanner
usermod -aG docker crateplanner
mkdir -p /opt/crate-planner /opt/edge
chown crateplanner:crateplanner /opt/crate-planner /opt/edge
chmod 750 /opt/crate-planner /opt/edge
```

Ab hier laufen die Befehle als dieser Benutzer im jeweiligen Ordner (`sudo -iu crateplanner`).

## 4. crate-planner installieren

```bash
docker network create edge                   # einmal pro Server, von allen Stacks gemeinsam genutzt
git clone --branch v0.1.0 https://github.com/samu1921/crate-planner.git /opt/crate-planner   # das neueste Release, sobald eines veröffentlicht ist
cd /opt/crate-planner
cp .env.example .env
chmod 600 .env
openssl rand -hex 24                         # ein starkes Datenbankpasswort (hex: Es wird Teil einer URL, also kein / oder +)
nano .env
```

Setzen Sie in der `.env` mindestens:

| Variable | Wert |
|---|---|
| `POSTGRES_PASSWORD` | starkes Zufallspasswort |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | der erste Administrator. Das Passwort (mindestens 12 Zeichen) wird nur gebraucht, um dieses Konto anzulegen; setzen Sie es daher vor dem ersten Start. Danach darf es entfernt werden, der Benutzername kann stehen bleiben. |
| `PUBLIC_URL` | `https://getraenke.example.org` |
| `CLUB_NAME`, `CLUB_SHORT_NAME` | Name und Kurzname des Vereins (nur wirksam, wenn die Datenbank noch keinen Verein hat; später unter **Verein** änderbar) |
| `APP_IMAGE` | `ghcr.io/samu1921/crate-planner:0.1.0`, das veröffentlichte Image passend zur ausgecheckten Version (leer lassen, um auf dem Server zu bauen) |

`git clone --branch v0.1.0` und `APP_IMAGE=ghcr.io/…:0.1.0` setzen ein veröffentlichtes Release voraus. Solange es noch keines gibt, klonen Sie den Standard-Branch, lassen `APP_IMAGE` leer und bauen aus dem Checkout mit `docker compose up -d --build`.

Starten:

```bash
docker compose pull --ignore-buildable       # mit APP_IMAGE; ohne überspringen Sie das und nehmen `docker compose up -d --build`
docker compose up -d
docker compose ps                            # vier Dienste laufen, app ist healthy
curl -s http://127.0.0.1:3100/api/health     # {"status":"ok","db":"ok","pdf":"ok"}
```

Die App läuft jetzt, ist von außen aber noch nicht erreichbar: weiter mit dem Proxy (Abschnitt 5). Melden Sie sich unter `https://<Host>/login` mit dem Administrator aus der `.env` an. `ADMIN_PASSWORD` wird nur gebraucht, um den ersten Administrator anzulegen, Sie können es danach aus der `.env` entfernen. Existiert der Administrator nicht und ist kein Passwort gesetzt, schreibt die App eine Warnung und startet, ohne ihn anzulegen.

Startet die App nicht, listet `docker compose logs app` **alle** falsch gesetzten Variablen auf einmal auf („Invalid configuration: …“).

### Umgebungsvariablen

Vom Server gelesen (`apps/server/src/config.ts`). In der Compose-Datei werden alle außer `HOST`, `PORT`, `WEB_DIST` und `MIGRATIONS_DIR` aus der `.env` durchgereicht; diese vier setzt das Dockerfile.

| Variable | Vorgabe | Bedeutung |
|---|---|---|
| `DATABASE_URL` | keine (Pflicht) | PostgreSQL-Verbindung. Compose baut sie aus den `POSTGRES_*`-Variablen; selbst setzen müssen Sie sie nur für `npm run dev`. |
| `HOST`, `PORT` | `0.0.0.0`, `3000` | Lauschadresse im Container. |
| `LOG_LEVEL` | `info` | `fatal`, `error`, `warn`, `info`, `debug`, `trace` oder `silent`. |
| `PUBLIC_URL` | `http://localhost:3000` im Code, `http://localhost:3100` in Compose und `.env.example` (mit `docker-compose.local.yml` `http://localhost:${HTTP_PORT}`, standardmäßig 8081) | Die öffentliche Origin, siehe oben; in Produktion die öffentliche https-Origin. `http` oder `https`, ohne abschließenden Schrägstrich, Query oder Fragment. Cookies bekommen das `Secure`-Flag, wenn sie mit `https://` beginnt. |
| `TRUST_PROXY` | `false` im Code, **`true` in Compose** | Client-IP und Protokoll aus den Weiterleitungs-Headern des Proxys nehmen (Ratenbegrenzung). Auf das `Secure`-Flag des Cookies hat es keinen Einfluss, das folgt `PUBLIC_URL`. Hinter Caddy auf `true` lassen und den App-Port nie direkt ins Internet geben. |
| `WEB_DIST`, `MIGRATIONS_DIR` | `/app/web`, `/app/drizzle` im Image | Gebaute Web-App und Migrationen. |
| `ADMIN_USERNAME`, `ADMIN_PASSWORD` | leer | Erster Administrator, beim Start angelegt, wenn der Benutzer nicht existiert; ein vorhandener Benutzer wird nie geändert. Das Passwort (mindestens 12 Zeichen) wird nur für diese Anlage gebraucht und darf danach entfernt werden; der Benutzername kann stehen bleiben. Ohne Passwort und ohne den Benutzer schreibt die App eine Warnung und startet, ohne ihn anzulegen. Ein Passwort ohne Benutzernamen wird abgelehnt. |
| `CLUB_NAME`, `CLUB_SHORT_NAME` | `Mein Verein`, `Verein` | Der Verein, der beim Start angelegt wird, wenn die Datenbank keinen hat. Der Administrator gehört dazu. |
| `SESSION_TTL_HOURS` | `720` | Laufzeit einer Login-Sitzung in Stunden, gleitend (30 Tage). |
| `GOTENBERG_URL` | `http://gotenberg:3000` | Der PDF-Renderer. Nur für eine externe Instanz ändern. |
| `PDF_LINK_TTL_MINUTES` | `60` | Laufzeit der PDF-Links, die Claude erhält (zufällige Inhaber-Links, siehe Checkliste). |
| `MCP_ALLOWED_ORIGINS` | leer | Zusätzlich erlaubte `Origin`-Werte für `/mcp`, kommagetrennt (meist leer; `PUBLIC_URL`, `https://claude.ai` und `https://claude.com` sind immer erlaubt). |

Nur von Compose gelesen (`.env.example`):

| Variable | Vorgabe | Bedeutung |
|---|---|---|
| `POSTGRES_DB`, `POSTGRES_USER` | `crateplanner` | Datenbankname und -benutzer. |
| `POSTGRES_PASSWORD` | keine (Pflicht) | Datenbankpasswort; Compose startet ohne es nicht. |
| `DB_PORT` | `5433` | Host-Port der Datenbank, an `127.0.0.1` gebunden. |
| `APP_PORT` | `3100` | Host-Port der App, an `127.0.0.1` gebunden. |
| `APP_IMAGE` | leer (aus dem Ordner bauen) | Image der App, zum Beispiel `ghcr.io/samu1921/crate-planner:0.1.0`. |
| `EDGE_NETWORK` | `edge` | Name des externen Proxy-Netzwerks. Wird von der lokalen Ergänzung ignoriert. |
| `BACKUP_INTERVAL_MINUTES` | `60` | Minuten zwischen Datenbank-Dumps. |
| `BACKUP_KEEP_DAYS` | `14` | Ältere Dumps werden gelöscht. |
| `BACKUP_DIR` | `./backups` | Host-Ordner für die Dumps. |

Nur mit `docker-compose.local.yml` (eigener Caddy): `SITE_ADDRESS` (`:80`; eine Domain lässt diesen Caddy ein Zertifikat holen), `HTTP_PORT` (`8081`), `HTTPS_PORT` (`8444`).

Für den Edge-Stack in `docker/edge/` (mit eigener `edge.env`): `CRATE_PLANNER_SITE`, `DRAW_AND_PLAY_SITE`, `EDGE_NETWORK`.

## 5. Der gemeinsame Edge-Proxy

`docker/edge/` in diesem Repository ist ein fertiges Beispiel für einen Caddy, der mehrere Anwendungen bedient. Kopieren Sie es in einen eigenen Ordner, damit ein Update von crate-planner den Proxy nie berührt:

```bash
cp -r /opt/crate-planner/docker/edge/. /opt/edge/
cd /opt/edge
printf 'CRATE_PLANNER_SITE=getraenke.example.org\nDRAW_AND_PLAY_SITE=turnier.example.org\n' > edge.env
docker compose --env-file edge.env up -d
docker compose logs -f caddy                 # Zertifikate werden bei der ersten Anfrage geholt
```

(`edge.env` steht in der `.gitignore`.) Beide Variablen verlangt die Compose-Datei. Ist crate-planner die einzige Anwendung, löschen Sie die Zeilen mit `DRAW_AND_PLAY_SITE` in der `docker-compose.yml` und den zweiten Site-Block in der `Caddyfile`.

Was die Caddyfile für crate-planner tut:

```caddyfile
{$CRATE_PLANNER_SITE} {
	encode zstd gzip
	header {
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
		Strict-Transport-Security "max-age=31536000"
		-Server
	}
	# Streaming-Antworten (MCP) dürfen nicht gepuffert werden.
	reverse_proxy crate-planner:3000 {
		flush_interval -1
	}
}
```

- Ein Site-Block je Anwendung; die Upstream-Namen sind die Aliase im Netzwerk `edge` (`crate-planner`, `draw-and-play`).
- Der Edge-Stack ist ein eigenes Compose-Projekt (`edge`) und hat daher eigene Volumes `edge_caddy-data` und `edge_caddy-config`. Die Zertifikate liegen in `edge_caddy-data`: Behalten Sie dieses Volume.
- Nach einer Änderung der `Caddyfile` ohne Ausfall neu laden: `docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile`. Die Datei ist als Einzeldatei eingebunden; hat ein Editor sie ersetzt statt überschrieben, sieht der Container weiter die alte, und es braucht `docker compose up -d --force-recreate caddy`.
- Die Anwendungen dürfen 80/443 nicht selbst veröffentlichen; sonst kann der Proxy nicht starten.

Von außen prüfen:

```bash
curl -s https://getraenke.example.org/api/health
curl -si -X POST https://getraenke.example.org/mcp | head -5     # 401 mit WWW-Authenticate: Bearer resource_metadata=…
curl -s https://getraenke.example.org/.well-known/oauth-authorization-server
```

### Eigenständig ohne gemeinsamen Proxy

Für einen Server, der nur crate-planner betreibt, bringt die lokale Ergänzung einen eigenen Caddy mit:

```bash
cd /opt/crate-planner
# in der .env: SITE_ADDRESS=getraenke.example.org  HTTP_PORT=80  HTTPS_PORT=443
docker compose -f docker-compose.yml -f docker-compose.local.yml up -d
```

Sie ersetzt das externe Netzwerk `edge` durch ein projekteigenes und bedient `app:3000` mit denselben Sicherheits-Headern. `HTTP_PORT`/`HTTPS_PORT` müssen auf einem Server `80`/`443` sein; die lokalen Vorgaben `8081`/`8444` wären ebenfalls für jeden erreichbar (Docker umgeht ufw). Nutzen Sie entweder dies oder den gemeinsamen Proxy, nicht beides.

## 6. draw-and-play auf den gemeinsamen Proxy umziehen

[draw-and-play](https://github.com/samu1921/draw-and-play) bringt derzeit einen eigenen Dienst `proxy` (Caddy) mit, der die Ports 80 und 443 bindet (`HTTP_PORT`/`HTTPS_PORT` in seiner `.env`). Beide Anwendungen können das auf einem Server nicht gleichzeitig. Die folgenden Schritte stellen draw-and-play hinter den gemeinsamen Proxy, mit wenigen Sekunden Ausfall. Machen Sie das nicht an einem Turniertag und sichern Sie vorher.

Was sich in der `docker-compose.yml` von draw-and-play ändert:

1. **Den Dienst `proxy` entfernen**, und mit ihm seine `ports`. Seine Volumes `caddy-data` und `caddy-config` werden nicht mehr gebraucht (behalten Sie sie, bis der Umzug geklappt hat).
2. **Dem Netzwerk `edge` mit einem Alias beitreten** und für die Datenbank im Standardnetzwerk bleiben:

   ```yaml
   services:
     app:
       networks:
         default:
         edge:
           aliases:
             - draw-and-play        # der Name aus der Edge-Caddyfile

   networks:
     edge:
       external: true
       name: edge
   ```

3. In seiner `.env` werden `SITE_ADDRESS`, `HTTP_PORT` und `HTTPS_PORT` überflüssig; entfernen Sie sie danach.

Was sich in der Edge-Caddyfile ändert: Der Site-Block für draw-and-play steht bereits in `docker/edge/Caddyfile` und leitet an `draw-and-play:3000` weiter. Die eigene `docker/Caddyfile` von draw-and-play setzt Sicherheits-Header (eine strenge Content Security Policy, `X-Robots-Tag`, Einrahmungs- und Berechtigungsrichtlinien), die sein mitgelieferter Proxy gesendet hat; **übernehmen Sie sie in den Edge-Block**, sonst verliert die App diesen Schutz:

```caddyfile
{$DRAW_AND_PLAY_SITE} {
	encode zstd gzip

	header {
		X-Robots-Tag "noindex, nofollow"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
		Content-Security-Policy "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"
		X-Frame-Options "SAMEORIGIN"
		Cross-Origin-Opener-Policy "same-origin"
		Permissions-Policy "camera=(), microphone=(), geolocation=(), payment=(), usb=()"
		Strict-Transport-Security "max-age=31536000"
		-Server
	}

	reverse_proxy draw-and-play:3000
}
```

(Nehmen Sie die Werte aus der aktuellen `docker/Caddyfile` von draw-and-play, falls sie sich seitdem geändert hat. Caddy sendet `text/event-stream`-Antworten standardmäßig sofort aus, die Live-Aktualisierungen von draw-and-play brauchen also keine Zusatzeinstellung; kommen sie verspätet an, ergänzen Sie `flush_interval -1` wie bei crate-planner.)

**Reihenfolge** (kürzester Ausfall):

```bash
# 0. Einmalig: das gemeinsame Netzwerk (entfällt, wenn es existiert) und crate-planner, das keine Ports braucht
docker network create edge
cd /opt/crate-planner && docker compose up -d && curl -s http://127.0.0.1:3100/api/health

# 1. Den Edge-Stack vorbereiten, ohne ihn zu starten (legt sein Netzwerk und seine Volumes an)
cd /opt/edge        # Dateien aus docker/edge/, edge.env mit beiden Hostnamen, Caddyfile mit dem Block oben
docker compose --env-file edge.env up --no-start

# 2. draw-and-play sichern
cd /opt/draw-and-play && docker compose exec backup sh /usr/local/bin/backup.sh once

# 3. Optional: die Zertifikate mitnehmen, damit Caddy sie nicht neu holen muss
docker run --rm -v draw-and-play_caddy-data:/from:ro -v edge_caddy-data:/to alpine sh -c 'cp -a /from/. /to/'

# 4. Die docker-compose.yml von draw-and-play wie oben beschrieben ändern, dann in einem Zug umschalten:
(cd /opt/draw-and-play && docker compose up -d --remove-orphans) && (cd /opt/edge && docker compose --env-file edge.env up -d)

# 5. Prüfen
curl -sI https://turnier.example.org/api/health | head -1
curl -sI https://getraenke.example.org/api/health | head -1
cd /opt/edge && docker compose logs --tail 50 caddy
```

Schritt 4 ist der einzige Moment mit Ausfall: `up -d --remove-orphans` stoppt und löscht den alten `proxy` (gibt 80/443 frei) und startet `app` mit dem neuen Netzwerk neu; danach bindet der Edge-Caddy die Ports. Ohne Schritt 3 kommt die Zeit dazu, die Caddy für neue Zertifikate braucht (meist Sekunden); beachten Sie bei Wiederholungen die Ratenbegrenzung von Let's Encrypt. `docker volume ls` zeigt die genauen Volume-Namen, falls Ihr Compose-Projektname abweicht.

**Zurückrollen:** `cd /opt/edge && docker compose stop caddy`, die alte `docker-compose.yml` von draw-and-play wiederherstellen (`git checkout`) und dort `docker compose up -d`: Sein eigener Proxy kommt mit seinen alten Zertifikaten zurück.

**Danach:** Die nicht mehr genutzten Volumes `draw-and-play_caddy-data` und `draw-and-play_caddy-config` nach einer Woche löschen (`docker volume rm`) und die eigene Betriebsanleitung von draw-and-play anpassen, die noch den mitgelieferten Proxy beschreibt.

## 7. Claude verbinden

Voraussetzungen: Die App antwortet über öffentliches https auf Port 443 (Abschnitt 5), `PUBLIC_URL` ist genau diese Origin, und das Vereinskonto, das sich verbindet, hat eine Rolle (ein Betrachter kann sich verbinden, aber nur zum Lesen).

1. In Claude **Einstellungen → Connectors → Eigenen Connector hinzufügen** öffnen (englisch: *Settings → Connectors → Add custom connector*).
2. Die URL `https://getraenke.example.org/mcp` eintragen (Ihr Host, mit `/mcp`), einen Namen vergeben und hinzufügen.
3. Claude öffnet die Zustimmungsseite der App (`/connect/…`). Melden Sie sich bei Bedarf mit Ihrem Vereinskonto an, prüfen Sie App-Name und Berechtigungen (ansehen; Bestellungen, Rechnungen und Stammdaten ändern) und klicken Sie **Zugriff erlauben**. Ein Betrachter erhält nur die Leseberechtigung; Bearbeiter und Administratoren können Änderungen erlauben.
4. Zurück in Claude den Connector im Gespräch aktivieren und zum Beispiel fragen: „Welche Veranstaltungen haben wir, und was haben wir letztes Jahr bestellt?“

Den Zugriff beenden Sie in der Web-App von crate-planner unter **Konto → Verbundene Apps → Trennen**. Die App wird sofort abgemeldet und muss neu zugelassen werden. Wird ein Benutzer gelöscht, verschwinden auch seine Verbindungen. Rollenänderungen wirken sofort: Wer herabgestuft wird, verliert beim nächsten Aufruf die Schreibwerkzeuge. Schlägt eine Verbindung fehl, hilft die Fehlersuche weiter unten. Ob eigene Connectors verfügbar sind, hängt von Ihrem Claude-Tarif ab.

## 8. Backups und Wiederherstellung

Der Dienst `backup` schreibt alle `BACKUP_INTERVAL_MINUTES` einen `pg_dump` (Custom-Format) namens `crateplanner-<UTC-Zeitstempel>.dump` nach `BACKUP_DIR` (Vorgabe `./backups` neben der Compose-Datei) und löscht Dumps, die älter als `BACKUP_KEEP_DAYS` Tage sind. Ein Dump wird zuerst unter einem vorläufigen Namen geschrieben, damit eine halbfertige Datei nie wie ein Backup aussieht. Ein Dump jetzt gleich, zum Beispiel vor einem Update oder bevor die Bestellung zur Veranstaltung rausgeht:

```bash
docker compose exec backup sh /usr/local/bin/backup.sh once
```

Die Dateien schreibt der Backup-Container, sie gehören daher meist root; lesen Sie sie mit `sudo` oder passen Sie die Rechte an.

Einen Dump zurückspielen (ersetzt die ganze Datenbank):

```bash
docker compose stop app backup
docker compose exec -T db sh -c 'pg_restore --clean --if-exists --no-owner -U "$POSTGRES_USER" -d "$POSTGRES_DB"' < backups/crateplanner-<Zeitstempel>.dump
docker compose start app backup
```

Auf einem frischen Server: nur die Datenbank starten (`docker compose up -d db`), wie oben zurückspielen, dann den Rest starten.

- Die Dumps liegen auf demselben Server wie die Datenbank. **Kopieren Sie sie regelmäßig an einen anderen Ort**, zum Beispiel `rsync -av <Benutzer>@<Server>:/opt/crate-planner/backups/ ./cp-backups/`.
- Sie enthalten alles: Benutzer mit Passwort-Hashes, Hashes von Tokens, erzeugte PDFs, das Logo und alle Bestellungen. Schützen Sie sie wie die Datenbank.
- Probieren Sie eine Wiederherstellung einmal auf einem Ersatzrechner aus, bevor Sie sie brauchen.
- `docker compose down -v` löscht das Datenbank-Volume. Verwenden Sie `-v` nie am Produktivsystem.

## 9. Updates und Releases

Versionen folgen Semantic Versioning. Ein Release ist ein Git-Tag `vX.Y.Z`, aus dem der Release-Workflow (`.github/workflows/release.yml`) Folgendes macht:

- ein Docker-Image `ghcr.io/samu1921/crate-planner` für amd64 und arm64 mit den Tags `X.Y.Z` und `X.Y` (und `latest` bei stabilen Releases; Versionen mit Suffix wie `0.2.0-rc.1` bekommen nur ihren eigenen Tag), und
- ein GitHub-Release mit Notizen, die aus den Commit-Nachrichten erzeugt werden (das [CHANGELOG](../CHANGELOG.md) listet dasselbe).

Der Workflow läuft nur, wenn der Tag zur Version in `package.json` passt und die gesamte CI grün ist. Maintainer veröffentlichen mit `npm run release -- X.Y.Z` (öffnet einen Release-Pull-Request) und `npm run release:publish` (taggt den gemergten Commit); siehe README.

Den Server aktualisieren:

```bash
cd /opt/crate-planner
docker compose exec backup sh /usr/local/bin/backup.sh once     # zuerst sichern
git fetch --tags && git checkout vX.Y.Z                          # das neue Release: Compose-Datei und Image gehören zusammen
nano .env                                                        # APP_IMAGE=ghcr.io/samu1921/crate-planner:X.Y.Z
docker compose pull --ignore-buildable && docker compose up -d   # Migrationen laufen beim Start
curl -s http://127.0.0.1:3100/api/health
```

Ohne `APP_IMAGE` nehmen Sie `docker compose up -d --build` statt zu pullen. Ist das Image privat, melden Sie sich einmal mit `docker login ghcr.io` an (Token mit dem Scope `read:packages`). Legen Sie in `APP_IMAGE` immer die genaue Version fest; `latest` würde sich beim nächsten Pull unbemerkt aktualisieren.

- **Migrationen gehen nur vorwärts.** Um nach einem Update, das das Schema geändert hat, zu einer älteren Version zurückzukehren, spielen Sie das Backup von vor dem Update zurück und starten dann das ältere Image.
- Der `edge`-Proxy wird getrennt aktualisiert (`docker compose pull && docker compose up -d` in `/opt/edge`); nach einer Änderung seiner Caddyfile laden Sie sie neu.
- Automatische Sicherheitsupdates betreffen das Betriebssystem, nicht die Images von PostgreSQL, Gotenberg und Caddy. Frischen Sie sie etwa einmal im Monat auf: `docker compose pull --ignore-buildable && docker compose up -d && docker image prune -f`. `postgres:18-alpine` folgt nur Nebenversionen; eine neue PostgreSQL-Hauptversion bedeutet Dump und Wiederherstellung.

## 10. Health-Check und Logs

```bash
curl -s https://getraenke.example.org/api/health   # {"status":"ok","db":"ok","pdf":"ok"}
docker compose ps                                  # app: healthy
docker compose logs -f app                         # Anwendung
docker compose logs gotenberg                      # PDF-Renderer
docker compose logs backup                         # Backups
cd /opt/edge && docker compose logs -f caddy       # Zertifikate, HTTPS
```

`/api/health` antwortet nur mit `503`, wenn die Datenbank nicht erreichbar ist. Steht `pdf` auf `unavailable`, ist nur das PDF betroffen (die Schaltflächen und `render_order_pdf` von Claude antworten `502 pdfRendererUnavailable`); der Rest läuft weiter. Der Container-Health-Check fragt diesen Endpunkt ab (er bleibt aus dem Info-Log heraus).

Fehlersuche:

- **Die App startet nicht:** `docker compose logs app` lesen; Konfigurationsfehler werden alle auf einmal aufgelistet. Typisch: `ADMIN_PASSWORD` kürzer als 12 Zeichen oder ohne `ADMIN_USERNAME` gesetzt, `PUBLIC_URL` mit Pfad oder Query, `TRUST_PROXY` nicht `true`/`false`.
- **`network edge declared as external, but could not be found`:** `docker network create edge`.
- **Kein Zertifikat:** Zeigt der DNS-Record auf diesen Server, und sind die Ports 80 und 443 offen? Caddy versucht es von selbst erneut.
- **Das PDF schlägt fehl:** `docker compose logs gotenberg`; der Dienst braucht etwa 1 GB Arbeitsspeicher.
- **Claude kann sich nicht verbinden:** Ist `PUBLIC_URL` genau die öffentliche https-Origin? Antwortet `curl -si -X POST https://<Host>/mcp` mit `401` und einem `WWW-Authenticate`-Header? Ein `403` mit `reason: origin` heißt, die Anfrage kam von einer nicht erlaubten Origin (`MCP_ALLOWED_ORIGINS`). Zustimmungsfehler wie „This request has expired“ bedeuten, dass die 10 Minuten abgelaufen sind: die Verbindung in Claude neu starten.
- **Der Login klappt, aber die Sitzung geht beim Neuladen verloren:** Die Seite wird über `http` ausgeliefert, während `PUBLIC_URL` `https` sagt, oder umgekehrt; das `Secure`-Flag des Cookies folgt `PUBLIC_URL`.

## 11. Sicherheits-Checkliste

- [ ] Von außen sind nur SSH, 80/tcp, 443/tcp und 443/udp erreichbar; `DB_PORT` und `APP_PORT` bleiben an `127.0.0.1` gebunden; Gotenberg hat keinen `ports:`-Eintrag.
- [ ] Denken Sie daran, dass Docker ufw umgeht: Kein anderer Stack veröffentlicht `0.0.0.0`-Ports, die Sie nicht beabsichtigt haben.
- [ ] `POSTGRES_PASSWORD` ist lang und zufällig; die `.env` hat die Rechte `600` und liegt nicht in Git.
- [ ] `PUBLIC_URL` ist die öffentliche `https`-Origin; Caddy sendet HSTS.
- [ ] `ADMIN_PASSWORD` hatte mindestens 12 Zeichen und ist nach dem ersten Start aus der `.env` entfernt (`ADMIN_USERNAME` darf stehen bleiben); das eigene Passwort des Administrators ist unter **Konto** geändert.
- [ ] `TRUST_PROXY=true` gilt nur, weil die App ausschließlich über den Proxy erreichbar ist. Wäre der App-Port direkt offen, könnten Clients ihre Adresse fälschen und die Ratenbegrenzung umgehen.
- [ ] Jede Person hat ein eigenes Konto mit der niedrigsten Rolle, die genügt (Betrachter, Bearbeiter, Administrator); wer ausscheidet, wird gelöscht.
- [ ] **Konto → Verbundene Apps** wird hin und wieder geprüft; Verbindungen ausgeschiedener Personen verschwinden mit ihren Konten.
- [ ] `MCP_ALLOWED_ORIGINS` ist leer, außer ein browserbasierter Client braucht es.
- [ ] PDF-Links sind zufällige 32-Byte-Inhaber-Links (gespeichert wird nur ihr SHA-256): Wer einen hat, kann dieses PDF bis zum Ablauf herunterladen (`PDF_LINK_TTL_MINUTES`, Vorgabe 60). Halten Sie die Laufzeit kurz.
- [ ] Backups laufen, werden vom Server weg kopiert, enthalten sensible Daten und werden entsprechend geschützt; eine Wiederherstellung wurde getestet.
- [ ] Die Images (PostgreSQL, Gotenberg, Caddy, crate-planner) werden monatlich aufgefrischt; das Betriebssystem aktualisiert sich selbst.
- [ ] Container-Logs rotieren (`daemon.json` oben); SSH akzeptiert nur Schlüssel.
