import { LinearMipmapLinearFilter, Vector4 } from 'three';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';

const ceilingMaterials = /ceiling|aggregate|acoustic|paint|powder coat|galvani|duct|plaster/i;

export async function loadBakedSurfaceLighting(model, metadata) {
  const loader = new EXRLoader();
  const teamCeiling = loader.loadAsync('./bakes/team-ceiling.exr').catch(() => null);
  const [ground, upper] = await Promise.all(metadata.levels.map(async (level) => {
    const outline = level.footprint_blender_xy_m ?? metadata.footprint_blender_xy_m;
    const xs = outline.map(([x]) => x);
    const ys = outline.map(([, y]) => y);
    const loX = Math.min(...xs);
    const loY = Math.min(...ys);
    const texture = await loader.loadAsync(`./bakes/ceiling-${level.id}.exr`);
    texture.minFilter = LinearMipmapLinearFilter;
    texture.generateMipmaps = true;
    texture.needsUpdate = true;
    return {
      texture,
      elevation: level.elevation_m,
      bounds: new Vector4(loX, loY, 1 / (Math.max(...xs) - loX), 1 / (Math.max(...ys) - loY)),
    };
  }));
  const teamTexture = await teamCeiling;
  const team = metadata.room_layout.find((room) => room.floor === 1 && room.name === 'Team office');
  let teamBounds;
  if (teamTexture && team) {
    const [x0, x1, y0, y1] = team.bounds_blender_xy_m;
    teamBounds = new Vector4(x0, y0, 1 / (x1 - x0), 1 / (y1 - y0));
    teamTexture.minFilter = LinearMipmapLinearFilter;
    teamTexture.generateMipmaps = true;
    teamTexture.needsUpdate = true;
  }

  const strength = { value: 1 };
  const uniforms = {
    officeCeilingStrength: strength,
    officeGroundCeiling: { value: ground.texture },
    officeUpperCeiling: { value: upper.texture },
    officeGroundCeilingBounds: { value: ground.bounds },
    officeUpperCeilingBounds: { value: upper.bounds },
    officeUpperCeilingElevation: { value: upper.elevation },
  };
  const materials = new Set();
  model.traverse((object) => {
    if (object.isMesh) {
      for (const material of Array.isArray(object.material) ? object.material : [object.material]) {
        if (material.isMeshStandardMaterial && !material.transparent && ceilingMaterials.test(material.name)) {
          materials.add(material);
        }
      }
    }
  });

  for (const material of materials) {
    const paintedCeiling = teamBounds && material.name === 'Warm off-white paint';
    const compile = material.onBeforeCompile;
    const cacheKey = material.customProgramCacheKey();
    material.customProgramCacheKey = () => `${cacheKey}:office-ceiling-light:${paintedCeiling ? 'team' : 'general'}`;
    material.onBeforeCompile = function (shader, renderer) {
      compile.call(this, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      if (paintedCeiling) {
        shader.uniforms.officeTeamCeiling = { value: teamTexture };
        shader.uniforms.officeTeamCeilingBounds = { value: teamBounds };
      }
      shader.vertexShader = 'varying vec3 vOfficeCeilingWorld;\n' + shader.vertexShader.replace(
        '#include <project_vertex>',
        /* glsl */`
          #include <project_vertex>
          vec4 ceilingWorld = vec4(transformed, 1.0);
          #ifdef USE_INSTANCING
            ceilingWorld = instanceMatrix * ceilingWorld;
          #endif
          vOfficeCeilingWorld = (modelMatrix * ceilingWorld).xyz;
        `,
      );
      shader.fragmentShader = /* glsl */`
        varying vec3 vOfficeCeilingWorld;
        uniform float officeCeilingStrength;
        uniform sampler2D officeGroundCeiling;
        uniform sampler2D officeUpperCeiling;
        uniform vec4 officeGroundCeilingBounds;
        uniform vec4 officeUpperCeilingBounds;
        uniform float officeUpperCeilingElevation;
        ${paintedCeiling ? 'uniform sampler2D officeTeamCeiling; uniform vec4 officeTeamCeilingBounds;' : ''}
      ` + shader.fragmentShader.replace(
        '#include <lights_fragment_end>',
        /* glsl */`
          #include <lights_fragment_end>
          bool ceilingOnUpper = vOfficeCeilingWorld.y > officeUpperCeilingElevation + 1.25;
          float ceilingHeight = vOfficeCeilingWorld.y - (ceilingOnUpper ? officeUpperCeilingElevation : 0.0);
          bool structuralCeiling = ceilingHeight >= 3.22 && ceilingHeight < 3.48;
          bool lowerCeiling = ceilingHeight >= 2.48 && ceilingHeight <= 3.10;
          if (officeCeilingStrength > 0.0 && (structuralCeiling || lowerCeiling)
              && inverseTransformDirection(nonPerturbedNormal, viewMatrix).y < -0.94) {
            vec4 ceilingBounds = ceilingOnUpper ? officeUpperCeilingBounds : officeGroundCeilingBounds;
            vec2 uv = (vec2(vOfficeCeilingWorld.x, -vOfficeCeilingWorld.z) - ceilingBounds.xy) * ceilingBounds.zw;
            if (all(greaterThanEqual(uv, vec2(0.0))) && all(lessThanEqual(uv, vec2(1.0)))) {
              int atlasWidth = ceilingOnUpper ? textureSize(officeUpperCeiling, 0).x : textureSize(officeGroundCeiling, 0).x;
              // Four padding texels on either side of each half keep the two layers separate.
              float padding = 4.0 / float(atlasWidth);
              uv.x = (lowerCeiling ? 0.5 : 0.0) + padding + uv.x * (0.5 - 2.0 * padding);
              vec3 bounced = ceilingOnUpper ? texture2D(officeUpperCeiling, uv).rgb : texture2D(officeGroundCeiling, uv).rgb;
              float visible = structuralCeiling ? 1.0 : smoothstep(0.002, 0.025, max(bounced.r, max(bounced.g, bounced.b)));
              float blend = officeCeilingStrength * visible * (structuralCeiling ? 0.86 : 0.74);
              ${paintedCeiling ? /* glsl */`
                vec2 teamUv = (vec2(vOfficeCeilingWorld.x, -vOfficeCeilingWorld.z)
                  - officeTeamCeilingBounds.xy) * officeTeamCeilingBounds.zw;
                if (abs(vOfficeCeilingWorld.y - 2.635) < 0.012
                    && all(greaterThanEqual(teamUv, vec2(0.0))) && all(lessThanEqual(teamUv, vec2(1.0)))) {
                  // Use the denoised broad bounce for the smooth painted panel.
                  bounced = textureLod(officeTeamCeiling, teamUv, 3.4).rgb * 0.89;
                  blend = officeCeilingStrength * 0.96;
                }
              ` : ''}
              reflectedLight.indirectDiffuse = mix(reflectedLight.indirectDiffuse,
                max(bounced, vec3(0.006)) * material.diffuseColor, blend);
              reflectedLight.directDiffuse *= 1.0 - blend;
            }
          }
        `,
      );
    };
    material.needsUpdate = true;
  }
  return (enabled) => { strength.value = enabled ? 1 : 0; };
}
