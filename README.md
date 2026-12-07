# SpotFinder web map

A view-only map of the free kerbside parking spaces that SpotFinder phones have shared in the last few minutes. It runs in any browser, including Safari on iPhone, with nothing to install.

**Live:** https://okarargyris-oss.github.io/spotfinder-map/

## What it shows

- **Green bar:** a free space along the kerb. The green label above it gives its length. Brighter means newer.
- **Tap a label:** shows how long ago the space was found and gives a **Directions** link. On an iPhone or Mac the link opens Apple Maps; elsewhere it opens Google Maps.
- **Time window:** choose 10 min (the default, the same as the Android app's map), 30 min or 1 hour.
- **Buttons at the bottom right:**
  - The upper button zooms to all the spaces shown.
  - The lower button shows your position. The browser asks for permission first, and the page never sends your position anywhere.
- **Refresh:** every 30 seconds, and whenever the page comes back to the front.
- **iPhone:** in Safari, choose Share, then Add to Home Screen. The map then opens full screen from its own icon.

## How it works

The page reads the `spaces` table of the SpotFinder Supabase project, using the project's publishable key. That key is public by design, and the Android app carries the same one. The database's row-level security sets what the key can do:

- It can read spaces from the last hour, and nothing older.
- It can add a fresh space, which is how the app reports one. The database rejects reports that are stale or implausible.
- It can't change or delete anything.

The map tiles are © OpenStreetMap contributors, served by tile.openstreetmap.org. That server is meant for light use, which suits testing. Before a public launch, switch `L.tileLayer` in `app.js` to a commercial tile provider.

## Files

| File | Contents |
|---|---|
| `index.html` | The page, with a strict Content-Security-Policy: scripts only from this site, data only from Supabase, images only from here and OpenStreetMap |
| `app.js` | The map logic. Settings are at the top: `SUPABASE_URL`, `SUPABASE_KEY`, `REFRESH_MS`, `WINDOWS`, `HOME` |
| `style.css` | The layout, sized for phones first |
| `vendor/leaflet/` | Leaflet 1.9.4 (BSD-2-Clause licence, included) |
| `icons/`, `manifest.webmanifest` | The home-screen icon |

GitHub Pages publishes the `main` branch as it is; there is no build step.

## Privacy

Anyone with the link sees the spaces from the last hour. Because spaces are found along the reporting car's route, the map also shows roughly where that car has just driven. This is fine for testing. Before a wider launch, consider delaying or coarsening what the public map shows.
