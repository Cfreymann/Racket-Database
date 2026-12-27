# Subway Finder

A small web app for getting around New York by subway. It finds you with your phone's GPS, takes an address, place or station, and gives step-by-step directions on a diagram-style map.

No build step, no accounts, no API keys. Open it from any static web host over **https** (phones only share GPS with https pages).

## Put it online with GitHub Pages

1. Repository **Settings > Pages**
2. Source: **Deploy from a branch**. Pick the branch that has this folder, and `/ (root)`. Save.
3. After a minute, open `https://<your-username>.github.io/<repository>/subway/` on your phone and allow location. Use **Share > Add to Home Screen** to keep it as an app.

To try it on a computer: `python3 -m http.server` in this folder, then open `http://localhost:8000`.

## HQ

HQ is the hotel or home you keep returning to. Tap **Set my HQ** in the app. It is saved on that device only. Without GPS, trips start from HQ.

## Files

| File | What it does |
| --- | --- |
| `app.js` | Search, GPS, directions |
| `live.js` | Live arrivals and service notices from the MTA |
| `planner.js` | Finds routes in the timetable |
| `map.js` | Draws the map |
| `data.json` | MTA timetable, stations and map layout |
| `sw.js` | Keeps the app working without signal |
| `tools/build_data.py` | Rebuilds `data.json` |

## Good to know

- Routes are planned from the MTA's published timetable. When you open a route or tap a station, live arrivals and service notices come from the MTA's feeds. If live data shows no train making a ride, the app says so, but it does not re-plan around the change.
- The saved timetable has an end date (`valid` in `data.json`). Rebuild with `tools/build_data.py` when the MTA publishes a new one.
- What you type in the search boxes goes to NYC's address finder (geosearch.planninglabs.nyc). "Search hotels, shops and other places" uses OpenStreetMap. Your GPS position is not sent to either; opening walking directions goes to Google Maps.
- The map is an original drawing generated from MTA station data. It is not an official MTA map.
