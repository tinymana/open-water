// The fleet. Real-world-plausible dimensions drive the physics, the 3D model and the business numbers.
export const BOATS = [
  { id: 'osprey28', name: 'Osprey 28', cls: 'Small cruiser', year: 1986, price: 18500, loa: 8.6, lwl: 7.2, beam: 2.85, draft: 1.45, disp: 3600, main: 18.5, jib: 21, mast: 11.4, gm: 1.02, hp: 14, tank: 60, cap: 4, berths: 4, comfort: .42, speed: 1, upkeep: 210, slip: 14, insure: 55, crew: 0, kind: 'classicfg', wheel: 0,
    text: 'Honest, forgiving and a little tired. She will take four guests to Catalina and back all summer if you look after her.' },
  { id: 'wren36', name: 'Wren 36', cls: 'Classic wooden sloop', year: 1962, price: 64000, loa: 11, lwl: 8.2, beam: 3.0, draft: 1.75, disp: 7400, main: 34, jib: 30, mast: 13.6, gm: .92, hp: 27, tank: 110, cap: 5, berths: 4, comfort: .62, speed: .97, upkeep: 540, slip: 19, insure: 120, crew: 0, kind: 'wood', wheel: 1,
    text: 'Varnish, bronze and long overhangs. Slow to turn, lovely to be aboard, and always asking for another coat.' },
  { id: 'solace40', name: 'Solace 40', cls: 'Modern cruising yacht', year: 2016, price: 168000, loa: 12.2, lwl: 11.2, beam: 4.05, draft: 2.05, disp: 8800, main: 42, jib: 40, mast: 17.2, gm: 1.2, hp: 45, tank: 200, cap: 8, berths: 6, comfort: .74, speed: 1, upkeep: 470, slip: 26, insure: 190, crew: 0, kind: 'modern', wheel: 1,
    text: 'A wide cockpit, teak underfoot and an easy motion. The boat most charter businesses are built on.' },
  { id: 'kestrel42', name: 'Kestrel 42', cls: 'Performance cruiser', year: 2019, price: 248000, loa: 12.8, lwl: 12.0, beam: 3.95, draft: 2.35, disp: 7600, main: 52, jib: 44, mast: 18.8, gm: 1.32, hp: 45, tank: 180, cap: 8, berths: 6, comfort: .7, speed: 1.06, upkeep: 640, slip: 28, insure: 260, crew: 0, kind: 'modern', wheel: 1,
    text: 'Deep keel, tall rig, quick hands needed. She turns light air into miles.' },
  { id: 'vanta36', name: 'Vanta 36', cls: 'Racing sailboat', year: 2021, price: 215000, loa: 11, lwl: 10.5, beam: 3.6, draft: 2.6, disp: 4100, main: 50, jib: 38, mast: 17.5, gm: 1.5, hp: 20, tank: 50, cap: 5, berths: 2, comfort: .28, speed: 1.12, upkeep: 980, slip: 24, insure: 340, crew: 1, kind: 'race', wheel: 1,
    text: 'Carbon, noise and spray. Thrill-seekers will love you. Nobody else will be comfortable.' },
  { id: 'halcyon42', name: 'Halcyon 42', cls: 'Catamaran', year: 2020, price: 435000, loa: 12.8, lwl: 12.4, beam: 7.2, draft: 1.25, disp: 11200, main: 68, jib: 42, mast: 18.2, gm: 7.5, hp: 90, tank: 400, cap: 12, berths: 8, comfort: .86, speed: 1.05, upkeep: 880, slip: 52, insure: 420, crew: 1, kind: 'cat', wheel: 1,
    text: 'Level sailing, a shady saloon and room for a dozen. Guests who fear seasickness ask for her by name.' },
  { id: 'meridian56', name: 'Meridian 56', cls: 'Luxury charter yacht', year: 2022, price: 890000, loa: 17.1, lwl: 16.0, beam: 5.0, draft: 2.5, disp: 21500, main: 88, jib: 76, mast: 23.6, gm: 1.4, hp: 110, tank: 600, cap: 10, berths: 8, comfort: .97, speed: 1, upkeep: 1900, slip: 74, insure: 900, crew: 2, kind: 'modern', wheel: 1,
    text: 'Twin wheels, a chef’s galley and a swim platform the width of the stern. Five-star clients expect five-star handling.' },
  { id: 'boreal50', name: 'Boreal 50', cls: 'Expedition vessel', year: 2018, price: 640000, loa: 15.2, lwl: 13.8, beam: 4.6, draft: 2.2, disp: 19500, main: 62, jib: 58, mast: 19.6, gm: 1.5, hp: 110, tank: 1100, cap: 8, berths: 8, comfort: .8, speed: .96, upkeep: 1150, slip: 58, insure: 610, crew: 1, kind: 'exped', wheel: 1,
    text: 'Bare aluminium, a hard dodger and tanks for an ocean. The one to be in when the forecast is wrong.' },
];
export const boatById = id => BOATS.find(b => b.id === id);
export const HULLS = [['Salt white', '#eef0ee'], ['Midnight', '#0f1d33'], ['Harbor blue', '#24517c'], ['Racing green', '#12382c'], ['Signal red', '#8e1f1e'], ['Sand', '#cdbf9f'], ['Graphite', '#2b2e31'], ['Seafoam', '#8fb9ac']];
export const SAILS = [['Natural cream', '#efe9da'], ['White', '#f5f6f5'], ['Tanbark', '#97432b'], ['Carbon grey', '#4a4c4e'], ['Sky', '#a9c8da']];
export const DECKS = [['Teak', '#a9794e'], ['Weathered teak', '#a39a8c'], ['Pale grey', '#c9ccca'], ['Dark walnut', '#5b3a25']];
export const INTERIORS = [['Original', 0, 0], ['Refreshed cushions and lighting', 2400, .05], ['Full refit in walnut and linen', 14000, .12]];
export const UPGRADES = [
  { id: 'plotter', name: 'Chartplotter and AIS', price: 2200, text: 'Shows live depth ahead and shipping on the chart.' },
  { id: 'radar', name: 'Radar', price: 3800, text: 'Sees coast and rain through fog and darkness.' },
  { id: 'pilot', name: 'Ocean autopilot', price: 3200, text: 'Holds a wind angle and tacks itself up a route in rough water.' },
  { id: 'rig', name: 'Performance rig and laminate sails', price: 9800, text: 'Six percent more drive from the same breeze.' },
  { id: 'furl', name: 'In-boom furling', price: 6400, text: 'Reefs in seconds instead of minutes.' },
  { id: 'solar', name: 'Solar and watermaker', price: 5200, text: 'Longer passages with fewer supplies.' },
  { id: 'snorkel', name: 'Snorkel and paddle gear', price: 900, text: 'Guests who want to swim will talk about it.' },
  { id: 'galley', name: 'Galley upgrade', price: 3600, text: 'Better meals, better reviews.' },
];
