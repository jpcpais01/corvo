// What each satellite can see. Public specifications (operator datasheets, ESA/eoPortal), rounded:
//   kind: 'opt' optical · 'sar' radar (sees through cloud, day and night) · 'wide' wide-swath optical/IR (weather, ocean colour)
//         · 'dnb' VIIRS day/night band (night lights: the blackout engine's source) · 'mil' military, sensor not public
//   max/min: off-nadir angle (°) within which the city can be imaged — the swath half-angle for push-broom sensors, the
//            field of regard for agile ones that point; min > 0 for radars that cannot look straight down.
//   res: best ground resolution · own: operator / country.
// Matched in order on the CelesTrak object name; anything unmatched is ignored (comms, navigation, science, debris).
import { $t } from '../../i18n/index.js';
export const SENSORS = [
  [/^SENTINEL-1/, { kind: 'sar', min: 18, max: 47, res: '5 m', own: 'ESA / UE (Copernicus)', agile: 0 }],
  [/^SENTINEL-2/, { kind: 'opt', max: 10.5, res: '10 m', own: 'ESA / UE (Copernicus)', agile: 0 }],
  [/^SENTINEL-3/, { kind: 'wide', max: 38, res: '300 m', own: 'ESA / EUMETSAT', agile: 0 }],
  [/^LANDSAT/, { kind: 'opt', max: 7.5, res: '15 m', own: $t('NASA / USGS (USA)'), agile: 0 }],
  [/^(WORLDVIEW|GEOEYE|LEGION)/, { kind: 'opt', max: 35, res: '0,3 m', own: $t('Maxar / Vantor (USA)'), agile: 1 }],
  [/^PLEIADES NEO/, { kind: 'opt', max: 40, res: '0,3 m', own: $t('Airbus (France)'), agile: 1 }],
  [/^PLEIADES/, { kind: 'opt', max: 47, res: '0,5 m', own: $t('Airbus / CNES (France)'), agile: 1 }],
  [/^SPOT [67]/, { kind: 'opt', max: 30, res: '1,5 m', own: $t('Airbus (France)'), agile: 1 }],
  [/^CO3D/, { kind: 'opt', max: 30, res: '0,5 m (3D)', own: $t('CNES / Airbus (France, dual-use)'), agile: 1 }],
  [/^SKYSAT/, { kind: 'opt', max: 30, res: '0,5 m', own: $t('Planet (USA)'), agile: 1 }],
  [/^PELICAN/, { kind: 'opt', max: 30, res: '0,4 m', own: $t('Planet (USA)'), agile: 1 }],
  [/^TANAGER/, { kind: 'opt', max: 30, res: '30 m (hiperespetral)', own: 'Planet / Carbon Mapper', agile: 1 }],
  [/^(FLOCK|DOVE|SUPERDOVE)/, { kind: 'opt', max: 2, res: '3 m', own: $t('Planet (USA)'), agile: 0 }],
  [/BLACKSKY|^GLOBAL-\d/, { kind: 'opt', max: 30, res: '0,8 m', own: $t('BlackSky (USA)'), agile: 1 }],
  [/^(NUSAT|SATELLOGIC)/, { kind: 'opt', max: 30, res: '0,7 m', own: 'Satellogic', agile: 1 }],
  [/^(ICEYE|CAPELLA|UMBRA)/, { kind: 'sar', min: 10, max: 45, res: '0,25–1 m', own: $t('commercial (ICEYE/Capella/Umbra)'), agile: 1 }],
  [/^(COSMO-SKYMED|CSG)/, { kind: 'sar', min: 18, max: 50, res: '0,8 m', own: $t('ASI / Defence (Italy, dual-use)'), agile: 1 }],
  [/^(TERRASAR|TANDEM|PAZ)/, { kind: 'sar', min: 18, max: 47, res: '0,25 m', own: $t('DLR / Hisdesat (Germany, Spain)'), agile: 1 }],
  [/^(RADARSAT|RCM)/, { kind: 'sar', min: 18, max: 50, res: '1 m', own: $t('CSA (Canada)'), agile: 1 }],
  [/^(ALOS|DAICHI)/, { kind: 'sar', min: 8, max: 50, res: '1 m', own: $t('JAXA (Japan)'), agile: 1 }],
  [/^(SAOCOM|NOVASAR|ARIRANG-5|KOMPSAT-5|GAOFEN-3|PRSC-S|RISAT)/, { kind: 'sar', min: 18, max: 45, res: '1–3 m', own: $t('national agency'), agile: 1 }],
  [/^(SAR-LUPE|SARAH)/, { kind: 'mil', sar: 1, min: 15, max: 45, res: '< 0,5 m', own: $t('Bundeswehr (Germany, military)'), agile: 1 }],
  [/^(CSO|HELIOS)/, { kind: 'mil', min: 0, max: 40, res: '< 0,3 m', own: $t('Armée (France, military)'), agile: 1 }],
  [/^(YAOGAN|KONDOR|BARS|PERSONA|LOTOS|RESURS)/, { kind: 'mil', min: 0, max: 35, res: 'n/d', own: $t('military (China/Russia)'), agile: 1 }],
  [/^(GOKTURK)/, { kind: 'mil', min: 0, max: 35, res: '0,5 m', own: $t('Armed Forces (Turkey)'), agile: 1 }],
  [/^(ARIRANG|KOMPSAT|CAS500|GAOFEN|SUPERVIEW|JILIN|ZIYUAN|CARTOSAT|DEIMOS-2|NEMO|PRSC-EO|VNREDSAT|KAZEOSAT|DUBAISAT|PERUSAT|FORMOSAT|THEOS|ASNARO|ALSAT|PARS|SAUDISAT|HUANJING|CBERS|RESOURCESAT|IRS|DEIMOS-1)/, { kind: 'opt', max: 30, res: '0,5–5 m', own: $t('national / commercial agency'), agile: 1 }],
  [/^(NOAA 2[01]|SUOMI NPP|JPSS)/, { kind: 'dnb', max: 56, res: '375–750 m', own: $t('NOAA (USA)'), agile: 0 }],
  [/^DMSP/, { kind: 'mil', wx: 1, max: 56, res: '0,6 km', own: $t('US Space Force (weather)'), agile: 0 }],
  [/^(METOP|FENGYUN 3|METEOR-M|AQUA|TERRA)\b/, { kind: 'wide', max: 55, res: '250 m–1 km', own: $t('weather'), agile: 0 }],
];
// in orbit but no longer imaging (public mission status) — and fragments that carry the parent's name
const DEAD = /^SENTINEL-1B\b| DEB\b|R\/B|\bOBJECT [A-Z]+$|\bAKM\b/;
export function sensorOf(name) { if (DEAD.test(name)) return null; for (const [re, s] of SENSORS) if (re.test(name)) return s; return null; }
export const KIND_PT = { opt: $t('optical'), sar: $t('SAR radar'), wide: $t('wide field'), dnb: $t('night lights'), mil: $t('military') };
