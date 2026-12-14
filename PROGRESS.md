# Progres

Ce s-a făcut concret, pe sesiuni de lucru. Arhitectura, contractele și pașii următori sunt în `CLAUDE.md`.

## 14 decembrie 2026 – Andu (backend, cu Claude Code)

Scop: lanțul de date complet, de la feed-ul TPBI până la statisticile dispecerului. Toate punctele din lista inițială sunt făcute și verificate pe date reale.

**Date statice.** ETL-ul scrie acum și `segments.geojson` (stație → stație pe shape-ul folosit de hartă), `trips.csv` (sensul fiecărei curse) și `stop_times.csv` (orarul, pentru punctualitate). Backend-ul le încarcă în DB cu `flask load-static`. Au rezultat 5 linii, 300 de stații și 300 de segmente, care acoperă 98–100% din fiecare traseu. Bucla de la capătul tramvaiului 1 nu e pe shape, așa că segmentele ei se sar, cu un warning.

**Backend mai robust.** Harta live nu se mai oprește când salvarea în DB dă eroare. Backend-ul pornește și fără Firebase (rutele protejate răspund 503) și fără broker (se reconectează singur). Am adăugat `.env` încărcat cu python-dotenv, CORS pentru Angular, erori JSON și portul configurabil: pe macOS, 5000 e ocupat de AirPlay, deci local folosim 5001.

**Colector cu date reale.** Completează `direction_id` din `trips.csv` și publică, pe lângă poziții, Trip Updates (`stb/delays`) și alertele TPBI (`stb/alerts`). Prinde 58–63 de vehicule pe ciclu, toate cu sens, și reia singur după căderi de rețea sau după sleep. Pozițiile repetate de feed nu se mai salvează: în tabel e acum o constrângere UNIQUE.

**Harta live.** Am verificat handshake-ul `/ws/vehicles` cu un client real (203 vehicule într-un minut) și am confirmat în browser că vehiculele se mișcă pe hartă.

**Sosiri.** `GET /stops/{id}/arrivals` dă minutele până la următorul vehicul al fiecărei linii, din Trip Updates ținute în memorie. Le-am verificat pe stații reale.

**Autentificare și roluri.** Am configurat Firebase, am făcut `GET /me` și `flask set-role` și am adăugat validarea favoritelor. Am testat cu token-uri reale, pe conturile de test `calator@` și `dispecer@`.

**Statistici.**
- Viteza pe linie, pe ore: 8,6–15,4 km/h, identică cu un calcul independent.
- Vitezele pe segmente: un job la 30 de minute le calculează. O mostră urmărită manual dă exact același timp, 138 s.
- Punctualitatea: comparăm sosirea prezisă cu orarul static. Trei rânduri recalculate manual dau aceleași valori.

**Alerte și mod demo.** Alertele TPBI se salvează și se trimit pe `/ws/alerts` o singură dată, iar dispecerul poate trimite și el alerte. Am rescris simulatorul: 30 de vehicule care merg realist pe traseele reale. `POST /demo` comută harta între vehiculele reale și cele simulate, iar pozițiile simulate nu ajung în DB.

**Baza de date pe Supabase.** Am mutat tot istoricul (rânduri identice în toate tabelele), iar backend-ul și colectorul scriu acum acolo. Baza locală din Docker am șters-o după ce Supabase avea tot. Acum oricare dintre noi poate colecta oricând în aceeași bază.

**Documentație.** `CLAUDE.md` e actualizat: pornirea pe macOS și Windows, formatele noi, regulile de calcul și pașii următori pentru Petrișor. Tot atunci am scos fișierele `__pycache__` și `.DS_Store` din git.

**Probleme întâlnite.**
- Mac-ul pe baterie a intrat în sleep și s-au pierdut ~45 de minute de colectare. Pentru colectare lungă: la priză, cu `caffeinate`.
- Feed-ul TPBI dă uneori 502 sau timeout. E trecător, iar colectorul reia singur.

Branch-uri: câte unul pe task, unul din altul. Ultimul, `feature/supabase`, le conține pe toate.
