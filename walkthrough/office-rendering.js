import {
  Data3DTexture, DepthTexture, HalfFloatType, LinearFilter, ShaderMaterial, UnsignedIntType,
  Vector2, WebGLRenderTarget,
} from 'three';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { reflectorMask, screenReflections } from './screen-reflections.js';

const quadVertex = /* glsl */`
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const gradeSize = 48;

export async function loadDisplayGrade() {
  const response = await fetch('./bakes/display-grade.bin');
  if (!response.ok) {
    throw new Error('The Blender display grade is unavailable.');
  }
  const encoded = new Uint8Array(await response.arrayBuffer());
  if (encoded.length !== 4 * gradeSize ** 3) {
    throw new Error('The Blender display grade has the wrong dimensions.');
  }
  const texture = new Data3DTexture(encoded, gradeSize, gradeSize, gradeSize);
  texture.minFilter = LinearFilter;
  texture.magFilter = LinearFilter;
  texture.needsUpdate = true;
  return texture;
}

export function officeRendering(renderer, scene, camera) {
  const size = new Vector2();
  const frame = new WebGLRenderTarget(1, 1, {
    type: HalfFloatType,
    depthTexture: new DepthTexture(1, 1, UnsignedIntType),
    samples: Math.min(2, renderer.capabilities.maxSamples),
  });
  const bloom = new WebGLRenderTarget(1, 1, { type: HalfFloatType, depthBuffer: false });
  const softBloom = bloom.clone();
  const reflections = screenReflections(frame, camera, quadVertex);
  const occlusion = new GTAOPass(scene, camera, 1, 1, undefined, {
    radius: 0.78,
    thickness: 0.46,
    distanceFallOff: 0.80,
    samples: 12,
  }, { samples: 8, radius: 3.0 });
  occlusion.setGBuffer(frame.depthTexture);
  occlusion.output = GTAOPass.OUTPUT.Off;

  const extract = new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: { source: { value: frame.texture }, spread: { value: new Vector2() } },
    vertexShader: quadVertex,
    fragmentShader: /* glsl */`
      uniform sampler2D source;
      uniform vec2 spread;
      varying vec2 vUv;

      vec3 bright(vec2 uv) {
        vec3 value = texture2D(source, uv).rgb;
        float peak = max(max(value.r, value.g), value.b);
        return min(value, vec3(8.0)) * smoothstep(1.14, 2.8, peak);
      }

      void main() {
        vec3 value = bright(vUv) * 0.25;
        value += (bright(vUv + vec2(spread.x, 0.0)) + bright(vUv - vec2(spread.x, 0.0))
          + bright(vUv + vec2(0.0, spread.y)) + bright(vUv - vec2(0.0, spread.y))) * 0.125;
        value += (bright(vUv + spread) + bright(vUv - spread)
          + bright(vUv + vec2(spread.x, -spread.y)) + bright(vUv + vec2(-spread.x, spread.y))) * 0.0625;
        gl_FragColor = vec4(value, 1.0);
      }
    `,
  });

  const blurBloom = new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
    uniforms: { glow: { value: bloom.texture }, glowStep: { value: new Vector2() } },
    vertexShader: quadVertex,
    fragmentShader: /* glsl */`
      uniform sampler2D glow;
      uniform vec2 glowStep;
      varying vec2 vUv;

      void main() {
        vec3 halo = texture2D(glow, vUv).rgb * 0.32;
        halo += (texture2D(glow, vUv + vec2(glowStep.x, 0.0)).rgb
          + texture2D(glow, vUv - vec2(glowStep.x, 0.0)).rgb
          + texture2D(glow, vUv + vec2(0.0, glowStep.y)).rgb
          + texture2D(glow, vUv - vec2(0.0, glowStep.y)).rgb) * 0.17;
        gl_FragColor = vec4(halo, 1.0);
      }
    `,
  });

  const finish = new ShaderMaterial({
    depthTest: false,
    depthWrite: false,
    uniforms: {
      source: { value: frame.texture },
      contact: { value: occlusion.pdRenderTarget.texture },
      reflection: { value: reflections.texture },
      glow: { value: softBloom.texture },
      displayGrade: { value: null },
      useDisplayGrade: { value: false },
    },
    vertexShader: quadVertex,
    fragmentShader: /* glsl */`
      uniform sampler2D source;
      uniform sampler2D contact;
      uniform sampler2D reflection;
      uniform sampler2D glow;
      uniform highp sampler3D displayGrade;
      uniform bool useDisplayGrade;
      varying vec2 vUv;

      ${reflectorMask}

      void main() {
        vec4 surface = texture2D(source, vUv);
        float shadow = mix(1.0, texture2D(contact, vUv).r, 0.67);
        vec3 base = surface.rgb * shadow;
        if (officeReflective(surface.a)) {
          vec4 layer = texture2D(reflection, vUv);
          base = base * (1.0 - layer.a) + layer.rgb;
        }
        vec3 halo = texture2D(glow, vUv).rgb;
        gl_FragColor = vec4(base + halo * 0.082, 1.0);
        if (useDisplayGrade) {
          // Align the browser light rig's exposure before applying the sampled Blender look.
          vec3 logColor = log2(1.0 + max(gl_FragColor.rgb, vec3(0.0)) * (1.58 / 0.0005));
          vec3 gradeUv = (clamp(logColor / log2(1.0 + 256.0 / 0.0005), 0.0, 1.0)
            * ${gradeSize - 1}.0 + 0.5) / ${gradeSize}.0;
          gl_FragColor.rgb = texture(displayGrade, gradeUv).rgb;
        } else {
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }
      }
    `,
  });
  const quad = new FullScreenQuad(extract);

  let effectScale = 1;

  function resizeEffects() {
    const aoScale = 0.46 * effectScale;
    const reflectionScale = (size.x * size.y < 1_100_000 ? 0.36 : 0.44) * effectScale;
    occlusion.setSize(Math.max(1, Math.ceil(size.x * aoScale)), Math.max(1, Math.ceil(size.y * aoScale)));
    reflections.resize(size, reflectionScale);
  }

  return {
    async compileProps(objects, highQuality) {
      const target = renderer.getRenderTarget();
      const shadows = renderer.shadowMap.enabled;
      renderer.setRenderTarget(highQuality ? frame : null);
      renderer.shadowMap.enabled = highQuality;
      try {
        await renderer.compileAsync(objects, camera, scene);
        // The degenerate sample triangles warm the actual draw pipeline without a visible overlay.
        scene.add(objects);
        renderer.render(scene, camera);
      } finally {
        objects.removeFromParent();
        renderer.shadowMap.enabled = shadows;
        renderer.setRenderTarget(target);
      }
    },
    setDisplayGrade(texture) {
      finish.uniforms.displayGrade.value = texture;
      finish.uniforms.useDisplayGrade.value = texture !== null;
    },
    resize() {
      renderer.getDrawingBufferSize(size);
      frame.setSize(size.x, size.y);
      resizeEffects();
      bloom.setSize(Math.max(1, Math.ceil(size.x / 8)), Math.max(1, Math.ceil(size.y / 8)));
      extract.uniforms.spread.value.set(6 / size.x, 6 / size.y);
      softBloom.setSize(bloom.width, bloom.height);
      blurBloom.uniforms.glowStep.value.set(1.45 / bloom.width, 1.45 / bloom.height);
    },
    setEffectsScale(scale) {
      if (effectScale !== scale) {
        effectScale = scale;
        resizeEffects();
      }
    },
    draw(highQuality) {
      reflections.setActive(highQuality);
      if (!highQuality) {
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
        return;
      }
      renderer.setRenderTarget(frame);
      renderer.render(scene, camera);
      reflections.draw(renderer);
      occlusion.render(renderer, null, frame);
      renderer.setRenderTarget(bloom);
      quad.material = extract;
      quad.render(renderer);
      renderer.setRenderTarget(softBloom);
      quad.material = blurBloom;
      quad.render(renderer);
      renderer.setRenderTarget(null);
      quad.material = finish;
      quad.render(renderer);
    },
  };
}
