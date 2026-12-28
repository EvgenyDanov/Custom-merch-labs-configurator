import * as THREE from 'three';

/**
 * CLO exports may disagree about which winding marks the face of a cloth
 * triangle, even when the smooth vertex normals describe its folds correctly.
 * Three flips a DoubleSide normal according to gl_FrontFacing; that can turn
 * the visible normal away from the actual rasterized surface. Align its sign
 * to the latter before tangent-frame/normal-map/effect evaluation. Keep the
 * interpolated normal (not flat shading), original winding, UVs and geometry.
 */
const anchor='#if defined( USE_NORMALMAP_TANGENTSPACE )';
const chunk=THREE.ShaderChunk.normal_fragment_begin;
const facingChunk=chunk.replace(anchor,`
// cmlClothFacingNormal: visible geometric face in view space, not a flat normal
// replacement. The cross product need not be normalized to compare signs.
#if defined( DOUBLE_SIDED ) && ! defined( FLAT_SHADED )
  vec3 cmlClothFacingNormal = cross(dFdx(vViewPosition), dFdy(vViewPosition));
  if (dot(normal, cmlClothFacingNormal) < 0.0) normal = -normal;
#endif
${anchor}`);

/** Install on a newly created apparel cloth material, before effect hooks.
 * Returns a restoration callback; remove downstream effect hooks first. */
export function installClothFacingNormals(mat:THREE.MeshPhysicalMaterial):()=>void {
  const compile=mat.onBeforeCompile,key=mat.customProgramCacheKey;
  // A changed upstream chunk must not yield an accidentally broken shader.
  if(facingChunk===chunk)return ()=>{};
  const baseKey=key.call(mat);
  mat.onBeforeCompile=(shader,renderer)=>{
    compile.call(mat,shader,renderer);
    shader.fragmentShader=shader.fragmentShader.replace('#include <normal_fragment_begin>',facingChunk);
  };
  mat.customProgramCacheKey=()=>baseKey+'|cml-cloth-facing-v1';
  mat.needsUpdate=true;
  return ()=>{
    mat.onBeforeCompile=compile;mat.customProgramCacheKey=key;
    mat.dispose();mat.needsUpdate=true;
  };
}
