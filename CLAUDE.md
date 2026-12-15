# STB Live – context pentru Claude Code

STB Live este o aplicație web GIS care afișează pe o hartă ArcGIS vehiculele STB (autobuz, tramvai, troleibuz) aproape în timp real și **păstrează istoricul pozițiilor** pentru a analiza rețeaua: viteza reală pe segmente, punctualitatea pe intervale orare, zonele slab deservite. Este proiectul de echipă pentru cursul **Integrarea Sistemelor Informatice (ISI)**, UPB ACS.

Documentația oficială a proiectului este în Docmost. Codul trebuie să rămână coerent cu ea: dacă o cerință de implementare contrazice ceva din acest fișier, oprește-te și semnalează, nu improviza.

## Reguli de lucru (citește înainte de orice modificare)

- **Simplitate înainte de toate.** Echipă de 2 studenți, termen fix. Nu adăuga componente, servicii, biblioteci sau tabele care nu sunt descrise aici fără să întrebi. Fără microservicii, fără Kubernetes, fără cache-uri sau cozi suplimentare.
- **Stack-ul este fixat** (vezi „Tehnologii”). Orice tehnologie nouă cere acordul echipei, pentru că modifică documentația.
- **Scop: 3–5 linii STB** (minim un autobuz, un tramvai, un troleibuz). Nu extinde la toată rețeaua. Liniile alese acum: `TRACKED_ROUTES=68,247,75,184,146` (68 = tramvai 1, 247 = troleibuz 97, 75 = troleibuz 69, 184 = autobuz 381, 146 = autobuz 104). Criterii: cel puțin un tip din fiecare, trec prin centru, au corespondențe între ele (tramvaiul 1, inelar, intersectează toate celelalte), au vehicule în feed-ul live. Liniile sunt statice deocamdată, pentru dezvoltare și testare. Sistemul e gândit să scaleze: lista se schimbă doar din `TRACKED_ROUTES`, după care se rulează din nou ETL-ul (`--publish`); colectorul, backend-ul și harta nu au liniile scrise în cod. Nu scrie `route_id`-uri direct în cod: citește-le mereu din `TRACKED_ROUTES` sau din datele generate.
- **Date reale.** Aplicația folosește doar datele publicate de TPBI. Singura excepție este modul demo, iar datele demo nu ajung niciodată în baza de date.
- **Secrete niciodată în cod sau în commit-uri.**
  - Backend (credențiale Firebase Admin, conexiune DB, broker): în `.env`, git-ignored. Păstrează un `.env.example` actualizat.
  - Frontend (cheia ArcGIS, config-ul web Firebase, URL-urile layerelor): în `frontend/src/environments/environment.ts`, git-ignored. În git e doar `environment.example.ts`; `frontend/scripts/ensure-environment.mjs` (hook prestart/prebuild) creează `environment.ts` din exemplu dacă lipsește.
- **Limba:** codul, numele de variabile și comentariile în engleză; textele afișate utilizatorului în română.
- Când o modificare afectează documentația (tabele, endpoint-uri, topicuri, roluri), spune explicit ce secțiune din documentație trebuie actualizată.
- **Fluxul git:** un branch per task, din `main` actualizat; commit-uri separate pe subiecte; pull request, review de la celălalt membru, merge în `main`. Claude Code nu dă push și nu adaugă rândul `Co-Authored-By` în commit-uri. Mesajele de commit sunt în engleză, scurte, doar cu litere mici, fără diacritice, cu prefix pe zonă când are sens (`map:`, `etl:`, `ws:`, `auth:`, `docs:`), fără corp de mesaj.
- **Mediul de dezvoltare al lui Petrișor e Windows:** Python se rulează cu `py`, comenzile se dau în PowerShell. Docker Desktop (WSL2) consumă mult RAM; dacă apar crash-uri din lipsă de memorie, limitează-l în `%USERPROFILE%\.wslconfig` (`[wsl2]` `memory=4GB`).

## Echipa și responsabilități

- **Andu Bădescu** – date și backend: colector, simulator, broker, baza de date, API Flask, WebSocket, calculul timpilor de sosire și al vitezelor.
- **Petrișor Leu** – hartă și interfață: conversia GTFS → GeoJSON, ArcGIS Online, aplicația Angular, StreamLayer, rutare, Service Area, autentificare, paginile pe roluri.

## Arhitectura

Nouă componente, datele circulă într-o singură direcție:

```
Feed GTFS-RT TPBI --(HTTP GET, Protobuf, ~30 s)--> Colector Python --(MQTT publish)--> Broker RabbitMQ (plugin MQTT, Docker)
Simulator (mod demo) --(MQTT publish, topic demo)-----------------------------------^
Broker --(MQTT subscribe)--> Backend Flask --> PostgreSQL pe Supabase (istoric, bază comună)
Backend Flask --(REST /api/v1 + WebSocket)--> Aplicația Angular (ArcGIS Maps SDK)
Aplicația Angular --> ArcGIS Online (feature layers stații/trasee, Route, Service Area, Geocoding)
Aplicația Angular --> Firebase Authentication (login)
Backend Flask --> Firebase Admin SDK (verificare token)
```

Principii de integrare (din curs):
- Feed-ul TPBI este **pull** (HTTP), harta are nevoie de **push**. Colectorul este componenta intermediară: citește prin pull și publică prin push pe broker.
- Colectorul și simulatorul publică **același format de mesaj**, deci restul aplicației nu știe de unde vin datele (port cu două adaptoare).
- Backend-ul traduce mesajele MQTT în formatul cerut de StreamLayer.

**Firebase este folosit doar pentru autentificare.** Toate datele aplicației (inclusiv utilizatori cu roluri, favorite, alerte) sunt în PostgreSQL.

**Baza de date e una singură, comună, pe Supabase.** Broker-ul, backend-ul și colectorul rulează pe laptopul fiecăruia, când poate; oricine le are pornite adaugă istoric în aceeași bază. Pot rula amândoi în același timp: pozițiile duble se ignoră (UNIQUE), întârzierile se actualizează pe același rând.

## Tehnologii

- **Frontend:** Angular 21 (TypeScript, SPA), ArcGIS Maps SDK for JavaScript (`<arcgis-map>`, `@arcgis/core`), SDK Firebase pentru autentificare.
- **GIS:** ArcGIS Online (hosted feature layers pentru stații și trasee; servicii Route, Service Area, Geocoding; acces cu cheie API ArcGIS).
- **Colector și simulator:** Python, `requests`, `gtfs-realtime-bindings`, `paho-mqtt`.
- **Broker:** RabbitMQ în Docker, cu pluginul MQTT activat.
- **Backend:** Flask, `flask-sock` (WebSocket standard; **nu** Socket.IO, pe care StreamLayer nu îl înțelege), SQLAlchemy, `paho-mqtt`, `firebase-admin`, `python-dotenv` (încarcă `.env` în backend și colector).
- **Bază de date:** PostgreSQL 17, găzduit pe **Supabase** (plan gratuit, regiunea Frankfurt, proiect `lsbbgxqxnljlkrqudjvx`, organizația lui Andu). Supabase e folosit **doar** ca PostgreSQL: fără Supabase Auth, Storage sau API (autentificarea rămâne Firebase). Conexiune prin Session pooler (`DATABASE_URL` în `.env`). Planul gratuit are 500 MB; o oră de colectare ocupă ~1,5 MB (~300 de ore în total).
- **ETL:** script Python (modulele standard `csv` și `json`) care extrage liniile alese din GTFS static și produce GeoJSON.

## Surse de date (TPBI)

- **GTFS static:** feed-ul TPBI (Mobility Database `mdb-2098`, Transitland `f-tpbi~ro`), arhiva oficială `https://gtfs.tpbi.ro/regional/BUCHAREST-REGION.zip` (~8,6 MB, 5 operatori; STB are `agency_id=1`, 146 de linii). Arhiva stă în afara repository-ului (ex. `%USERPROFILE%\gtfs-data\`). Se importă doar liniile alese.
- **GTFS Realtime:**
  - Vehicle Positions: `https://gtfs.tpbi.ro/api/gtfs-rt/vehiclePositions`
  - Service Alerts: `https://gtfs.tpbi.ro/api/gtfs-rt/serviceAlerts`
  - Trip Updates: `https://gtfs.tpbi.ro/api/gtfs-rt/tripUpdates`
- **Verificat în feed:**
  - Feed-ul realtime **nu cere cheie** (status 200, ~524 vehicule din toți operatorii).
  - `direction_id` **lipsește la toate vehiculele** din Vehicle Positions; sensul se deduce din `trips.txt` prin `trip_id`. `trip_id`, `route_id`, `vehicle.id` și `timestamp` sunt completate; `bearing` aproape mereu.
  - `route_id` diferă de numărul afișat al liniei (tramvaiul 1 are `route_id=68`).
  - `route_type` în datele TPBI: 0 = tramvai, 11 = troleibuz, 3 = autobuz (800 nu apare).
  - `trip_id` din feed se găsește în `trips.txt` (55/55 vehicule ale liniilor urmărite, 14 decembrie 2026). Un vehicul raportează o poziție nouă la ~55 s (mediană); între timp, feed-ul repetă poziția veche.
  - Trip Updates: `stop_time_update` are `stop_id`, `stop_sequence` și `arrival.time` (POSIX, absolut) la ~97% din stații; câmpul `delay` **lipsește complet**.
  - Stațiile de tramvai au `stop_id` diferit de cele de autobuz/troleibuz chiar în același loc (peroane separate): corespondențele se găsesc după distanță (~150 m), nu după `stop_id`.
- Fișierele GTFS sunt mari: nu le încărca întregi în memorie fără motiv și nu le pune în repository.

## ETL (GTFS → GeoJSON)

`etl/gtfs_to_geojson.py`:
- primește arhiva `.zip` sau folderul GTFS;
- citește `TRACKED_ROUTES` din mediu (copie intenționată a `tracked_routes()` din `collector/common.py`, ca ETL-ul să nu depindă de `paho-mqtt`; păstrați același format);
- alege shape-ul cel mai frecvent pe (linie, sens);
- scrie `etl/output/routes.geojson` și `stops.geojson` (properties simple, `routes` ca text);
- scrie `etl/output/segments.geojson` (stație → stație pe shape-ul ales, după cea mai frecventă secvență de stații a curselor de pe shape; `length_m` Haversine) și `trips.csv` (`trip_id, route_id, direction_id`, toate cursele liniilor urmărite) și `stop_times.csv` (orarul static al acelor curse, doar pentru punctualitate);
- segmentele cu o stație la peste 100 m de shape se sar, cu warning (tramvaiul 1, sensul 1: bucla de la capăt Romprim → Cimitirul Șerban Vodă nu e pe shape);
- `--publish` copiază `routes.geojson`, `stops.geojson` și `segments.geojson` în `frontend/public/data/` (segmentele dau frontend-ului ordinea stațiilor pe sens, pentru alerta de apropiere).

Backend-ul încarcă `routes`, `stops` și `segments` din aceste fișiere cu `flask load-static` (upsert pentru linii și stații; segmentele se înlocuiesc).

Fișierele generate sunt git-ignored.

## Pornire locală

Baza de date e pe Supabase și conține deja tot (linii, stații, segmente, istoric, conturi cu roluri). Pe laptop rulează doar RabbitMQ (Docker), backend-ul, colectorul și, pentru interfață, Angular.

Pregătire, o singură dată:
- `.env` în rădăcina proiectului, copiat din `.env.example`. `DATABASE_URL` e adresa Supabase din exemplu, cu parola primită de la Andu în locul `<PASSWORD>`. Parola RabbitMQ o alegi tu (e locală). `FIREBASE_CREDENTIALS` = calea către cheia ta Firebase (mai jos).
- Arhiva GTFS descărcată în afara proiectului: `https://gtfs.tpbi.ro/regional/BUCHAREST-REGION.zip` → `~/gtfs-data/` (macOS) sau `%USERPROFILE%\gtfs-data\` (Windows). ETL-ul se rulează local la fiecare membru: colectorul are nevoie de `trips.csv`, backend-ul de `stop_times.csv`, harta de GeoJSON.
- Cheia Firebase (service account): fiecare membru își generează cheia lui. Andu te adaugă în proiectul Firebase (`isiproject-b65f5`; Project settings → Users and permissions → Add member, rol Editor). Apoi: Project settings → Service accounts → Generate new private key. Fișierul îl ții în afara proiectului (ex. `~/secrets/stb-firebase.json` sau `C:\Users\<tu>\secrets\stb-firebase.json`). **Nu îl pune în repository** (`.gitignore` blochează `*firebase-adminsdk*.json`, dar nu te baza pe asta).
- Parola bazei Supabase și parolele conturilor de test le primești de la Andu, pe privat. Nu le pune în cod, în commit-uri sau în Docmost.

macOS (Andu):

```bash
docker compose up -d rabbitmq                          # doar broker-ul; baza e pe Supabase
set -a && source .env && set +a && python3 etl/gtfs_to_geojson.py ~/gtfs-data/BUCHAREST-REGION.zip --publish
cd backend && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
caffeinate -is .venv/bin/python run.py                 # backend (PORT=5001 în .env pe macOS)
cd ../collector && python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
caffeinate -is .venv/bin/python collector.py           # colectorul
caffeinate -is .venv/bin/python simulator.py           # simulatorul (doar pentru modul demo)
```

Windows (Petrișor), în PowerShell, din rădăcina proiectului; fiecare proces care rămâne pornit (backend, colector, simulator, Angular) în terminalul lui:

```powershell
docker compose up -d rabbitmq
$env:TRACKED_ROUTES = "68,247,75,184,146"              # ETL-ul nu citește .env
py etl\gtfs_to_geojson.py $env:USERPROFILE\gtfs-data\BUCHAREST-REGION.zip --publish
cd backend; py -m venv .venv; .venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python run.py                            # backend pe http://localhost:5000
cd ..\collector; py -m venv .venv; .venv\Scripts\pip install -r requirements.txt
.venv\Scripts\python collector.py                      # colectorul (alt terminal)
.venv\Scripts\python simulator.py                      # simulatorul (alt terminal, doar pentru demo)
```

Pe Windows portul 5000 e liber: lasă `PORT=5000` în `.env` și URL-urile implicite din `environment.ts`.

Verificare rapidă: http://localhost:5000/api/v1/routes (5001 pe macOS) întoarce cele 5 linii, iar backend-ul scrie în log `MQTT connected` și, la 5 min, `positions and delays stored`.

Comenzi pe baza comună (din `backend/`; pe Windows `.venv\Scripts\flask`) – afectează datele amândurora:
- `flask --app run set-role <email> dispecer` – rolul de dispecer, după primul login al contului (o singură dată, pentru amândoi).
- `flask --app run load-static` – **doar** după ce se schimbă `TRACKED_ROUTES` sau arhiva GTFS, de un singur membru, anunțat: înlocuiește segmentele și golește `segment_speeds` (se recalculează singure).
- `flask --app run init-db` – doar pentru o bază nouă (Supabase e deja creată).

Spațiul ocupat (planul gratuit are 500 MB) se vede în panoul Supabase (Database → Usage) sau cu `select pg_size_pretty(pg_database_size('postgres'));`. Proiectele gratuite se pun pe pauză după o perioadă fără activitate; se repornesc din panoul Supabase (Andu).

Istoricul se strânge cât rulează broker-ul, backend-ul și colectorul **la oricare dintre noi**: mesajele de poziție au QoS 0, deci colectorul și backend-ul trebuie pornite pe același laptop. `caffeinate -s` ține Mac-ul treaz doar la priză; pe baterie sau cu capacul închis intră în sleep, iar colectorul reia singur după trezire.

## Mesagerie MQTT

Topicuri:
- `stb/vehicles/{route_id}` – poziții reale
- `stb/demo/{route_id}` – poziții simulate (mod demo)
- `stb/delays` – întârzieri din Trip Updates
- `stb/alerts` – alerte din Service Alerts

Formatul mesajului de poziție (contract între colector, simulator și backend; nu îl schimba fără acordul ambilor membri):

```json
{
  "vehicle_id": "4512",
  "trip_id": "...",
  "route_id": "41",
  "direction_id": 0,
  "lat": 44.4268,
  "lon": 26.1025,
  "bearing": 90,
  "timestamp": "2026-12-08T17:30:00Z"
}
```

`direction_id` vine completat de colector din `trips.csv`; poate fi `null` doar pentru o cursă care nu e în GTFS static. Consumatorii trebuie să trateze `null`.

Formatul mesajului `stb/delays` (unul per cursă, la fiecare interogare; contract colector → backend):

```json
{
  "trip_id": "TRIP_LV_146_0_81",
  "route_id": "146",
  "direction_id": 0,
  "start_date": "20261214",
  "vehicle_id": "1411",
  "timestamp": "2026-12-14T13:34:49Z",
  "stops": [{ "stop_id": "6552", "stop_sequence": 19, "arrival_time": "2026-12-14T13:36:22Z", "delay_s": null }]
}
```

`arrival_time` e ora prezisă (UTC); `delay_s` e `null` cât timp feed-ul TPBI nu trimite `delay`.

Formatul mesajului `stb/alerts` (unul per alertă TPBI care privește o linie urmărită, la fiecare interogare): `{ "alert_id", "route_ids": [...], "header", "description" }` (textele în română). Backend-ul îl salvează și îl trimite pe `/ws/alerts` doar prima dată.

Pentru poziții, QoS 0 este suficient: următoarea poziție vine oricum la următoarea interogare.

## Baza de date (PostgreSQL)

- `routes(route_id PK, short_name, route_type)` – liniile alese, din GTFS static.
- `stops(stop_id PK, name, lat, lon)` – stațiile liniilor alese.
- `segments(id PK, route_id FK, direction_id, sequence, from_stop_id FK→stops, to_stop_id FK→stops, length_m, geometry)` – porțiunea dintre două stații consecutive, pe fiecare sens, în ordinea parcurgerii. `geometry` este LineString GeoJSON (text), folosit pe harta vitezelor. Se regenerează cu ETL + `flask load-static`; reîncărcarea golește `segment_speeds` și `vehicle_positions.segment_id` (derivate, se recalculează din istoric).
- `vehicle_positions(id PK, vehicle_id, trip_id, route_id FK, direction_id, segment_id FK nullable, lat, lon, recorded_at)`, UNIQUE `(vehicle_id, recorded_at)` – istoricul pozițiilor reale; o poziție repetată de feed se ignoră (`ON CONFLICT DO NOTHING`). Pozițiile se salvează fără `segment_id`; acesta se atribuie ulterior, în lot, din istoric, de job-ul care recalculează `segment_speeds`.
- `segment_speeds(segment_id FK, hour, avg_speed_kmh, samples)`, PK `(segment_id, hour)` – agregat recalculat periodic de backend din `vehicle_positions` (ultimele 7 zile, la 30 min și la pornire; manual cu `flask compute-speeds`). `hour` e ora locală a trecerii prin stația de început. Harta vitezelor citește **doar** de aici, niciodată din pozițiile brute.
- `arrival_delays(id PK, trip_id, route_id FK, stop_id FK, service_date, delay_s, observed_at)`, UNIQUE `(trip_id, stop_id, service_date)` – se păstrează ultima estimare (upsert), ca aceeași întârziere să nu fie numărată de mai multe ori. Se scriu doar stațiile atinse (sau la sub 1 min); `observed_at` = ora (prezisă) a sosirii în stație, `delay_s` = sosire prezisă − oră din orar.
- `users(uid PK, email, role)` – `uid` vine de la Firebase; `role` ∈ {`calator`, `dispecer`}. Vizitatorul nu are cont.
- `favorites(id PK, uid FK, route_id FK nullable, stop_id FK nullable)` – CHECK: cel puțin unul dintre `route_id` și `stop_id` este completat.
- `alerts(id PK, route_id FK nullable, created_by FK→users nullable, message, source, created_at)` – `source` ∈ {`dispecer`, `tpbi`}.

## Reguli de calcul

- **Distanțe:** geodezic (formula Haversine) pe coordonate WGS84. Nu calcula niciodată distanțe sau viteze în coordonatele Web Mercator ale hărții (la latitudinea Bucureștiului, distanțele ar ieși cu ~40% mai mari).
- **Viteza pe linie (pe ore):** perechi de poziții consecutive ale aceluiași vehicul pe aceeași cursă, cu 10–300 s între ele și sub 80 km/h; media pe oră = distanța totală / timpul total (viteza comercială, cu opririle incluse). Se calculează la cerere, din `vehicle_positions`, pe ultimele `days` zile.
- **Viteza pe segment:** lungimea segmentului împărțită la timpul dintre trecerea aceleiași curse (`trip_id`) prin stația de început și prin cea de final. Mediile pe oră se scriu în `segment_speeds`.
  - Fiecare poziție se proiectează pe lanțul de segmente al sensului ei (referențiere liniară, potrivire monotonă înainte, ignorată dacă e la peste 60 m de traseu). Trecerea printr-o stație se interpolează între două poziții consecutive aflate la cel mult 5 min una de alta.
  - Trecerea e momentul sosirii în stație, deci un segment include oprirea în stația lui de început. Suma segmentelor dă timpul cursei.
  - Media pe oră = lungimea totală / timpul total; vitezele peste 80 km/h se ignoră.
- **Timpii de sosire:** din ultimele Trip Updates, ținute în memorie de backend. Dacă pentru o linie nu există estimare live, răspunsul marchează linia „fără date live”. Nu există rezervă pe orarul static.
- **Punctualitate:** feed-ul TPBI nu trimite `delay`, deci întârzierea = sosirea prezisă − ora din orarul static (`etl/output/stop_times.csv`, potrivire după `trip_id` + `stop_sequence`; ziua de serviciu din `start_date`). Orarul static se folosește **doar** aici, pentru statistici. „La timp” = între −60 s și +180 s față de orar. Întârzierile peste o oră în valoare absolută se ignoră (potrivire greșită).
- **Timpuri:** GTFS-RT folosește timestamp-uri POSIX (UTC). Afișarea se face în ora locală `Europe/Bucharest`.

## API REST (Flask, prefix `/api/v1`, JSON)

Vizitator (fără autentificare):
- `GET /routes`
- `GET /stops/{stop_id}/arrivals` – liniile care opresc în stație și minutele până la următoarele vehicule: `{ "stop_id", "arrivals": [ { "route_id", "short_name", "minutes", "next_minutes", "live" } ] }`; `next_minutes` = până la 3 sosiri live ale liniei, crescător (`minutes` = primul element), folosit de „ajung la timp?” ca să arate vehiculul de după, dacă primul nu poate fi prins. Întâi liniile live (crescător după minute), apoi cele cu `"minutes": null, "next_minutes": [], "live": false` („fără date live”). Liniile stației vin din `segments`; stație necunoscută → 404.

Călător:
- `GET /me` → `{ "uid", "email", "role" }`; la primul apel utilizatorul e creat în `users` cu rolul `calator`. Rolul `dispecer` se dă cu `flask set-role <email> dispecer` (după primul login). Pentru vizitator (fără token) răspunde 401.
- `GET /favorites`, `POST /favorites` (`{ "route_id" }` și/sau `{ "stop_id" }`; 400 dacă lipsesc amândouă, 404 dacă nu există), `DELETE /favorites/{id}`
- `GET /routes/{route_id}/punctuality?days=7` – întârzierea medie pe intervale orare: `{ "route_id", "days", "on_time_window_s": [-60, 180], "hours": [ { "hour", "avg_delay_s", "on_time_pct", "samples" } ] }`; linie necunoscută → 404

Dispecer:
- `GET /stats/route-speeds?days=7` – viteza medie pe linie, pe ore locale: `{ "days", "routes": [ { "route_id", "short_name", "hours": [ { "hour", "avg_speed_kmh", "samples" } ] } ] }`; `days` între 1 și 90
- `GET /stats/segment-speeds?hour=17` – `{ "hour", "segments": [ { "segment_id", "route_id", "short_name", "route_type", "direction_id", "sequence", "from_stop": { "stop_id", "name" }, "to_stop": {…}, "length_m", "avg_speed_kmh", "samples", "geometry" } ] }`; `geometry` e LineString GeoJSON în WGS84; `hour` obligatoriu (0–23)
- `GET /stats/top-segments?hour=&limit=10` – cele mai lente segmente (toate orele sau o oră), cu cel puțin 3 mostre: `{ "hour", "min_samples", "segments": [ …, fără `geometry` ] }`
- `GET /stats/punctuality?days=7` – pe linie: `{ "days", "on_time_window_s", "routes": [ { "route_id", "short_name", "avg_delay_s", "on_time_pct", "samples" } ] }`
- `POST /alerts` – `{ "message", "route_id"? }`: salvează alerta (`source = dispecer`) și o trimite pe `/ws/alerts`; 400 fără mesaj, 404 pentru linie necunoscută
- `POST /demo` – comută sursa pozițiilor trimise pe hartă (reală ↔ simulată): `{ "enabled": true|false }` (fără corp = inversează); răspuns `{ "demo": bool }`

Autorizare:
- Rutele protejate cer `Authorization: Bearer <Firebase ID token>`.
- Backend-ul verifică token-ul cu `firebase-admin` (`auth.verify_id_token`) și citește rolul din tabela `users`.
- Fără token valid → 401. Rol insuficient → 403. Firebase neconfigurat pe server (`FIREBASE_CREDENTIALS` gol) → 503. Ierarhia rolurilor: dispecerul are toate drepturile călătorului.
- Erorile au corp JSON: `{ "error", "status", "message" }`.
- CORS: backend-ul permite originea din `CORS_ORIGIN` (implicit `http://localhost:4200`).
- Autorizarea se face **întotdeauna pe server**; ascunderea în interfață nu este suficientă.

## WebSocket

- `/ws/vehicles` – doar poziții, în formatul de entitate cerut de StreamLayer (geometrie + atribute, `vehicle_id` ca track id).
- `/ws/alerts` – alerte noi (de la dispecer sau TPBI), câte un mesaj per alertă și linie: `{ "id", "route_id", "message", "source", "created_at" }`. O alertă TPBI se trimite o singură dată (când apare prima oară), deci un client conectat mai târziu nu o primește.
- Canalele sunt separate pentru că StreamLayer nu poate interpreta alte tipuri de mesaje.

Protocolul `/ws/vehicles`, verificat în sursa `@arcgis/core` 5.2.13 (`layers/graphics/sources/connections/WebSocketConnection.js`); documentația oficială nu descrie formatul:
- **Handshake obligatoriu.** La conectare StreamLayer trimite `{"filter":null,"format":"json","spatialReference":{"wkid":102100}}`. **Primul** mesaj primit de la server trebuie să răspundă cu `"format":"json"` și același `wkid`, altfel conexiunea se închide definitiv („Protocol violation. Handshake failed”). Clientul se abonează la broadcast abia după handshake.
- **Fără reproiectare în SDK.** Geometria se trimite în Web Mercator (102100), convertită în backend **doar pentru afișare**. Calculele rămân în WGS84.
- **Mesajele:** `{"type":"featureResult","features":[{geometry, attributes}]}`; `vehicle_id` = `trackIdField`; fără `objectIdField` (SDK-ul generează id-urile).
- Rezerva cu `GraphicsLayer` nu e necesară.

## Modul demo

- Simulatorul rulează permanent și publică pe `stb/demo/{route_id}` poziții generate pe traseele reale, în același format: 3 vehicule pe sens (`vehicle_id` = `demo-{route_id}-{direction_id}-{k}`, `trip_id` = `null`), 15–22 km/h de-a lungul shape-ului din `etl/output/routes.geojson`, la 5 s.
- `POST /api/v1/demo` schimbă doar sursa trimisă pe `/ws/vehicles`. Colectarea datelor reale continuă.
- Pozițiile demo **nu se salvează niciodată** în baza de date.

## Frontend (Angular + ArcGIS)

Layout: bară sus (meniu după rol, autentificare), panou lateral stânga (filtre, liste, statistici), hartă pe restul ecranului, bandă de alerte sub bara de sus. Panoul lateral din `app.html` aparține paginii Hartă; Dispecer și Favorite își au panoul lor în pagină.

Pagini:
- **Hartă** (toți): linii, stații, vehicule live, filtre după linie și tip de vehicul.
- **Autentificare:** login și înregistrare cu Firebase (email și parolă).
- **Favorite** (călător): linii și stații favorite, punctualitatea liniilor favorite pe ore, alerta „vehiculul e la 2 stații de tine” (calculată în frontend din pozițiile live și stațiile favorite, cât timp aplicația e deschisă).
- **Dispecer:** harta vitezelor (segmente colorate roșu → verde, slider pe oră), topul segmentelor problematice, statistici de punctualitate, zone slab deservite, formular de alerte, comutator mod demo.

Implementare ArcGIS:
- stații și trasee: `FeatureLayer` din ArcGIS Online dacă URL-urile din `environment.ts` sunt completate, altfel `GeoJSONLayer` din `/data/*.geojson` (`frontend/public/data/`); același renderer în ambele cazuri (culoare după `route_type`);
- fără cheie ArcGIS, basemap-ul e OSM (cheia e obligatorie pentru Route și Service Area);
- fără config Firebase, `AuthService` nu inițializează Firebase: aplicația pornește și utilizatorul rămâne vizitator (`AuthNotConfiguredError` la login/register);
- vehicule live: `StreamLayer` conectat la `/ws/vehicles` (vezi „WebSocket”), `spatialReference` 102100, renderer pe `route_id` cu culorile traseelor, popup minim (linie, vehicul, vechimea poziției); `short_name` și `route_type` vin din layer-ul de trasee, nu din mesaj; `purgeOptions.ageReceived` = 5 min;
- popup stație: `PopupTemplate`, cu liniile stației și sosirile din `/stops/{stop_id}/arrivals` (citite la deschiderea popup-ului; „sosește” pentru 0 min, „fără date live” pentru liniile fără estimare);
- filtre (panoul hărții): tip de vehicul (căsuțe, ascund traseele cu `definitionExpression` pe `route_type`, stațiile fără nicio linie vizibilă și vehiculele, cu `FeatureFilter` pe layer view-ul StreamLayer, pe client); linia aleasă lasă pe hartă doar vehiculele ei;
- „ajung la timp?”: după ruta pe jos până la cea mai apropiată stație a liniei, panoul compară timpul de mers cu `next_minutes` ale liniei în acea stație și spune dacă prinzi primul vehicul sau pe cel de după („la limită” sub 1 min de rezervă); „Actualizează sosirea” cere doar backend-ul nostru, fără credite ArcGIS;
- harta vitezelor (`pages/dispatcher/`): `GraphicsLayer` construit din `/stats/segment-speeds?hour=H` (`geometry` WGS84, reproiectată de SDK), cu traseele în gri dedesubt; trei clase (`speed-classes.ts`): lent ≤ 8, mediu 8–15, rapid ≥ 15 km/h, culori de status (roșu / galben / verde), mai groase pentru clasele lente și cu contur închis (galbenul are contrast slab pe basemap), legendă cu etichete și număr de segmente; slider pe ora locală (implicit ora curentă), filtru pe linie și sens (sensurile se suprapun, cel mai lent e desenat deasupra); topul segmentelor lente (`/stats/top-segments`, ora aleasă sau toate orele) e legat de hartă prin `segment_id` (click → evidențiere, zoom, popup);
- setarea ArcGIS comună (cheia, limba `ro`, basemap-ul, sursa layerelor de trasee și stații) e în `core/arcgis-setup.ts`, importată doar din paginile încărcate lazy;
- ruta pe jos până la cea mai apropiată stație: `@arcgis/core/rest/route` + API-ul Geolocation al browserului;
- zona acoperită pe jos în 5/10 minute și zonele slab deservite: `@arcgis/core/rest/serviceArea`;
- zonele slab deservite (pagina Dispecer, `pages/dispatcher/underserved.ts`): coridorul de 1 km în jurul traseelor (buffer geodezic, WGS84) minus zona de la cel mult 10 min pe jos de o stație a liniilor alese (`WalkingService.coverage`, Service Area cu toate stațiile ca facilities, `mergeSimilarPolygonRanges`); afișate sub trasee: acoperit în albastru deschis, slab deservit hașurat cu roșu, plus suprafața în km² (arie geodezică). `ServiceArea_World` acceptă **cel mult 100 de facilities pe cerere** (verificat: peste → 400), deci stațiile merg în loturi de 100 (300 de stații = 3 cereri), unite în browser. Se calculează doar la buton și se păstrează cât e deschisă pagina (consumă credite);
- mersul pe jos (rută și zonă) e în `core/walking.service.ts` (`WalkingService`), serviciu comun refolosit și de planificatorul A → B; travel mode-ul „Walking Time” se ia din `supportedTravelModes` (descrierea serviciului, cerută o singură dată), nu se scrie de mână; serviciile ArcGIS se apelează doar la o acțiune explicită a utilizatorului (consumă credite);
- panoul lateral al hărții (`pages/map/map-panel.ts`, starea în `map-tools.service.ts`) e încărcat cu `@defer` în `app.html`, ca modulele ArcGIS să nu intre în bundle-ul inițial (bugetul de 1 MB);
- ordinea layerelor, de jos în sus: zonă pe jos, trasee, stații, rută pe jos, vehicule live;
- limba SDK-ului ArcGIS e română (`intl.setLocale('ro')` în `map.ts`, înainte de crearea hărții);
- apeluri backend: `HttpClient`, care trimite token-ul în antetul `Authorization`; paginile se restricționează după rol.
- pagina Favorite (`pages/favorites/`): stațiile favorite cu sosirile live (reîmprospătate la 30 s), căutare de stație (fără diacritice) și liniile favorite, plus punctualitatea pe ore a liniilor favorite (tabel; 1 / 7 / 30 de zile); o stație se poate adăuga și din popup-ul ei de pe hartă („Adaugă la favorite”, vizibil doar logat). Favoritele sunt în `core/favorites.service.ts` (fără duplicate: backend-ul nu le blochează);
- alerta „vehiculul e la 2 stații de tine” (`core/proximity.service.ts`, pornită din `App`, deci pe orice pagină): cât timp utilizatorul logat are stații favorite, un WebSocket propriu pe `/ws/vehicles` (același handshake ca StreamLayer) primește pozițiile; fiecare poziție e convertită din Web Mercator în WGS84, potrivită pe cel mai apropiat segment al sensului ei (`direction_id` din mesaj, ignorată la peste 100 m), iar dacă stația favorită e la 1–2 stații înainte apare o alertă în colțul ecranului (și notificare în browser, dacă e permisă); același vehicul nu se anunță din nou pentru aceeași stație 30 min. Datele statice (stații, trasee, ordinea stațiilor pe sens) vin din `/data/*.geojson` prin `core/static-data.service.ts`, fără ArcGIS.
- banda de alerte (`alerts-band.ts`, `core/alerts.service.ts`): WebSocket simplu pe `${wsUrl}/alerts`, pentru toți (și vizitatori), cu reconectare automată; cele mai noi 2 alerte, restul la „Încă …”, textul TPBI după primul rând la „Detalii”, închidere per alertă; pornește goală (vezi „De decis împreună”, `GET /alerts`);
- pagina Dispecer, în panoul ei, sub viteze: punctualitatea pe linii (`/stats/punctuality`, tabel, 1 / 7 / 30 de zile), formularul de alerte (`POST /alerts`, linie opțională) și comutatorul demo (`POST /demo` cu `enabled` explicit; starea nu se poate citi, deci la deschiderea paginii nu e selectat nimic). Harta cu StreamLayer e pe altă pagină, deci la comutare nu există un layer de golit: o hartă deschisă după comutare pornește goală, iar într-o hartă deja deschisă (alt tab, alt utilizator) vehiculele vechi dispar după `ageReceived` = 5 min.

## Ordinea de implementare și prioritățile

1. Harta cu stațiile și traseele (GTFS → GeoJSON → ArcGIS Online). Prioritate mare.
2. Colectorul pornește cât mai devreme și rulează continuu, ca să se adune istoric. Prioritate mare.
3. Vehicule live și timpi de sosire. Prioritate mare.
4. Autentificare și roluri. Prioritate mare.
5. Harta vitezelor și topul segmentelor. Prioritate mare (elementul distinctiv al proiectului).
6. Favorite, punctualitate, alerta de apropiere. Prioritate medie.
7. Zone slab deservite, alerte, mod demo. Prioritate mică: se fac ultimele și pot fi reduse dacă timpul nu ajunge.

## Baremul (ce trebuie să demonstreze codul)

1. Integrarea ArcGIS Maps SDK în Angular.
2. Set de date GIS în format standard (GeoJSON din GTFS, încărcat în ArcGIS Online).
3. Backend propriu + bază de date (Flask + PostgreSQL).
4. Funcționalități GIS avansate: StreamLayer și Service Area în interfață; timpii de sosire și vitezele pe segmente în logică.
5. Autentificare și roluri (vizitator, călător, dispecer).
6. Element distinctiv: istoricul și analiza rețelei (harta vitezelor).

## Starea implementării

Actualizată la 14 decembrie 2026 (Andu), 15 decembrie 2026 (Petrișor). Fiecare membru își actualizează partea lui. Aici stă doar starea curentă și ce urmează; ce s-a făcut în fiecare sesiune se scrie în `PROGRESS.md`.

### Petrișor (hartă și interfață)

Făcut:
- ETL GTFS → GeoJSON pentru liniile alese (+ `--publish`).
- Harta cu stații și trasee (`GeoJSONLayer` / `FeatureLayer`), renderere, zoom pe trasee, popup minim pe stații.
- `environment.ts` scos din git (example + `ensure-environment`).
- Fallback `AuthService` fără Firebase.
- `StreamLayer` pentru vehicule live, verificat cu un server de test; fix-ul de handshake și Web Mercator din backend (`ws.py`, `realtime.py`) propus spre review lui Andu.
- Panoul hărții: alegerea liniei (traseul și stațiile ei evidențiate), cea mai apropiată stație a liniei și ruta pe jos (ArcGIS Route, start din locația browserului sau ales pe hartă), zona de 5 / 10 minute pe jos (Service Area) din popup-ul stației. Verificat în Chrome headless cu serviciile ArcGIS reale. Branch `feature/route-service-area`.
- Rolul real din `GET /me` în `AuthService` (`authReady` cât timp Firebase și `/me` nu au răspuns; dacă `/me` eșuează, utilizatorul rămâne logat ca vizitator, cu un mesaj și „Reîncearcă”). `roleGuard` așteaptă `authReady`: neautentificat → `/login`, rol insuficient → hartă. Rolul apare lângă email. Branch `feature/real-role`.
- Popup-ul stației cu sosiri live, filtrele după tip de vehicul și linie (trasee, stații, vehicule live) și „ajung la timp?” în panoul hărții (cu vehiculul de după, din `next_minutes`). Branch `feature/arrivals-filters`.
- Pagina Dispecer, partea de viteze: harta vitezelor cu slider pe oră, filtru pe linie și sens, legenda claselor și topul segmentelor lente legat de hartă. Branch `feature/dispatcher-speeds`.
- Pagina Favorite (stații cu sosiri live, linii, punctualitate pe ore), „Adaugă la favorite” în popup-ul stației și alerta „la 2 stații” pe toată aplicația. Branch `feature/favorites`.
- Banda de alerte (`/ws/alerts`), iar pe pagina Dispecer punctualitatea pe linii, formularul de alerte și comutatorul demo. Branch `feature/alerts-demo`.
- Zonele slab deservite pe pagina Dispecer (Service Area în loturi de 100 de stații, coridor de 1 km, suprafața în km²). Branch `feature/underserved-zones`.

Testul StreamLayer cu lanțul real e făcut (Andu, 14 decembrie 2026): vehiculele apar și se mișcă pe hartă.

Mai departe (scris de Andu după terminarea backend-ului; Petrișor actualizează). Backend-ul e gata pentru tot ce urmează: formatele exacte sunt în „API REST” și „WebSocket”, iar apelurile protejate merg prin `HttpClient`, cu token-ul din interceptor.

Întâi pornirea pe Windows, după „Pornire locală”: `.env` cu adresa Supabase, cheia ta Firebase și ETL-ul. Parola bazei și pe cele ale conturilor de test le primești de la Andu. Baza e comună, deci ai deja istoricul și contul de dispecer.

Rolul real vine acum din `GET /me`, iar popup-ul stației, filtrele și „ajung la timp?” sunt făcute (vezi „Făcut”).

Partea cea mai importantă e pagina Dispecer, cu harta vitezelor (elementul distinctiv). Ea cere `/stats/segment-speeds?hour=H`, cu un slider pe oră. Fiecare segment are `geometry` în WGS84 (Polyline cu `spatialReference` 4326 într-un `GraphicsLayer`, reproiectat de SDK) și `avg_speed_kmh`, colorat roșu → verde (de exemplu ≤ 8, 8–15, ≥ 15 km/h). Lângă hartă stă topul segmentelor lente (`/stats/top-segments`), legat de hartă prin `segment_id`; opțional, un grafic cu viteza pe linie și oră din `/stats/route-speeds`. Restul paginii e simplu: punctualitatea pe linii (`/stats/punctuality`), formularul de alerte (`POST /alerts`) și comutatorul demo (`POST /demo`). Comutatorul trimite mereu `enabled` explicit, pentru că starea nu se poate citi, și golește vehiculele din StreamLayer la comutare.

Favoritele, punctualitatea, alerta „la 2 stații”, banda de alerte, formularul de alerte, comutatorul demo și zonele slab deservite sunt făcute (vezi „Făcut”). Branch-urile sunt înlănțuite (fiecare pornește din cel dinainte), în ordinea: `feature/real-role` → `feature/arrivals-filters` → `feature/dispatcher-speeds` → `feature/favorites` → `feature/alerts-demo` → `feature/underserved-zones`.

Erorile backend-ului au corp `{ error, status, message }`: 401 = fără login sau token expirat, 403 = rol insuficient, 503 = backend fără cheie Firebase. Mesajele 400/404 sunt în română și se pot afișa direct.

### Andu (date și backend)

Lanțul merge cap-coadă cu date reale: feed TPBI → colector → RabbitMQ → Flask → Supabase, plus `/ws/vehicles`, `/ws/alerts` și toate endpoint-urile din „API REST”. Nu mai lipsește nimic din lista inițială. Pornirea e în „Pornire locală”, regulile în „Reguli de calcul”; ce s-a făcut și cum a fost verificat, în `PROGRESS.md`.

Decizii:
- Segmentele vin din ETL, din același shape ca harta: aceleași `stop_id` și aceeași geometrie peste tot.
- `segment_id` se atribuie în lot, nu la salvare: colectarea nu depinde de segmente, care se pot regenera oricând.
- `direction_id` îl completează colectorul (din `trips.csv`), ca să ajungă la toți consumatorii.
- Viteza pe linie se calculează la cerere din pozițiile brute (volum mic); harta pe segmente citește doar din `segment_speeds`.
- Punctualitatea folosește orarul static, pentru că feed-ul nu trimite `delay` (Andu, 14 decembrie 2026).
- Baza pe Supabase (Andu și Petrișor, 14 decembrie 2026): istoric comun, fără laptop pornit permanent; RabbitMQ rămâne local.
- CORS scris de mână (o singură origine); portul e configurabil (`PORT`), pentru că pe macOS 5000 e ocupat de AirPlay.

### Comun (frontend ↔ backend)

`route_id`, `stop_id` și numele stațiilor sunt identice în PostgreSQL și în layerele ArcGIS Online (aceeași arhivă GTFS, aceleași `TRACKED_ROUTES`); în layer-ul de stații, `routes` conține `short_name`-urile separate prin „, ”. Conturile de test sunt `calator@stb-live.test` și `dispecer@stb-live.test`.

De decis împreună:
- **Alertele la deschiderea aplicației.** `/ws/alerts` trimite doar alertele noi, deci banda pornește goală (acum sunt 8 alerte TPBI active). Pentru a le vedea la încărcare e nevoie de un `GET /alerts` (de exemplu, ultimele N zile); îl face Andu dacă îl vrem.
- **Planificatorul A → B (`GET /plan`), dacă îl păstrăm.** Porțiunile pe jos ar avea doar capetele și o estimare Haversine (~5 km/h), iar ruta exactă o desenează frontend-ul cu `WalkingService`, doar pentru varianta aleasă. Porțiunile cu vehiculul ar include geometria, `short_name` și `route_type`, stațiile ca `{ stop_id, name, lat, lon }`, iar `total_min` ar fi marcat ca estimare.

### Extinderi planificate (după ce funcționează fluxul pe cele 5 linii)

- Mai multe linii sau alt set de linii: doar prin `TRACKED_ROUTES` + ETL.
- Selector de linii în interfață (afișare live a altor linii STB, cu istoric doar pentru liniile urmărite): se decide împreună, pentru că ar extinde regula de scop.
