# Open Waters

A 3D open-world sailing simulator and charter business game that runs in the browser. By Tiny Mana Studios.

- `/` is the website
- `/play/` is the game

There is no build step. Turn on GitHub Pages for the `main` branch, root folder, and both work.

To run it locally:

    python3 -m http.server 8000

then open http://localhost:8000/play/

## What's in it

**Free sail.** Start in any of 30 harbors across Southern California, the Virgin Islands, Hawaii and the Italian Riviera, with any boat, season, hour and weather. The rest of the world's coastline is there at lower detail, so ocean crossings work, including Panama and Suez canal transits.

**Charter career.** Start with a used Osprey 28 and a loan. Eleven kinds of booking, a calendar, eight kinds of guest, eight satisfaction scores, reviews, reputation, fuel, provisions, repairs, slip fees, insurance, crew, loans, eight boats and upgrades.

**Three sailing levels.** Casual (the crew trims and reefs), Standard (one sheet control), Simulation (separate sheets, reefs, crash jibes).

## How the code is laid out

| File | Job |
| --- | --- |
| `play/src/physics.js` | Sailing dynamics: sails, keel, rudder, hull drag, heel, engine. No graphics. |
| `play/src/weather.js` | Weather as a function of time and place, forecast error, live weather feed |
| `play/src/waves.js` | Long waves, shared by the boat and the GPU |
| `play/src/world.js` | World tiles, elevation, streamed terrain chunks |
| `play/src/ocean.js` | GPU ocean: FFT chop, foam, wake, shallow water, reflections |
| `play/src/sky.js` | Atmosphere, volumetric clouds, sun, moon, stars, exposure |
| `play/src/gfx.js` | Material patches and HDR post-processing |
| `play/src/boats.js`, `boatmodel.js` | The fleet's numbers and their 3D models |
| `play/src/props.js` | Harbors, towns, trees, traffic, wildlife |
| `play/src/people.js`, `guests.js` | Passengers and crew |
| `play/src/nav.js` | Route finding, passage timing, autopilot, chart |
| `play/src/career.js` | The business. No graphics. |
| `play/src/ui.js`, `main.js`, `audio.js`, `engine.js` | Interface, game loop, sound, scene setup |
| `tools/` | Python scripts that bake the world tiles and the people |

## Adding a region

Add an entry to `tools/regions.py` (bounding box, summits, harbors, landmarks, climate), then run the bake:

    pip install numpy opencv-python pillow scipy scikit-image
    python3 tools/bake_world.py <data folder> play/world

The data folder needs the unpacked `basemap-data-hires` wheel (GSHHG coastlines), the Natural Earth 10m bathymetry GeoJSON files in `ne/`, and a world elevation bump map as `bump.jpg`. The header of `tools/bake_world.py` has the details. The game picks up the new region from `play/world/index.json`.

## Data and licenses

- Coastlines: GSHHG by Wessel and Smith (LGPL), via the basemap-data-hires package.
- Depth contours: Natural Earth (public domain).
- World relief: Tom Patterson, shadedrelief.com (public domain).
- Live weather: Open-Meteo (free for non-commercial use; a paid plan is needed if the game is sold).
- 3D engine: three.js (MIT), in `play/vendor`.

Mountains near the detailed harbors are modeled from real summit positions and heights, not survey data. Depths are approximate. Never use the game for real navigation.
