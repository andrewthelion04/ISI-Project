# STB Live – context pentru Claude Code

STB Live este o aplicație web GIS care afișează pe o hartă ArcGIS vehiculele STB (autobuz, tramvai, troleibuz) aproape în timp real și **păstrează istoricul pozițiilor** pentru a analiza rețeaua: viteza reală pe segmente, punctualitatea pe intervale orare, zonele slab deservite. Este proiectul de echipă pentru cursul **Integrarea Sistemelor Informatice (ISI)**, UPB ACS.

Documentația oficială a proiectului este în Docmost. Codul trebuie să rămână coerent cu ea: dacă o cerință de implementare contrazice ceva din acest fișier, oprește-te și semnalează, nu improviza.

## Reguli de lucru (citește înainte de orice modificare)

- **Simplitate înainte de toate.** Echipă de 2 studenți, termen fix. Nu adăuga componente, servicii, biblioteci sau tabele care nu sunt descrise aici fără să întrebi. Fără microservicii, fără Kubernetes, fără cache-uri sau cozi suplimentare.
- **Stack-ul este fixat** (vezi „Tehnologii”). Orice tehnologie nouă cere acordul echipei, pentru că modifică documentația.
- **Scop: 3–5 linii STB** (minim un autobuz, un tramvai, un troleibuz). Nu extinde la toată rețeaua.
- **Date reale.** Aplicația folosește doar datele publicate de TPBI. Singura excepție este modul demo, iar datele demo nu ajung niciodată în baza de date.
- **Secrete doar în `.env`** (cheie ArcGIS, credențiale Firebase Admin, conexiune DB). Nu le pune niciodată în cod sau în commit-uri. Păstrează un `.env.example` actualizat.
- **Limba:** codul, numele de variabile și comentariile în engleză; textele afișate utilizatorului în română.
- Când o modificare afectează documentația (tabele, endpoint-uri, topicuri, roluri), spune explicit ce secțiune din documentație trebuie actualizată.

## Echipa și responsabilități

- **Andu Bădescu** – date și backend: colector, simulator, broker, baza de date, API Flask, WebSocket, calculul timpilor de sosire și al vitezelor.
- **Petrișor Leu** – hartă și interfață: conversia GTFS → GeoJSON, ArcGIS Online, aplicația Angular, StreamLayer, rutare, Service Area, autentificare, paginile pe roluri.

## Arhitectura

Nouă componente, datele circulă într-o singură direcție:

```
Feed GTFS-RT TPBI --(HTTP GET, Protobuf, ~30 s)--> Colector Python --(MQTT publish)--> Broker RabbitMQ (plugin MQTT, Docker)
Simulator (mod demo) --(MQTT publish, topic demo)-----------------------------------^
Broker --(MQTT subscribe)--> Backend Flask --> PostgreSQL (istoric)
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

## Tehnologii

- **Frontend:** Angular 21 (TypeScript, SPA), ArcGIS Maps SDK for JavaScript (`<arcgis-map>`, `@arcgis/core`), SDK Firebase pentru autentificare.
- **GIS:** ArcGIS Online (hosted feature layers pentru stații și trasee; servicii Route, Service Area, Geocoding; acces cu cheie API ArcGIS).
- **Colector și simulator:** Python, `requests`, `gtfs-realtime-bindings`, `paho-mqtt`.
- **Broker:** RabbitMQ în Docker, cu pluginul MQTT activat.
- **Backend:** Flask, `flask-sock` (WebSocket standard; **nu** Socket.IO, pe care StreamLayer nu îl înțelege), SQLAlchemy, `paho-mqtt`, `firebase-admin`.
- **Bază de date:** PostgreSQL.
- **ETL:** script Python (modulele standard `csv` și `json`) care extrage liniile alese din GTFS static și produce GeoJSON.

## Surse de date (TPBI)

- **GTFS static:** feed-ul TPBI (Mobility Database `mdb-2098`, Transitland `f-tpbi~ro`). Se importă doar liniile alese.
- **GTFS Realtime:**
  - Vehicle Positions: `https://gtfs.tpbi.ro/api/gtfs-rt/vehiclePositions`
  - Service Alerts: `https://gtfs.tpbi.ro/api/gtfs-rt/serviceAlerts`
  - Trip Updates: feed separat (Mobility Database `mdb-2103`); URL-ul exact este de verificat.
- **De verificat la primul contact cu feed-ul:** dacă cere cheie (status 401/403), frecvența reală de actualizare (compară `header.timestamp` între două cereri), dacă `trip_id`, `route_id` și `direction_id` sunt completate.
- Fișierele GTFS sunt mari: nu le încărca întregi în memorie fără motiv și nu le pune în repository.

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

Pentru poziții, QoS 0 este suficient: următoarea poziție vine oricum la următoarea interogare.

## Baza de date (PostgreSQL)

- `routes(route_id PK, short_name, route_type)` – liniile alese, din GTFS static.
- `stops(stop_id PK, name, lat, lon)` – stațiile liniilor alese.
- `segments(id PK, route_id FK, direction_id, sequence, from_stop_id FK→stops, to_stop_id FK→stops, length_m, geometry)` – porțiunea dintre două stații consecutive, pe fiecare sens, în ordinea parcurgerii. `geometry` este LineString GeoJSON (text), folosit pe harta vitezelor.
- `vehicle_positions(id PK, vehicle_id, trip_id, route_id FK, direction_id, segment_id FK nullable, lat, lon, recorded_at)` – istoricul pozițiilor reale. `segment_id` se atribuie la salvare, pe baza cursei și a sensului.
- `segment_speeds(segment_id FK, hour, avg_speed_kmh, samples)`, PK `(segment_id, hour)` – agregat recalculat periodic de backend din `vehicle_positions`. Harta vitezelor citește **doar** de aici, niciodată din pozițiile brute.
- `arrival_delays(id PK, trip_id, route_id FK, stop_id FK, service_date, delay_s, observed_at)`, UNIQUE `(trip_id, stop_id, service_date)` – se păstrează ultima estimare (upsert), ca aceeași întârziere să nu fie numărată de mai multe ori.
- `users(uid PK, email, role)` – `uid` vine de la Firebase; `role` ∈ {`calator`, `dispecer`}. Vizitatorul nu are cont.
- `favorites(id PK, uid FK, route_id FK nullable, stop_id FK nullable)` – CHECK: cel puțin unul dintre `route_id` și `stop_id` este completat.
- `alerts(id PK, route_id FK nullable, created_by FK→users nullable, message, source, created_at)` – `source` ∈ {`dispecer`, `tpbi`}.

## Reguli de calcul

- **Distanțe:** geodezic (formula Haversine) pe coordonate WGS84. Nu calcula niciodată distanțe sau viteze în coordonatele Web Mercator ale hărții (la latitudinea Bucureștiului, distanțele ar ieși cu ~40% mai mari).
- **Viteza pe segment:** lungimea segmentului împărțită la timpul dintre trecerea aceleiași curse (`trip_id`) prin stația de început și prin cea de final. Mediile pe oră se scriu în `segment_speeds`.
- **Timpii de sosire:** din ultimele Trip Updates, ținute în memorie de backend. Dacă pentru o linie nu există estimare live, răspunsul marchează linia „fără date live”. Nu există rezervă pe orarul static.
- **Timpuri:** GTFS-RT folosește timestamp-uri POSIX (UTC). Afișarea se face în ora locală `Europe/Bucharest`.

## API REST (Flask, prefix `/api/v1`, JSON)

Vizitator (fără autentificare):
- `GET /routes`
- `GET /stops/{stop_id}/arrivals` – liniile care opresc în stație și minutele până la următorul vehicul

Călător:
- `GET /favorites`, `POST /favorites`, `DELETE /favorites/{id}`
- `GET /routes/{route_id}/punctuality` – întârzierea medie pe intervale orare

Dispecer:
- `GET /stats/segment-speeds?hour=17`
- `GET /stats/top-segments`
- `GET /stats/punctuality`
- `POST /alerts` – salvează alerta (`source = dispecer`) și o trimite pe `/ws/alerts`
- `POST /demo` – comută sursa pozițiilor trimise pe hartă (reală ↔ simulată)

Autorizare:
- Rutele protejate cer `Authorization: Bearer <Firebase ID token>`.
- Backend-ul verifică token-ul cu `firebase-admin` (`auth.verify_id_token`) și citește rolul din tabela `users`.
- Fără token valid → 401. Rol insuficient → 403. Ierarhia rolurilor: dispecerul are toate drepturile călătorului.
- Autorizarea se face **întotdeauna pe server**; ascunderea în interfață nu este suficientă.

## WebSocket

- `/ws/vehicles` – doar poziții, în formatul de entitate cerut de StreamLayer (geometrie + atribute, `vehicle_id` ca track id). Verifică formatul exact al mesajelor pentru `webSocketUrl` în documentația StreamLayer a versiunii SDK folosite.
- `/ws/alerts` – alerte noi (de la dispecer sau TPBI).
- Canalele sunt separate pentru că StreamLayer nu poate interpreta alte tipuri de mesaje.

## Modul demo

- Simulatorul rulează permanent și publică pe `stb/demo/{route_id}` poziții generate pe traseele reale, în același format.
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
- stații și trasee: `FeatureLayer` din ArcGIS Online;
- vehicule live: `StreamLayer` conectat la `/ws/vehicles`; rezervă în caz că nu merge: `GraphicsLayer` actualizat din același canal;
- popup stație: `PopupTemplate`, cu date din `/stops/{stop_id}/arrivals`;
- harta vitezelor: `GraphicsLayer` construit din `segments.geometry` + `segment_speeds`;
- ruta pe jos până la cea mai apropiată stație: `@arcgis/core/rest/route` + API-ul Geolocation al browserului;
- zona acoperită pe jos în 5/10 minute și zonele slab deservite: `@arcgis/core/rest/serviceArea`;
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
