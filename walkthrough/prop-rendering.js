import {
  Box3, BufferGeometry, DataTexture, DynamicDrawUsage, FloatType, Group, InterleavedBuffer,
  InterleavedBufferAttribute, Matrix3, Matrix4, Mesh, RGBAFormat, Sphere, Vector3,
} from 'three';

const textureWidth = 256;
const floatsPerPose = 8;
const floatsPerRow = textureWidth * 4;
const stride = 9;
const cellSize = 9;

function batchMaterial(original, poses) {
  const material = original.clone();
  const key = original.customProgramCacheKey();
  material.customProgramCacheKey = () => key + ':prop-poses';
  material.onBeforeCompile = function (shader, renderer) {
    original.onBeforeCompile.call(this, shader, renderer);
    shader.uniforms.propPoses = { value: poses };
    shader.vertexShader = /* glsl */`
      attribute float propIndex;
      uniform highp sampler2D propPoses;

      vec3 rotateProp(vec4 q, vec3 v) {
        return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v);
      }
    ` + shader.vertexShader
      .replace('#include <beginnormal_vertex>', /* glsl */`
        int propTexel = int(propIndex + 0.5) * 2;
        ivec2 poseUV = ivec2(propTexel % ${textureWidth}, propTexel / ${textureWidth});
        vec4 propRotation = texelFetch(propPoses, poseUV, 0);
        #include <beginnormal_vertex>
        objectNormal = rotateProp(propRotation, objectNormal);
        #ifdef USE_TANGENT
          objectTangent = rotateProp(propRotation, objectTangent);
        #endif
      `)
      .replace('#include <begin_vertex>', /* glsl */`
        vec4 propPosition = texelFetch(propPoses, poseUV + ivec2(1, 0), 0);
        vec3 transformed = rotateProp(propRotation, position) + propPosition.xyz;
        if (propPosition.w < 0.0) {
          transformed = vec3(0.0, -10000.0, 0.0);
        }
      `);
  };
  return material;
}

function batchGeometry(buffer) {
  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new InterleavedBufferAttribute(buffer, 3, 0));
  geometry.setAttribute('normal', new InterleavedBufferAttribute(buffer, 3, 3));
  geometry.setAttribute('uv', new InterleavedBufferAttribute(buffer, 2, 6));
  geometry.setAttribute('propIndex', new InterleavedBufferAttribute(buffer, 1, 8));
  return geometry;
}

function growBatch(batch, needed) {
  const capacity = Math.max(512, 2 ** Math.ceil(Math.log2(needed)));
  const data = new Float32Array(capacity * stride);
  if (batch.buffer) {
    data.set(batch.buffer.array.subarray(0, batch.used * stride));
  }
  const buffer = new InterleavedBuffer(data, stride).setUsage(DynamicDrawUsage);
  const geometry = batchGeometry(buffer);
  batch.mesh.geometry.dispose();
  geometry.boundingSphere = batch.sphere;
  batch.mesh.geometry = geometry;
  batch.buffer = buffer;
}

export function createPropRendering(scene, count, upperFloor) {
  const height = Math.ceil((count + 1) * 2 / textureWidth);
  const data = new Float32Array(floatsPerRow * height);
  const starts = new Int32Array(height).fill(floatsPerRow);
  const ends = new Int32Array(height);
  const poses = new DataTexture(data, textureWidth, height, RGBAFormat, FloatType);
  let fullUpload = true;
  poses.onUpdate = () => { fullUpload = false; };
  poses.needsUpdate = true;
  const group = new Group();
  group.name = 'Prop render batches';
  scene.add(group);
  const materials = new Map();
  const cells = new Map();
  const position = new Vector3();
  const normal = new Vector3();
  const transform = new Matrix4();
  const normalMatrix = new Matrix3();
  let dirty = false;
  let floorY;

  return {
    async prepare(parts, compile) {
      const samples = new Group();
      const geometry = batchGeometry(new InterleavedBuffer(new Float32Array(3 * stride), stride));
      for (const part of parts) {
        if (!materials.has(part.material)) {
          const material = batchMaterial(part.material, poses);
          const sample = new Mesh(geometry, material);
          sample.receiveShadow = true;
          sample.frustumCulled = false;
          samples.add(sample);
          materials.set(part.material, material);
        }
      }
      try {
        await compile(samples);
      } finally {
        geometry.dispose();
      }
    },
    add(prop) {
      const x = Math.floor(prop.home.x / cellSize);
      const z = Math.floor(prop.home.z / cellSize);
      const floor = Number(prop.home.y >= upperFloor - 0.22);
      const cell = x + ',' + z + ',' + floor;
      if (!cells.has(cell)) {
        cells.set(cell, new Map());
      }
      const batches = cells.get(cell);
      prop.batches = new Set();

      for (const { object, geometry, material, triangles } of prop.parts) {
        let batch = batches.get(material);
        if (!batch) {
          if (!materials.has(material)) {
            materials.set(material, batchMaterial(material, poses));
          }
          const mesh = new Mesh(new BufferGeometry(), materials.get(material));
          mesh.receiveShadow = true;
          group.add(mesh);
          batch = { mesh, used: 0, bounds: new Box3(), sphere: new Sphere() };
          batches.set(material, batch);
        }
        const start = batch.used;
        const end = start + triangles.length * 3;
        if (!batch.buffer || batch.buffer.count < end) {
          growBatch(batch, end);
        }
        const output = batch.buffer.array;
        const { attributes, index } = geometry;
        transform.multiplyMatrices(prop.inverse, object.matrixWorld);
        normalMatrix.getNormalMatrix(transform);
        let cursor = start * stride;
        for (const triangle of triangles) {
          for (let i = triangle; i < triangle + 3; i++) {
            const vertex = index ? index.getX(i) : i;
            position.fromBufferAttribute(attributes.position, vertex).applyMatrix4(transform);
            normal.fromBufferAttribute(attributes.normal, vertex).applyNormalMatrix(normalMatrix);
            position.toArray(output, cursor);
            normal.toArray(output, cursor + 3);
            output[cursor + 6] = attributes.uv.getX(vertex);
            output[cursor + 7] = attributes.uv.getY(vertex);
            output[cursor + 8] = prop.id;
            cursor += stride;
          }
        }
        batch.used = end;
        batch.buffer.addUpdateRange(start * stride, (end - start) * stride);
        batch.buffer.needsUpdate = true;
        batch.mesh.geometry.setDrawRange(0, end);
        prop.batches.add(batch);
      }
    },
    pose(prop, point, orientation) {
      const index = prop.id * floatsPerPose;
      data[index] = orientation.x;
      data[index + 1] = orientation.y;
      data[index + 2] = orientation.z;
      data[index + 3] = orientation.w;
      data[index + 4] = point.x;
      data[index + 5] = point.y;
      data[index + 6] = point.z;
      data[index + 7] = prop.broken ? -1 : 0;
      const row = Math.floor(index / floatsPerRow);
      const offset = index % floatsPerRow;
      starts[row] = Math.min(starts[row], offset);
      ends[row] = Math.max(ends[row], offset + floatsPerPose);
      for (const batch of prop.batches) {
        if (!batch.bounds.containsBox(prop.bounds)) {
          batch.bounds.union(prop.bounds);
          batch.bounds.getBoundingSphere(batch.sphere);
        }
      }
      dirty = true;
    },
    update(feet) {
      if (!dirty && floorY === feet.y) {
        return;
      }
      if (dirty) {
        if (!fullUpload) {
          for (let row = 0; row < height; row++) {
            if (ends[row] > starts[row]) {
              poses.addUpdateRange(row * floatsPerRow + starts[row], ends[row] - starts[row]);
            }
          }
          const components = poses.updateRanges.reduce((total, range) => total + range.count, 0);
          if (poses.updateRanges.length > 8 || components > data.length * 0.45) {
            poses.clearUpdateRanges();
            fullUpload = true;
          }
        }
        starts.fill(floatsPerRow);
        ends.fill(0);
        poses.needsUpdate = true;
        dirty = false;
      }
      floorY = feet.y;
      for (const batches of cells.values()) {
        for (const batch of batches.values()) {
          batch.mesh.visible = batch.bounds.min.y < feet.y + 4.0 && batch.bounds.max.y > feet.y - 4.0;
        }
      }
    },
    restoreGpu() {
      poses.clearUpdateRanges();
      fullUpload = true;
      poses.needsUpdate = true;
    },
    reset() {
      for (const batches of cells.values()) {
        for (const { mesh } of batches.values()) {
          mesh.removeFromParent();
          mesh.geometry.dispose();
        }
      }
      cells.clear();
      floorY = undefined;
    },
  };
}
