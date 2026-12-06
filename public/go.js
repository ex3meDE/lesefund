// Teilen-Seiten: sofort in die App weiterleiten (ohne Eintrag im Verlauf)
location.replace(document.querySelector('meta[http-equiv=refresh]').content.split('url=')[1]);
