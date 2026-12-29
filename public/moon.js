/**
 * Bönetider · Göteborg — the moon over Göteborg, computed.
 *
 * Pure functions, no DOM: the page (sky.js) and the tests import them. Low-precision lunar and
 * solar theory (Meeus, as in Agafonkin's suncalc, BSD-2-Clause), good to a fraction of a degree,
 * which is a few pixels at most on the widget. Scriptable.js carries its own copy of the same
 * maths, because the iPhone widget is one self-contained script.
 *
 * Conventions: azimuth in degrees from north, clockwise (0 N, 90 E, 180 S, 270 W), which is also
 * the widget chart's x axis (00 → 24 runs north → east → south → west → north, like the sun).
 * Altitude in degrees above the horizon, topocentric and refracted, i.e. where you see it.
 */

export const GOTEBORG = { lat: 57.7089, lng: 11.9746 };

const RAD = Math.PI / 180;
const DAY_MS = 86400000;
const J1970 = 2440588;
const J2000 = 2451545;
const OBLIQUITY = RAD * 23.4397;
const EARTH_RADIUS_KM = 6378.14;
const SUN_DISTANCE_KM = 149598000;

const toDays = (ms) => ms / DAY_MS - 0.5 + J1970 - J2000;

const rightAscension = (l, b) => Math.atan2(Math.sin(l) * Math.cos(OBLIQUITY) - Math.tan(b) * Math.sin(OBLIQUITY), Math.cos(l));
const declination = (l, b) => Math.asin(Math.sin(b) * Math.cos(OBLIQUITY) + Math.cos(b) * Math.sin(OBLIQUITY) * Math.sin(l));
const siderealTime = (d, lw) => RAD * (280.16 + 360.9856235 * d) - lw;

function sunCoords(d) {
  const M = RAD * (357.5291 + 0.98560028 * d);
  const C = RAD * (1.9148 * Math.sin(M) + 0.02 * Math.sin(2 * M) + 0.0003 * Math.sin(3 * M));
  const L = M + C + RAD * 102.9372 + Math.PI;
  return { ra: rightAscension(L, 0), dec: declination(L, 0) };
}

function moonCoords(d) {
  const L = RAD * (218.316 + 13.176396 * d); // mean ecliptic longitude
  const M = RAD * (134.963 + 13.064993 * d); // mean anomaly
  const F = RAD * (93.272 + 13.22935 * d); // mean distance from the ascending node
  const l = L + RAD * 6.289 * Math.sin(M);
  const b = RAD * 5.128 * Math.sin(F);
  return { ra: rightAscension(l, b), dec: declination(l, b), dist: 385001 - 20905 * Math.cos(M) };
}

/** Atmospheric refraction near the horizon (Sæmundsson), in radians, for a true altitude h. */
function refraction(h) {
  const hh = Math.max(h, 0);
  return 0.0002967 / Math.tan(hh + 0.00312536 / (hh + 0.08901179));
}

/**
 * Where the moon is, and how its bright limb is turned, for an observer at lat/lng.
 * Returns degrees: { altitude, azimuth, fraction, waxing, limbAngle }.
 * - fraction: the illuminated share of the disc, 0 (new) … 1 (full).
 * - limbAngle: the direction of the bright limb on the observer's sky, measured from straight up
 *   (the zenith side of the disc), positive towards the observer's right. A waxing crescent in the
 *   evening west points right and down, towards the set sun.
 */
export function moonState(ms, lat = GOTEBORG.lat, lng = GOTEBORG.lng) {
  const d = toDays(ms);
  const lw = RAD * -lng;
  const phi = RAD * lat;
  const m = moonCoords(d);
  const s = sunCoords(d);

  const H = siderealTime(d, lw) - m.ra;
  const geo = Math.asin(Math.sin(phi) * Math.sin(m.dec) + Math.cos(phi) * Math.cos(m.dec) * Math.cos(H));
  // Topocentric: the moon is close enough that parallax lowers it by up to about a degree.
  const topo = geo - Math.asin(EARTH_RADIUS_KM / m.dist) * Math.cos(geo);
  const altitude = topo + refraction(topo);
  const azSouth = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(m.dec) * Math.cos(phi));
  const parallactic = Math.atan2(Math.sin(H), Math.tan(phi) * Math.cos(m.dec) - Math.sin(m.dec) * Math.cos(H));

  // Illumination: the sun–moon elongation gives the phase angle.
  const elong = Math.acos(
    Math.max(-1, Math.min(1, Math.sin(s.dec) * Math.sin(m.dec) + Math.cos(s.dec) * Math.cos(m.dec) * Math.cos(s.ra - m.ra))),
  );
  const inc = Math.atan2(SUN_DISTANCE_KM * Math.sin(elong), m.dist - SUN_DISTANCE_KM * Math.cos(elong));
  // Position angle of the bright limb, from celestial north towards east.
  const chi = Math.atan2(
    Math.cos(s.dec) * Math.sin(s.ra - m.ra),
    Math.sin(s.dec) * Math.cos(m.dec) - Math.cos(s.dec) * Math.sin(m.dec) * Math.cos(s.ra - m.ra),
  );
  // From the zenith instead of celestial north; east is to the observer's left, so flip the sign
  // to make "positive" mean "to the right" on screen.
  const limbFromZenith = chi - parallactic;

  return {
    altitude: altitude / RAD,
    azimuth: (((azSouth / RAD + 180) % 360) + 360) % 360,
    fraction: (1 + Math.cos(inc)) / 2,
    waxing: chi < 0,
    limbAngle: -limbFromZenith / RAD,
  };
}

/** The moon's apparent radius is about a quarter of a degree: it is up while its top limb is. */
export const isMoonUp = (state) => state.altitude > -0.27;
