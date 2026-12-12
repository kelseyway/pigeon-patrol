import {
  Color, Euler, PMREMGenerator, Quaternion, Raycaster, RectAreaLight,
  ShaderChunk, SpotLight, Vector3, Vector4,
} from 'three';
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js';
import { RectAreaLightUniformsLib } from 'three/addons/lights/RectAreaLightUniformsLib.js';
import { setGalleryReflection, surfaceReflection, surfaceUniforms, updateSurfaceEmitters } from './surface-response.js';

const positionFromBlender = ([x, y, z]) => new Vector3(x, z, -y);
const probeUniforms = {
  officeProbeCenter: { value: new Vector3() },
  officeProbeMin: { value: new Vector3() },
  officeProbeMax: { value: new Vector3() },
  officeProbeStrength: { value: 0 },
};
const probeRooms = {
  'ground-lobby': 'Ground lift gallery',
  'ground-court': 'Boardroom and lift court',
  'ground-boardroom': 'Boardroom A',
  'ground-team': 'Team office',
  'ground-studio': 'Open coworking bays',
  'ground-meeting': 'Meeting passage',
  'ground-kitchen': 'Kitchenette and print station',
  lounge: 'Reading lounge',
  'cafe-west': 'Café and shared dining',
  'cafe-east': 'Café and shared dining',
  'upper-gallery': 'Upper lift and pinboard gallery',
  'upper-corridor': 'Outbound glazed corridor',
  'upper-return': 'Return glazed corridor',
  'upper-studio': 'Mustard coworking suite',
};
const probeBounds = {
  'ground-corridor-south': [-16.83, -15.09, 29.19, 59.16],
  'ground-corridor-north': [-34.18, -32.44, 37.92, 61.31],
};

const projectedSpecular = ShaderChunk.envmap_physical_pars_fragment.replace(
  'vec3 reflectVec = reflect( - viewDir, normal );',
  'vec3 reflectVec = reflect( - viewDir, normal );\nvec3 perfectReflection = inverseTransformDirection(reflectVec, viewMatrix);',
).replace(
  'reflectVec = inverseTransformDirection( reflectVec, viewMatrix );',
  /* glsl */`
  reflectVec = inverseTransformDirection( reflectVec, viewMatrix );
  vec3 innerDistance = min(vOfficeProbeWorld - officeProbeMin, officeProbeMax - vOfficeProbeWorld);
  float inner = min(innerDistance.x, innerDistance.z);
  if (officeProbeStrength > 0.0 && inner > -0.024 && innerDistance.y > 0.0 && roughness < 0.68) {
    vec3 targetSide = mix(officeProbeMin, officeProbeMax, step(vec3(0.0), reflectVec));
    vec3 travel = abs(targetSide - vOfficeProbeWorld) / max(abs(reflectVec), vec3(0.0001));
    float wall = min(travel.x, min(travel.y, travel.z));
    vec3 intersection = vOfficeProbeWorld + reflectVec * wall;
    float boundary = smoothstep(-0.012, 0.24 / max(1.0, officeFinishReflectivity.w), inner);
    float weight = min(1.0, officeProbeStrength * officeFinishReflectivity.w * boundary)
      * (1.0 - smoothstep(0.25, 0.68, roughness));
    reflectVec = normalize(mix(reflectVec, normalize(intersection - officeProbeCenter), weight));
  }
  `,
).replace(
  'return envMapColor.rgb * envMapIntensity;',
  /* glsl */`
    vec3 ambientReflection = envMapColor.rgb * envMapIntensity;
    float radiance = dot(ambientReflection, vec3(0.2126, 0.7152, 0.0722));
    ambientReflection *= mix(1.0, officeFinishReflectivity.y, smoothstep(0.12, 1.3, radiance));
    #ifdef OFFICE_BRUSHED_STEEL
      ambientReflection = officeReflectGallery(ambientReflection, vOfficeProbeWorld, perfectReflection, roughness);
    #endif
    if (officeEmitterActive == 0 || officeFinishReflectivity.x == 0.0 || roughness >= 0.59) {
      return ambientReflection;
    }
    vec3 emitters = officeEmitterReflection(vOfficeProbeWorld, perfectReflection, roughness);
    return max(ambientReflection, ambientReflection * 0.70 + emitters * officeFinishReflectivity.x);
  `,
);

export function applyProbeProjection(material) {
  if (!material.isMeshStandardMaterial || material.transparent
      || !/marble|breccia|linoleum|zellige|powder coat|stainless|anodised|glazing|satin lacquer|brushed metal|smoked oak|trowelled.*concrete|glazed earthenware|glazed ceramic/i.test(material.name)) {
    return;
  }
  const steel = /brushed stainless|brushed metal/i.test(material.name);
  const cafeOak = material.name === 'Café / smoked oak with cathedral grain';
  const reflectivity = new Vector4(0, 1, 1, 1);
  if (steel) {
    reflectivity.set(0.84, 1.52, 1.22, 1.12);
  } else if (/smoked oak/i.test(material.name)) {
    reflectivity.set(0.78, 1.28, 1.17, 1.18);
  } else if (/trowelled.*concrete/i.test(material.name)) {
    reflectivity.set(0.94, 1.00, 1.32, 1.00);
  } else if (/marble|breccia|linoleum|zellige|glazed earthenware|glazed ceramic/i.test(material.name)) {
    reflectivity.set(0.48, 1.00, 1.00, 1.00);
  } else if (/satin lacquer/i.test(material.name)) {
    reflectivity.set(0.52, 1.12, 1.07, 1.12);
  }
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, probeUniforms, surfaceUniforms, {
      officeFinishReflectivity: { value: reflectivity },
    });
    shader.vertexShader = 'varying vec3 vOfficeProbeWorld;\n' + shader.vertexShader.replace(
      '#include <project_vertex>',
      /* glsl */`
        #include <project_vertex>
        vec4 probeWorld = vec4(transformed, 1.0);
        #ifdef USE_INSTANCING
          probeWorld = instanceMatrix * probeWorld;
        #endif
        vOfficeProbeWorld = (modelMatrix * probeWorld).xyz;
      `,
    );
    const steelDirective = steel ? '#define OFFICE_BRUSHED_STEEL 1\n' : '';
    shader.fragmentShader = steelDirective + /* glsl */`
      varying vec3 vOfficeProbeWorld;
      uniform vec3 officeProbeCenter;
      uniform vec3 officeProbeMin;
      uniform vec3 officeProbeMax;
      uniform float officeProbeStrength;
    ` + shader.fragmentShader.replace('#include <envmap_physical_pars_fragment>', surfaceReflection + projectedSpecular);
    if (cafeOak) {
      shader.fragmentShader = shader.fragmentShader.replace('#include <normal_fragment_maps>', /* glsl */`
        #include <normal_fragment_maps>
        vec3 worktopNormal = inverseTransformDirection(nonPerturbedNormal, viewMatrix);
        if (worktopNormal.y > 0.94 && vOfficeProbeWorld.y > 4.465 && vOfficeProbeWorld.y < 4.52
            && vOfficeProbeWorld.z > -21.08 && vOfficeProbeWorld.z < -17.90) {
          vec3 grainMean = vec3(0.17779, 0.07441, 0.03501);
          vec3 grain = grainMean + (diffuseColor.rgb - grainMean) * 0.71;
          float neutral = dot(grain, vec3(0.2126, 0.7152, 0.0722));
          diffuseColor.rgb = mix(grain, vec3(neutral), 0.28);
        }
      `);
    }
  };
  material.customProgramCacheKey = () => steel ? 'office-steel-projection-v5'
    : cafeOak ? 'office-cafe-oak-projection-v5' : 'office-probe-projection-v5';
}

function probeAt({ x, y, z }, metadata) {
  const north = -z;
  const upper = y > 3.55;
  const inside = (name) => metadata.room_layout.some((room) => {
    const [west, east, south, northEdge] = room.bounds_blender_xy_m;
    return room.floor === (upper ? 2 : 1) && room.name === name
      && x > west && x < east && north > south && north < northEdge;
  });
  const nearest = (first, second) => {
    const distance = (name) => {
      const [px, py] = metadata.lighting_probes_blender_xyz_m[name];
      return (x - px) ** 2 + (north - py) ** 2;
    };
    return distance(first) < distance(second) ? first : second;
  };
  if (y > 0.3 && y < 3.61) {
    return 'stair';
  }
  if (upper) {
    if (inside('Upper lift and pinboard gallery')) {
      return 'upper-gallery';
    }
    if (inside('Café and shared dining')) {
      return x < 0.05 ? 'cafe-west' : 'cafe-east';
    }
    if (inside('Mustard coworking suite')) {
      return 'upper-studio';
    }
    return nearest('upper-corridor', 'upper-return');
  }
  if (inside('Boardroom and lift court')) {
    return 'ground-court';
  }
  if (inside('Ground lift gallery') || inside('Front desk and stair lobby')) {
    return 'ground-lobby';
  }
  if (inside('Team office')) {
    return 'ground-team';
  }
  if (inside('Boardroom A')) {
    return 'ground-boardroom';
  }
  const available = metadata.lighting_probes_blender_xyz_m;
  if (available['ground-island'] && (inside('Second kitchen island') || north > 69 && x < -33)) {
    return 'ground-island';
  }
  if (available['ground-offices'] && north > 60.4) {
    return 'ground-offices';
  }
  if (available['ground-meeting'] && (inside('Meeting passage') || x < -17.22 && north > 27.18 && north < 36.9)) {
    return 'ground-meeting';
  }
  if (available['ground-kitchen'] && (inside('Kitchenette and print station')
      || x < -31.0 && north > 21.1 && north < 27.25)) {
    return 'ground-kitchen';
  }
  if (inside('Reading lounge') || inside('Open lobby') || inside('Lounge-side lane and glazed return')) {
    return 'lounge';
  }
  if (inside('Open coworking bays')) {
    return 'ground-studio';
  }
  return nearest('ground-corridor-south', 'ground-corridor-north');
}

export function setupFixtureLights(renderer, scene, metadata, galleryTexture) {
  const loader = new EXRLoader();
  setGalleryReflection(galleryTexture);
  const generator = new PMREMGenerator(renderer);
  const requests = new Map();
  const maps = new Map();
  let selected;

  function apply(name) {
    if (selected === name && maps.has(name)) {
      scene.environment = maps.get(name).texture;
      scene.environmentIntensity = name === 'stair' ? 0.53 : 0.58;
      probeUniforms.officeProbeStrength.value = 0;
      const room = metadata.room_layout.find((entry) => entry.name === probeRooms[name]);
      const bounds = room?.bounds_blender_xy_m ?? probeBounds[name];
      if (bounds) {
        const center = positionFromBlender(metadata.lighting_probes_blender_xyz_m[name]);
        const [west, east, south, north] = bounds;
        const upper = metadata.levels[1].elevation_m;
        const base = center.y >= upper ? upper : 0;
        const min = probeUniforms.officeProbeMin.value.set(west, base - 0.02, -north);
        const max = probeUniforms.officeProbeMax.value.set(east, base + 2.95, -south);
        if (center.x >= min.x && center.x <= max.x && center.z >= min.z && center.z <= max.z) {
          probeUniforms.officeProbeCenter.value.copy(center);
          probeUniforms.officeProbeStrength.value = 0.82;
        }
      }
    }
  }

  function request(name) {
    if (!requests.has(name)) {
      const pending = loader.loadAsync(`./probes/${name}.exr`).then((image) => {
        const filtered = generator.fromEquirectangular(image);
        image.dispose();
        maps.set(name, filtered);
        apply(name);
      }).catch((error) => console.warn(`Lighting probe ${name} unavailable.`, error));
      requests.set(name, pending);
    }
    return requests.get(name);
  }

  const update = (feet) => {
    const name = probeAt(feet, metadata);
    if (name !== selected) {
      selected = name;
      apply(name);
      request(name);
    }
  };

  update.ready = request('ground-lobby');
  return update;
}

export function createLocalFixtures(scene, metadata) {
  const blenderToWorld = new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), -Math.PI / 2);
  const fixtures = metadata.lights_blender.flatMap((source) => {
    const [x, y, z] = source.rotation_euler_rad;
    // Blender's exported XYZ rotations apply about the fixed axes in XYZ order.
    const rotation = blenderToWorld.clone().multiply(new Quaternion().setFromEuler(new Euler(x, y, z, 'ZYX')));
    const axis = new Vector3(1, 0, 0).applyQuaternion(rotation);
    const direction = new Vector3(0, 0, -1).applyQuaternion(rotation);
    const center = positionFromBlender(source.position_m);
    const color = new Color(...source.color_linear_rgb);
    const barPrep = source.name.startsWith('L2 / Bar prep light');
    const receptionFill = source.name.startsWith('Stair / Ground reception fill');
    const sections = barPrep ? 1 : Math.max(1, Math.ceil(source.size_m / 3.2));
    const width = source.size_m / sections;
    const height = source.shape === 'RECTANGLE' ? source.size_y_m : source.size_m;
    const power = source.power_w / sections;
    return Array.from({ length: sections }, (_, index) => ({
      position: center.clone().addScaledVector(axis, (index - (sections - 1) / 2) * width),
      name: source.name,
      direction, rotation, axis, color, width, height, power, barPrep, receptionFill,
      strip: source.shape === 'RECTANGLE' && width / Math.max(height, 0.01) > 2.3,
      splashback: source.name.startsWith('L2 / Café / Warm splashback'),
      cafeTrack: source.name.startsWith('L2 / Warm café track spots'),
      score: 0,
    }));
  });
  RectAreaLightUniformsLib.init();
  const spill = Array.from({ length: 4 }, () => {
    const light = new RectAreaLight(0xffffff, 0, 1, 1);
    scene.add(light);
    return light;
  });
  const spots = Array.from({ length: 10 }, () => {
    const light = new SpotLight(0xffffff, 0, 7.8, 1.08, 0.69, 2);
    scene.add(light, light.target);
    return light;
  });
  const keys = spots.slice(0, 2);
  const assignments = new Map();
  for (const key of keys) {
    key.castShadow = true;
    key.shadow.autoUpdate = false;
    key.shadow.mapSize.set(640, 640);
    key.shadow.camera.near = 0.18;
    key.shadow.bias = -0.00016;
    key.shadow.normalBias = 0.014;
  }
  const center = new Vector3();
  const next = new Vector3();
  const cast = new Vector3();
  const previous = new Vector3(Infinity, Infinity, Infinity);
  const heading = new Vector3();
  const previousHeading = new Vector3();
  const testRay = new Raycaster();
  testRay.firstHitOnly = true;
  const hits = [];
  const splashback = fixtures.filter((fixture) => fixture.splashback);
  const barPrep = fixtures.find((fixture) => fixture.barPrep);
  const receptionReflection = fixtures.filter((fixture) => fixture.receptionFill);
  const trackRows = [13.4, 15.0, 18.56].map((row) => fixtures.filter((fixture) =>
    fixture.cafeTrack && Math.abs(fixture.position.z + row) < 0.04));
  const corridorGroups = new Map();
  for (const fixture of fixtures) {
    if (/corridor (?:lighting|spots)|Stair-facing lift gallery \/ Spotlights/i.test(fixture.name)) {
      const key = [fixture.position.x.toFixed(2), fixture.position.y.toFixed(2)].join(':');
      if (!corridorGroups.has(key)) {
        corridorGroups.set(key, []);
      }
      corridorGroups.get(key).push(fixture);
    }
  }
  const rows = (sourceRows, coordinate) => sourceRows.filter((row) => row.length > 1).map((row) => {
    row.sort((a, b) => a.position[coordinate] - b.position[coordinate]);
    const first = row[0], last = row.at(-1);
    const rowAxis = last.position.clone().sub(first.position);
    const distance = rowAxis.length();
    return {
      ...first, rowAxis: rowAxis.normalize(), distance, interval: distance / (row.length - 1),
      count: row.length - 1, constituents: row,
    };
  });
  const corridorReflectors = rows([...corridorGroups.values()], 'z');
  const cafeReflectors = rows(trackRows, 'x');
  const cafe = metadata.room_layout.find((room) => room.name === 'Café and shared dining');
  let previousHigh;
  let previousDoorAngle;
  let previousInteraction;

  function illuminates(fixture, collision) {
    cast.subVectors(fixture.position, center);
    const distance = cast.length();
    if (distance > 10.2) {
      return false;
    }
    hits.length = 0;
    testRay.set(center, cast.normalize());
    testRay.near = 0.075;
    testRay.far = distance - 0.16;
    testRay.intersectObject(collision, false, hits);
    return hits.length === 0;
  }

  function placeSpot(light, fixture, multiplier = 1) {
    const changed = assignments.get(light) !== fixture;
    light.intensity = fixture ? Math.min(34, 3.0 + fixture.power * 0.45) * multiplier : 0;
    if (fixture && changed) {
      light.position.copy(fixture.position);
      light.target.position.copy(fixture.position).add(fixture.direction);
      light.color.copy(fixture.color);
      light.distance = fixture.strip ? 6.2 : 7.8;
      if (light.castShadow) {
        light.shadow.radius = 1.5 + Math.min(fixture.width, 0.65) * 2.0;
        light.shadow.needsUpdate = true;
      }
    }
    assignments.set(light, fixture);
  }

  return function update(feet, camera, collision, highQuality, doors, interaction) {
    camera.getWorldDirection(heading);
    const doorAngle = doors.reduce((angle, door) => angle + Math.abs(door.angle), 0);
    const doorMoved = previousDoorAngle !== undefined && Math.abs(doorAngle - previousDoorAngle) > 0.016;
    previousDoorAngle = doorAngle;
    const roomChanged = previousInteraction !== interaction;
    previousInteraction = interaction;
    if (highQuality && (doorMoved || roomChanged)) {
      for (const key of keys) {
        key.shadow.needsUpdate = true;
      }
    }
    if (feet.distanceToSquared(previous) < 0.045 && heading.dot(previousHeading) > 0.97
        && previousHigh === highQuality && !roomChanged) {
      return;
    }
    previous.copy(feet);
    previousHeading.copy(heading);
    previousHigh = highQuality;
    center.copy(feet).y += 1.28;
    next.copy(center).addScaledVector(heading, 3.8);
    for (const fixture of fixtures) {
      const rise = fixture.position.y - center.y;
      const near = fixture.position.distanceToSquared(center);
      const inView = fixture.position.distanceToSquared(next) + 4.5;
      fixture.score = Math.min(near, inView) + rise * rise * 2.35;
    }
    fixtures.sort((a, b) => a.score - b.score);
    const visible = [];
    for (const fixture of fixtures.slice(0, 28)) {
      if (illuminates(fixture, collision)) {
        visible.push(fixture);
      }
      if (visible.length >= 15) {
        break;
      }
    }
    const used = new Set();
    if (highQuality) {
      for (const key of keys) {
        const candidate = visible.find((fixture) => !used.has(fixture) && !fixture.strip
          && fixture.direction.y < -0.26);
        const previousFixture = assignments.get(key);
        const retained = previousFixture && !used.has(previousFixture) && visible.includes(previousFixture)
          && (!candidate || previousFixture.score < candidate.score + 2.5);
        const fixture = retained ? previousFixture : candidate;
        placeSpot(key, fixture);
        used.add(fixture);
      }
    }
    const [west, east, south, north] = cafe.bounds_blender_xy_m;
    const showSplashback = feet.y > metadata.levels[1].elevation_m - 0.14
      && feet.x > west - 0.85 && feet.x < east && -feet.z > south && -feet.z < north;
    // These recorded insets still light the bar wall when the cabinet edges mask the lamp itself.
    const cafeLights = barPrep ? [barPrep, ...[...splashback].sort((a, b) => a.score - b.score)] : splashback;
    const linear = highQuality ? (showSplashback ? cafeLights
      : visible.filter((fixture) => fixture.strip && !used.has(fixture))) : [];
    spill.forEach((light, index) => {
      light.visible = highQuality;
      const fixture = linear[index];
      if (!fixture) {
        light.intensity = 0;
        return;
      }
      used.add(fixture);
      light.position.copy(fixture.position);
      light.quaternion.copy(fixture.rotation);
      light.color.copy(fixture.color);
      light.width = fixture.width;
      light.height = fixture.height;
      light.intensity = Math.min(fixture.barPrep ? 22 : fixture.splashback ? 50 : 32,
        fixture.power * 0.33 / (light.width * light.height));
    });
    const regular = [];
    if (showSplashback) {
      // The three parallel authored rows remain visible down the entire dining room.
      const ahead = feet.x + heading.x * 7.0;
      for (const row of trackRows) {
        let fixture;
        let nearest = Infinity;
        for (const source of row) {
          const distance = Math.abs(source.position.x - ahead);
          if (!used.has(source) && distance < nearest) {
            fixture = source;
            nearest = distance;
          }
        }
        if (fixture) {
          regular.push(fixture);
          used.add(fixture);
        }
      }
    }
    regular.push(...visible.filter((fixture) => !used.has(fixture)));
    const reflectors = showSplashback ? [...(barPrep ? [barPrep] : []), ...cafeReflectors]
      : corridorReflectors.filter((source) => Math.abs(feet.x - source.position.x) < 1.38
        && source.position.y - feet.y > 1.6 && source.position.y - feet.y < 3.1
        && feet.z > source.position.z - 1.8 && feet.z < source.position.z + source.distance + 1.8);
    if (feet.y < 0.3 && feet.x > -11.16 && feet.x < -8.85 && feet.z > -26.38 && feet.z < -20.34) {
      // The reception area sources are off-screen from the lift gallery but visible to the steel.
      reflectors.push(...receptionReflection);
    }
    const covered = new Set(reflectors.flatMap((source) => source.constituents ?? [source]));
    const nearReflectors = visible.filter((fixture) => !covered.has(fixture));
    updateSurfaceEmitters([...reflectors, ...nearReflectors], highQuality);
    const first = highQuality ? keys.length : 0;
    for (let index = first; index < spots.length; index++) {
      placeSpot(spots[index], regular[index - first], highQuality ? 0.72 : 0.75);
    }
  };
}
