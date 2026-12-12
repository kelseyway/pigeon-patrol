import { Vector4 } from 'three';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';

export async function loadFloorLighting(metadata) {
  const loader = new EXRLoader();
  return Promise.all(metadata.levels.map(async (level) => {
    const outline = level.footprint_blender_xy_m ?? metadata.footprint_blender_xy_m;
    const xs = outline.map(([x]) => x);
    const ys = outline.map(([, y]) => y);
    const x = Math.min(...xs);
    const y = Math.min(...ys);
    return {
      elevation: level.elevation_m,
      bounds: new Vector4(x, y, 1 / (Math.max(...xs) - x), 1 / (Math.max(...ys) - y)),
      texture: await loader.loadAsync(`./bakes/floor-${level.id}.exr`),
    };
  }));
}

export function applyFloorLighting(materials, [ground, upper]) {
  for (const material of materials) {
    if (!material.isMeshStandardMaterial || material.transparent
        || !/trowelled.*concrete|carpet|mustard.*speckle/i.test(material.name)) {
      continue;
    }
    const compile = material.onBeforeCompile;
    const cacheKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => cacheKey + ':office-floor-light-v1';
    material.onBeforeCompile = function (shader, renderer) {
      compile.call(this, shader, renderer);
      Object.assign(shader.uniforms, {
        officeGroundLight: { value: ground.texture },
        officeUpperLight: { value: upper.texture },
        officeGroundBounds: { value: ground.bounds },
        officeUpperBounds: { value: upper.bounds },
        officeUpperElevation: { value: upper.elevation },
      });
      shader.vertexShader = 'varying vec3 vOfficeFloor;\n' + shader.vertexShader.replace(
        '#include <project_vertex>',
        /* glsl */`
          #include <project_vertex>
          vec4 floorWorld = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            floorWorld = instanceMatrix * floorWorld;
          #endif
          vOfficeFloor = (modelMatrix * floorWorld).xyz;
        `,
      );
      shader.fragmentShader = /* glsl */`
        varying vec3 vOfficeFloor;
        uniform sampler2D officeGroundLight;
        uniform sampler2D officeUpperLight;
        uniform vec4 officeGroundBounds;
        uniform vec4 officeUpperBounds;
        uniform float officeUpperElevation;
      ` + shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        /* glsl */`
          #include <lights_fragment_end>
          bool onUpper = vOfficeFloor.y > officeUpperElevation * 0.5;
          float level = onUpper ? officeUpperElevation : 0.0;
          float slope = inverseTransformDirection(nonPerturbedNormal, viewMatrix).y;
          if (abs(vOfficeFloor.y - level) < 0.032 && slope > 0.90) {
            vec4 bounds = onUpper ? officeUpperBounds : officeGroundBounds;
            vec2 sampleUv = (vec2(vOfficeFloor.x, -vOfficeFloor.z) - bounds.xy) * bounds.zw;
            if (all(greaterThanEqual(sampleUv, vec2(0.0))) && all(lessThanEqual(sampleUv, vec2(1.0)))) {
              vec3 light = onUpper ? texture2D(officeUpperLight, sampleUv).rgb
                : texture2D(officeGroundLight, sampleUv).rgb;
              reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse,
                max(light, vec3(0.008)) * material.diffuseColor * 0.78, 0.72);
              reflectedLight.directDiffuse *= 0.25;
            }
          }
        `,
      );
    };
  }
}
