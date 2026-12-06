# 📚 Lesefund

Live: https://lesefund.kowalski.dev (später zusätzlich lesefund.app)

Karte aller öffentlichen Bücherschränke in Deutschland mit Route über Google Maps.
Statische Seite auf Cloudflare Workers (Static Assets), Daten täglich per GitHub Action.

## Was die App kann
- Rund 4.100 Schränke aus den **Wikipedia-Listen** (60 Landes-, Kreis- und Stadtlisten) plus alle aus **OpenStreetMap**, Doppelte zusammengeführt (Abstand < 60 m).
- Popup mit Foto (aus Wikipedia/Commons), Adresse, Öffnungszeiten, Betreiber, Quelle.
- „🧭 Route mit Google Maps“ / „🚶 Zu Fuß hin“.
- „📍 In meiner Nähe“, Ortssuche (Nominatim), Hell/Dunkel, Bottom-Sheet am Handy.
- **✨ Neu**: Schränke, die in den letzten 30 Tagen dazugekommen sind, haben einen orangen Ring und einen eigenen Filter.

## Abgleich alle 3 Stunden (`.github/workflows/update-data.yml`)
Wikipedia wird bei jedem Lauf auf geänderte Listen geprüft (nur dann neu eingelesen), OpenStreetMap höchstens alle 6 Stunden, offene Daten (GovData: z. B. Münster, Rheinland-Pfalz) einmal am Tag. „Run workflow“ mit *force* ruft alles sofort ab.

### Bisheriger Ablauf
Jeden Tag um 04:17 Uhr (Winterzeit) läuft `scripts/update-data.mjs`:
1. Findet alle Unterlisten ab „Liste öffentlicher Bücherschränke in Deutschland“ (auch neue Kreislisten) und liest die Tabellen samt `{{Coordinate}}`.
2. Lädt alle `amenity=public_bookcase` aus OpenStreetMap (mehrere Overpass-Server, Wiederholungen).
3. Führt beides zusammen und vergleicht mit dem Vortag: Neue Schränke bekommen ein Datum, `public/data/changes.json` protokolliert, was dazukam.
4. Nur bei Änderungen: Commit + Deploy. Im Actions-Tab steht in der Zusammenfassung, was neu ist.

Sicherungen: Fällt eine Quelle aus oder liefert sie plötzlich über 20 % weniger Einträge (kaputte Seite, Vandalismus), bleibt der alte Stand dieser Quelle erhalten.
Die Rohdaten liegen lesbar in `data/wikipedia.json` und `data/osm.json` – die Git-Historie zeigt jede Änderung.

## Einrichten
1. Repo auf GitHub anlegen, Inhalt pushen.
2. Secrets setzen: `CLOUDFLARE_API_TOKEN` (Vorlage „Edit Cloudflare Workers“) und `CLOUDFLARE_ACCOUNT_ID`.
3. Domain: `lesefund.kowalski.dev` ist in `wrangler.jsonc` als Custom Domain eingetragen. Für `lesefund.app` später die zweite Zeile dort einkommentieren.
4. Actions → „📚 Daten aktualisieren“ → **Run workflow** für den ersten Lauf (legt den Ausgangsstand an; danach wird ab dem zweiten Tag „neu“ erkannt).

## 👀 Vorschau für PRs
Jeder PR bekommt automatisch einen Vorschau-Link (`pr-<nummer>-lesefund.<konto>.workers.dev`), der als Kommentar im PR erscheint. Die Live-Seite ändert sich erst beim Mergen.

## Lizenzen
- OpenStreetMap: © OpenStreetMap-Mitwirkende, ODbL.
- Wikipedia-Listen: CC BY-SA 4.0, Quelle wird je Schrank verlinkt. Fotos von Wikimedia Commons mit Link zur Dateiseite (dort Urheber und Lizenz).
- Die zusammengeführte `bookcases.json` enthält Daten beider Quellen – vor einer Weitergabe der Datei selbst die Share-alike-Bedingungen beachten.
