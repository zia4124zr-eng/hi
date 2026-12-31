import * as THREE from 'three';
import { ProceduralTextures } from './textures';

export interface NpcCarState {
  mesh: THREE.Group;
  shadow: THREE.Mesh;
  brakeMat: THREE.MeshStandardMaterial;
  wheels: THREE.Object3D[];
  t: number; // spline position 0..1
  laneOffset: number; // signed lateral offset from road centerline (+ right lane, - left lane)
  dir: 1 | -1; // +1 same direction as spawn, -1 oncoming
  cruiseSpeedMs: number;
  currentSpeedMs: number;
  hitTimer: number;
  swerveOffset: number;
  worldX: number;
  worldZ: number;
  headingRad: number;
  vx: number;
  vz: number;
  radius: number;
  colorCss: string;
}

// Strictly Red, Blue, and Yellow clearcoat NPC traffic paints
const NPC_COLORS: Array<{ hex: number; css: string }> = [
  { hex: 0xdc2626, css: '#ef4444' }, // Red
  { hex: 0x2563eb, css: '#3b82f6' }, // Blue
  { hex: 0xeab308, css: '#facc15' }, // Yellow
];

function extrudeNpcProfile(
  shape: THREE.Shape,
  width: number,
  bevelThickness = 0.08,
  bevelSize = 0.045
): THREE.ExtrudeGeometry {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: width,
    bevelEnabled: true,
    bevelThickness,
    bevelSize,
    bevelSegments: 3,
    curveSegments: 14,
  });
  geo.translate(0, 0, -width * 0.5);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

export class NpcTrafficSystem {
  public readonly group = new THREE.Group();
  public readonly cars: NpcCarState[] = [];
  private curve: THREE.CatmullRomCurve3;
  private roadLength: number;
  private disposables: Array<{ dispose: () => void }> = [];

  private readonly _pos = new THREE.Vector3();
  private readonly _tan = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _up = new THREE.Vector3(0, 1, 0);

  constructor(curve: THREE.CatmullRomCurve3, roadLength: number, textures: ProceduralTextures) {
    this.curve = curve;
    this.roadLength = roadLength;

    // Shared sculpted coupe/sedan geometry (zero boxy shapes!)
    const bodyShape = new THREE.Shape();
    bodyShape.moveTo(-2.05, 0.25);
    bodyShape.lineTo(2.05, 0.22);
    bodyShape.quadraticCurveTo(2.22, 0.26, 2.2, 0.44);
    bodyShape.bezierCurveTo(2.08, 0.64, 1.72, 0.78, 1.05, 0.84);
    bodyShape.bezierCurveTo(0.75, 0.86, 0.4, 0.87, 0.05, 0.87);
    bodyShape.bezierCurveTo(-0.4, 0.88, -0.82, 0.9, -1.2, 0.92);
    bodyShape.bezierCurveTo(-1.62, 0.92, -1.94, 0.86, -2.08, 0.72);
    bodyShape.lineTo(-2.05, 0.25);
    const bodyGeo = extrudeNpcProfile(bodyShape, 1.56, 0.14, 0.05);

    const glassShape = new THREE.Shape();
    glassShape.moveTo(-1.05, 0.85);
    glassShape.lineTo(0.84, 0.82);
    glassShape.bezierCurveTo(0.62, 1.06, 0.34, 1.24, 0.04, 1.27);
    glassShape.bezierCurveTo(-0.34, 1.29, -0.74, 1.18, -1.05, 0.92);
    glassShape.closePath();
    const glassGeo = extrudeNpcProfile(glassShape, 1.32, 0.09, 0.03);

    const wheelGeo = new THREE.CylinderGeometry(0.34, 0.34, 0.24, 16);
    wheelGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.255, 10);
    rimGeo.rotateZ(Math.PI / 2);
    const headlightGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.36, 8);
    headlightGeo.rotateZ(Math.PI / 2);
    const tailGeo = new THREE.CylinderGeometry(0.035, 0.035, 1.48, 8);
    tailGeo.rotateZ(Math.PI / 2);
    const beamGeo = new THREE.ConeGeometry(1.75, 13, 20, 1, true);
    beamGeo.translate(0, -6.5, 0);
    beamGeo.rotateX(-Math.PI / 2);
    const tailHousingGeo = new THREE.CylinderGeometry(0.068, 0.068, 1.56, 8);
    tailHousingGeo.rotateZ(Math.PI / 2);
    const shadowGeo = new THREE.PlaneGeometry(2.4, 4.9);
    shadowGeo.rotateX(-Math.PI / 2);

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x050912,
      metalness: 0.35,
      roughness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      transparent: true,
      opacity: 0.92,
      envMapIntensity: 0.65,
    });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.88 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0x94a3b8, metalness: 0.85, roughness: 0.25 });
    const darkRearMat = new THREE.MeshStandardMaterial({ color: 0x0f1218, roughness: 0.65, metalness: 0.3 });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xeef6ff,
      emissiveIntensity: 1.8,
    });
    const beamMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(0xfff0cc) },
        uIntensity: { value: 0.07 },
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
        varying vec2 vUv;
        varying vec3 vNormalView;
        varying vec3 vViewPos;
        void main() {
          float fresnel = abs(dot(normalize(vNormalView), normalize(vViewPos)));
          float softEdge = pow(fresnel, 2.2);
          float distFade = pow(smoothstep(0.0, 0.92, vUv.y), 1.8) * smoothstep(1.0, 0.86, vUv.y);
          float alpha = softEdge * distFade * uIntensity;
          gl_FragColor = vec4(uColor * alpha * 1.4, alpha);
        }
      `,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      opacity: 0.6,
      depthWrite: false,
    });

    this.disposables.push(
      bodyGeo,
      glassGeo,
      wheelGeo,
      rimGeo,
      headlightGeo,
      tailGeo,
      tailHousingGeo,
      beamGeo,
      shadowGeo,
      glassMat,
      tireMat,
      rimMat,
      darkRearMat,
      headMat,
      beamMat,
      shadowMat
    );

    // Spawn 12 NPC cars — including Red, Blue, and Yellow clearly visible ahead right from spawn!
    const configs: Array<{ t: number; laneOffset: number; dir: 1 | -1; speedKmh: number }> = [
      { t: 0.032, laneOffset: 3.4, dir: 1, speedKmh: 48 },   // Red right ahead in player's lane!
      { t: 0.055, laneOffset: -3.5, dir: -1, speedKmh: 58 }, // Blue oncoming!
      { t: 0.082, laneOffset: 3.4, dir: 1, speedKmh: 54 },   // Yellow ahead!
      { t: 0.14, laneOffset: -3.5, dir: -1, speedKmh: 62 },
      { t: 0.22, laneOffset: 3.5, dir: 1, speedKmh: 54 },
      { t: 0.31, laneOffset: -3.5, dir: -1, speedKmh: 68 },
      { t: 0.42, laneOffset: 3.4, dir: 1, speedKmh: 60 },
      { t: 0.54, laneOffset: -3.5, dir: -1, speedKmh: 56 },
      { t: 0.65, laneOffset: 3.4, dir: 1, speedKmh: 66 },
      { t: 0.76, laneOffset: -3.5, dir: -1, speedKmh: 52 },
      { t: 0.85, laneOffset: 3.5, dir: 1, speedKmh: 60 },
      { t: 0.93, laneOffset: -3.5, dir: -1, speedKmh: 64 },
    ];

    configs.forEach((cfg, idx) => {
      const carColor = NPC_COLORS[idx % NPC_COLORS.length];
      const carGroup = new THREE.Group();
      const paintMat = new THREE.MeshPhysicalMaterial({
        color: carColor.hex,
        metalness: 0.55,
        roughness: 0.28,
        clearcoat: 0.95,
        clearcoatRoughness: 0.08,
        envMapIntensity: 0.68,
      });
      const brakeMat = new THREE.MeshStandardMaterial({
        color: 0xff2222,
        emissive: 0xff1111,
        emissiveIntensity: 1.3,
      });
      this.disposables.push(paintMat, brakeMat);

      const body = new THREE.Mesh(bodyGeo, paintMat);
      body.castShadow = true;
      body.receiveShadow = true;
      carGroup.add(body);

      const canopy = new THREE.Mesh(glassGeo, glassMat);
      canopy.position.y = 0.03;
      carGroup.add(canopy);

      const wheels: THREE.Object3D[] = [];
      const wPos: Array<[number, number, number]> = [
        [0.86, 0.34, 1.32],
        [-0.86, 0.34, 1.32],
        [0.86, 0.34, -1.32],
        [-0.86, 0.34, -1.32],
      ];
      wPos.forEach(([wx, wy, wz]) => {
        const wg = new THREE.Group();
        wg.position.set(wx, wy, wz);
        wg.add(new THREE.Mesh(wheelGeo, tireMat));
        wg.add(new THREE.Mesh(rimGeo, rimMat));
        carGroup.add(wg);
        wheels.push(wg);
      });

      // Headlights + soft volumetric rain cones
      for (const s of [-1, 1]) {
        const hl = new THREE.Mesh(headlightGeo, headMat);
        hl.position.set(s * 0.62, 0.56, 2.18);
        carGroup.add(hl);

        const beam = new THREE.Mesh(beamGeo, beamMat);
        beam.position.set(s * 0.62, 0.5, 2.24);
        beam.rotation.x = 0.05;
        beam.renderOrder = 4;
        carGroup.add(beam);
      }

      // Recessed dark rear fascia behind full-width glowing LED taillight bar
      const tailHousing = new THREE.Mesh(tailHousingGeo, darkRearMat);
      tailHousing.position.set(0, 0.64, -2.11);
      tailHousing.scale.set(1, 0.85, 0.55);
      carGroup.add(tailHousing);

      const tail = new THREE.Mesh(tailGeo, brakeMat);
      tail.position.set(0, 0.64, -2.16);
      carGroup.add(tail);

      const shadow = new THREE.Mesh(shadowGeo, shadowMat);
      shadow.position.y = 0.06;

      this.group.add(carGroup);
      this.group.add(shadow);

      const speedMs = cfg.speedKmh / 3.6;
      const carState: NpcCarState = {
        mesh: carGroup,
        shadow,
        brakeMat,
        wheels,
        t: cfg.t,
        laneOffset: cfg.laneOffset,
        dir: cfg.dir,
        cruiseSpeedMs: speedMs,
        currentSpeedMs: speedMs,
        hitTimer: 0,
        swerveOffset: 0,
        worldX: 0,
        worldZ: 0,
        headingRad: 0,
        vx: 0,
        vz: 0,
        radius: 1.75,
        colorCss: carColor.css,
      };
      this.cars.push(carState);
      this.positionCarOnSpline(carState, 0);
    });
  }

  private positionCarOnSpline(car: NpcCarState, dt: number): void {
    this.curve.getPointAt(car.t, this._pos);
    this.curve.getTangentAt(car.t, this._tan).normalize();
    this._right.crossVectors(this._tan, this._up).normalize();

    const lat = car.laneOffset + car.swerveOffset;
    car.worldX = this._pos.x + this._right.x * lat;
    car.worldZ = this._pos.z + this._right.z * lat;

    const fx = this._tan.x * car.dir;
    const fz = this._tan.z * car.dir;
    car.headingRad = Math.atan2(fx, fz);
    car.vx = fx * car.currentSpeedMs;
    car.vz = fz * car.currentSpeedMs;

    car.mesh.position.set(car.worldX, 0.04, car.worldZ);
    car.mesh.rotation.set(0, car.headingRad, 0);
    car.shadow.position.set(car.worldX, 0.06, car.worldZ);
    car.shadow.rotation.y = car.headingRad;

    const wheelSpin = (car.currentSpeedMs * dt) / 0.34;
    for (let i = 0; i < car.wheels.length; i++) {
      car.wheels[i].rotation.x += wheelSpin;
    }
  }

  public setHeadlightVisibility(isDark: boolean): void {
    for (const car of this.cars) {
      car.mesh.children.forEach((ch) => {
        if ((ch as THREE.Mesh).isMesh && (ch as THREE.Mesh).renderOrder === 4) {
          ch.visible = isDark;
        }
      });
    }
  }

  public triggerImpact(car: NpcCarState, pushDirX: number, pushDirZ: number): void {
    car.hitTimer = 1.6;
    car.currentSpeedMs *= 0.25;
    car.brakeMat.emissiveIntensity = 2.6;
    // Slight realistic lateral swerve impulse away from player using this car's own local right vector
    const rightX = Math.cos(car.headingRad);
    const rightZ = -Math.sin(car.headingRad);
    const latPush = pushDirX * rightX + pushDirZ * rightZ;
    car.swerveOffset = THREE.MathUtils.clamp(car.swerveOffset + latPush * 0.45, -1.6, 1.6);
  }

  public update(dt: number, active: boolean): void {
    for (const car of this.cars) {
      if (active) {
        if (car.hitTimer > 0) {
          car.hitTimer -= dt;
          car.brakeMat.emissiveIntensity = 2.6;
          if (car.hitTimer <= 0) {
            car.brakeMat.emissiveIntensity = 1.3;
          }
        } else {
          car.currentSpeedMs += (car.cruiseSpeedMs - car.currentSpeedMs) * Math.min(1, dt * 1.4);
          car.swerveOffset *= 1 - Math.min(1, dt * 1.2);
          car.brakeMat.emissiveIntensity = 1.3;
        }
        const dtSpline = (car.currentSpeedMs * dt * car.dir) / this.roadLength;
        car.t = (car.t + dtSpline + 1) % 1;
      }
      this.positionCarOnSpline(car, active ? dt : 0);
    }
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
