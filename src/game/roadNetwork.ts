import * as THREE from 'three';
import {
  HIGHWAY_WAYPOINTS,
  ROAD_HALF_WIDTH,
  ROAD_WIDTH,
  minDistanceToWaypoints,
  computeTerrainHeight,
} from './vehicleMath';
import { ProceduralTextures } from './textures';

export interface SpeedGate {
  position: THREE.Vector3;
  tangent: THREE.Vector3;
  radius: number;
  cooldown: number;
}

export interface RoadSample {
  x: number;
  z: number;
  rx: number; // unit right vector X
  rz: number; // unit right vector Z
  tx: number; // unit tangent vector X
  tz: number; // unit tangent vector Z
}

export interface WorldEnvironment {
  group: THREE.Group;
  curve: THREE.CatmullRomCurve3;
  roadLength: number;
  roadMat: THREE.MeshPhysicalMaterial;
  lampEmissiveMat: THREE.MeshStandardMaterial;
  neonMaterials: THREE.MeshStandardMaterial[];
  lampConeMat: THREE.ShaderMaterial;
  towerFacadeMats: THREE.MeshStandardMaterial[];
  glowSprites: THREE.Sprite[];
  roadSamples: RoadSample[];
  speedGates: SpeedGate[];
  minimapPoints: Array<{ x: number; z: number }>;
  colliders: Array<{ x: number; z: number; radius: number; label: string }>;
  spawnPosition: THREE.Vector3;
  spawnRotationY: number;
  setWetNightMode: (isNight: boolean, isWet: boolean, lampIntensity: number) => void;
  update: (dt: number, elapsedSec: number) => void;
  dispose: () => void;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createLampVolumetricMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xffcfa0) },
      uOpacity: { value: 0.2 },
    },
    vertexShader: `
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        vUv = uv;
        vec4 mvPos = modelViewMatrix * vec4(position, 1.0);
        vViewPos = -mvPos.xyz;
        vNormalView = normalize(normalMatrix * normal);
        gl_Position = projectionMatrix * mvPos;
      }
    `,
    fragmentShader: `
      uniform vec3 uColor;
      uniform float uOpacity;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        float fresnel = abs(dot(normalize(vNormalView), normalize(vViewPos)));
        float edge = pow(fresnel, 1.5);
        float vertical = smoothstep(0.0, 0.9, vUv.y) * smoothstep(1.0, 0.72, vUv.y);
        float alpha = edge * vertical * uOpacity;
        gl_FragColor = vec4(uColor * alpha * 1.4, alpha);
      }
    `,
  });
}

export function buildOpenWorld(textures: ProceduralTextures): WorldEnvironment {
  const group = new THREE.Group();
  const disposables: Array<{ dispose: () => void }> = [];
  const colliders: WorldEnvironment['colliders'] = [];
  const speedGates: SpeedGate[] = [];
  const neonMaterials: THREE.MeshStandardMaterial[] = [];
  const glowSprites: THREE.Sprite[] = [];
  const towerFacadeMats: THREE.MeshStandardMaterial[] = [];

  // Smooth closed-loop highway spline
  const controlPts = HIGHWAY_WAYPOINTS.map(([x, z]) => new THREE.Vector3(x, 0, z));
  const curve = new THREE.CatmullRomCurve3(controlPts, true, 'catmullrom', 0.45);
  const roadLength = curve.getLength();
  const segments = 260;

  // Dense centerline samples used for continuous solid guardrail containment physics
  const roadSamples: RoadSample[] = [];
  const up = new THREE.Vector3(0, 1, 0);
  const p = new THREE.Vector3();
  const tan = new THREE.Vector3();
  const right = new THREE.Vector3();
  for (let i = 0; i < 240; i++) {
    const t = i / 240;
    curve.getPointAt(t, p);
    curve.getTangentAt(t, tan).normalize();
    right.crossVectors(tan, up).normalize();
    roadSamples.push({ x: p.x, z: p.z, rx: right.x, rz: right.z, tx: tan.x, tz: tan.z });
  }

  // Minimap polyline
  const minimapPoints: Array<{ x: number; z: number }> = [];
  for (let i = 0; i <= 120; i++) {
    const mp = curve.getPointAt(i / 120);
    minimapPoints.push({ x: mp.x, z: mp.z });
  }

  // 1. Vast rolling valley & mountain rim terrain
  const terrainSize = 980;
  const terrainSegs = 112;
  const terrainGeo = new THREE.PlaneGeometry(terrainSize, terrainSize, terrainSegs, terrainSegs);
  terrainGeo.rotateX(-Math.PI / 2);
  const posAttr = terrainGeo.attributes.position;
  const colors = new Float32Array(posAttr.count * 3);
  const cGrass = new THREE.Color(0x283520);
  const cDry = new THREE.Color(0x3a372a);
  const cRock = new THREE.Color(0x2c303a);
  const cTmp = new THREE.Color();

  for (let i = 0; i < posAttr.count; i++) {
    const x = posAttr.getX(i);
    const z = posAttr.getZ(i);
    const dRoad = minDistanceToWaypoints(x, z);
    let y = computeTerrainHeight(x, z, dRoad);
    if (dRoad < ROAD_HALF_WIDTH + 0.5) {
      y = -0.06; // Shallow depression strictly beneath road ribbon so mirror plane never spills outside guardrails
    }
    posAttr.setY(i, y);

    const hRock = THREE.MathUtils.clamp((y - 14) / 34, 0, 1);
    const dryMix = THREE.MathUtils.clamp((Math.sin(x * 0.025) * Math.cos(z * 0.025) + 1) * 0.5, 0, 1);
    cTmp.copy(cGrass).lerp(cDry, dryMix * 0.5).lerp(cRock, hRock);
    colors[i * 3] = cTmp.r;
    colors[i * 3 + 1] = cTmp.g;
    colors[i * 3 + 2] = cTmp.b;
  }
  terrainGeo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  terrainGeo.computeVertexNormals();
  disposables.push(terrainGeo);

  const terrainMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.terrainMap,
    bumpMap: textures.terrainBump,
    bumpScale: 0.45,
    vertexColors: true,
    roughness: 0.94,
    metalness: 0.04,
  });
  disposables.push(terrainMat);

  const terrainMesh = new THREE.Mesh(terrainGeo, terrainMat);
  terrainMesh.receiveShadow = true;
  group.add(terrainMesh);

  // 2. Sculpted wet asphalt highway ribbon with puddle alpha cutout over planar Reflector mirror!
  const roadVerts: number[] = [];
  const roadNormals: number[] = [];
  const roadUVs: number[] = [];
  const roadIndices: number[] = [];

  const curbVerts: number[] = [];
  const curbUVs: number[] = [];
  const curbIndices: number[] = [];

  for (let i = 0; i <= segments; i++) {
    const t = i / segments;
    curve.getPointAt(t, p);
    curve.getTangentAt(t, tan).normalize();
    right.crossVectors(tan, up).normalize();

    const lx = p.x - right.x * ROAD_HALF_WIDTH;
    const lz = p.z - right.z * ROAD_HALF_WIDTH;
    const rx = p.x + right.x * ROAD_HALF_WIDTH;
    const rz = p.z + right.z * ROAD_HALF_WIDTH;

    roadVerts.push(lx, 0.04, lz, rx, 0.04, rz);
    roadNormals.push(0, 1, 0, 0, 1, 0);
    const vCoord = (t * roadLength) / 14;
    roadUVs.push(0, vCoord, 1, vCoord);

    const curbW = 0.85;
    for (const side of [-1, 1]) {
      const inner = ROAD_HALF_WIDTH;
      const outer = ROAD_HALF_WIDTH + curbW;
      const ix = p.x + right.x * inner * side;
      const iz = p.z + right.z * inner * side;
      const ox = p.x + right.x * outer * side;
      const oz = p.z + right.z * outer * side;
      curbVerts.push(ix, 0.06, iz, ox, 0.01, oz);
      curbUVs.push(0, (t * roadLength) / 4.2, 1, (t * roadLength) / 4.2);
    }

    if (i < segments) {
      const b = i * 2;
      roadIndices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);

      const cb = i * 4;
      curbIndices.push(cb, cb + 4, cb + 1, cb + 1, cb + 4, cb + 5);
      curbIndices.push(cb + 2, cb + 3, cb + 6, cb + 3, cb + 7, cb + 6);
    }
  }

  const roadGeo = new THREE.BufferGeometry();
  roadGeo.setAttribute('position', new THREE.Float32BufferAttribute(roadVerts, 3));
  roadGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roadNormals, 3));
  roadGeo.setAttribute('uv', new THREE.Float32BufferAttribute(roadUVs, 2));
  roadGeo.setIndex(roadIndices);
  disposables.push(roadGeo);

  // Clearcoat wet asphalt with puddle alpha windows so real planar Reflector shines through rain puddles
  const roadMat = new THREE.MeshPhysicalMaterial({
    color: 0xffffff,
    map: textures.asphaltMap,
    bumpMap: textures.asphaltBump,
    bumpScale: 0.075,
    roughnessMap: textures.asphaltRough,
    roughness: 0.36,
    metalness: 0.25,
    clearcoat: 1.0,
    clearcoatRoughness: 0.1,
    alphaMap: textures.puddleAlpha,
    transparent: true,
    opacity: 0.96,
    envMapIntensity: 1.35,
    side: THREE.DoubleSide,
  });
  disposables.push(roadMat);

  const roadMesh = new THREE.Mesh(roadGeo, roadMat);
  roadMesh.receiveShadow = true;
  roadMesh.renderOrder = 2;
  group.add(roadMesh);

  const curbGeo = new THREE.BufferGeometry();
  curbGeo.setAttribute('position', new THREE.Float32BufferAttribute(curbVerts, 3));
  curbGeo.setAttribute('uv', new THREE.Float32BufferAttribute(curbUVs, 2));
  curbGeo.setIndex(curbIndices);
  curbGeo.computeVertexNormals();
  disposables.push(curbGeo);

  const curbMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    map: textures.curbMap,
    roughness: 0.45,
    metalness: 0.08,
  });
  disposables.push(curbMat);
  const curbMesh = new THREE.Mesh(curbGeo, curbMat);
  curbMesh.receiveShadow = true;
  group.add(curbMesh);

  // 3. Continuous metallic W-beam guardrails (solid physical containment enforced via roadSamples!)
  const railMat = new THREE.MeshStandardMaterial({
    color: 0xb8c2d0,
    metalness: 0.88,
    roughness: 0.28,
  });
  const postMat = new THREE.MeshStandardMaterial({
    color: 0x3b4452,
    metalness: 0.78,
    roughness: 0.48,
  });
  disposables.push(railMat, postMat);

  const railOffset = ROAD_HALF_WIDTH + 1.25;
  const postCountPerSide = 96;
  const postGeo = new THREE.CylinderGeometry(0.075, 0.09, 0.92, 6);
  const postInst = new THREE.InstancedMesh(postGeo, postMat, postCountPerSide * 2);
  postInst.receiveShadow = true;
  disposables.push(postGeo);

  const dummy = new THREE.Object3D();
  let pIdx = 0;

  for (const side of [-1, 1]) {
    const railPts: THREE.Vector3[] = [];
    for (let i = 0; i < segments; i++) {
      const t = i / segments;
      curve.getPointAt(t, p);
      curve.getTangentAt(t, tan).normalize();
      right.crossVectors(tan, up).normalize();
      railPts.push(new THREE.Vector3(p.x + right.x * railOffset * side, 0.65, p.z + right.z * railOffset * side));
    }
    const railCurve = new THREE.CatmullRomCurve3(railPts, true);
    const railGeo = new THREE.TubeGeometry(railCurve, 220, 0.16, 6, true);
    disposables.push(railGeo);
    const railMesh = new THREE.Mesh(railGeo, railMat);
    railMesh.receiveShadow = true;
    group.add(railMesh);

    for (let i = 0; i < postCountPerSide; i++) {
      const t = i / postCountPerSide;
      curve.getPointAt(t, p);
      curve.getTangentAt(t, tan).normalize();
      right.crossVectors(tan, up).normalize();
      dummy.position.set(p.x + right.x * railOffset * side, 0.45, p.z + right.z * railOffset * side);
      dummy.rotation.set(0, Math.atan2(tan.x, tan.z), 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      postInst.setMatrixAt(pIdx++, dummy.matrix);
    }
  }
  postInst.instanceMatrix.needsUpdate = true;
  postInst.computeBoundingSphere();
  group.add(postInst);

  // Instanced glowing neon chevron markers along highway curves
  const chevronCount = 64;
  const chevronGeo = new THREE.ConeGeometry(0.28, 0.65, 3);
  chevronGeo.rotateZ(-Math.PI / 2);
  const chevronMat = new THREE.MeshStandardMaterial({
    color: 0xf59e0b,
    emissive: 0xf59e0b,
    emissiveIntensity: 1.35,
    roughness: 0.25,
  });
  neonMaterials.push(chevronMat);
  disposables.push(chevronGeo, chevronMat);
  const chevronInst = new THREE.InstancedMesh(chevronGeo, chevronMat, chevronCount);
  for (let i = 0; i < chevronCount; i++) {
    const t = i / chevronCount;
    const side = i % 2 === 0 ? 1 : -1;
    curve.getPointAt(t, p);
    curve.getTangentAt(t, tan).normalize();
    right.crossVectors(tan, up).normalize();
    dummy.position.set(p.x + right.x * (railOffset + 0.3) * side, 1.15, p.z + right.z * (railOffset + 0.3) * side);
    dummy.rotation.set(0, Math.atan2(tan.x, tan.z), 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    chevronInst.setMatrixAt(i, dummy.matrix);
  }
  chevronInst.instanceMatrix.needsUpdate = true;
  chevronInst.computeBoundingSphere();
  group.add(chevronInst);

  // 4. Modern curved highway street lamps + volumetric mist light cones!
  const lampCount = 44;
  const lampPoleMat = new THREE.MeshStandardMaterial({
    color: 0x1d232d,
    metalness: 0.85,
    roughness: 0.32,
  });
  const lampEmissiveMat = new THREE.MeshStandardMaterial({
    color: 0xfff3d6,
    emissive: 0xffd28a,
    emissiveIntensity: 1.85,
    roughness: 0.2,
    metalness: 0.05,
  });
  const lampConeMat = createLampVolumetricMaterial();
  disposables.push(lampPoleMat, lampEmissiveMat, lampConeMat);

  const poleGeo = new THREE.CylinderGeometry(0.11, 0.2, 8.8, 8);
  const armGeo = new THREE.CylinderGeometry(0.06, 0.08, 3.3, 6);
  armGeo.rotateZ(Math.PI / 2);
  const headGeo = new THREE.CylinderGeometry(0.32, 0.42, 0.22, 8);
  const coneGeo = new THREE.ConeGeometry(4.8, 8.5, 14, 1, true);

  const poleInst = new THREE.InstancedMesh(poleGeo, lampPoleMat, lampCount);
  const armInst = new THREE.InstancedMesh(armGeo, lampPoleMat, lampCount);
  const headInst = new THREE.InstancedMesh(headGeo, lampEmissiveMat, lampCount);
  disposables.push(poleGeo, armGeo, headGeo, coneGeo);

  for (let i = 0; i < lampCount; i++) {
    const t = i / lampCount;
    const side = i % 2 === 0 ? 1 : -1;
    curve.getPointAt(t, p);
    curve.getTangentAt(t, tan).normalize();
    right.crossVectors(tan, up).normalize();

    const bx = p.x + right.x * (ROAD_HALF_WIDTH + 2.55) * side;
    const bz = p.z + right.z * (ROAD_HALF_WIDTH + 2.55) * side;
    const yaw = Math.atan2(-right.x * side, -right.z * side) - Math.PI / 2;

    dummy.position.set(bx, 4.4, bz);
    dummy.rotation.set(0, yaw, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    poleInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(bx - right.x * side * 1.45, 8.65, bz - right.z * side * 1.45);
    dummy.rotation.set(0, yaw, 0);
    dummy.updateMatrix();
    armInst.setMatrixAt(i, dummy.matrix);

    const hx = bx - right.x * side * 2.85;
    const hz = bz - right.z * side * 2.85;
    dummy.position.set(hx, 8.52, hz);
    dummy.rotation.set(0, yaw, 0);
    dummy.updateMatrix();
    headInst.setMatrixAt(i, dummy.matrix);

    // Every second lamp casts a volumetric atmospheric shaft & additive glow halo (keeps draw calls clean!)
    if (i % 2 === 0) {
      const cone = new THREE.Mesh(coneGeo, lampConeMat);
      cone.position.set(hx, 4.2, hz);
      cone.renderOrder = 4;
      group.add(cone);

      const haloMat = new THREE.SpriteMaterial({
        map: textures.glowSprite,
        color: i % 4 === 0 ? 0xffcb88 : 0x38bdf8,
        transparent: true,
        opacity: 0.2,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      disposables.push(haloMat);
      const halo = new THREE.Sprite(haloMat);
      halo.position.set(hx, 8.45, hz);
      halo.scale.set(2.8, 2.8, 1);
      group.add(halo);
      glowSprites.push(halo);
    }
  }
  poleInst.instanceMatrix.needsUpdate = true;
  armInst.instanceMatrix.needsUpdate = true;
  headInst.instanceMatrix.needsUpdate = true;
  poleInst.computeBoundingSphere();
  armInst.computeBoundingSphere();
  headInst.computeBoundingSphere();
  group.add(poleInst, armInst, headInst);

  // 5. Landmark Neon Speed-Gate Arches (with solid pillar colliders!)
  const archTs = [0.045, 0.34, 0.67];
  const archMat = new THREE.MeshStandardMaterial({
    color: 0x0f141e,
    metalness: 0.85,
    roughness: 0.25,
  });
  const archColors = [0xff2e97, 0x00f0ff, 0xf59e0b];
  disposables.push(archMat);

  archTs.forEach((t, idx) => {
    const pos = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const archRight = new THREE.Vector3().crossVectors(tangent, up).normalize();
    const archGroup = new THREE.Group();
    archGroup.position.set(pos.x, 0, pos.z);
    archGroup.rotation.y = Math.atan2(tangent.x, tangent.z);

    const span = ROAD_WIDTH + 6.4;
    const archCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-span * 0.5, 0, 0),
      new THREE.Vector3(-span * 0.45, 7.8, 0),
      new THREE.Vector3(-span * 0.2, 11.4, 0),
      new THREE.Vector3(span * 0.2, 11.4, 0),
      new THREE.Vector3(span * 0.45, 7.8, 0),
      new THREE.Vector3(span * 0.5, 0, 0),
    ]);
    const archGeo = new THREE.TubeGeometry(archCurve, 28, 0.72, 8, false);
    const archMesh = new THREE.Mesh(archGeo, archMat);
    archMesh.castShadow = true;
    archGroup.add(archMesh);
    disposables.push(archGeo);

    const neonHex = archColors[idx % archColors.length];
    const accentMat = new THREE.MeshStandardMaterial({
      color: neonHex,
      emissive: neonHex,
      emissiveIntensity: 3.8,
      roughness: 0.15,
      metalness: 0.1,
    });
    neonMaterials.push(accentMat);
    disposables.push(accentMat);

    const trimCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(-span * 0.46, 0.6, 0.74),
      new THREE.Vector3(-span * 0.41, 7.6, 0.74),
      new THREE.Vector3(-span * 0.18, 10.95, 0.74),
      new THREE.Vector3(span * 0.18, 10.95, 0.74),
      new THREE.Vector3(span * 0.41, 7.6, 0.74),
      new THREE.Vector3(span * 0.46, 0.6, 0.74),
    ]);
    const trimGeo = new THREE.TubeGeometry(trimCurve, 28, 0.18, 6, false);
    archGroup.add(new THREE.Mesh(trimGeo, accentMat));
    disposables.push(trimGeo);

    // Mount glowing Neon Signboard directly across the top of the arch!
    const signTex = textures.neonSigns[idx % textures.neonSigns.length];
    const signMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: signTex,
      emissive: 0xffffff,
      emissiveMap: signTex,
      emissiveIntensity: 2.3,
      roughness: 0.18,
      metalness: 0.1,
    });
    neonMaterials.push(signMat);
    disposables.push(signMat);

    const signGeo = new THREE.PlaneGeometry(11.6, 4.2);
    disposables.push(signGeo);
    for (const face of [-1, 1]) {
      const signMesh = new THREE.Mesh(signGeo, signMat);
      signMesh.position.set(0, 10.6, face * 0.88);
      if (face === -1) signMesh.rotation.y = Math.PI;
      archGroup.add(signMesh);
    }

    // Soft additive neon halo spanning the arch sign
    const signHaloMat = new THREE.SpriteMaterial({
      map: textures.glowSprite,
      color: neonHex,
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposables.push(signHaloMat);
    const signHalo = new THREE.Sprite(signHaloMat);
    signHalo.position.set(0, 10.6, 0);
    signHalo.scale.set(14, 6, 1);
    archGroup.add(signHalo);
    glowSprites.push(signHalo);

    // Dual angled support fins with solid pillar collision circles
    const finGeo = new THREE.CylinderGeometry(0.45, 1.05, 8.2, 6);
    disposables.push(finGeo);
    for (const s of [-1, 1]) {
      const fin = new THREE.Mesh(finGeo, archMat);
      fin.position.set(s * (span * 0.5 - 0.1), 4.0, -0.5);
      fin.rotation.z = s * 0.12;
      archGroup.add(fin);

      colliders.push({
        x: pos.x + archRight.x * s * (span * 0.5 - 0.2),
        z: pos.z + archRight.z * s * (span * 0.5 - 0.2),
        radius: 1.15,
        label: 'Arch Pillar',
      });
    }

    group.add(archGroup);
    speedGates.push({
      position: pos.clone(),
      tangent: tangent.clone(),
      radius: ROAD_HALF_WIDTH + 1.5,
      cooldown: 0,
    });
  });

  // 6. Roadside Neon Billboards + Solid Impact Barrier Drums (gives clear stopping test targets!)
  const billboardTs = [0.025, 0.14, 0.26, 0.46, 0.58, 0.78, 0.91];
  const bbPoleGeo = new THREE.CylinderGeometry(0.24, 0.34, 6.2, 8);
  const bbBoardGeo = new THREE.BoxGeometry(8.6, 3.2, 0.35);
  disposables.push(bbPoleGeo, bbBoardGeo);
  billboardTs.forEach((t, idx) => {
    const pos = curve.getPointAt(t);
    const tangent = curve.getTangentAt(t).normalize();
    const bbRight = new THREE.Vector3().crossVectors(tangent, up).normalize();
    const side = idx % 2 === 0 ? -1 : 1;
    const bx = pos.x + bbRight.x * (ROAD_HALF_WIDTH + 8.6) * side;
    const bz = pos.z + bbRight.z * (ROAD_HALF_WIDTH + 8.6) * side;

    const bbGroup = new THREE.Group();
    bbGroup.position.set(bx, 0, bz);
    bbGroup.rotation.y = Math.atan2(-tangent.x, -tangent.z) + side * -0.25;

    const pole = new THREE.Mesh(bbPoleGeo, archMat);
    pole.position.set(0, 3.0, -0.32);
    bbGroup.add(pole);

    const tex = textures.neonSigns[(idx + 1) % textures.neonSigns.length];
    const bMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex,
      emissive: 0xffffff,
      emissiveMap: tex,
      emissiveIntensity: 2.6,
      roughness: 0.2,
    });
    neonMaterials.push(bMat);
    disposables.push(bMat);

    const board = new THREE.Mesh(bbBoardGeo, [archMat, archMat, archMat, archMat, bMat, bMat]);
    board.position.y = 7.6;
    bbGroup.add(board);

    const haloMat = new THREE.SpriteMaterial({
      map: textures.glowSprite,
      color: archColors[idx % archColors.length],
      transparent: true,
      opacity: 0.16,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    disposables.push(haloMat);
    const halo = new THREE.Sprite(haloMat);
    halo.position.set(0, 7.6, 0.5);
    halo.scale.set(10, 4.8, 1);
    bbGroup.add(halo);
    glowSprites.push(halo);

    group.add(bbGroup);
    colliders.push({ x: bx, z: bz, radius: 1.0, label: 'Billboard Pole' });
  });

  // Add glowing solid safety chicane bollards along the shoulder bay ahead of spawn so player can see & hit solid props
  const barrelGeo = new THREE.CylinderGeometry(0.42, 0.48, 1.05, 12);
  const barrelMat = new THREE.MeshStandardMaterial({
    color: 0xf97316,
    emissive: 0xea580c,
    emissiveIntensity: 1.2,
    roughness: 0.35,
  });
  const stripeGeo = new THREE.CylinderGeometry(0.46, 0.47, 0.22, 12);
  const stripeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xffffff,
    emissiveIntensity: 1.6,
  });
  disposables.push(barrelGeo, barrelMat, stripeGeo, stripeMat);
  for (const bt of [0.022, 0.08, 0.22, 0.52]) {
    const bp = curve.getPointAt(bt);
    const bTan = curve.getTangentAt(bt).normalize();
    const bRight = new THREE.Vector3().crossVectors(bTan, up).normalize();
    for (const laneOff of [-6.8, 0, 6.8]) {
      if (bt === 0.022 && laneOff === 0) continue; // keep center clear for clean launch!
      const ox = bp.x + bRight.x * laneOff;
      const oz = bp.z + bRight.z * laneOff;
      // Only place single edge-of-lane chicane drums on outer spots so driving feels exciting and spacious
      if (laneOff !== 0 && bt === 0.022) {
        const bg = new THREE.Group();
        bg.position.set(ox, 0.52, oz);
        bg.add(new THREE.Mesh(barrelGeo, barrelMat));
        const st = new THREE.Mesh(stripeGeo, stripeMat);
        st.position.y = 0.22;
        bg.add(st);
        group.add(bg);
        colliders.push({ x: ox, z: oz, radius: 0.72, label: 'Safety Barrier' });
      }
    }
  }

  // 7. Modern architectural neon-accented glass towers in central valley plaza
  const cityGroup = new THREE.Group();
  const cityRand = mulberry32(2026);
  const towerPositions: Array<[number, number, number, number, number]> = [
    [0, -10, 26, 84, 22],
    [34, -22, 20, 62, 20],
    [-34, -18, 22, 68, 18],
    [22, 34, 18, 54, 18],
    [-26, 36, 24, 48, 20],
    [66, 8, 20, 44, 18],
    [-64, 14, 18, 50, 16],
    [4, -56, 28, 42, 18],
    [52, -56, 18, 58, 16],
    [-54, -52, 20, 64, 16],
    [4, 72, 22, 38, 18],
    [56, 62, 18, 36, 16],
    [-58, 66, 18, 44, 16],
    // Dramatic distant skyline towers framing the spawn straightaway horizon!
    [138, -172, 24, 78, 22],
    [98, -186, 20, 60, 18],
    [168, -142, 22, 68, 20],
  ];

  const roofTrimMat = new THREE.MeshStandardMaterial({
    color: 0x0e131d,
    metalness: 0.82,
    roughness: 0.3,
  });
  const glassCapMat = new THREE.MeshStandardMaterial({
    color: 0x3b4e68,
    metalness: 0.9,
    roughness: 0.16,
  });
  disposables.push(roofTrimMat, glassCapMat);

  towerPositions.forEach(([x, z, w, h, d], idx) => {
    const tex = textures.buildingMaps[idx % textures.buildingMaps.length];
    const facadeMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      map: tex,
      emissive: 0xffffff,
      emissiveMap: tex,
      emissiveIntensity: 1.15,
      metalness: 0.65,
      roughness: 0.22,
    });
    towerFacadeMats.push(facadeMat);
    disposables.push(facadeMat);

    const bGroup = new THREE.Group();
    const groundY = computeTerrainHeight(x, z, minDistanceToWaypoints(x, z));
    bGroup.position.set(x, groundY, z);
    bGroup.rotation.y = (cityRand() - 0.5) * 0.22;

    const podGeo = new THREE.BoxGeometry(w * 1.18, 6, d * 1.18);
    const pod = new THREE.Mesh(podGeo, roofTrimMat);
    pod.position.y = 3;
    pod.receiveShadow = true;
    bGroup.add(pod);
    disposables.push(podGeo);

    const shaftGeo = new THREE.BoxGeometry(w, h, d);
    const shaft = new THREE.Mesh(shaftGeo, facadeMat);
    shaft.position.y = 6 + h * 0.5;
    shaft.castShadow = true;
    shaft.receiveShadow = true;
    bGroup.add(shaft);
    disposables.push(shaftGeo);

    // Glowing vertical neon corner accents (bloom + mirror sharply on wet road!)
    const stripHex = archColors[idx % archColors.length];
    const stripMat = new THREE.MeshStandardMaterial({
      color: stripHex,
      emissive: stripHex,
      emissiveIntensity: 3.4,
    });
    neonMaterials.push(stripMat);
    disposables.push(stripMat);
    const stripGeo = new THREE.CylinderGeometry(0.28, 0.28, h * 0.96, 6);
    disposables.push(stripGeo);
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        if ((sx + sz) === 0) continue; // alternate diagonal corners for architectural rhythm
        const st = new THREE.Mesh(stripGeo, stripMat);
        st.position.set(sx * (w * 0.5 + 0.12), 6 + h * 0.5, sz * (d * 0.5 + 0.12));
        bGroup.add(st);
      }
    }

    const crownH = 4 + cityRand() * 8;
    const crownGeo = new THREE.BoxGeometry(w * 0.68, crownH, d * 0.68);
    const crown = new THREE.Mesh(crownGeo, glassCapMat);
    crown.position.y = 6 + h + crownH * 0.5;
    bGroup.add(crown);
    disposables.push(crownGeo);

    if (h >= 55) {
      const spireGeo = new THREE.CylinderGeometry(0.18, 0.55, 18, 8);
      const spire = new THREE.Mesh(spireGeo, archMat);
      spire.position.y = 6 + h + crownH + 9;
      bGroup.add(spire);
      disposables.push(spireGeo);

      const beaconGeo = new THREE.SphereGeometry(0.65, 8, 8);
      const beacon = new THREE.Mesh(beaconGeo, stripMat);
      beacon.position.y = 6 + h + crownH + 18;
      bGroup.add(beacon);
      disposables.push(beaconGeo);
    }

    cityGroup.add(bGroup);
    colliders.push({ x, z, radius: Math.max(w, d) * 0.64, label: 'City Tower' });
  });
  group.add(cityGroup);

  // 8. Layered realistic pine/cypress trees (InstancedMesh + solid trunk colliders!)
  const treeRand = mulberry32(7733);
  const treePositions: Array<{ x: number; y: number; z: number; s: number; rot: number; tint: number }> = [];
  let attempts = 0;
  while (treePositions.length < 240 && attempts < 2200) {
    attempts++;
    const angle = treeRand() * Math.PI * 2;
    const rad = 60 + treeRand() * 260;
    const x = Math.cos(angle) * rad;
    const z = Math.sin(angle) * rad;
    const dRoad = minDistanceToWaypoints(x, z);
    if (dRoad < ROAD_HALF_WIDTH + 8.5) continue;
    if (Math.hypot(x, z) < 82) continue;
    const y = computeTerrainHeight(x, z, dRoad);
    if (y > 38) continue;
    treePositions.push({
      x,
      y,
      z,
      s: 0.78 + treeRand() * 0.62,
      rot: treeRand() * Math.PI * 2,
      tint: treeRand(),
    });
  }

  const trunkGeo = new THREE.CylinderGeometry(0.22, 0.44, 5.2, 6);
  const tier1Geo = new THREE.ConeGeometry(2.65, 4.8, 7);
  const tier2Geo = new THREE.ConeGeometry(2.05, 4.2, 7);
  const tier3Geo = new THREE.ConeGeometry(1.38, 3.6, 7);

  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x3b2a1c, roughness: 0.96, metalness: 0.0 });
  const leafMat = new THREE.MeshStandardMaterial({ color: 0x4b623f, roughness: 0.95, metalness: 0.0 });
  disposables.push(trunkGeo, tier1Geo, tier2Geo, tier3Geo, trunkMat, leafMat);

  const tCount = treePositions.length;
  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, tCount);
  const tier1Inst = new THREE.InstancedMesh(tier1Geo, leafMat, tCount);
  const tier2Inst = new THREE.InstancedMesh(tier2Geo, leafMat, tCount);
  const tier3Inst = new THREE.InstancedMesh(tier3Geo, leafMat, tCount);
  const leafColor = new THREE.Color();

  treePositions.forEach((tp, i) => {
    dummy.position.set(tp.x, tp.y + 0.9 * tp.s, tp.z);
    dummy.rotation.set(0, tp.rot, 0);
    dummy.scale.setScalar(tp.s);
    dummy.updateMatrix();
    trunkInst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tp.x, tp.y + 3.8 * tp.s, tp.z);
    dummy.updateMatrix();
    tier1Inst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tp.x, tp.y + 6.2 * tp.s, tp.z);
    dummy.rotation.set(0, tp.rot + 0.5, 0);
    dummy.updateMatrix();
    tier2Inst.setMatrixAt(i, dummy.matrix);

    dummy.position.set(tp.x, tp.y + 8.4 * tp.s, tp.z);
    dummy.rotation.set(0, tp.rot + 1.1, 0);
    dummy.updateMatrix();
    tier3Inst.setMatrixAt(i, dummy.matrix);

    leafColor.setHSL(0.28 + tp.tint * 0.04, 0.34 + tp.tint * 0.14, 0.16 + tp.tint * 0.07, THREE.SRGBColorSpace);
    tier1Inst.setColorAt(i, leafColor);
    leafColor.offsetHSL(0.01, 0.02, 0.03);
    tier2Inst.setColorAt(i, leafColor);
    leafColor.offsetHSL(0.01, 0.02, 0.03);
    tier3Inst.setColorAt(i, leafColor);

    if (tp.y < 14) {
      colliders.push({ x: tp.x, z: tp.z, radius: 0.65 * tp.s, label: 'Tree' });
    }
  });

  [trunkInst, tier1Inst, tier2Inst, tier3Inst].forEach((inst) => {
    inst.instanceMatrix.needsUpdate = true;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    inst.computeBoundingSphere();
    group.add(inst);
  });

  // 9. Roadside boulders & rock outcrops (solid colliders!)
  const rockCount = 90;
  const rockGeo = new THREE.DodecahedronGeometry(1.4, 1);
  const rockMat = new THREE.MeshStandardMaterial({
    color: 0x5c5248,
    roughness: 0.96,
    metalness: 0.02,
  });
  disposables.push(rockGeo, rockMat);
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  const rockRand = mulberry32(5511);
  let rPlaced = 0;
  let rTries = 0;
  while (rPlaced < rockCount && rTries < 1200) {
    rTries++;
    const a = rockRand() * Math.PI * 2;
    const rad = 115 + rockRand() * 210;
    const rx = Math.cos(a) * rad;
    const rz = Math.sin(a) * rad;
    const dRoad = minDistanceToWaypoints(rx, rz);
    if (dRoad < ROAD_HALF_WIDTH + 6) continue;
    const ry = computeTerrainHeight(rx, rz, dRoad);
    const sx = 0.8 + rockRand() * 2.2;
    dummy.position.set(rx, ry - 0.25, rz);
    dummy.rotation.set(rockRand() * 3, rockRand() * 3, rockRand() * 3);
    dummy.scale.set(sx, 0.5 + rockRand() * 1.1, 0.8 + rockRand() * 2.0);
    dummy.updateMatrix();
    rockInst.setMatrixAt(rPlaced, dummy.matrix);
    const rv = 0.24 + rockRand() * 0.14;
    rockInst.setColorAt(rPlaced, leafColor.setRGB(rv * 1.08, rv * 0.96, rv * 0.85, THREE.SRGBColorSpace));
    if (ry < 12) {
      colliders.push({ x: rx, z: rz, radius: 1.15 * sx, label: 'Boulder' });
    }
    rPlaced++;
  }
  rockInst.count = rPlaced;
  rockInst.instanceMatrix.needsUpdate = true;
  if (rockInst.instanceColor) rockInst.instanceColor.needsUpdate = true;
  rockInst.computeBoundingSphere();
  group.add(rockInst);

  // Spawn point on the straightaway facing the glowing Neon Horizon Arch & skyline!
  const spawnPos = curve.getPointAt(0.0);
  const spawnTan = curve.getTangentAt(0.0).normalize();
  const spawnRight = new THREE.Vector3().crossVectors(spawnTan, up).normalize();
  spawnPos.addScaledVector(spawnRight, 3.6);
  spawnPos.y = 0.68;
  const spawnRotationY = Math.atan2(spawnTan.x, spawnTan.z);

  const setWetNightMode = (isNight: boolean, isWet: boolean, lampIntensity: number) => {
    lampEmissiveMat.emissiveIntensity = lampIntensity;
    lampConeMat.uniforms['uOpacity'].value = isNight ? 0.08 : isWet ? 0.04 : 0.0;
    const neonInt = isNight ? 1.45 : isWet ? 1.1 : 0.45;
    neonMaterials.forEach((m) => {
      m.emissiveIntensity = neonInt;
    });
    const facadeInt = isNight ? 0.62 : isWet ? 0.38 : 0.1;
    towerFacadeMats.forEach((m) => {
      m.emissiveIntensity = facadeInt;
    });
    glowSprites.forEach((s) => {
      s.visible = isNight || isWet;
    });
    // Darken wet tarmac & lower white RoomEnvironment wash so midnight streets stay rich obsidian black!
    terrainMat.envMapIntensity = isNight ? 0.05 : 0.35;
    terrainMat.color.setHex(isNight ? 0x26322b : 0xffffff);
    roadMat.color.setHex(isNight ? 0x4b5568 : isWet ? 0x7d8796 : 0x9aa3b0);
    roadMat.clearcoat = isWet ? 0.28 : 0.0;
    roadMat.roughness = isWet ? 0.58 : 0.92;
    roadMat.metalness = isWet ? 0.12 : 0.04;
    roadMat.envMapIntensity = isNight ? 0.2 : isWet ? 0.28 : 0.3;
    roadMat.roughnessMap = isWet ? textures.asphaltRough : null;
    roadMat.alphaMap = isWet ? textures.puddleAlpha : null;
    roadMat.transparent = isWet;
    roadMat.needsUpdate = true;
  };

  return {
    group,
    curve,
    roadLength,
    roadMat,
    lampEmissiveMat,
    neonMaterials,
    lampConeMat,
    towerFacadeMats,
    glowSprites,
    roadSamples,
    speedGates,
    minimapPoints,
    colliders,
    spawnPosition: spawnPos,
    spawnRotationY,
    setWetNightMode,
    update: (dt: number, elapsedSec: number) => {
      for (const gate of speedGates) {
        if (gate.cooldown > 0) gate.cooldown = Math.max(0, gate.cooldown - dt);
      }
      // Subtle living pulse on neon trim
      const pulse = 0.94 + Math.sin(elapsedSec * 2.8) * 0.06;
      if (neonMaterials.length > 0 && lampConeMat.uniforms['uOpacity'].value > 0.05) {
        neonMaterials[0].emissiveIntensity = 1.45 * pulse;
      }
    },
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}
