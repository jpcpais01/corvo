// CORVO · Strategic sites: the curated watchlist the globe's "Satellite watch" layer looks at from orbit.
// Shared by the server (api/_lib/sites.js reads each site's imagery) and the client (markers, list, card).
//   id      stable key (URLs, CDN cache)       kind  see KINDS        cc  ISO-2 country
//   lat/lon centre of the box we look at       r     half-size of that box, km (the chip is 2r × 2r)
//   why     one line: why this place moves markets or the balance of power (English; pt in src/i18n/pt.js)
//   reads   what we measure there beyond the picture and its change over the year:
//           ships  vessels on the water, counted on Sentinel-1 radar (all weather, day and night)
//           flare  gas flares and other hot industry, counted on Sentinel-2 short-wave infrared
//           water  open-water area (reservoir level proxy), from Sentinel-1 radar
// Coordinates are the facility's public location (OpenStreetMap / operator), to ~0.5 km; boxes leave a margin.
export const KINDS = {
  oil: 'Oil terminal / storage', refinery: 'Refinery', lng: 'LNG plant', port: 'Port / anchorage', naval: 'Naval base',
  air: 'Air base', nuclear: 'Nuclear site', fab: 'Chip fab', mine: 'Mine', dam: 'Dam / reservoir', space: 'Spaceport',
};
export const SITES = [
  // ── oil & gas ──
  { id: 'ras-tanura', name: 'Ras Tanura', kind: 'oil', cc: 'SA', lat: 26.655, lon: 50.155, r: 4, why: 'Saudi Aramco’s main crude export terminal and refinery: the world’s largest oil loading port.', reads: ['ships', 'flare'] },
  { id: 'abqaiq', name: 'Abqaiq', kind: 'refinery', cc: 'SA', lat: 25.935, lon: 49.68, r: 4, why: 'Processes most of Saudi crude before export; the 2019 drone strike briefly halved Saudi output.', reads: ['flare'] },
  { id: 'kharg', name: 'Kharg Island', kind: 'oil', cc: 'IR', lat: 29.24, lon: 50.315, r: 5, why: 'Terminal for about 90% of Iran’s crude exports.', reads: ['ships', 'flare'] },
  { id: 'fujairah', name: 'Fujairah', kind: 'oil', cc: 'AE', lat: 25.17, lon: 56.37, r: 6, why: 'Oil storage hub and bunkering anchorage outside Hormuz; the ADCOP pipeline bypasses the strait to here.', reads: ['ships'] },
  { id: 'cushing', name: 'Cushing', kind: 'oil', cc: 'US', lat: 35.95, lon: -96.75, r: 5, why: 'WTI crude futures delivery point: its tank farms set the US oil price.', reads: [] },
  { id: 'bryan-mound', name: 'Bryan Mound SPR', kind: 'oil', cc: 'US', lat: 28.93, lon: -95.38, r: 3, why: 'Largest site of the US Strategic Petroleum Reserve (salt caverns).', reads: [] },
  { id: 'rotterdam', name: 'Rotterdam Europoort', kind: 'oil', cc: 'NL', lat: 51.955, lon: 4.08, r: 6, why: 'Europe’s largest port and oil hub (refining, storage, ARA trading).', reads: ['ships'] },
  { id: 'primorsk', name: 'Primorsk', kind: 'oil', cc: 'RU', lat: 60.345, lon: 28.68, r: 5, why: 'Russia’s largest Baltic crude export port; shadow-fleet tankers load here.', reads: ['ships'] },
  { id: 'ust-luga', name: 'Ust-Luga', kind: 'oil', cc: 'RU', lat: 59.68, lon: 28.4, r: 5, why: 'Baltic oil-products, coal and gas-condensate port; target of Ukrainian drone strikes.', reads: ['ships', 'flare'] },
  { id: 'novorossiysk', name: 'Novorossiysk', kind: 'oil', cc: 'RU', lat: 44.69, lon: 37.81, r: 6, why: 'Black Sea crude port (Sheskharis) and Black Sea Fleet base.', reads: ['ships'] },
  { id: 'ceyhan', name: 'Ceyhan', kind: 'oil', cc: 'TR', lat: 36.88, lon: 35.92, r: 5, why: 'Mediterranean end of the BTC (Azeri) and Kirkuk–Ceyhan pipelines.', reads: ['ships'] },
  { id: 'jamnagar', name: 'Jamnagar', kind: 'refinery', cc: 'IN', lat: 22.35, lon: 69.86, r: 6, why: 'World’s largest refining complex; big buyer of discounted Russian crude.', reads: ['ships', 'flare'] },
  { id: 'ras-laffan', name: 'Ras Laffan', kind: 'lng', cc: 'QA', lat: 25.905, lon: 51.56, r: 6, why: 'Qatar’s LNG export complex, about a fifth of world LNG.', reads: ['ships', 'flare'] },
  { id: 'sabine-pass', name: 'Sabine Pass LNG', kind: 'lng', cc: 'US', lat: 29.745, lon: -93.87, r: 4, why: 'Largest US LNG export terminal, a key supplier to Europe since 2022.', reads: ['ships', 'flare'] },
  { id: 'sabetta', name: 'Yamal LNG (Sabetta)', kind: 'lng', cc: 'RU', lat: 71.27, lon: 72.07, r: 6, why: 'Arctic LNG plant shipping by ice-class tankers along the Northern Sea Route.', reads: ['ships', 'flare'] },
  // ── ports & chokepoint gates ──
  { id: 'yangshan', name: 'Yangshan (Shanghai)', kind: 'port', cc: 'CN', lat: 30.625, lon: 122.07, r: 6, why: 'Deep-water terminal of the world’s busiest container port.', reads: ['ships'] },
  { id: 'singapore', name: 'Singapore Strait anchorages', kind: 'port', cc: 'SG', lat: 1.245, lon: 103.9, r: 10, why: 'Largest bunkering hub and the waiting room of the Malacca route; idle tankers show here first.', reads: ['ships'] },
  { id: 'suez-south', name: 'Suez (south entrance)', kind: 'port', cc: 'EG', lat: 29.9, lon: 32.56, r: 8, why: 'Southern anchorage of the Suez Canal; queues reflect Red Sea diversions.', reads: ['ships'] },
  { id: 'hodeidah', name: 'Hodeidah', kind: 'port', cc: 'YE', lat: 14.83, lon: 42.93, r: 6, why: 'Houthi-held Red Sea port; aid, fuel and strike target.', reads: ['ships'] },
  { id: 'bandar-abbas', name: 'Bandar Abbas', kind: 'port', cc: 'IR', lat: 27.1, lon: 56.07, r: 6, why: 'Iran’s main container port and naval base on the Strait of Hormuz.', reads: ['ships'] },
  { id: 'panama-gatun', name: 'Panama Canal (Gatún)', kind: 'port', cc: 'PA', lat: 9.27, lon: -79.92, r: 6, why: 'Atlantic locks and anchorages; drought-limited transits back up here.', reads: ['ships'] },
  { id: 'odesa', name: 'Odesa', kind: 'port', cc: 'UA', lat: 46.49, lon: 30.75, r: 6, why: 'Ukraine’s grain export gateway under the Black Sea corridor.', reads: ['ships'] },
  // ── naval & air bases ──
  { id: 'sevastopol', name: 'Sevastopol', kind: 'naval', cc: 'UA', lat: 44.615, lon: 33.53, r: 5, why: 'Home of Russia’s Black Sea Fleet in occupied Crimea.', reads: ['ships'] },
  { id: 'severomorsk', name: 'Severomorsk', kind: 'naval', cc: 'RU', lat: 69.075, lon: 33.42, r: 5, why: 'Northern Fleet headquarters on the Kola Bay.', reads: ['ships'] },
  { id: 'baltiysk', name: 'Baltiysk', kind: 'naval', cc: 'RU', lat: 54.64, lon: 19.9, r: 4, why: 'Baltic Fleet main base in the Kaliningrad exclave.', reads: ['ships'] },
  { id: 'tartus', name: 'Tartus', kind: 'naval', cc: 'SY', lat: 34.9, lon: 35.87, r: 4, why: 'Russia’s only Mediterranean naval facility; its future is in question.', reads: ['ships'] },
  { id: 'yulin', name: 'Yulin (Sanya)', kind: 'naval', cc: 'CN', lat: 18.225, lon: 109.69, r: 5, why: 'PLA Navy submarine and carrier base on Hainan facing the South China Sea.', reads: ['ships'] },
  { id: 'fiery-cross', name: 'Fiery Cross Reef', kind: 'air', cc: 'CN', lat: 9.55, lon: 112.89, r: 4, why: 'Artificial island with a 3 km runway in the disputed Spratlys.', reads: ['ships'] },
  { id: 'mischief', name: 'Mischief Reef', kind: 'air', cc: 'CN', lat: 9.905, lon: 115.535, r: 5, why: 'Militarised artificial island inside the Philippines’ EEZ.', reads: ['ships'] },
  { id: 'djibouti', name: 'Djibouti bases', kind: 'naval', cc: 'DJ', lat: 11.57, lon: 43.1, r: 6, why: 'US, Chinese and other bases on the Bab el-Mandeb.', reads: ['ships'] },
  { id: 'diego-garcia', name: 'Diego Garcia', kind: 'air', cc: 'IO', lat: -7.31, lon: 72.41, r: 7, why: 'US–UK bomber and naval base in the Indian Ocean.', reads: ['ships'] },
  { id: 'engels', name: 'Engels', kind: 'air', cc: 'RU', lat: 51.48, lon: 46.2, r: 4, why: 'Russia’s strategic bomber base (Tu-160, Tu-95); repeatedly struck by drones.', reads: [] },
  { id: 'olenya', name: 'Olenya', kind: 'air', cc: 'RU', lat: 68.15, lon: 33.46, r: 4, why: 'Arctic long-range bomber base used for strikes on Ukraine.', reads: [] },
  // ── nuclear ──
  { id: 'natanz', name: 'Natanz', kind: 'nuclear', cc: 'IR', lat: 33.725, lon: 51.725, r: 4, why: 'Iran’s main uranium enrichment site.', reads: [] },
  { id: 'fordow', name: 'Fordow', kind: 'nuclear', cc: 'IR', lat: 34.885, lon: 50.995, r: 3, why: 'Enrichment plant built inside a mountain near Qom.', reads: [] },
  { id: 'yongbyon', name: 'Yongbyon', kind: 'nuclear', cc: 'KP', lat: 39.8, lon: 125.755, r: 4, why: 'North Korea’s reactor and plutonium/uranium centre.', reads: [] },
  { id: 'dimona', name: 'Dimona', kind: 'nuclear', cc: 'IL', lat: 31.0, lon: 35.145, r: 4, why: 'Israel’s Negev nuclear research centre.', reads: [] },
  { id: 'zaporizhzhia', name: 'Zaporizhzhia NPP', kind: 'nuclear', cc: 'UA', lat: 47.51, lon: 34.585, r: 4, why: 'Europe’s largest nuclear plant, on the front line under Russian control.', reads: ['water'] },
  // ── chips ──
  { id: 'tsmc-tainan', name: 'TSMC Fab 18 (Tainan)', kind: 'fab', cc: 'TW', lat: 23.11, lon: 120.275, r: 4, why: 'Where most of the world’s leading-edge (3–5 nm) chips are made.', reads: [] },
  { id: 'tsmc-arizona', name: 'TSMC Arizona', kind: 'fab', cc: 'US', lat: 33.75, lon: -112.15, r: 4, why: 'TSMC’s US fabs, the test of chip reshoring.', reads: [] },
  { id: 'samsung-pyeongtaek', name: 'Samsung Pyeongtaek', kind: 'fab', cc: 'KR', lat: 37.02, lon: 127.05, r: 4, why: 'The world’s largest semiconductor plant (memory and foundry).', reads: [] },
  { id: 'asml', name: 'ASML Veldhoven', kind: 'fab', cc: 'NL', lat: 51.405, lon: 5.415, r: 3, why: 'Sole maker of EUV lithography machines; export-control chokepoint.', reads: [] },
  // ── mines ──
  { id: 'escondida', name: 'Escondida', kind: 'mine', cc: 'CL', lat: -24.27, lon: -69.07, r: 7, why: 'World’s largest copper mine (~5% of supply).', reads: [] },
  { id: 'atacama-li', name: 'Salar de Atacama', kind: 'mine', cc: 'CL', lat: -23.6, lon: -68.35, r: 9, why: 'Lithium brine evaporation ponds (SQM, Albemarle): a quarter of world lithium.', reads: [] },
  { id: 'bayan-obo', name: 'Bayan Obo', kind: 'mine', cc: 'CN', lat: 41.78, lon: 109.97, r: 6, why: 'Source of most of the world’s rare earths.', reads: [] },
  { id: 'mountain-pass', name: 'Mountain Pass', kind: 'mine', cc: 'US', lat: 35.48, lon: -115.53, r: 4, why: 'The only operating US rare-earth mine.', reads: [] },
  { id: 'grasberg', name: 'Grasberg', kind: 'mine', cc: 'ID', lat: -4.055, lon: 137.115, r: 6, why: 'One of the largest gold and copper mines on Earth.', reads: [] },
  { id: 'kolwezi', name: 'Kolwezi', kind: 'mine', cc: 'CD', lat: -10.72, lon: 25.47, r: 9, why: 'Heart of the Congo copper–cobalt belt (most of world cobalt).', reads: [] },
  // ── dams ──
  { id: 'gerd', name: 'Grand Ethiopian Renaissance Dam', kind: 'dam', cc: 'ET', lat: 11.215, lon: 35.09, r: 9, why: 'Africa’s largest dam on the Blue Nile; a water dispute with Egypt and Sudan.', reads: ['water'] },
  { id: 'three-gorges', name: 'Three Gorges', kind: 'dam', cc: 'CN', lat: 30.825, lon: 111.0, r: 6, why: 'World’s largest power station, on the Yangtze.', reads: ['water'] },
  { id: 'kakhovka', name: 'Kakhovka reservoir', kind: 'dam', cc: 'UA', lat: 46.84, lon: 33.55, r: 10, why: 'Reservoir drained when the dam was destroyed in June 2023; cooling water for Zaporizhzhia NPP.', reads: ['water'] },
  { id: 'mosul', name: 'Mosul Dam', kind: 'dam', cc: 'IQ', lat: 36.65, lon: 42.82, r: 8, why: 'Iraq’s largest dam, on the Tigris; long feared to fail.', reads: ['water'] },
  { id: 'ataturk', name: 'Atatürk Dam', kind: 'dam', cc: 'TR', lat: 37.5, lon: 38.4, r: 9, why: 'Controls Euphrates flow into Syria and Iraq.', reads: ['water'] },
  // ── space ──
  { id: 'baikonur', name: 'Baikonur', kind: 'space', cc: 'KZ', lat: 45.92, lon: 63.34, r: 6, why: 'Russia’s main crewed launch site.', reads: [] },
  { id: 'wenchang', name: 'Wenchang', kind: 'space', cc: 'CN', lat: 19.615, lon: 110.95, r: 4, why: 'China’s heavy-lift and lunar-mission launch site.', reads: [] },
  { id: 'vostochny', name: 'Vostochny', kind: 'space', cc: 'RU', lat: 51.88, lon: 128.33, r: 5, why: 'Russia’s new Far East cosmodrome.', reads: [] },
];
// the box we look at, in degrees: [west, south, east, north]
export function siteBox(s) {
  const dLat = s.r / 111.32, dLon = s.r / (111.32 * Math.cos((s.lat * Math.PI) / 180));
  return [s.lon - dLon, s.lat - dLat, s.lon + dLon, s.lat + dLat].map((v) => +v.toFixed(5));
}
