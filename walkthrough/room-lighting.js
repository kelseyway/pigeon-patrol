import { Vector4 } from 'three';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';

const surfaces = [
  {
    file: 'cafe-tables', material: 'Café / smoked oak with cathedral grain',
    extent: [-8.65, 17.95, 18.20, 3.08], gain: 1.09, blend: 0.85,
    position: 'vec2(vOfficeSurface.x, -vOfficeSurface.z)',
    location: 'surfaceHeight > 0.746 && surfaceHeight < 0.791', face: 'surfaceNormal.y > 0.9',
  },
  {
    file: 'cafe-splashback', material: 'Gloss red square zellige tile',
    extent: [-8.05, 0.94, 17.35, 0.84], gain: 1.30, blend: 0.72,
    position: 'vec2(vOfficeSurface.x, surfaceHeight)',
    location: 'abs(vOfficeSurface.z + 12.767) < 0.022', face: 'surfaceNormal.z < -0.90',
  },
  {
    file: 'lift-gallery-wall', material: 'Warm gray plaster',
    extent: [20.74, 0, 5.63, 3.32], gain: 1.0, blend: 0.87,
    position: 'vec2(-vOfficeSurface.z, vOfficeSurface.y)',
    location: 'abs(vOfficeSurface.x + 11.0675) < 0.018', face: 'surfaceNormal.x > 0.90',
  },
  {
    file: 'cafe-columns', material: 'Pale butter paint',
    extent: [0, 0.004, 1, 3.308], gain: 0.84, blend: 0.89,
    location: 'abs(vOfficeSurface.z + 21.29) < 0.291', face: 'abs(surfaceNormal.y) < 0.08',
    setup: /* glsl */`
      float x = vOfficeSurface.x;
      float index = x < -6.68 ? 0.0 : (x < -1.13 ? 1.0 : (x < 5.065 ? 2.0 : 3.0));
      float centerX = index < 1.0 ? -9.10 : (index < 2.0 ? -4.26 : (index < 3.0 ? 2.00 : 8.13));
      vec2 radial = vec2(x - centerX, -vOfficeSurface.z - 21.29);
      float azimuth = fract(atan(radial.y, radial.x) / 6.283185307);
    `,
    position: 'vec2(azimuth, surfaceHeight)',
    coverage: 'abs(length(radial) - 0.288) < 0.008',
    atlasUv: 'vec2((72.0 * index + 4.0 + 64.0 * radianceUv.x) / 288.0, radianceUv.y)',
  },
  {
    file: 'cafe-island', material: 'Graphite polymer',
    extent: [-7.55, 0.162, 17.11, 0.776], gain: 1.18, blend: 0.83,
    position: 'vec2(vOfficeSurface.x, surfaceHeight)',
    location: 'abs(vOfficeSurface.z + 16.591) < 0.008', face: 'surfaceNormal.z < -0.90',
    atlasUv: 'vec2(radianceUv.x, (4.0 + 40.0 * radianceUv.y) / 144.0)',
  },
  {
    file: 'cafe-island', material: 'Graphite tabletop linoleum',
    extent: [-7.55, 15.635, 17.11, 1.13], gain: 1.06, blend: 0.87,
    position: 'vec2(vOfficeSurface.x, -vOfficeSurface.z)',
    location: 'abs(surfaceHeight - 1.074) < 0.014', face: 'surfaceNormal.y > 0.90',
    atlasUv: 'vec2(radianceUv.x, (52.0 + 40.0 * radianceUv.y) / 144.0)',
  },
  {
    file: 'cafe-island', material: 'Deep smoked cabinetry oak',
    extent: [-7.55, 0.142, 17.11, 0.752], gain: 1.07, blend: 0.82,
    position: 'vec2(vOfficeSurface.x, surfaceHeight)',
    location: 'abs(vOfficeSurface.z + 15.6945) < 0.008', face: 'surfaceNormal.z > 0.90',
    atlasUv: 'vec2(radianceUv.x, (100.0 + 40.0 * radianceUv.y) / 144.0)',
  },
  ...[
    ['Office worktop / natural oak', 1.07],
    ['Team / fine-grain warm white laminate', 0.86],
  ].map(([material, gain]) => ({
    file: 'team-worktops', material,
    extent: [-15.1, 34.9, 6.76, 4.57], gain, blend: 0.86,
    position: 'vec2(vOfficeSurface.x, -vOfficeSurface.z)',
    location: 'vOfficeSurface.y > 0.769 && vOfficeSurface.y < 0.779', face: 'surfaceNormal.y > 0.997',
  })),
];

export async function loadRoomLighting() {
  const loader = new EXRLoader();
  const files = new Set(surfaces.map((surface) => surface.file));
  const textures = new Map([...files].map((file) => [file, loader.loadAsync(`./bakes/${file}.exr`).catch(() => null)]));
  return Promise.all(surfaces.map(async (surface) => ({
    ...surface,
    texture: await textures.get(surface.file),
  })));
}

export function applyRoomLighting(materials, maps, elevation) {
  for (const material of materials) {
    const surface = maps.find((map) => map.material === material.name);
    if (!material.isMeshStandardMaterial || !surface?.texture) {
      continue;
    }
    const [x, y, width, height] = surface.extent;
    const compile = material.onBeforeCompile;
    const cacheKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${cacheKey}:${surface.file}:${surface.material}-radiance`;
    material.onBeforeCompile = function (shader, renderer) {
      compile.call(this, shader, renderer);
      Object.assign(shader.uniforms, {
        roomSurfaceRadiance: { value: surface.texture },
        roomRadianceBounds: { value: new Vector4(x, y, 1 / width, 1 / height) },
        roomRadianceUpperLevel: { value: elevation },
        roomRadianceGain: { value: surface.gain },
        roomRadianceBlend: { value: surface.blend },
      });
      shader.vertexShader = 'varying vec3 vOfficeSurface;\n' + shader.vertexShader.replace(
        '#include <project_vertex>',
        /* glsl */`
          #include <project_vertex>
          vec4 roomPosition = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            roomPosition = instanceMatrix * roomPosition;
          #endif
          vOfficeSurface = (modelMatrix * roomPosition).xyz;
        `,
      );
      shader.fragmentShader = /* glsl */`
        varying vec3 vOfficeSurface;
        uniform sampler2D roomSurfaceRadiance;
        uniform vec4 roomRadianceBounds;
        uniform float roomRadianceUpperLevel;
        uniform float roomRadianceGain;
        uniform float roomRadianceBlend;
      ` + shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        /* glsl */`
          #include <lights_fragment_end>
          float surfaceHeight = vOfficeSurface.y - roomRadianceUpperLevel;
          if (${surface.location}) {
            ${surface.setup ?? ''}
            vec2 radianceUv = (${surface.position} - roomRadianceBounds.xy) * roomRadianceBounds.zw;
            if (all(greaterThanEqual(radianceUv, vec2(0.0))) && all(lessThanEqual(radianceUv, vec2(1.0)))
                ${surface.coverage ? `&& ${surface.coverage}` : ''}) {
              vec3 surfaceNormal = inverseTransformDirection(nonPerturbedNormal, viewMatrix);
              if (${surface.face}) {
                vec3 roomBake = texture2D(roomSurfaceRadiance, ${surface.atlasUv ?? 'radianceUv'}).rgb;
                reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse,
                  max(roomBake, vec3(0.012)) * material.diffuseColor * roomRadianceGain, roomRadianceBlend);
                reflectedLight.directDiffuse *= 1.0 - roomRadianceBlend;
              }
            }
          }
        `,
      );
    };
  }
}
