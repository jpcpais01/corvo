// The tactical plate's classes (src/sky.js, corvoPlate): each city material says what it is, and in TÁTICA its pixels are
// drawn from that class instead of from the photograph. A define, so the class costs nothing at run time; materials without
// one fall back to the plain steel grade.
export const CV = { STRUCTURE: 1, GROUND: 2, WATER: 3, VEGETATION: 4, LIVE: 5, INFRA: 6, SKY: 7 };
export function cvClass(m, k) {
  for (const x of Array.isArray(m) ? m : [m]) x.defines = { ...(x.defines || {}), CV_CLASS: k };
  return m;
}
