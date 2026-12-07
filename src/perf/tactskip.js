// The tactical view (src/sky.js corvoPlate) redraws every classed city pixel from its class, albedo, normal and height:
// gl_FragColor = mix(corvoPlate(...), litColour, cvKeep), and cvKeep stays 0 unless a map overlay (src/layers/overlay.js)
// or the line-of-sight layer (src/layers/sight.js) paints that pixel. So in tactical, with neither on, the whole physical
// lighting (sun, sky IBL, AO, film curve) was computed and then multiplied by zero: ~8 ms of the buildings' ~12 at 8 km by
// day on the Arc iGPU. Here the lit templates skip the light loop when that is the case. The test is on uniforms only
// (uniform control flow: derivatives inside stay defined), and mix(a, b, 0.) == a, so the pixels are the same.
// Sky (class 7), unclassed and unlit materials are untouched. ?tactskip=0: off.
import * as THREE from 'three';

export function tacticalSkip() {
  if (typeof location !== 'undefined' && /[?&]tactskip=0/.test(location.search)) return false;
  const L = THREE.ShaderLib, a = '#include <lights_fragment_begin>', b = '#include <aomap_fragment>';
  for (const k of ['standard', 'physical', 'lambert', 'phong']) {
    const f = L[k].fragmentShader, i = f.indexOf(a), j = f.indexOf(b);
    if (i < 0 || j < i) throw new Error('tactskip: three template changed (' + k + ')');
    L[k].fragmentShader = f.slice(0, i) + `#if defined( CV_CLASS ) && defined( TONE_MAPPING ) && defined( USE_FOG ) && CV_CLASS != 7
	if ( ! ( toneMappingExposure < 0. && uOvK <= 0. && uVsP.x <= 0. ) )
#endif
	{
	${f.slice(i, j + b.length)}
	}` + f.slice(j + b.length);
  }
  return true;
}
