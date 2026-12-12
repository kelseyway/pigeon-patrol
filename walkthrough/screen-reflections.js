import { HalfFloatType, ShaderMaterial, Vector2, Vector3, WebGLRenderTarget } from 'three';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const maskEnabled = { value: false };

export function maskReflectiveSurfaces(materials, upperFloor) {
  for (const material of materials) {
    const floor = material.name === 'Trowelled and polished office concrete';
    const table = material.name === 'Café / smoked oak with cathedral grain';
    if ((!floor && !table) || !material.isMeshStandardMaterial || material.transparent) {
      continue;
    }
    const compile = material.onBeforeCompile;
    const key = material.customProgramCacheKey();
    material.customProgramCacheKey = () => key + (floor ? ':floor-reflection' : ':table-reflection');
    material.onBeforeCompile = function (shader, renderer) {
      compile.call(this, shader, renderer);
      shader.uniforms.officeMaskEnabled = maskEnabled;
      shader.uniforms.officeReflectionFloor = { value: upperFloor };
      shader.vertexShader = 'varying float vOfficeHeight;\n' + shader.vertexShader.replace(
        '#include <project_vertex>',
        '#include <project_vertex>\nvOfficeHeight = (modelMatrix * vec4(transformed, 1.0)).y;',
      );
      shader.fragmentShader = /* glsl */`
        uniform bool officeMaskEnabled;
        uniform float officeReflectionFloor;
        varying float vOfficeHeight;
      ` + shader.fragmentShader.replace(
        '#include <dithering_fragment>',
        /* glsl */`
          #include <dithering_fragment>
          if (officeMaskEnabled) {
            float surfaceY = vOfficeHeight > 2.6 ? vOfficeHeight - officeReflectionFloor : vOfficeHeight;
            bool reflectiveTop = ${floor
              ? 'abs(surfaceY) < 0.031'
              : 'vOfficeHeight > officeReflectionFloor && surfaceY > 0.746 && surfaceY < 0.791'};
            if (reflectiveTop && inverseTransformDirection(nonPerturbedNormal, viewMatrix).y > 0.94) {
              // Opaque RGB is untouched. Alpha carries the finish and roughness inside the HDR buffer.
              gl_FragColor.a = ${floor ? '0.18' : '0.55'} + 0.24 * roughnessFactor;
            }
          }
        `,
      );
    };
  }
}

export const reflectorMask = /* glsl */`
  bool officeReflective(float mask) {
    return (mask >= 0.178 && mask <= 0.423) || (mask >= 0.548 && mask <= 0.793);
  }
`;

export function screenReflections(frame, camera, quadVertex) {
  const resolution = new Vector2();
  const viewUp = new Vector3();
  const target = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  const trace = new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: {
      sceneColor: { value: frame.texture },
      sceneDepth: { value: frame.depthTexture },
      projection: { value: camera.projectionMatrix },
      inverseProjection: { value: camera.projectionMatrixInverse },
      up: { value: viewUp },
      screenSize: { value: resolution },
    },
    vertexShader: quadVertex,
    fragmentShader: /* glsl */`
      uniform sampler2D sceneColor;
      uniform sampler2D sceneDepth;
      uniform mat4 projection;
      uniform mat4 inverseProjection;
      uniform vec3 up;
      uniform vec2 screenSize;
      varying vec2 vUv;

      ${reflectorMask}

      float viewDepth(float depth) {
        return -projection[3][2] / (depth * 2.0 - 1.0 + projection[2][2]);
      }

      vec3 viewPoint(vec2 uv, float depth) {
        vec4 point = inverseProjection * vec4(uv * 2.0 - 1.0, depth * 2.0 - 1.0, 1.0);
        return point.xyz / point.w;
      }

      vec2 project(vec3 point) {
        return 0.5 + 0.5 * (projection * vec4(point, 1.0)).xy / -point.z;
      }

      float edgeDistance(vec2 uv) {
        return min(min(uv.x, uv.y), min(1.0 - uv.x, 1.0 - uv.y));
      }

      void main() {
        gl_FragColor = vec4(0.0);
        float mask = texture2D(sceneColor, vUv).a;
        if (!officeReflective(mask)) return;
        float depth = texture2D(sceneDepth, vUv).r;
        if (depth > 0.99998) return;

        bool table = mask > 0.50;
        float roughness = clamp((mask - (table ? 0.55 : 0.18)) / 0.24, 0.0, 1.0);
        vec3 surface = viewPoint(vUv, depth);
        vec3 incoming = normalize(surface);
        float grazing = 1.0 - clamp(dot(-incoming, up), 0.0, 1.0);
        if (grazing < 0.21) return;

        vec3 reflected = reflect(incoming, up);
        vec3 origin = surface + up * 0.034;
        float beforeHit = 0.0;
        vec2 hitUv = vec2(0.0);
        float travel = 0.0;
        bool found = false;

        for (int i = 1; i <= 18; i++) {
          float stepIndex = float(i);
          float distance = 0.065 + stepIndex * stepIndex * 0.039;
          vec3 point = origin + reflected * distance;
          if (point.z > -0.055) break;
          vec2 uv = project(point);
          if (edgeDistance(uv) < 0.001) break;
          float sampleDepth = texture2D(sceneDepth, uv).r;
          float separation = viewDepth(sampleDepth) - point.z;
          if (sampleDepth < 0.99998 && separation > 0.0) {
            float low = beforeHit;
            float high = distance;
            for (int refinement = 0; refinement < 4; refinement++) {
              float middle = (low + high) * 0.5;
              vec3 candidate = origin + reflected * middle;
              vec2 candidateUv = project(candidate);
              if (viewDepth(texture2D(sceneDepth, candidateUv).r) > candidate.z) {
                high = middle;
              } else {
                low = middle;
              }
            }
            vec3 atHit = origin + reflected * high;
            hitUv = project(atHit);
            float hitDepth = texture2D(sceneDepth, hitUv).r;
            vec3 hitPoint = viewPoint(hitUv, hitDepth);
            if (viewDepth(hitDepth) - atHit.z < 0.23 + high * 0.018
                && dot(hitPoint - surface, up) > 0.12) {
              found = true;
              travel = high;
            }
            break;
          }
          beforeHit = distance;
        }

        if (!found) return;

        float fresnel = 0.045 + 0.955 * pow(grazing, 5.0);
        float strength = min(table ? 0.32 : 0.36, fresnel * (table ? 1.05 : 1.12));
        strength *= smoothstep(0.008, 0.11, edgeDistance(hitUv))
          * (1.0 - smoothstep(7.0, 13.0, travel)) * (1.0 - 0.48 * roughness);
        vec2 blur = vec2((1.2 + travel * (table ? 0.64 : 1.18)) * roughness) / screenSize;
        vec3 color = texture2D(sceneColor, hitUv).rgb * 0.42;
        color += (texture2D(sceneColor, hitUv + vec2(blur.x, 0.0)).rgb
          + texture2D(sceneColor, hitUv - vec2(blur.x, 0.0)).rgb
          + texture2D(sceneColor, hitUv + vec2(0.0, blur.y)).rgb
          + texture2D(sceneColor, hitUv - vec2(0.0, blur.y)).rgb) * 0.145;
        gl_FragColor = vec4(min(color, vec3(12.0)) * strength, strength);
      }
    `,
  });
  const quad = new FullScreenQuad(trace);

  return {
    texture: target.texture,
    setActive(enabled) {
      maskEnabled.value = enabled;
    },
    resize(size, scale) {
      resolution.copy(size);
      target.setSize(Math.max(1, Math.round(size.x * scale)), Math.max(1, Math.round(size.y * scale)));
    },
    draw(renderer) {
      viewUp.set(0, 1, 0).transformDirection(camera.matrixWorldInverse);
      renderer.setRenderTarget(target);
      quad.render(renderer);
    },
  };
}
