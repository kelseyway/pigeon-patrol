import { LinearMipmapLinearFilter, Vector4 } from 'three';

const reflectorCount = 7;
const slots = () => Array.from({ length: reflectorCount }, () => new Vector4());

export const surfaceUniforms = {
  officeEmitterPosition: { value: slots() },
  officeEmitterNormal: { value: slots() },
  officeEmitterAxis: { value: slots() },
  officeEmitterTint: { value: slots() },
  officeEmitterActive: { value: 0 },
  officeGalleryRadiance: { value: null },
  officeGalleryReady: { value: 0 },
};

export const surfaceReflection = /* glsl */`
  uniform vec4 officeEmitterPosition[${reflectorCount}];
  uniform vec4 officeEmitterNormal[${reflectorCount}];
  uniform vec4 officeEmitterAxis[${reflectorCount}];
  uniform vec4 officeEmitterTint[${reflectorCount}];
  uniform int officeEmitterActive;
  uniform vec4 officeFinishReflectivity;

  #ifdef OFFICE_BRUSHED_STEEL
    uniform sampler2D officeGalleryRadiance;
    uniform float officeGalleryReady;

    vec3 officeReflectGallery(vec3 fallback, vec3 position, vec3 ray, float roughness) {
      if (officeGalleryReady == 0.0 || officeEmitterActive == 0
          || abs(position.x + 8.95) > 0.16 || position.y > 2.32
          || position.z < -25.95 || position.z > -20.61 || ray.x >= -0.08) {
        return fallback;
      }
      float horizon = (-11.0675 - position.x) / ray.x;
      vec3 hit = position + ray * horizon;
      vec2 uv = vec2((-hit.z - 20.74) / 5.63, hit.y / 3.32);
      vec2 border = min(uv, vec2(1.0) - uv);
      float coverage = smoothstep(0.0, 0.07, min(border.x, border.y))
        * smoothstep(0.40, 0.67, uv.y);
      if (coverage <= 0.0) { return fallback; }
      float lod = clamp(roughness * 5.5 + horizon * 0.18, 0.0, 5.0);
      vec3 reflectedWall = textureLod(officeGalleryRadiance, uv, lod).rgb * vec3(0.402, 0.361, 0.305);
      return mix(fallback, max(fallback, reflectedWall), 0.82 * coverage);
    }
  #endif

  vec3 officeEmitterReflection(vec3 position, vec3 viewReflection, float roughness) {
    vec3 light = vec3(0.0);
    for (int index = 0; index < ${reflectorCount}; index++) {
      if (index >= officeEmitterActive) { break; }
      vec4 source = officeEmitterPosition[index];
      vec4 surface = officeEmitterNormal[index];
      vec4 axis = officeEmitterAxis[index];
      float incidence = -dot(viewReflection, surface.xyz);
      if (incidence > 0.05) {
        float distance = dot(position - source.xyz, surface.xyz) / incidence;
        if (distance > 0.08 && distance < 26.0) {
          vec3 residual = position + viewReflection * distance - source.xyz;
          if (axis.w > 0.0) {
            float indexInRow = clamp(floor(dot(residual, axis.xyz) / axis.w + 0.5),
              0.0, officeEmitterTint[index].w);
            residual -= axis.xyz * indexInRow * axis.w;
          }
          float spread = (0.09 + distance * roughness * roughness * 0.43) * officeFinishReflectivity.z;
          float radius = source.w / (source.w + spread);
          float rolloff = max(length(residual) - source.w, 0.0);
          float coverage = radius * radius;
          if (axis.w < 0.0) {
            float halfHeight = -axis.w;
            vec2 aperture = vec2(source.w, halfHeight);
            vec2 uv = vec2(dot(residual, axis.xyz), dot(residual, cross(surface.xyz, axis.xyz)));
            rolloff = length(max(abs(uv) - aperture, vec2(0.0)));
            coverage = radius * (halfHeight / (halfHeight + spread));
          }
          float falloff = 1.0 + rolloff * rolloff / (spread * spread);
          float weight = 1.0 / (falloff * falloff);
          light += officeEmitterTint[index].rgb * (weight * coverage * surface.w);
        }
      }
    }
    return light;
  }
`;

export function updateSurfaceEmitters(fixtures, enabled) {
  if (!enabled) {
    surfaceUniforms.officeEmitterActive.value = 0;
    return;
  }
  const positions = surfaceUniforms.officeEmitterPosition.value;
  const normals = surfaceUniforms.officeEmitterNormal.value;
  const axes = surfaceUniforms.officeEmitterAxis.value;
  const tints = surfaceUniforms.officeEmitterTint.value;
  let count = 0;
  for (const fixture of fixtures) {
    const rectangle = fixture.barPrep || fixture.receptionFill;
    if (!rectangle && (fixture.strip || fixture.width > 0.66 || fixture.direction.y > -0.48)) {
      continue;
    }
    const { position, direction, power, color } = fixture;
    const radius = Math.max(0.07, fixture.width * 0.49);
    positions[count].set(position.x, position.y, position.z, radius);
    normals[count].set(direction.x, direction.y, direction.z,
      rectangle ? Math.min(19, power * 0.24) : Math.min(21, power * (fixture.interval ? 0.40 : 0.33)));
    const axis = fixture.rowAxis ?? fixture.axis;
    axes[count].set(axis?.x ?? 1, axis?.y ?? 0, axis?.z ?? 0,
      fixture.interval ?? (rectangle ? -fixture.height / 2 : 0));
    tints[count].set(color.r, color.g, color.b, fixture.count ?? 0);
    count++;
    if (count === reflectorCount) { break; }
  }
  surfaceUniforms.officeEmitterActive.value = count;
}

export function setGalleryReflection(texture) {
  if (!texture) {
    return;
  }
  texture.generateMipmaps = true;
  texture.minFilter = LinearMipmapLinearFilter;
  texture.needsUpdate = true;
  surfaceUniforms.officeGalleryRadiance.value = texture;
  surfaceUniforms.officeGalleryReady.value = 1;
}
