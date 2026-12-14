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
- `--publish` copiază `routes.geojson` și `stops.geojson` în `frontend/public/data/`.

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
- `GET /stops/{stop_id}/arrivals` – liniile care opresc în stație și minutele până la următorul vehicul: `{ "stop_id", "arrivals": [ { "route_id", "short_name", "minutes", "live" } ] }`, întâi liniile live (crescător după minute), apoi cele cu `"minutes": null, "live": false` („fără date live”). Liniile stației vin din `segments`; stație necunoscută → 404.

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

Layout: bară sus (meniu după rol, autentificare), panou lateral stânga (filtre, liste, statistici), hartă pe restul ecranului, bandă de alerte sub bara de sus.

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
- popup stație: `PopupTemplate`, cu date din `/stops/{stop_id}/arrivals`;
- harta vitezelor: `GraphicsLayer` construit din `segments.geometry` + `segment_speeds`;
- ruta pe jos până la cea mai apropiată stație: `@arcgis/core/rest/route` + API-ul Geolocation al browserului;
- zona acoperită pe jos în 5/10 minute și zonele slab deservite: `@arcgis/core/rest/serviceArea`;
- mersul pe jos (rută și zonă) e în `core/walking.service.ts` (`WalkingService`), serviciu comun refolosit și de planificatorul A → B; travel mode-ul „Walking Time” se ia din `supportedTravelModes` (descrierea serviciului, cerută o singură dată), nu se scrie de mână; serviciile ArcGIS se apelează doar la o acțiune explicită a utilizatorului (consumă credite);
- panoul lateral al hărții (`pages/map/map-panel.ts`, starea în `map-tools.service.ts`) e încărcat cu `@defer` în `app.html`, ca modulele ArcGIS să nu intre în bundle-ul inițial (bugetul de 1 MB);
- ordinea layerelor, de jos în sus: zonă pe jos, trasee, stații, rută pe jos, vehicule live;
- limba SDK-ului ArcGIS e română (`intl.setLocale('ro')` în `map.ts`, înainte de crearea hărții);
- apeluri backend: `HttpClient`, care trimite token-ul în antetul `Authorization`; paginile se restricționează după rol.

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

Actualizată la 14 decembrie 2026 (Andu), 13 decembrie 2026 (Petrișor). Fiecare membru își actualizează partea lui.

### Petrișor (hartă și interfață)

Făcut:
- ETL GTFS → GeoJSON pentru liniile alese (+ `--publish`).
- Harta cu stații și trasee (`GeoJSONLayer` / `FeatureLayer`), renderere, zoom pe trasee, popup minim pe stații.
- `environment.ts` scos din git (example + `ensure-environment`).
- Fallback `AuthService` fără Firebase.
- `StreamLayer` pentru vehicule live, verificat cu un server de test; fix-ul de handshake și Web Mercator din backend (`ws.py`, `realtime.py`) propus spre review lui Andu.
- Panoul hărții: alegerea liniei (traseul și stațiile ei evidențiate), cea mai apropiată stație a liniei și ruta pe jos (ArcGIS Route, start din locația browserului sau ales pe hartă), zona de 5 / 10 minute pe jos (Service Area) din popup-ul stației. Verificat în Chrome headless cu serviciile ArcGIS reale. Branch `feature/route-service-area`.

Testul StreamLayer cu lanțul real e făcut (Andu, 14 decembrie 2026): vehiculele apar și se mișcă pe hartă.

Ce lipsește, în ordinea priorității (scris de Andu după terminarea backend-ului; Petrișor actualizează). Backend-ul e gata pentru toate punctele de mai jos. Formatele exacte sunt în „API REST” și „WebSocket”; toate apelurile protejate merg prin `HttpClient`, cu token-ul din interceptor.
0. **Pornire locală** pe Windows, după „Pornire locală”: `.env` cu adresa Supabase (parola de la Andu), cheia ta Firebase, ETL-ul. Baza e comună, deci ai deja istoricul, conturile de test și rolul de dispecer setat.
1. **Rolul real în `AuthService`:** după login (și la `onAuthStateChanged`), `GET /me` → `role`. 401 → vizitator. Acum rolul e fix `calator`, deci paginile pe roluri nu se pot testa. Deblochează tot restul.
2. **Popup-ul stației cu sosiri:** `GET /stops/{stop_id}/arrivals`. Pentru `live: true` afișezi `minutes` (0 = „sosește”); pentru `live: false` afișezi „fără date live”. Lista e deja sortată (live întâi, crescător). Stație necunoscută → 404.
3. **Harta vitezelor (pagina Dispecer, elementul distinctiv):**
   - `GET /stats/segment-speeds?hour=H` (H = 0–23, ora locală), slider pe oră;
   - fiecare segment are `geometry` = LineString GeoJSON în **WGS84** (`spatialReference` 4326 pe Polyline; SDK-ul îl reproiectează singur în `GraphicsLayer`) și `avg_speed_kmh`, colorat roșu → verde (de exemplu ≤ 8 roșu, 8–15 galben, ≥ 15 verde);
   - un segment fără date la ora aleasă lipsește din răspuns.
4. **Topul segmentelor problematice:** `GET /stats/top-segments?hour=&limit=10`. Cele mai lente segmente, cu cel puțin 3 mostre, cu `from_stop.name → to_stop.name`, linia și viteza. Fără `geometry`: segmentul se evidențiază pe hartă după `segment_id` din răspunsul de la `segment-speeds`. Opțional, ca grafic simplu: viteza medie pe linie și oră, din `GET /stats/route-speeds?days=7`.
5. **Pagina Favorite (călător):**
   - `GET/POST/DELETE /favorites`, cu `POST` `{ "route_id" }` sau `{ "stop_id" }`; mesajul din răspunsurile 400/404 e în română și se poate afișa direct;
   - punctualitatea liniilor favorite pe ore: `GET /routes/{route_id}/punctuality?days=7` (`avg_delay_s`, `on_time_pct`, `samples`);
   - alerta „vehiculul e la 2 stații de tine” se calculează în frontend. Pozițiile de pe `/ws/vehicles` au acum `direction_id` completat: adaugă câmpul `direction_id` în `fields` ale StreamLayer. Ordinea stațiilor pe sens e în `segments` (din `etl/output/segments.geojson`, `sequence`).
6. **Restul paginii Dispecer:**
   - statistici de punctualitate: `GET /stats/punctuality?days=7`, pe linie;
   - formular de alerte: `POST /alerts` `{ "message", "route_id"? }`;
   - comutator demo: `POST /demo` `{ "enabled": true|false }`, răspuns `{ "demo" }`. Starea nu se poate citi altfel, deci comutatorul trimite mereu valoarea explicit. La comutare, golește vehiculele vechi din StreamLayer (altfel stau până la purge, 5 min).
7. **Banda de alerte:** WebSocket simplu (nu StreamLayer) pe `${wsUrl}/alerts`; fiecare mesaj e `{ id, route_id, message, source, created_at }`. Vin doar alertele noi (vezi „De discutat”, mai jos).
8. **Zone slab deservite** (Service Area), partea ta.

Erori de la backend: corp JSON `{ error, status, message }`. 401 = fără login sau token expirat; 403 = rol insuficient; 503 = backend-ul nu are configurată cheia Firebase.

### Andu (date și backend)

Făcut:
- `routes`, `stops`, `segments` în PostgreSQL din ieșirea ETL-ului (`flask load-static`); verificat: 5 linii, 300 de stații, 300 de segmente, toate `stop_id` valide, suma segmentelor = 98–100% din shape pe fiecare sens, încărcare repetabilă.
- Broadcast-ul pe `/ws/vehicles` nu mai depinde de salvare; pozițiile repetate de feed (același vehicul, același timestamp) nu se mai salvează (UNIQUE în DB, verificat și după repornirea backend-ului); sumar în log la 5 min. Verificat: un mesaj cu `route_id` inexistent ajunge pe WebSocket, iar eroarea de cheie străină apare doar în log.
- Backend-ul pornește fără Firebase (warning, rutele protejate → 503) și fără broker (se reconectează). Verificat cu `curl`.
- `.env` încărcat cu python-dotenv; `.env.example` complet; CORS și erori JSON. Verificat: preflight `OPTIONS` din `localhost:4200` primește antetele CORS.
- Colectorul rulează cu date reale și completează `direction_id` din `etl/output/trips.csv`. Verificat: 58–63 de vehicule pe ciclu, toate cu sens; pozițiile ajung în `vehicle_positions` pe toate cele 5 linii, fără duplicate; reia singur după o cădere de rețea.
- Review la `/ws/vehicles` (handshake + Web Mercator), testat cu flask-sock real și date reale: ecoul handshake-ului e corect; 203 vehicule într-un minut, pe toate cele 5 linii, toate în București. Confirmat vizual în browser: vehiculele apar și se mișcă pe hartă.
- Sosiri: colectorul publică Trip Updates pe `stb/delays` (un mesaj per cursă), backend-ul ține în memorie ultimul mesaj per cursă (ignorat după 10 min fără actualizare), iar `GET /stops/{id}/arrivals` dă minutele până la următorul vehicul al fiecărei linii. Verificat pe stații reale (inclusiv stații cu două linii, 404 pentru stație necunoscută); predicțiile corespund unei viteze medii de ~11 km/h în linie dreaptă de la vehicul la stație.
- Mod demo: simulatorul mișcă vehiculele pe traseele reale cu viteze realiste; `POST /demo` (dispecer) comută sursa de pe `/ws/vehicles`. Verificat cu token real și client WebSocket: demo oprit → doar vehicule reale; demo pornit → doar cele 30 simulate (11–21 km/h); oprit din nou → reale; 403 pentru călător; nicio poziție demo în DB.
- Alerte: colectorul publică alertele TPBI ale liniilor urmărite pe `stb/alerts`; backend-ul le salvează în `alerts` (`source = tpbi`) și le trimite pe `/ws/alerts` doar prima dată; `POST /alerts` (dispecer) validat. Verificat pe feed-ul real: 8 alerte (tramvaiul 1, troleibuzul 69), trimise o singură dată în două cicluri și nesalvate din nou după repornire; alerta de dispecer ajunge pe `/ws/alerts`; 403 pentru călător, 400/404 pentru date greșite.
- Punctualitate: ETL-ul exportă orarul liniilor urmărite; backend-ul scrie în `arrival_delays` întârzierea fiecărei stații atinse; `GET /routes/{id}/punctuality` (călător) și `GET /stats/punctuality` (dispecer). Verificat: toate cele 1410 actualizări ale feed-ului se potrivesc cu orarul (aceeași stație), întârzieri plauzibile (mediană +4,7 min), trei rânduri recalculate manual din orar dau aceleași valori, fără dubluri; endpoint-urile testate cu token real (200/401/403/404/400).
- `GET /stats/route-speeds` (dispecer) și `flask route-speeds` (aceleași date, fără token). Verificat pe istoricul real: 8,6–15,4 km/h pe linie și oră, identic cu un calcul independent în Python.
- Viteze pe segmente: job periodic (`speeds.py`, 30 min, plus `flask compute-speeds`) care atribuie `vehicle_positions.segment_id` și rescrie `segment_speeds`; `GET /stats/segment-speeds` și `/stats/top-segments`. Verificat pe istoricul real: 83% din poziții primesc un segment, vitezele sunt de 4–26 km/h, iar o mostră urmărită manual din pozițiile brute (Calea Dorobanților → Roma, tramvaiul 1) dă același timp, 138 s. Topul e gol până când segmentele au cel puțin 3 mostre (câteva ore de colectare).
- Baza mutată pe Supabase (comună pentru amândoi), cu tot istoricul. Verificat: aceleași rânduri în toate tabelele (11 569 de poziții etc.) și constrângerea UNIQUE; backend-ul și colectorul scriu acolo (poziții, întârzieri, alerte); endpoint-urile răspund în 0,2–0,4 s; harta live primește pozițiile la fel ca înainte; contul de dispecer și-a păstrat rolul. Baza locală (container + volum) a fost ștearsă după ce Supabase avea tot (18 983 de poziții față de 11 569 local).
- Firebase configurat (proiect `isiproject-b65f5`, Email/Password). `GET /me`, `flask set-role`, validarea `POST /favorites` (400/404). Verificat cu token-uri Firebase reale (login prin REST, ca din Angular): 401 fără token sau cu token fals, utilizator nou = `calator`, 403 pentru călător pe `/stats/*`, 200 pentru dispecer, favorite adăugate, listate și șterse, iar favoritul altui utilizator → 404.

Decizii:
- Segmentele se generează în ETL, din același shape ca harta: aceleași `stop_id` și aceeași geometrie în DB și pe hartă.
- `segment_id` se atribuie în lot, nu la salvare: colectarea nu depinde de segmente, iar segmentele se pot regenera oricând.
- CORS scris de mână (`after_request`), fără `flask-cors`: o singură origine, câteva linii.
- Viteza pe linie se calculează la cerere din pozițiile brute (fără tabel nou): volumul e mic (5 linii) și e o statistică de rezervă până la harta pe segmente, care citește doar din `segment_speeds`.
- `direction_id` îl completează colectorul (din `trips.csv`), nu backend-ul: câmpul din contract ajunge completat la toți consumatorii (DB, `/ws/vehicles`, frontend).
- Punctualitatea folosește orarul static (decis de Andu, 14 decembrie 2026): feed-ul nu are `delay`, iar fără orar nu există întârziere de măsurat.
- Baza de date pe Supabase (decis de Andu și Petrișor, 14 decembrie 2026): amândoi pot colecta oricând în același istoric, fără laptop pornit permanent și fără spațiu ocupat local. E tot PostgreSQL, doar găzduit; RabbitMQ rămâne local.
- Portul backend-ului e configurabil (`PORT`, implicit 5000): pe macOS, 5000 e ocupat de AirPlay Receiver, deci local se folosește 5001 (și același port în `environment.ts`).

Ce lipsește: nimic din lista inițială. Rămân doar punctele de decis împreună de mai jos.

Legătura cu frontend-ul (contracte de respectat):
- **Identificatori comuni:** `route_id`, `stop_id` și numele stațiilor sunt identice în PostgreSQL și în layerele din ArcGIS Online (aceeași arhivă GTFS, aceleași `TRACKED_ROUTES`). Popup-ul stației, favoritele și sosirile se leagă după ele. În layer-ul de stații, câmpul `routes` conține `short_name`-urile liniilor, separate prin „, ”.
- **`/stops/{stop_id}/arrivals`**: implementat în formatul propus (vezi „API REST”), gata pentru popup-ul stației.
- **Mod demo în interfață:** nu există `GET` pentru starea curentă; comutatorul trimite `{ "enabled": … }` explicit și afișează `demo` din răspuns. La comutare, StreamLayer păstrează vehiculele vechi până la purge (5 min); interfața le poate șterge la comutare.
- **De discutat – alerte la deschiderea aplicației:** `/ws/alerts` trimite doar alertele noi, deci banda de alerte pornește goală (acum există 8 alerte TPBI active pentru liniile noastre). Dacă vrem să le vedem la încărcare, e nevoie de un endpoint nou (de exemplu `GET /alerts`, alertele din ultimele N zile): de decis împreună, apoi îl face Andu.
- **`GET /me`**: implementat și testat cu token real (vezi „API REST”); `AuthService` poate citi rolul de aici în loc de `calator` fix.
- **Conturi de test** (Firebase): `calator@stb-live.test` și `dispecer@stb-live.test` (rolul `dispecer` e deja setat în baza comună); parolele le trimite Andu pe privat.
- **Planificatorul A → B (`GET /plan`), dacă îl păstrăm:**
  - porțiunile pe jos au coordonatele de capăt și o estimare calculată în backend (Haversine, ~5 km/h); ruta exactă o desenează frontend-ul cu `WalkingService`, doar pentru varianta aleasă, ca să nu consume credite ArcGIS;
  - porțiunile cu vehiculul includ geometria (LineString GeoJSON), `short_name` și `route_type`; `segment_ids` singure nu ajung, pentru că geometria segmentelor e accesibilă doar dispecerului;
  - stațiile din răspuns sunt obiecte `{ stop_id, name, lat, lon }`;
  - `total_min` e marcat ca estimare.

### Extinderi planificate (după ce funcționează fluxul pe cele 5 linii)

- Mai multe linii sau alt set de linii: doar prin `TRACKED_ROUTES` + ETL.
- Selector de linii în interfață (afișare live a altor linii STB, cu istoric doar pentru liniile urmărite): se decide împreună, pentru că ar extinde regula de scop.
