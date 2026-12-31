import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { CarPaintOption, WheelDetectionInfo } from './types';
import { ProceduralTextures } from './textures';
import { classifyWheelName } from './vehicleMath';

export interface WheelVisual {
  pivot: THREE.Object3D; // Steers on Y (front wheels) & follows suspension
  spinGroup: THREE.Object3D; // Spins on local X axle
  caliper?: THREE.Object3D; // Stays non-rotating
  isFront: boolean;
  isLeft: boolean;
}

export interface BuiltCarRig {
  root: THREE.Group;
  bodyGroup: THREE.Group;
  paintMaterials: THREE.MeshPhysicalMaterial[];
  brakeLightMat: THREE.MeshStandardMaterial;
  reverseLightMat: THREE.MeshStandardMaterial;
  headlightMat: THREE.MeshStandardMaterial;
  headlightSpots: THREE.SpotLight[];
  godRayMat: THREE.ShaderMaterial | null;
  underglowLight: THREE.PointLight | null;
  steeringWheel: THREE.Object3D | null;
  wheels: WheelVisual[];
  contactShadow: THREE.Mesh;
  wheelRadius: number;
  hasProceduralSuspension: boolean;
  setPaint: (paint: CarPaintOption) => void;
  setHeadlights: (on: boolean) => void;
  setBrakeState: (braking: boolean, reversing: boolean) => void;
  setSteeringVisual: (steerRad: number) => void;
  updateAnimations: (
    wingLift: number,
    wingPitchRad: number,
    brakeHeat: number,
    flameIntensity: number,
    flameLength: number,
    flameBlueMix: number,
    bodyHeaveY: number,
    rpmNorm: number,
    elapsedSec: number
  ) => void;
  rotateModelY?: (deltaRad: number) => void;
  dispose: () => void;
}

function createExhaustFlameShader(disposables: Array<{ dispose: () => void }>): {
  material: THREE.ShaderMaterial;
  geometry: THREE.ConeGeometry;
} {
  const material = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uIntensity: { value: 0 },
      uBlueMix: { value: 0 },
      uTime: { value: 0 },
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
      uniform float uIntensity;
      uniform float uBlueMix;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        float fresnel = abs(dot(normalize(vNormalView), normalize(vViewPos)));
        float core = pow(fresnel, 1.25);
        // Apex is near exhaust (vUv.y = 1.0); fades smoothly toward tip (vUv.y = 0.0)
        float along = smoothstep(0.0, 0.9, vUv.y) * smoothstep(1.0, 0.88, vUv.y);
        float pulse = 0.78 + 0.22 * sin(vUv.y * 24.0 + uTime * 68.0);
        vec3 backfireCol = mix(vec3(1.0, 0.28, 0.02), vec3(1.0, 0.86, 0.35), smoothstep(0.35, 0.95, vUv.y));
        vec3 nitroCol = mix(vec3(0.28, 0.16, 1.0), vec3(0.35, 0.94, 1.0), smoothstep(0.25, 0.92, vUv.y));
        vec3 col = mix(backfireCol, nitroCol, uBlueMix);
        float alpha = core * along * pulse * uIntensity;
        gl_FragColor = vec4(col * (1.2 + alpha * 1.4), alpha);
      }
    `,
  });
  const geometry = new THREE.ConeGeometry(0.115, 1.15, 16, 1, true);
  // Shift apex to z=0 and orient opening rearward (-Z) with rotateX(+PI/2)
  geometry.translate(0, -0.575, 0);
  geometry.rotateX(Math.PI / 2);
  disposables.push(material, geometry);
  return { material, geometry };
}

// Helper to orient extruded side profile so car nose points toward +Z and width is along X
function extrudeCenteredSideProfile(
  shape: THREE.Shape,
  width: number,
  bevelThickness = 0.08,
  bevelSize = 0.06,
  bevelSegments = 5
): THREE.ExtrudeGeometry {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments,
    curveSegments: 24,
  });
  // Center extrusion along Z, then rotate -90 deg around Y so shape +X -> world +Z (forward)
  geo.translate(0, 0, -width * 0.5);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

function createDetailedWheel(
  radius: number,
  width: number,
  isFront: boolean,
  isLeft: boolean,
  tireMat: THREE.MeshStandardMaterial,
  alloyMat: THREE.MeshStandardMaterial,
  darkAlloyMat: THREE.MeshStandardMaterial,
  rotorMat: THREE.MeshStandardMaterial,
  caliperMat: THREE.MeshStandardMaterial,
  disposables: Array<{ dispose: () => void }>
): WheelVisual {
  const pivot = new THREE.Group();
  const spinGroup = new THREE.Group();
  pivot.add(spinGroup);

  const sideSign = isLeft ? 1 : -1;

  // 1. Contoured tire profile via LatheGeometry (axis Y -> rotated to X axle)
  const rInner = radius * 0.68;
  const hw = width * 0.5;
  const tirePts = [
    new THREE.Vector2(rInner, -hw * 0.88),
    new THREE.Vector2(rInner + 0.05, -hw),
    new THREE.Vector2(radius - 0.032, -hw * 0.96),
    new THREE.Vector2(radius, -hw * 0.72),
    new THREE.Vector2(radius + 0.005, 0),
    new THREE.Vector2(radius, hw * 0.72),
    new THREE.Vector2(radius - 0.032, hw * 0.96),
    new THREE.Vector2(rInner + 0.05, hw),
    new THREE.Vector2(rInner, hw * 0.88),
  ];
  const tireGeo = new THREE.LatheGeometry(tirePts, 32);
  tireGeo.rotateZ(Math.PI / 2);
  const tireMesh = new THREE.Mesh(tireGeo, tireMat);
  tireMesh.castShadow = true;
  tireMesh.receiveShadow = true;
  spinGroup.add(tireMesh);
  disposables.push(tireGeo);

  // 2. Deep-dish forged alloy barrel rim via LatheGeometry
  const rimPts = [
    new THREE.Vector2(rInner * 0.88, -hw * 0.82),
    new THREE.Vector2(rInner + 0.015, -hw * 0.82),
    new THREE.Vector2(rInner + 0.018, hw * 0.84),
    new THREE.Vector2(rInner * 0.94, hw * 0.86),
    new THREE.Vector2(rInner * 0.88, hw * 0.62),
  ];
  const rimGeo = new THREE.LatheGeometry(rimPts, 28);
  rimGeo.rotateZ(Math.PI / 2);
  const rimMesh = new THREE.Mesh(rimGeo, darkAlloyMat);
  spinGroup.add(rimMesh);
  disposables.push(rimGeo);

  // Outer machined lip ring
  const lipGeo = new THREE.TorusGeometry(rInner + 0.004, 0.014, 10, 28);
  lipGeo.rotateY(Math.PI / 2);
  const lipMesh = new THREE.Mesh(lipGeo, alloyMat);
  lipMesh.position.x = sideSign * (hw * 0.81);
  spinGroup.add(lipMesh);
  disposables.push(lipGeo);

  // 3. 10 forged radial Y-spokes radiating cleanly from center hub (NO twisted star angles)
  const spokeCount = 5;
  const spokeGeo = new THREE.CylinderGeometry(0.011, 0.016, rInner * 0.94, 6);
  disposables.push(spokeGeo);
  for (let i = 0; i < spokeCount; i++) {
    const baseAngle = (i / spokeCount) * Math.PI * 2;
    for (const fork of [-0.14, 0.14]) {
      const sp = new THREE.Mesh(spokeGeo, alloyMat);
      const a = baseAngle + fork;
      const dist = rInner * 0.49;
      sp.position.set(sideSign * (hw * 0.64), Math.cos(a) * dist, Math.sin(a) * dist);
      // Rotating +Y cylinder around +X by +a maps (0,1,0) -> (0, cos(a), sin(a)) radially outward!
      sp.rotation.x = a;
      sp.rotation.z = sideSign * 0.12;
      spinGroup.add(sp);
    }
  }

  // Center lock nut hub (dark anodized with compact machined center cap)
  const hubGeo = new THREE.CylinderGeometry(0.048, 0.064, 0.075, 12);
  hubGeo.rotateZ(Math.PI / 2);
  const hub = new THREE.Mesh(hubGeo, darkAlloyMat);
  hub.position.x = sideSign * (hw * 0.56);
  spinGroup.add(hub);
  const nutGeo = new THREE.CylinderGeometry(0.022, 0.022, 0.088, 6);
  nutGeo.rotateZ(Math.PI / 2);
  const nut = new THREE.Mesh(nutGeo, caliperMat);
  nut.position.x = sideSign * (hw * 0.58);
  spinGroup.add(nut);
  disposables.push(hubGeo, nutGeo);

  // 4. Cross-drilled carbon-ceramic brake rotor
  const rotorGeo = new THREE.CylinderGeometry(rInner * 0.72, rInner * 0.72, 0.028, 24);
  rotorGeo.rotateZ(Math.PI / 2);
  const rotor = new THREE.Mesh(rotorGeo, rotorMat);
  rotor.position.x = sideSign * (hw * 0.22);
  spinGroup.add(rotor);
  disposables.push(rotorGeo);

  // 5. Non-rotating 6-piston brake caliper (attached to pivot, NOT spinGroup)
  const calGroup = new THREE.Group();
  const calCurve = new THREE.Shape();
  calCurve.absarc(0, 0, rInner * 0.82, -0.48, 0.48, false);
  calCurve.absarc(0, 0, rInner * 0.58, 0.48, -0.48, true);
  calCurve.closePath();
  const calGeo = new THREE.ExtrudeGeometry(calCurve, {
    depth: 0.09,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.012,
    bevelSegments: 2,
  });
  calGeo.center();
  calGeo.rotateY(Math.PI / 2);
  const calMesh = new THREE.Mesh(calGeo, caliperMat);
  calMesh.position.set(sideSign * (hw * 0.26), 0.02, isFront ? -rInner * 0.62 : rInner * 0.62);
  if (!isFront) calMesh.rotation.y = Math.PI;
  calGroup.add(calMesh);
  pivot.add(calGroup);
  disposables.push(calGeo);

  return { pivot, spinGroup, caliper: calGroup, isFront, isLeft };
}

export function buildSculptedSupercar(
  textures: ProceduralTextures,
  initialPaint: CarPaintOption
): BuiltCarRig {
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  bodyGroup.position.y = -0.48; // True low-slung supercar stance hugging asphalt & wheel arches
  root.add(bodyGroup);

  const disposables: Array<{ dispose: () => void }> = [];

  // Premium double-layer clearcoat PBR paint with subtle metallic flake shimmer & panel seam bump
  const paintMat = new THREE.MeshPhysicalMaterial({
    color: initialPaint.hex,
    metalness: initialPaint.metalness,
    roughness: initialPaint.roughness,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    iridescence: 0.28,
    iridescenceIOR: 1.45,
    bumpMap: textures.carFlakeBump,
    bumpScale: 0.008,
    reflectivity: 1.0,
    envMapIntensity: 2.0,
  });
  const seamMat = new THREE.MeshStandardMaterial({
    color: 0x050608,
    roughness: 0.9,
    metalness: 0.2,
  });
  disposables.push(seamMat);
  const carbonMat = new THREE.MeshPhysicalMaterial({
    color: 0x1a1d24,
    metalness: 0.42,
    roughness: 0.34,
    clearcoat: 0.65,
    clearcoatRoughness: 0.2,
  });
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x050911,
    metalness: 0.35,
    roughness: 0.06,
    clearcoat: 1.0,
    clearcoatRoughness: 0.03,
    transparent: true,
    opacity: 0.92,
    envMapIntensity: 1.15,
  });
  const matteTrimMat = new THREE.MeshStandardMaterial({
    color: 0x14171c,
    roughness: 0.78,
    metalness: 0.15,
  });
  const exhaustMat = new THREE.MeshStandardMaterial({
    color: 0xbec7d5,
    metalness: 0.96,
    roughness: 0.18,
  });
  const tireMat = new THREE.MeshStandardMaterial({
    color: 0x17191d,
    roughness: 0.88,
    metalness: 0.04,
    bumpMap: textures.tireBump,
    bumpScale: 0.03,
  });
  const alloyMat = new THREE.MeshStandardMaterial({
    color: 0xd9e0ea,
    metalness: 0.92,
    roughness: 0.18,
  });
  const darkAlloyMat = new THREE.MeshStandardMaterial({
    color: 0x262b33,
    metalness: 0.85,
    roughness: 0.28,
  });
  const rotorMat = new THREE.MeshStandardMaterial({
    color: 0x6b7280,
    metalness: 0.88,
    roughness: 0.36,
    emissive: 0xff4500,
    emissiveIntensity: 0,
  });
  const caliperMat = new THREE.MeshPhysicalMaterial({
    color: 0xf59e0b,
    metalness: 0.35,
    roughness: 0.25,
    clearcoat: 0.9,
  });
  const headlightMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    emissive: 0xeef6ff,
    emissiveIntensity: 3.2,
    roughness: 0.1,
  });
  const brakeLightMat = new THREE.MeshStandardMaterial({
    color: 0xff2222,
    emissive: 0xff1111,
    emissiveIntensity: 1.4,
    roughness: 0.18,
  });
  const reverseLightMat = new THREE.MeshStandardMaterial({
    color: 0x99a3b3,
    emissive: 0xffffff,
    emissiveIntensity: 0.0,
    roughness: 0.2,
  });
  const interiorMat = new THREE.MeshStandardMaterial({
    color: 0x1c1f26,
    roughness: 0.72,
    metalness: 0.1,
  });

  disposables.push(
    paintMat,
    carbonMat,
    glassMat,
    matteTrimMat,
    exhaustMat,
    tireMat,
    alloyMat,
    darkAlloyMat,
    rotorMat,
    caliperMat,
    headlightMat,
    brakeLightMat,
    reverseLightMat,
    interiorMat
  );

  // 1. Primary sculpted wedge lower hull stopping cleanly at the beltline so the glass greenhouse sits exposed!
  // X in shape = longitudinal (+X = front nose, -X = rear tail), Y = height above ground
  const bodyShape = new THREE.Shape();
  bodyShape.moveTo(-2.14, 0.28); // Rear lower bumper corner
  bodyShape.lineTo(2.14, 0.22); // Underbody flat floor
  bodyShape.quadraticCurveTo(2.34, 0.24, 2.32, 0.42); // Front splitter chin
  bodyShape.bezierCurveTo(2.24, 0.6, 1.84, 0.74, 1.16, 0.82); // Low sculpted aero hood
  bodyShape.bezierCurveTo(0.84, 0.86, 0.48, 0.87, 0.1, 0.87); // Clean cabin beltline under windshield
  bodyShape.bezierCurveTo(-0.35, 0.88, -0.78, 0.92, -1.16, 0.96); // Rising rear haunch deck
  bodyShape.bezierCurveTo(-1.55, 0.97, -1.88, 0.92, -2.08, 0.86); // Fastback engine deck
  bodyShape.quadraticCurveTo(-2.22, 0.8, -2.2, 0.56); // Rear tail fascia
  bodyShape.lineTo(-2.14, 0.28);

  const mainHullGeo = extrudeCenteredSideProfile(bodyShape, 1.56, 0.14, 0.055, 5);
  const mainHull = new THREE.Mesh(mainHullGeo, paintMat);
  mainHull.castShadow = true;
  mainHull.receiveShadow = true;
  bodyGroup.add(mainHull);
  disposables.push(mainHullGeo);

  // 2. Sculpted muscular flared front & rear fender haunches (left & right mirror profiles)
  const frontFenderShape = new THREE.Shape();
  frontFenderShape.moveTo(0.62, 0.28);
  frontFenderShape.lineTo(0.96, 0.28);
  frontFenderShape.absarc(1.36, 0.36, 0.41, Math.PI, 0, true); // Front wheel arch cutout
  frontFenderShape.lineTo(2.08, 0.28);
  frontFenderShape.quadraticCurveTo(2.28, 0.46, 2.02, 0.67);
  frontFenderShape.bezierCurveTo(1.62, 0.88, 1.08, 0.92, 0.58, 0.8);
  frontFenderShape.quadraticCurveTo(0.54, 0.52, 0.62, 0.28);
  const frontFenderGeo = extrudeCenteredSideProfile(frontFenderShape, 0.36, 0.08, 0.05, 4);
  disposables.push(frontFenderGeo);

  const rearFenderShape = new THREE.Shape();
  rearFenderShape.moveTo(-2.16, 0.3);
  rearFenderShape.lineTo(-1.82, 0.3);
  rearFenderShape.absarc(-1.38, 0.38, 0.44, Math.PI, 0, true); // Rear wheel arch cutout
  rearFenderShape.lineTo(-0.52, 0.28);
  rearFenderShape.bezierCurveTo(-0.58, 0.72, -0.82, 0.92, -1.32, 0.98);
  rearFenderShape.bezierCurveTo(-1.74, 1.01, -2.08, 0.94, -2.18, 0.74);
  rearFenderShape.closePath();
  const rearFenderGeo = extrudeCenteredSideProfile(rearFenderShape, 0.42, 0.09, 0.06, 4);
  disposables.push(rearFenderGeo);

  for (const s of [-1, 1]) {
    const ff = new THREE.Mesh(frontFenderGeo, paintMat);
    ff.position.x = s * 0.76;
    ff.castShadow = true;
    ff.receiveShadow = true;
    bodyGroup.add(ff);

    const rf = new THREE.Mesh(rearFenderGeo, paintMat);
    rf.position.x = s * 0.78;
    rf.castShadow = true;
    rf.receiveShadow = true;
    bodyGroup.add(rf);
  }

  // 3. Exposed wrap-around dark tinted glass canopy / greenhouse + sculpted roof cap & flying buttresses
  const glassShape = new THREE.Shape();
  glassShape.moveTo(-1.12, 0.88);
  glassShape.lineTo(0.86, 0.81);
  glassShape.bezierCurveTo(0.64, 1.02, 0.38, 1.21, 0.12, 1.27);
  glassShape.bezierCurveTo(-0.26, 1.31, -0.72, 1.21, -1.12, 0.95);
  glassShape.closePath();
  const glassGeo = extrudeCenteredSideProfile(glassShape, 1.26, 0.12, 0.032, 5);
  const canopy = new THREE.Mesh(glassGeo, glassMat);
  canopy.position.y = 0.02;
  canopy.castShadow = true;
  bodyGroup.add(canopy);
  disposables.push(glassGeo);

  // Sleek painted roof cap sitting atop the glass greenhouse
  const roofShape = new THREE.Shape();
  roofShape.moveTo(-0.56, 1.2);
  roofShape.bezierCurveTo(-0.28, 1.28, 0.06, 1.28, 0.22, 1.21);
  roofShape.lineTo(0.16, 1.17);
  roofShape.bezierCurveTo(-0.1, 1.23, -0.34, 1.23, -0.54, 1.16);
  roofShape.closePath();
  const roofGeo = extrudeCenteredSideProfile(roofShape, 1.12, 0.08, 0.02, 4);
  const roofCap = new THREE.Mesh(roofGeo, carbonMat);
  roofCap.position.y = 0.06;
  roofCap.castShadow = true;
  bodyGroup.add(roofCap);
  disposables.push(roofGeo);

  // Sculpted painted C-pillar flying buttresses framing the fastback rear glass
  const buttressShape = new THREE.Shape();
  buttressShape.moveTo(-1.38, 0.96);
  buttressShape.lineTo(-0.46, 1.26);
  buttressShape.lineTo(-0.58, 1.16);
  buttressShape.lineTo(-1.46, 0.92);
  buttressShape.closePath();
  const buttressGeo = extrudeCenteredSideProfile(buttressShape, 0.12, 0.03, 0.015, 3);
  disposables.push(buttressGeo);
  for (const s of [-1, 1]) {
    const buttress = new THREE.Mesh(buttressGeo, paintMat);
    buttress.position.set(s * 0.62, 0.03, 0);
    buttress.castShadow = true;
    bodyGroup.add(buttress);
  }

  // Dark roof scoop / spine ridge on center canopy
  const scoopShape = new THREE.Shape();
  scoopShape.moveTo(-1.26, 1.0);
  scoopShape.lineTo(-0.08, 1.3);
  scoopShape.quadraticCurveTo(0.08, 1.31, 0.08, 1.25);
  scoopShape.lineTo(-1.26, 0.94);
  scoopShape.closePath();
  const scoopGeo = extrudeCenteredSideProfile(scoopShape, 0.2, 0.025, 0.015, 3);
  const roofScoop = new THREE.Mesh(scoopGeo, carbonMat);
  bodyGroup.add(roofScoop);
  disposables.push(scoopGeo);

  // HARD-SURFACE MODELING: crisp recessed panel shutlines (doors, hood, fenders), gill vents, louvers & handles
  const doorFrontCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.34, 0.86),
    new THREE.Vector3(0, 0.6, 0.84),
    new THREE.Vector3(0, 0.82, 0.78),
  ]);
  const doorFrontGeo = new THREE.TubeGeometry(doorFrontCurve, 10, 0.011, 5, false);
  const doorRearCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(0, 0.34, -0.52),
    new THREE.Vector3(0, 0.58, -0.58),
    new THREE.Vector3(0, 0.86, -0.68),
  ]);
  const doorRearGeo = new THREE.TubeGeometry(doorRearCurve, 10, 0.011, 5, false);
  const handleGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.16, 6);
  handleGeo.rotateX(Math.PI / 2);
  const louverBarGeo = new THREE.CylinderGeometry(0.012, 0.012, 0.26, 6);
  louverBarGeo.rotateX(Math.PI / 2);
  disposables.push(doorFrontGeo, doorRearGeo, handleGeo, louverBarGeo);

  for (const s of [-1, 1]) {
    // Door panel shutlines cut along flanks
    const df = new THREE.Mesh(doorFrontGeo, seamMat);
    df.position.x = s * 0.92;
    bodyGroup.add(df);
    const dr = new THREE.Mesh(doorRearGeo, seamMat);
    dr.position.x = s * 0.93;
    bodyGroup.add(dr);

    // Flush aero door handle recess
    const handle = new THREE.Mesh(handleGeo, seamMat);
    handle.position.set(s * 0.935, 0.72, -0.26);
    bodyGroup.add(handle);

    // Sculpted front fender extractor gill vents (3 crisp angled louvers)
    for (let g = 0; g < 3; g++) {
      const gill = new THREE.Mesh(louverBarGeo, seamMat);
      gill.position.set(s * 0.955, 0.56 + g * 0.075, 0.78 - g * 0.025);
      gill.rotation.y = s * 0.18;
      bodyGroup.add(gill);
    }

    // Front bumper corner aero dive-plane canards
    const canardGeo = new THREE.ExtrudeGeometry(
      (() => {
        const sh = new THREE.Shape();
        sh.moveTo(0, 0);
        sh.lineTo(0.28, -0.02);
        sh.lineTo(0.22, 0.04);
        sh.lineTo(0, 0.05);
        sh.closePath();
        return sh;
      })(),
      { depth: 0.022, bevelEnabled: false }
    );
    canardGeo.rotateY(s === 1 ? -0.42 : Math.PI + 0.42);
    const canard = new THREE.Mesh(canardGeo, carbonMat);
    canard.position.set(s * 0.88, 0.38, 2.08);
    bodyGroup.add(canard);
    disposables.push(canardGeo);
  }

  // Hood centerline recessed panel seams (single rotation along hood slope — NO vertical antenna!)
  const hoodSeamGeo = new THREE.CylinderGeometry(0.007, 0.007, 1.18, 5);
  hoodSeamGeo.rotateX(Math.PI / 2);
  disposables.push(hoodSeamGeo);
  for (const s of [-0.46, 0.46]) {
    const hs = new THREE.Mesh(hoodSeamGeo, seamMat);
    hs.position.set(s, 0.72, 1.48);
    hs.rotation.x = 0.21;
    bodyGroup.add(hs);
  }

  // 4. Sculpted carbon-fiber front aero splitter & side rocker skirts
  const splitterShape = new THREE.Shape();
  splitterShape.moveTo(-0.92, 0.18);
  splitterShape.lineTo(0.92, 0.18);
  splitterShape.quadraticCurveTo(1.04, 0.38, 0.88, 0.56);
  splitterShape.quadraticCurveTo(0, 0.68, -0.88, 0.56);
  splitterShape.quadraticCurveTo(-1.04, 0.38, -0.92, 0.18);
  const splitterGeo = new THREE.ExtrudeGeometry(splitterShape, {
    depth: 0.045,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  splitterGeo.rotateX(Math.PI / 2);
  const splitter = new THREE.Mesh(splitterGeo, carbonMat);
  splitter.position.set(0, 0.24, 1.86);
  bodyGroup.add(splitter);
  disposables.push(splitterGeo);

  // Side aero skirts (swept blades)
  const skirtShape = new THREE.Shape();
  skirtShape.moveTo(-0.92, 0.16);
  skirtShape.lineTo(0.92, 0.16);
  skirtShape.lineTo(0.86, 0.32);
  skirtShape.lineTo(-0.86, 0.26);
  skirtShape.closePath();
  const skirtGeo = extrudeCenteredSideProfile(skirtShape, 0.16, 0.02, 0.015, 2);
  disposables.push(skirtGeo);
  for (const s of [-1, 1]) {
    const skirt = new THREE.Mesh(skirtGeo, carbonMat);
    skirt.position.set(s * 0.94, 0.02, 0);
    bodyGroup.add(skirt);
  }

  // Dark side intake ducts behind doors
  const intakeCurve = new THREE.Shape();
  intakeCurve.moveTo(-0.78, 0.42);
  intakeCurve.lineTo(-0.18, 0.46);
  intakeCurve.lineTo(-0.28, 0.78);
  intakeCurve.lineTo(-0.84, 0.74);
  intakeCurve.closePath();
  const intakeGeo = extrudeCenteredSideProfile(intakeCurve, 0.14, 0.02, 0.01, 2);
  disposables.push(intakeGeo);
  for (const s of [-1, 1]) {
    const intake = new THREE.Mesh(intakeGeo, matteTrimMat);
    intake.position.x = s * 0.9;
    bodyGroup.add(intake);
  }

  // 5. Rear carbon diffuser + 4 vertical aero fins + twin titanium exhaust tips
  const diffShape = new THREE.Shape();
  diffShape.moveTo(-0.88, -0.18);
  diffShape.lineTo(0.88, -0.18);
  diffShape.lineTo(0.8, 0.18);
  diffShape.lineTo(-0.8, 0.18);
  diffShape.closePath();
  const diffGeo = new THREE.ExtrudeGeometry(diffShape, {
    depth: 0.24,
    bevelEnabled: true,
    bevelThickness: 0.02,
    bevelSize: 0.02,
    bevelSegments: 2,
  });
  diffGeo.center();
  const diffuser = new THREE.Mesh(diffGeo, carbonMat);
  diffuser.position.set(0, 0.34, -2.14);
  bodyGroup.add(diffuser);
  disposables.push(diffGeo);

  const finGeo = new THREE.CylinderGeometry(0.015, 0.025, 0.28, 4);
  finGeo.rotateX(Math.PI / 2);
  disposables.push(finGeo);
  for (const fx of [-0.52, -0.2, 0.2, 0.52]) {
    const fin = new THREE.Mesh(finGeo, carbonMat);
    fin.position.set(fx, 0.24, -2.26);
    bodyGroup.add(fin);
  }

  // Twin sculpted titanium exhaust pipes
  const exhaustGeo = new THREE.LatheGeometry(
    [
      new THREE.Vector2(0.048, 0),
      new THREE.Vector2(0.068, 0),
      new THREE.Vector2(0.068, 0.18),
      new THREE.Vector2(0.056, 0.2),
      new THREE.Vector2(0.048, 0.18),
    ],
    18
  );
  exhaustGeo.rotateX(Math.PI / 2);
  disposables.push(exhaustGeo);
  const { material: flameMat, geometry: flameGeo } = createExhaustFlameShader(disposables);
  const exhaustFlames: THREE.Mesh[] = [];
  for (const ex of [-0.32, 0.32]) {
    const exPipe = new THREE.Mesh(exhaustGeo, exhaustMat);
    exPipe.position.set(ex, 0.44, -2.36);
    bodyGroup.add(exPipe);

    const flame = new THREE.Mesh(flameGeo, flameMat);
    flame.position.set(ex, 0.44, -2.4);
    flame.scale.set(0.01, 0.01, 0.01);
    flame.visible = false;
    flame.renderOrder = 6;
    bodyGroup.add(flame);
    exhaustFlames.push(flame);
  }
  const exhaustLight = new THREE.PointLight(0x38bdf8, 0, 5.2, 2.2);
  exhaustLight.position.set(0, 0.45, -2.65);
  bodyGroup.add(exhaustLight);

  // 6. ACTIVE AERO swan-neck GT Rear Wing / Spoiler (raises at speed, tilts upright as airbrake, flattens for Nitro DRS!)
  const wingLiftGroup = new THREE.Group();
  bodyGroup.add(wingLiftGroup);

  const wingBladePivot = new THREE.Group();
  wingBladePivot.position.set(0, 1.19, -2.09);
  wingLiftGroup.add(wingBladePivot);

  const wingCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.92, 0, -0.05),
    new THREE.Vector3(-0.46, 0.025, 0.01),
    new THREE.Vector3(0, 0.035, 0.025),
    new THREE.Vector3(0.46, 0.025, 0.01),
    new THREE.Vector3(0.92, 0, -0.05),
  ]);
  const wingGeo = new THREE.TubeGeometry(wingCurve, 22, 0.048, 8, false);
  wingGeo.scale(1, 0.36, 2.8);
  const wingMesh = new THREE.Mesh(wingGeo, carbonMat);
  wingMesh.position.set(0, 0, -0.05);
  wingMesh.castShadow = true;
  wingBladePivot.add(wingMesh);
  disposables.push(wingGeo);

  // Outer fixed strut housings seated flush onto engine deck + telescopic chrome pistons rising inside
  const strutShape = new THREE.Shape();
  strutShape.moveTo(-0.16, 0);
  strutShape.lineTo(0.06, 0);
  strutShape.lineTo(-0.08, 0.34);
  strutShape.lineTo(-0.22, 0.34);
  strutShape.closePath();
  const strutGeo = extrudeCenteredSideProfile(strutShape, 0.038, 0.01, 0.01, 2);
  const pistonGeo = new THREE.CylinderGeometry(0.016, 0.016, 0.32, 8);
  disposables.push(strutGeo, pistonGeo);
  for (const s of [-0.42, 0.42]) {
    const strut = new THREE.Mesh(strutGeo, carbonMat);
    strut.position.set(s, 0.86, -2.02);
    bodyGroup.add(strut);

    const piston = new THREE.Mesh(pistonGeo, alloyMat);
    piston.position.set(s, 1.05, -2.08);
    wingLiftGroup.add(piston);
  }

  // Wing endplates mounted dead-flush on curved wingtips (rotate together with airfoil!)
  const epShape = new THREE.Shape();
  epShape.moveTo(-0.15, -0.065);
  epShape.lineTo(0.15, -0.045);
  epShape.lineTo(0.13, 0.085);
  epShape.lineTo(-0.13, 0.065);
  epShape.closePath();
  const epGeo = extrudeCenteredSideProfile(epShape, 0.024, 0.008, 0.004, 2);
  disposables.push(epGeo);
  for (const s of [-0.93, 0.93]) {
    const ep = new THREE.Mesh(epGeo, carbonMat);
    ep.position.set(s, 0, -0.1);
    wingBladePivot.add(ep);
  }

  // 7. Aerodynamic teardrop side mirrors on slim angled stalks
  const mirrorCapGeo = new THREE.SphereGeometry(0.11, 14, 12);
  mirrorCapGeo.scale(1.15, 0.58, 0.72);
  const stalkGeo = new THREE.CylinderGeometry(0.016, 0.024, 0.2, 6);
  disposables.push(mirrorCapGeo, stalkGeo);
  for (const s of [-1, 1]) {
    const stalk = new THREE.Mesh(stalkGeo, carbonMat);
    stalk.position.set(s * 0.86, 0.9, 0.56);
    stalk.rotation.z = -s * 0.72;
    bodyGroup.add(stalk);

    const cap = new THREE.Mesh(mirrorCapGeo, paintMat);
    cap.position.set(s * 0.98, 0.96, 0.54);
    bodyGroup.add(cap);
  }

  // 8. Louvered rear engine deck slats
  const louverGeo = new THREE.CylinderGeometry(0.014, 0.014, 0.92, 6);
  louverGeo.rotateZ(Math.PI / 2);
  disposables.push(louverGeo);
  for (let i = 0; i < 6; i++) {
    const lv = new THREE.Mesh(louverGeo, carbonMat);
    lv.position.set(0, 1.03 - i * 0.028, -1.02 - i * 0.14);
    lv.scale.set(1, 0.55, 2.2);
    bodyGroup.add(lv);
  }

  // 9. Recessed dark front intake grille, sculpted LED headlight DRL blades & full-width taillight lightbar
  const grilleShape = new THREE.Shape();
  grilleShape.moveTo(-0.76, -0.1);
  grilleShape.lineTo(0.76, -0.1);
  grilleShape.lineTo(0.64, 0.09);
  grilleShape.lineTo(-0.64, 0.09);
  grilleShape.closePath();
  const grilleGeo = new THREE.ExtrudeGeometry(grilleShape, {
    depth: 0.08,
    bevelEnabled: true,
    bevelThickness: 0.015,
    bevelSize: 0.015,
    bevelSegments: 2,
  });
  grilleGeo.center();
  const frontGrille = new THREE.Mesh(grilleGeo, matteTrimMat);
  frontGrille.position.set(0, 0.37, 2.34);
  bodyGroup.add(frontGrille);
  disposables.push(grilleGeo);

  // Horizontal carbon air-intake grille slats inside front mouth
  const slatGeo = new THREE.CylinderGeometry(0.01, 0.01, 1.36, 5);
  slatGeo.rotateZ(Math.PI / 2);
  disposables.push(slatGeo);
  for (let i = 0; i < 3; i++) {
    const slat = new THREE.Mesh(slatGeo, alloyMat);
    slat.position.set(0, 0.31 + i * 0.055, 2.39);
    bodyGroup.add(slat);
  }

  // VOLUMETRIC GOD-RAY HEADLIGHT BEAMS cutting visibly through the rain!
  const godRayMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xfff0cc) },
      uIntensity: { value: 0.42 },
      uTime: { value: 0 },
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
      uniform float uIntensity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        float fresnel = abs(dot(normalize(vNormalView), normalize(vViewPos)));
        float softEdge = pow(fresnel, 1.65);
        // Smooth fade from lamp lens (vUv.y = 1) to far distance (vUv.y = 0)
        float distFade = pow(smoothstep(0.0, 0.96, vUv.y), 1.35) * smoothstep(1.0, 0.88, vUv.y);
        float mist = 0.82 + 0.18 * sin(vUv.y * 28.0 - uTime * 9.0 + vUv.x * 12.0);
        float alpha = softEdge * distFade * mist * uIntensity;
        gl_FragColor = vec4(uColor * alpha * 1.6, alpha);
      }
    `,
  });
  disposables.push(godRayMat);
  const beamGeo = new THREE.ConeGeometry(2.6, 20, 18, 1, true);
  // Orient cone apex at headlight (z=0) opening FORWARD along +Z (rotateX(-PI/2) maps -Y -> +Z!)
  beamGeo.translate(0, -10, 0);
  beamGeo.rotateX(-Math.PI / 2);
  disposables.push(beamGeo);

  const headlightSpots: THREE.SpotLight[] = [];
  for (const s of [-1, 1]) {
    // Dark recessed headlight housing pocket sitting flush along the front nose fascia
    const housingCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * 0.5, 0.49, 2.34),
      new THREE.Vector3(s * 0.72, 0.535, 2.24),
      new THREE.Vector3(s * 0.88, 0.58, 2.08),
    ]);
    const housingGeo = new THREE.TubeGeometry(housingCurve, 12, 0.048, 8, false);
    const housing = new THREE.Mesh(housingGeo, matteTrimMat);
    bodyGroup.add(housing);
    disposables.push(housingGeo);

    // Sharp glowing LED DRL signature tucked cleanly inside housing (never pokes through fenders!)
    const drlCurve = new THREE.CatmullRomCurve3([
      new THREE.Vector3(s * 0.5, 0.495, 2.365),
      new THREE.Vector3(s * 0.72, 0.54, 2.265),
      new THREE.Vector3(s * 0.88, 0.585, 2.105),
    ]);
    const drlGeo = new THREE.TubeGeometry(drlCurve, 12, 0.02, 6, false);
    const drl = new THREE.Mesh(drlGeo, headlightMat);
    bodyGroup.add(drl);
    disposables.push(drlGeo);

    const projectorGeo = new THREE.CylinderGeometry(0.032, 0.038, 0.08, 12);
    projectorGeo.rotateX(Math.PI / 2);
    const proj = new THREE.Mesh(projectorGeo, headlightMat);
    proj.position.set(s * 0.66, 0.525, 2.29);
    bodyGroup.add(proj);
    disposables.push(projectorGeo);

    // Real volumetric god-ray cone projecting FORWARD out of headlight lens
    const beamMesh = new THREE.Mesh(beamGeo, godRayMat);
    beamMesh.position.set(s * 0.66, 0.5, 2.39);
    beamMesh.rotation.x = 0.05; // angled gently downward onto dark wet tarmac ahead
    beamMesh.renderOrder = 5;
    bodyGroup.add(beamMesh);

    // Real headlight SpotLight illuminating dark wet tarmac ahead
    const spot = new THREE.SpotLight(0xfff0cc, 0, 78, 0.46, 0.6, 1.35);
    spot.position.set(s * 0.65, 0.62, 2.42);
    spot.target.position.set(s * 0.35, 0.0, 28);
    bodyGroup.add(spot);
    bodyGroup.add(spot.target);
    headlightSpots.push(spot);
  }

  // Subtle neon cyan underglow light (kept gentle so it never creates a blinding white hotspot on wet tarmac)
  const underglowLight = new THREE.PointLight(0x00c8ff, 0.28, 4.4, 2.4);
  underglowLight.position.set(0, 0.26, 0);
  bodyGroup.add(underglowLight);

  // Dark carbon rear vent panel behind taillight lightbar so glowing blade pops razor-sharp
  const rearBandGeo = new THREE.ExtrudeGeometry(
    (() => {
      const sh = new THREE.Shape();
      sh.moveTo(-0.88, -0.095);
      sh.lineTo(0.88, -0.095);
      sh.lineTo(0.84, 0.095);
      sh.lineTo(-0.84, 0.095);
      sh.closePath();
      return sh;
    })(),
    { depth: 0.09, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.01, bevelSegments: 2 }
  );
  rearBandGeo.center();
  const rearBand = new THREE.Mesh(rearBandGeo, matteTrimMat);
  rearBand.position.set(0, 0.72, -2.26);
  bodyGroup.add(rearBand);
  disposables.push(rearBandGeo);

  // Full-width sculpted LED rear taillight blade positioned cleanly proud of rear fascia
  const tailCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-0.9, 0.72, -2.25),
    new THREE.Vector3(-0.46, 0.735, -2.33),
    new THREE.Vector3(0, 0.738, -2.345),
    new THREE.Vector3(0.46, 0.735, -2.33),
    new THREE.Vector3(0.9, 0.72, -2.25),
  ]);
  const tailGeo = new THREE.TubeGeometry(tailCurve, 22, 0.032, 8, false);
  const tailBar = new THREE.Mesh(tailGeo, brakeLightMat);
  bodyGroup.add(tailBar);
  disposables.push(tailGeo);

  // Reverse LED strips
  const revGeo = new THREE.CylinderGeometry(0.017, 0.017, 0.24, 6);
  revGeo.rotateZ(Math.PI / 2);
  disposables.push(revGeo);
  for (const s of [-1, 1]) {
    const rev = new THREE.Mesh(revGeo, reverseLightMat);
    rev.position.set(s * 0.44, 0.66, -2.32);
    bodyGroup.add(rev);
  }

  // 10. Cockpit interior dash + animated steering wheel (clearly visible in Hood/Cockpit cam!)
  const dashGeo = new THREE.CylinderGeometry(0.18, 0.22, 1.18, 12);
  dashGeo.rotateZ(Math.PI / 2);
  const dash = new THREE.Mesh(dashGeo, interiorMat);
  dash.position.set(0, 0.8, 0.56);
  bodyGroup.add(dash);
  disposables.push(dashGeo);

  const steeringWheel = new THREE.Group();
  steeringWheel.position.set(0.32, 0.86, 0.32); // Left-hand / right-side cockpit view offset
  steeringWheel.rotation.x = -0.32;
  const swRimGeo = new THREE.TorusGeometry(0.145, 0.018, 10, 22);
  const swRim = new THREE.Mesh(swRimGeo, carbonMat);
  steeringWheel.add(swRim);
  const swTopMarkGeo = new THREE.TorusGeometry(0.145, 0.02, 8, 6, 0.3);
  const swTopMark = new THREE.Mesh(swTopMarkGeo, caliperMat);
  swTopMark.rotation.z = Math.PI * 0.5 - 0.15;
  steeringWheel.add(swTopMark);
  const swHubGeo = new THREE.CylinderGeometry(0.045, 0.045, 0.03, 12);
  swHubGeo.rotateX(Math.PI / 2);
  steeringWheel.add(new THREE.Mesh(swHubGeo, alloyMat));
  const swSpokeGeo = new THREE.CylinderGeometry(0.012, 0.016, 0.26, 6);
  swSpokeGeo.rotateZ(Math.PI / 2);
  steeringWheel.add(new THREE.Mesh(swSpokeGeo, darkAlloyMat));
  bodyGroup.add(steeringWheel);
  disposables.push(swRimGeo, swTopMarkGeo, swHubGeo, swSpokeGeo);

  // 11. Four hyper-detailed forged alloy wheels
  const wheelRadius = 0.36;
  const frontWheelGeoW = 0.28;
  const rearWheelGeoW = 0.33;

  const wheels: WheelVisual[] = [
    createDetailedWheel(wheelRadius, frontWheelGeoW, true, true, tireMat, alloyMat, darkAlloyMat, rotorMat, caliperMat, disposables),
    createDetailedWheel(wheelRadius, frontWheelGeoW, true, false, tireMat, alloyMat, darkAlloyMat, rotorMat, caliperMat, disposables),
    createDetailedWheel(wheelRadius + 0.015, rearWheelGeoW, false, true, tireMat, alloyMat, darkAlloyMat, rotorMat, caliperMat, disposables),
    createDetailedWheel(wheelRadius + 0.015, rearWheelGeoW, false, false, tireMat, alloyMat, darkAlloyMat, rotorMat, caliperMat, disposables),
  ];
  const wheelOffsets: Array<[number, number, number]> = [
    [0.9, -0.26, 1.36],
    [-0.9, -0.26, 1.36],
    [0.93, -0.25, -1.38],
    [-0.93, -0.25, -1.38],
  ];
  wheels.forEach((w, idx) => {
    w.pivot.position.set(...wheelOffsets[idx]);
    root.add(w.pivot);
  });

  // 12. Soft radial contact shadow beneath chassis (prevents floating appearance)
  const shadowGeo = new THREE.PlaneGeometry(2.6, 5.2);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    opacity: 0.62,
    depthWrite: false,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.y = 0.06;
  disposables.push(shadowGeo, shadowMat);

  return {
    root,
    bodyGroup,
    paintMaterials: [paintMat],
    brakeLightMat,
    reverseLightMat,
    headlightMat,
    headlightSpots,
    godRayMat,
    underglowLight,
    steeringWheel,
    wheels,
    contactShadow,
    wheelRadius,
    hasProceduralSuspension: true,
    setPaint: (paint: CarPaintOption) => {
      paintMat.color.setHex(paint.hex);
      paintMat.metalness = paint.metalness;
      paintMat.roughness = paint.roughness;
      paintMat.clearcoat = 1.0;
      paintMat.clearcoatRoughness = paint.clearcoatRoughness;
      caliperMat.color.setHex(paint.id === 'rosso' ? 0xf59e0b : paint.id === 'amber' ? 0xef4444 : paint.hex);
    },
    setHeadlights: (on: boolean) => {
      headlightMat.emissiveIntensity = on ? 2.0 : 0.3;
      headlightSpots.forEach((spot) => {
        spot.intensity = on ? 26 : 0;
      });
      godRayMat.uniforms['uIntensity'].value = on ? 0.1 : 0.0;
      underglowLight.intensity = on ? 0.28 : 0.0;
    },
    setBrakeState: (braking: boolean, reversing: boolean) => {
      brakeLightMat.emissiveIntensity = braking ? 2.6 : 0.9;
      reverseLightMat.emissiveIntensity = reversing ? 1.8 : 0.0;
    },
    setSteeringVisual: (steerRad: number) => {
      if (steeringWheel) {
        steeringWheel.rotation.z = -steerRad * 2.4;
      }
    },
    updateAnimations: (
      wingLift,
      wingPitchRad,
      brakeHeat,
      flameIntensity,
      flameLength,
      flameBlueMix,
      bodyHeaveY,
      rpmNorm,
      elapsedSec
    ) => {
      // Active aero rear wing lift + pitch (downforce cruise / DRS / airbrake!)
      wingLiftGroup.position.y = wingLift;
      wingBladePivot.rotation.x = wingPitchRad;

      // Glowing carbon-ceramic brake discs
      rotorMat.emissiveIntensity = brakeHeat * brakeHeat * 3.0;

      // Live engine idle/rev tremor + suspension heave bounce
      const revAmp = 0.002 + rpmNorm * 0.0045;
      const engineVib = Math.sin(elapsedSec * (34 + rpmNorm * 62)) * revAmp;
      bodyGroup.position.y = -0.48 + bodyHeaveY + engineVib;

      // Twin exhaust flame jets (electric blue Nitro + fiery orange upshift backfire!)
      const activeFlame = flameIntensity > 0.03;
      flameMat.uniforms['uIntensity'].value = flameIntensity;
      flameMat.uniforms['uBlueMix'].value = flameBlueMix;
      flameMat.uniforms['uTime'].value = elapsedSec;
      exhaustFlames.forEach((flame) => {
        flame.visible = activeFlame;
        if (activeFlame) {
          const radScale = 0.72 + flameIntensity * 0.55;
          flame.scale.set(radScale, radScale, flameLength);
        }
      });
      exhaustLight.intensity = activeFlame ? flameIntensity * 3.2 : 0;
      exhaustLight.color.setHex(flameBlueMix > 0.5 ? 0x38bdf8 : 0xff6b1a);
    },
    dispose: () => {
      disposables.forEach((d) => d.dispose());
    },
  };
}

export async function loadCustomGlbCar(
  file: File,
  textures: ProceduralTextures,
  paint: CarPaintOption
): Promise<{ rig: BuiltCarRig; info: WheelDetectionInfo }> {
  const buffer = await file.arrayBuffer();
  const loader = new GLTFLoader();

  const gltf = await new Promise<import('three/addons/loaders/GLTFLoader.js').GLTF>((resolve, reject) => {
    loader.parse(
      buffer,
      '',
      (result) => resolve(result),
      (err) => reject(err)
    );
  });

  const rawModel = gltf.scene;
  const root = new THREE.Group();
  const bodyGroup = new THREE.Group();
  const orientationPivot = new THREE.Group();
  bodyGroup.add(orientationPivot);
  root.add(bodyGroup);

  // Measure bounding box and align longest horizontal axis along Z
  const box = new THREE.Box3().setFromObject(rawModel);
  const size = box.getSize(new THREE.Vector3());
  const center = box.getCenter(new THREE.Vector3());

  if (size.x > size.z * 1.12) {
    rawModel.rotation.y = Math.PI / 2;
    rawModel.updateMatrixWorld(true);
    box.setFromObject(rawModel);
    box.getSize(size);
    box.getCenter(center);
  }

  const targetLength = 4.65;
  const maxHoriz = Math.max(size.x, size.z, 0.01);
  const scaleFactor = targetLength / maxHoriz;
  rawModel.scale.multiplyScalar(scaleFactor);
  rawModel.position.set(
    -center.x * scaleFactor,
    -box.min.y * scaleFactor - 0.56,
    -center.z * scaleFactor
  );
  rawModel.updateMatrixWorld(true);

  const paintMaterials: THREE.MeshPhysicalMaterial[] = [];
  rawModel.traverse((child) => {
    if ((child as THREE.Mesh).isMesh) {
      const m = child as THREE.Mesh;
      m.castShadow = true;
      m.receiveShadow = true;
      if (m.material && (m.material as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        const sm = m.material as THREE.MeshStandardMaterial;
        sm.envMapIntensity = 1.35;
      }
    }
  });

  orientationPivot.add(rawModel);
  orientationPivot.updateMatrixWorld(true);

  // AUTO-DETECT FRONT VS REAR so Sketchfab/Blender GLBs facing -Z flip forward automatically!
  // Method 1: Check named front wheels (if front wheels sit at negative Z, model faces -Z -> flip 180 deg)
  let detectedFrontZSum = 0;
  let detectedFrontCount = 0;
  let detectedRearZSum = 0;
  let detectedRearCount = 0;
  const tmpPos = new THREE.Vector3();

  // Method 2: Vertex height slope heuristic (supercars/sedans have a lower hood/nose than rear cabin/deck/wing)
  let posZHeightSum = 0;
  let posZVertCount = 0;
  let negZHeightSum = 0;
  let negZVertCount = 0;
  const tmpV = new THREE.Vector3();

  rawModel.traverse((obj) => {
    const res = classifyWheelName(obj.name || '');
    if (res.isWheel && res.score >= 4) {
      obj.getWorldPosition(tmpPos);
      if (res.isFront) {
        detectedFrontZSum += tmpPos.z;
        detectedFrontCount++;
      } else {
        detectedRearZSum += tmpPos.z;
        detectedRearCount++;
      }
    }
    if ((obj as THREE.Mesh).isMesh) {
      const mesh = obj as THREE.Mesh;
      const posAttr = mesh.geometry?.attributes?.position;
      if (posAttr && posAttr.count > 0) {
        const step = Math.max(1, Math.floor(posAttr.count / 120));
        for (let i = 0; i < posAttr.count; i += step) {
          tmpV.fromBufferAttribute(posAttr, i).applyMatrix4(mesh.matrixWorld);
          if (tmpV.z > 0.75) {
            posZHeightSum += tmpV.y;
            posZVertCount++;
          } else if (tmpV.z < -0.75) {
            negZHeightSum += tmpV.y;
            negZVertCount++;
          }
        }
      }
    }
  });

  let shouldFlip180 = false;
  if (detectedFrontCount > 0 && detectedRearCount > 0) {
    shouldFlip180 = detectedFrontZSum / detectedFrontCount < detectedRearZSum / detectedRearCount;
  } else if (detectedFrontCount > 0) {
    shouldFlip180 = detectedFrontZSum / detectedFrontCount < 0;
  } else if (posZVertCount > 10 && negZVertCount > 10) {
    const posAvgY = posZHeightSum / posZVertCount;
    const negAvgY = negZHeightSum / negZVertCount;
    // Lower average height end is the aerodynamic front nose/hood; if symmetric, assume standard GLTF -Z forward
    shouldFlip180 = Math.abs(posAvgY - negAvgY) <= 0.015 ? true : posAvgY > negAvgY;
  } else {
    // Standard GLTF car export convention faces -Z (rear toward camera); flip to +Z!
    shouldFlip180 = true;
  }

  if (shouldFlip180) {
    orientationPivot.rotation.y = Math.PI;
    orientationPivot.updateMatrixWorld(true);
  }

  // Automatic wheel detection by node/mesh name AFTER orientation flip
  const candidates: Array<{ obj: THREE.Object3D; isFront: boolean; isLeft: boolean; score: number }> = [];
  const usedSet = new Set<THREE.Object3D>();
  const worldPos = new THREE.Vector3();

  rawModel.traverse((obj) => {
    if (usedSet.has(obj)) return;
    const res = classifyWheelName(obj.name || '');
    if (res.isWheel) {
      let ancestorIsCandidate = false;
      let p = obj.parent;
      while (p && p !== rawModel) {
        if (usedSet.has(p)) {
          ancestorIsCandidate = true;
          break;
        }
        p = p.parent;
      }
      if (!ancestorIsCandidate) {
        obj.getWorldPosition(worldPos);
        const isFront = worldPos.z > 0;
        const isLeft = worldPos.x > 0;
        candidates.push({ obj, isFront, isLeft, score: res.score });
        usedSet.add(obj);
      }
    }
  });

  const wheels: WheelVisual[] = candidates.slice(0, 4).map((c) => {
    const parent = c.obj.parent!;
    const pivot = new THREE.Group();
    pivot.position.copy(c.obj.position);
    pivot.quaternion.copy(c.obj.quaternion);
    const spinGroup = new THREE.Group();
    parent.add(pivot);
    pivot.add(spinGroup);
    c.obj.position.set(0, 0, 0);
    c.obj.quaternion.identity();
    spinGroup.add(c.obj);
    return {
      pivot,
      spinGroup,
      isFront: c.isFront,
      isLeft: c.isLeft,
    };
  });

  const shadowGeo = new THREE.PlaneGeometry(2.7, 5.2);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: textures.contactShadow,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.y = 0.06;

  const brakeLightMat = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff1111, emissiveIntensity: 1.5 });
  const reverseLightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0 });
  const headlightMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xeef6ff, emissiveIntensity: 2.5 });

  // Volumetric headlight rain beams on custom GLB cars too!
  const godRayMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide,
    uniforms: {
      uColor: { value: new THREE.Color(0xfff0cc) },
      uIntensity: { value: 0.3 },
      uTime: { value: 0 },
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
      uniform float uIntensity;
      uniform float uTime;
      varying vec2 vUv;
      varying vec3 vNormalView;
      varying vec3 vViewPos;
      void main() {
        float fresnel = abs(dot(normalize(vNormalView), normalize(vViewPos)));
        float softEdge = pow(fresnel, 1.65);
        float distFade = pow(smoothstep(0.0, 0.96, vUv.y), 1.35) * smoothstep(1.0, 0.88, vUv.y);
        float mist = 0.82 + 0.18 * sin(vUv.y * 28.0 - uTime * 9.0 + vUv.x * 12.0);
        float alpha = softEdge * distFade * mist * uIntensity;
        gl_FragColor = vec4(uColor * alpha * 1.6, alpha);
      }
    `,
  });
  const beamGeo = new THREE.ConeGeometry(2.4, 18, 14, 1, true);
  beamGeo.translate(0, -9, 0);
  beamGeo.rotateX(-Math.PI / 2);

  const headlightSpots: THREE.SpotLight[] = [];
  for (const s of [-1, 1]) {
    const beamMesh = new THREE.Mesh(beamGeo, godRayMat);
    beamMesh.position.set(s * 0.65, 0.48, 2.3);
    beamMesh.rotation.x = 0.05;
    beamMesh.renderOrder = 5;
    bodyGroup.add(beamMesh);

    const spot = new THREE.SpotLight(0xfff0cc, 0, 72, 0.48, 0.6, 1.35);
    spot.position.set(s * 0.65, 0.55, 2.35);
    spot.target.position.set(s * 0.3, -0.2, 26);
    bodyGroup.add(spot);
    bodyGroup.add(spot.target);
    headlightSpots.push(spot);
  }

  const underglowLight = new THREE.PointLight(0x00c8ff, 0.28, 4.4, 2.4);
  underglowLight.position.set(0, 0.26, 0);
  bodyGroup.add(underglowLight);

  void paint;

  const glbDisposables: Array<{ dispose: () => void }> = [];
  const { material: glbFlameMat, geometry: glbFlameGeo } = createExhaustFlameShader(glbDisposables);
  const glbExhaustFlames: THREE.Mesh[] = [];
  for (const ex of [-0.36, 0.36]) {
    const flame = new THREE.Mesh(glbFlameGeo, glbFlameMat);
    flame.position.set(ex, -0.14, -2.35);
    flame.visible = false;
    flame.renderOrder = 6;
    bodyGroup.add(flame);
    glbExhaustFlames.push(flame);
  }
  const glbExhaustLight = new THREE.PointLight(0x38bdf8, 0, 5.2, 2.2);
  glbExhaustLight.position.set(0, -0.12, -2.6);
  bodyGroup.add(glbExhaustLight);

  const rig: BuiltCarRig = {
    root,
    bodyGroup,
    paintMaterials,
    brakeLightMat,
    reverseLightMat,
    headlightMat,
    headlightSpots,
    godRayMat,
    underglowLight,
    steeringWheel: null,
    wheels,
    contactShadow,
    wheelRadius: 0.36,
    hasProceduralSuspension: false,
    setPaint: (nextPaint: CarPaintOption) => {
      rawModel.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const m = child as THREE.Mesh;
          if (/body|paint|chassis|car|shell|hood|door|bumper|fender/i.test(m.name)) {
            const mat = m.material as THREE.MeshStandardMaterial;
            if (mat && mat.color) {
              mat.color.setHex(nextPaint.hex);
            }
          }
        }
      });
    },
    setHeadlights: (on: boolean) => {
      headlightSpots.forEach((spot) => {
        spot.intensity = on ? 26 : 0;
      });
      godRayMat.uniforms['uIntensity'].value = on ? 0.1 : 0.0;
      underglowLight.intensity = on ? 0.28 : 0.0;
    },
    setBrakeState: (braking: boolean, reversing: boolean) => {
      brakeLightMat.emissiveIntensity = braking ? 2.6 : 0.9;
      reverseLightMat.emissiveIntensity = reversing ? 1.8 : 0;
    },
    setSteeringVisual: () => {},
    updateAnimations: (
      _wingLift,
      _wingPitchRad,
      _brakeHeat,
      flameIntensity,
      flameLength,
      flameBlueMix,
      bodyHeaveY,
      rpmNorm,
      elapsedSec
    ) => {
      const revAmp = 0.002 + rpmNorm * 0.004;
      const engineVib = Math.sin(elapsedSec * (34 + rpmNorm * 62)) * revAmp;
      bodyGroup.position.y = bodyHeaveY + engineVib;

      const activeFlame = flameIntensity > 0.03;
      glbFlameMat.uniforms['uIntensity'].value = flameIntensity;
      glbFlameMat.uniforms['uBlueMix'].value = flameBlueMix;
      glbFlameMat.uniforms['uTime'].value = elapsedSec;
      glbExhaustFlames.forEach((flame) => {
        flame.visible = activeFlame;
        if (activeFlame) {
          const radScale = 0.72 + flameIntensity * 0.55;
          flame.scale.set(radScale, radScale, flameLength);
        }
      });
      glbExhaustLight.intensity = activeFlame ? flameIntensity * 3.0 : 0;
      glbExhaustLight.color.setHex(flameBlueMix > 0.5 ? 0x38bdf8 : 0xff6b1a);
    },
    rotateModelY: (deltaRad: number) => {
      orientationPivot.rotation.y += deltaRad;
      orientationPivot.updateMatrixWorld(true);
      // Re-tag front/rear and left/right wheels after manual flip so steering stays on the front axle!
      wheels.forEach((w) => {
        w.pivot.getWorldPosition(tmpPos);
        root.worldToLocal(tmpPos);
        w.isFront = tmpPos.z > 0;
        w.isLeft = tmpPos.x > 0;
      });
    },
    dispose: () => {
      shadowGeo.dispose();
      shadowMat.dispose();
      brakeLightMat.dispose();
      reverseLightMat.dispose();
      headlightMat.dispose();
      godRayMat.dispose();
      beamGeo.dispose();
      glbDisposables.forEach((d) => d.dispose());
      rawModel.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const m = child as THREE.Mesh;
          m.geometry?.dispose();
          if (Array.isArray(m.material)) m.material.forEach((mt) => mt.dispose());
          else m.material?.dispose();
        }
      });
    },
  };

  return {
    rig,
    info: {
      modelName: file.name.replace(/\.(glb|gltf)$/i, ''),
      detectedWheels: wheels.length,
      isCustom: true,
    },
  };
}
