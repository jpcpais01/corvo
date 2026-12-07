// Fewer interpolants per triangle, same pixels.
//
// On the Intel iGPU the city's cost is dominated by its ~2.5 M building triangles, and most of that is not the façade maths:
// it is the per-vertex data every triangle has to set up and interpolate (measured Dec 7: the full vertex shader with a
// one-line fragment shader still cost 13 ms of the buildings' 31). three.js ships, per lit fragment, 3 shadow coordinates
// (vec4 each), the view position (vec3) and our haze vector (vec3) — 18 floats — all of them affine in the world position.
// Here the vertex shader hands over the world position alone (3 floats) and the fragment shader rebuilds the rest from it:
// an affine function of a perspective-correct interpolant equals the interpolant of the affine function, so the shadow
// lookups, lighting and haze are the same numbers up to float rounding (same-view diff: 18 of 786k pixels moved, max 17/255,
// all on shadow edges). The normal-bias offset uses the interpolated (not re-normalised) vNormal, which is exactly what the
// vertex path interpolated.
//
// Applies to MeshStandard/Physical, Lambert and Phong programs with directional shadows and smooth normals (every lit
// material in the city). ?derive=0 turns it off for A/B checks.
import * as THREE from 'three';

export function deriveVaryings() {
  if (typeof location !== 'undefined' && /[?&]derive=0/.test(location.search)) return false;
  const C = THREE.ShaderChunk, L = THREE.ShaderLib;
  const must = (src, a, b, what) => { if (!src.includes(a)) throw new Error('derive: three chunk changed (' + what + ')'); return src.replace(a, b); };

  // vertex: the world position, next to the shadow coordinates (unused outputs are dropped by the compiler)
  C.shadowmap_pars_vertex = must(C.shadowmap_pars_vertex, 'varying vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];',
    'varying vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];\n\t\tvarying vec3 vDsW;', 'shadowmap_pars_vertex');
  C.shadowmap_vertex = must(C.shadowmap_vertex, '#if NUM_DIR_LIGHT_SHADOWS > 0', '#if NUM_DIR_LIGHT_SHADOWS > 0\n\t\tvDsW = worldPosition.xyz;', 'shadowmap_vertex');

  // fragment: the derived values become plain globals where DS_DERIVE is on
  C.shadowmap_pars_fragment = must(C.shadowmap_pars_fragment, 'varying vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];', `#ifdef DS_DERIVE
		varying vec3 vDsW; uniform mat4 directionalShadowMatrix[ NUM_DIR_LIGHT_SHADOWS ]; vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];
		#else
		varying vec4 vDirectionalShadowCoord[ NUM_DIR_LIGHT_SHADOWS ];
		#endif`, 'shadowmap_pars_fragment');
  C.fog_pars_fragment = must(C.fog_pars_fragment, 'varying vec3 vFogRel;', '\n#ifdef DS_DERIVE\nvec3 vFogRel;\n#else\nvarying vec3 vFogRel;\n#endif\n', 'fog_pars_fragment (sky.js)');
  // rebuilt first thing in main(), before anything reads them
  C.clipping_planes_fragment = `#ifdef DS_DERIVE
{
	vec4 dsMv = viewMatrix * vec4( vDsW, 1. );
	vViewPosition = - dsMv.xyz;
	#ifdef USE_FOG
	vFogRel = vDsW - cameraPosition;
	#endif
	vec3 dsN = ( vec4( vNormal, 0. ) * viewMatrix ).xyz;   // = the interpolated shadowWorldNormal of the vertex path
	#pragma unroll_loop_start
	for ( int i = 0; i < NUM_DIR_LIGHT_SHADOWS; i ++ ) {
		vDirectionalShadowCoord[ i ] = directionalShadowMatrix[ i ] * vec4( vDsW + dsN * directionalLightShadows[ i ].shadowNormalBias, 1. );
	}
	#pragma unroll_loop_end
}
#endif
` + C.clipping_planes_fragment;
  // the lit templates opt in (smooth normals + directional shadows only)
  const VP = ['varying vec3 vViewPosition;', '#ifdef DS_DERIVE\nvec3 vViewPosition;\n#else\nvarying vec3 vViewPosition;\n#endif'];
  for (const k of ['lights_lambert_pars_fragment', 'lights_phong_pars_fragment']) C[k] = must(C[k], ...VP, k);
  for (const k of ['standard', 'physical', 'lambert', 'phong']) {
    const s = L[k];
    let f = s.fragmentShader;
    if (k === 'standard' || k === 'physical') f = must(f, ...VP, k);
    s.fragmentShader = '#if defined( USE_SHADOWMAP ) && NUM_DIR_LIGHT_SHADOWS > 0 && ! defined( FLAT_SHADED )\n#define DS_DERIVE\n#endif\n' + f;
  }
  return true;
}
