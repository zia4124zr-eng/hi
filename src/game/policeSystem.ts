import * as THREE from 'three';
import { ProceduralTextures } from './textures';

export interface PoliceCarState {
  mesh: THREE.Group;
  shadow: THREE.Mesh;
  redLensMat: THREE.MeshStandardMaterial;
  blueLensMat: THREE.MeshStandardMaterial;
  strobeLight: THREE.PointLight;
  brakeMat: THREE.MeshStandardMaterial;
  wheels: THREE.Object3D[];
  // World-space kinematics for genuine GTA pursuit steering & solid collisions
  x: number;
  z: number;
  vx: number;
  vz: number;
  headingRad: number;
  speedMs: number;
  radius: number;
  patrolT: number;
  laneOffset: number;
  isChasing: boolean;
  hitCooldown: number;
  sirenPhase: number;
  active: boolean;
}

export function computeActivePoliceTarget(wantedStars: number): number {
  if (wantedStars <= 0) return 2; // Always keep 2 visible patrolling cruisers on the highway!
  if (wantedStars === 1) return 2;
  if (wantedStars === 2) return 3;
  return 4; // 3..5 stars -> full 4-unit high-speed pursuit!
}

function extrudeInterceptorProfile(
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

export class PoliceSystem {
  public readonly group = new THREE.Group();
  public readonly units: PoliceCarState[] = [];
  private curve: THREE.CatmullRomCurve3;
  private disposables: Array<{ dispose: () => void }> = [];

  private readonly _pos = new THREE.Vector3();
  private readonly _tan = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _up = new THREE.Vector3(0, 1, 0);

  constructor(curve: THREE.CatmullRomCurve3, textures: ProceduralTextures) {
    this.curve = curve;

    // Sculpted Police Interceptor sedan/coupe silhouette (NO BoxGeometry!)
    const bodyShape = new THREE.Shape();
    bodyShape.moveTo(-2.15, 0.26);
    bodyShape.lineTo(2.14, 0.22);
    bodyShape.quadraticCurveTo(2.3, 0.27, 2.28, 0.48);
    bodyShape.bezierCurveTo(2.15, 0.69, 1.75, 0.84, 1.08, 0.89);
    bodyShape.bezierCurveTo(0.75, 0.91, 0.35, 0.92, 0.0, 0.92);
    bodyShape.bezierCurveTo(-0.45, 0.92, -0.88, 0.94, -1.25, 0.96);
    bodyShape.bezierCurveTo(-1.72, 0.96, -2.02, 0.88, -2.18, 0.72);
    bodyShape.lineTo(-2.15, 0.26);
    const bodyGeo = extrudeInterceptorProfile(bodyShape, 1.64, 0.14, 0.05);

    // Classic black-and-white interceptor side doors / center panel wrap
    const doorBandShape = new THREE.Shape();
    doorBandShape.moveTo(-0.92, 0.3);
    doorBandShape.lineTo(0.92, 0.3);
    doorBandShape.lineTo(0.88, 0.9);
    doorBandShape.lineTo(-0.96, 0.91);
    doorBandShape.closePath();
    const doorBandGeo = extrudeInterceptorProfile(doorBandShape, 1.78, 0.08, 0.02);

    const glassShape = new THREE.Shape();
    glassShape.moveTo(-1.1, 0.89);
    glassShape.lineTo(0.86, 0.86);
    glassShape.bezierCurveTo(0.64, 1.12, 0.35, 1.32, 0.04, 1.35);
    glassShape.bezierCurveTo(-0.36, 1.37, -0.78, 1.24, -1.1, 0.96);
    glassShape.closePath();
    const glassGeo = extrudeInterceptorProfile(glassShape, 1.38, 0.09, 0.03);

    // Sculpted white roof cap under the lightbar
    const roofCapGeo = new THREE.CylinderGeometry(0.62, 0.72, 1.28, 14);
    roofCapGeo.rotateZ(Math.PI / 2);
    roofCapGeo.scale(1, 0.08, 0.76);

    // Heavy steel front bull push-bar bumper (curved tubes, unmistakable cop car look!)
    const pushBarTubeGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.98, 8);
    pushBarTubeGeo.rotateZ(Math.PI / 2);
    const pushBarUprightGeo = new THREE.CylinderGeometry(0.035, 0.04, 0.44, 8);

    // Aerodynamic rooftop lightbar housing + red/blue LED pods
    const lightbarBaseGeo = new THREE.CapsuleGeometry(0.065, 0.98, 6, 12);
    lightbarBaseGeo.rotateZ(Math.PI / 2);
    const lensGeo = new THREE.CapsuleGeometry(0.072, 0.34, 6, 10);
    lensGeo.rotateZ(Math.PI / 2);

    const wheelGeo = new THREE.CylinderGeometry(0.35, 0.35, 0.26, 16);
    wheelGeo.rotateZ(Math.PI / 2);
    const rimGeo = new THREE.CylinderGeometry(0.21, 0.21, 0.275, 10);
    rimGeo.rotateZ(Math.PI / 2);
    const headlightGeo = new THREE.CylinderGeometry(0.052, 0.052, 0.38, 8);
    headlightGeo.rotateZ(Math.PI / 2);
    const tailGeo = new THREE.CylinderGeometry(0.038, 0.038, 1.56, 8);
    tailGeo.rotateZ(Math.PI / 2);
    const beamGeo = new THREE.ConeGeometry(1.85, 14, 18, 1, true);
    beamGeo.translate(0, -7, 0);
    beamGeo.rotateX(-Math.PI / 2);
    const shadowGeo = new THREE.PlaneGeometry(2.55, 5.1);
    shadowGeo.rotateX(-Math.PI / 2);

    const blackPaintMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b0e14,
      metalness: 0.72,
      roughness: 0.22,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
      envMapIntensity: 0.9,
    });
    const whitePaintMat = new THREE.MeshPhysicalMaterial({
      color: 0xf1f5f9,
      metalness: 0.28,
      roughness: 0.24,
      clearcoat: 0.95,
      clearcoatRoughness: 0.08,
      envMapIntensity: 0.85,
    });
    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x040812,
      metalness: 0.35,
      roughness: 0.06,
      clearcoat: 1.0,
      transparent: true,
      opacity: 0.94,
    });
    const metalMat = new THREE.MeshStandardMaterial({
      color: 0x262c36,
      metalness: 0.86,
      roughness: 0.32,
    });
    const tireMat = new THREE.MeshStandardMaterial({ color: 0x16181c, roughness: 0.9 });
    const rimMat = new THREE.MeshStandardMaterial({ color: 0xd1d5db, metalness: 0.9, roughness: 0.22 });
    const headMat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      emissive: 0xf0f8ff,
      emissiveIntensity: 2.2,
    });
    const beamMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      uniforms: {
        uColor: { value: new THREE.Color(0xdbeafe) },
        uIntensity: { value: 0.09 },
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
          float softEdge = pow(fresnel, 2.1);
          float distFade = pow(smoothstep(0.0, 0.92, vUv.y), 1.65) * smoothstep(1.0, 0.86, vUv.y);
          float alpha = softEdge * distFade * uIntensity;
          gl_FragColor = vec4(uColor * alpha * 1.5, alpha);
        }
      `,
    });
    const shadowMat = new THREE.MeshBasicMaterial({
      map: textures.contactShadow,
      transparent: true,
      opacity: 0.65,
      depthWrite: false,
    });

    this.disposables.push(
      bodyGeo,
      doorBandGeo,
      glassGeo,
      roofCapGeo,
      pushBarTubeGeo,
      pushBarUprightGeo,
      lightbarBaseGeo,
      lensGeo,
      wheelGeo,
      rimGeo,
      headlightGeo,
      tailGeo,
      beamGeo,
      shadowGeo,
      blackPaintMat,
      whitePaintMat,
      glassMat,
      metalMat,
      tireMat,
      rimMat,
      headMat,
      beamMat,
      shadowMat
    );

    // Build 4 Police Interceptor units (Unit 0 spawns RIGHT ahead in left lane clear of oncoming traffic!)
    const initialSpawns: Array<{ t: number; laneOffset: number }> = [
      { t: 0.028, laneOffset: -3.2 }, // Clearly visible right ahead at spawn!
      { t: 0.24, laneOffset: 3.4 },
      { t: 0.56, laneOffset: -3.4 },
      { t: 0.82, laneOffset: 3.4 },
    ];

    initialSpawns.forEach((cfg, idx) => {
      const carGroup = new THREE.Group();

      const body = new THREE.Mesh(bodyGeo, blackPaintMat);
      body.castShadow = true;
      body.receiveShadow = true;
      carGroup.add(body);

      const whiteDoors = new THREE.Mesh(doorBandGeo, whitePaintMat);
      carGroup.add(whiteDoors);

      const canopy = new THREE.Mesh(glassGeo, glassMat);
      canopy.position.y = 0.03;
      carGroup.add(canopy);

      const roofCap = new THREE.Mesh(roofCapGeo, whitePaintMat);
      roofCap.position.set(0, 1.38, -0.14);
      carGroup.add(roofCap);

      // Front heavy-duty bull push-bar bumper
      const topBar = new THREE.Mesh(pushBarTubeGeo, metalMat);
      topBar.position.set(0, 0.58, 2.38);
      carGroup.add(topBar);
      const lowBar = new THREE.Mesh(pushBarTubeGeo, metalMat);
      lowBar.position.set(0, 0.36, 2.4);
      carGroup.add(lowBar);
      for (const s of [-0.36, 0.36]) {
        const upBar = new THREE.Mesh(pushBarUprightGeo, metalMat);
        upBar.position.set(s, 0.48, 2.37);
        upBar.rotation.x = 0.14;
        carGroup.add(upBar);
      }

      // Rooftop police lightbar with independent pulsing red & blue LED pods
      const redLensMat = new THREE.MeshStandardMaterial({
        color: 0xef4444,
        emissive: 0xff1e1e,
        emissiveIntensity: 3.0,
        roughness: 0.15,
      });
      const blueLensMat = new THREE.MeshStandardMaterial({
        color: 0x3b82f6,
        emissive: 0x1d7dff,
        emissiveIntensity: 0.25,
        roughness: 0.15,
      });
      const brakeMat = new THREE.MeshStandardMaterial({
        color: 0xff2222,
        emissive: 0xff1111,
        emissiveIntensity: 1.4,
      });
      this.disposables.push(redLensMat, blueLensMat, brakeMat);

      const lbBase = new THREE.Mesh(lightbarBaseGeo, metalMat);
      lbBase.position.set(0, 1.46, -0.08);
      carGroup.add(lbBase);

      const redPod = new THREE.Mesh(lensGeo, redLensMat);
      redPod.position.set(0.32, 1.49, -0.08);
      carGroup.add(redPod);

      const bluePod = new THREE.Mesh(lensGeo, blueLensMat);
      bluePod.position.set(-0.32, 1.49, -0.08);
      carGroup.add(bluePod);

      // Subtle dynamic flashing police light casting onto asphalt & nearby cars!
      const strobeLight = new THREE.PointLight(0xff2a2a, 1.6, 12, 2.0);
      strobeLight.position.set(0, 1.85, -0.08);
      carGroup.add(strobeLight);

      const wheels: THREE.Object3D[] = [];
      const wPos: Array<[number, number, number]> = [
        [0.88, 0.35, 1.36],
        [-0.88, 0.35, 1.36],
        [0.88, 0.35, -1.36],
        [-0.88, 0.35, -1.36],
      ];
      wPos.forEach(([wx, wy, wz]) => {
        const wg = new THREE.Group();
        wg.position.set(wx, wy, wz);
        wg.add(new THREE.Mesh(wheelGeo, tireMat));
        wg.add(new THREE.Mesh(rimGeo, rimMat));
        carGroup.add(wg);
        wheels.push(wg);
      });

      // Headlights + forward volumetric cones
      for (const s of [-1, 1]) {
        const hl = new THREE.Mesh(headlightGeo, headMat);
        hl.position.set(s * 0.64, 0.59, 2.24);
        carGroup.add(hl);

        const beam = new THREE.Mesh(beamGeo, beamMat);
        beam.position.set(s * 0.64, 0.52, 2.3);
        beam.rotation.x = 0.05;
        beam.renderOrder = 4;
        carGroup.add(beam);
      }

      const tail = new THREE.Mesh(tailGeo, brakeMat);
      tail.position.set(0, 0.66, -2.2);
      carGroup.add(tail);

      const shadow = new THREE.Mesh(shadowGeo, shadowMat);
      shadow.position.y = 0.06;

      this.group.add(carGroup);
      this.group.add(shadow);

      this.curve.getPointAt(cfg.t, this._pos);
      this.curve.getTangentAt(cfg.t, this._tan).normalize();
      this._right.crossVectors(this._tan, this._up).normalize();
      const x = this._pos.x + this._right.x * cfg.laneOffset;
      const z = this._pos.z + this._right.z * cfg.laneOffset;
      const heading = Math.atan2(this._tan.x, this._tan.z);

      const unit: PoliceCarState = {
        mesh: carGroup,
        shadow,
        redLensMat,
        blueLensMat,
        strobeLight,
        brakeMat,
        wheels,
        x,
        z,
        vx: 0,
        vz: 0,
        headingRad: heading,
        speedMs: 14,
        radius: 1.85,
        patrolT: cfg.t,
        laneOffset: cfg.laneOffset,
        isChasing: false,
        hitCooldown: 0,
        sirenPhase: idx * 1.4,
        active: idx < 2,
      };
      carGroup.visible = unit.active;
      shadow.visible = unit.active;
      carGroup.position.set(x, 0.04, z);
      carGroup.rotation.set(0, heading, 0);
      shadow.position.set(x, 0.06, z);
      shadow.rotation.y = heading;
      this.units.push(unit);
    });
  }

  public setHeadlightVisibility(isDark: boolean): void {
    for (const unit of this.units) {
      unit.mesh.children.forEach((ch) => {
        if ((ch as THREE.Mesh).isMesh && (ch as THREE.Mesh).renderOrder === 4) {
          ch.visible = isDark;
        }
      });
    }
  }

  public triggerImpact(unit: PoliceCarState, pushDirX: number, pushDirZ: number): void {
    unit.hitCooldown = 0.55;
    unit.vx += pushDirX * 6;
    unit.vz += pushDirZ * 6;
    unit.speedMs *= 0.45;
  }

  public update(
    dt: number,
    elapsedSec: number,
    wantedStars: number,
    playerX: number,
    playerZ: number,
    roadSamples: ReadonlyArray<{ x: number; z: number; tx: number; tz: number; rx: number; rz: number }>,
    roadHalfWidth: number
  ): void {
    const activeTarget = computeActivePoliceTarget(wantedStars);

    for (let i = 0; i < this.units.length; i++) {
      const unit = this.units[i];
      const shouldBeActive = i < activeTarget;

      // Newly activated reinforcement unit spawns downrange behind or ahead of player!
      if (shouldBeActive && !unit.active) {
        unit.active = true;
        unit.mesh.visible = true;
        unit.shadow.visible = true;
        // Find road sample ~65m behind player so reinforcements roll up dramatically!
        let bestIdx = 0;
        let bestDistSq = Infinity;
        for (let k = 0; k < roadSamples.length; k++) {
          const dx = playerX - roadSamples[k].x;
          const dz = playerZ - roadSamples[k].z;
          const dSq = dx * dx + dz * dz;
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestIdx = k;
          }
        }
        const spawnIdx = (bestIdx - 14 - i * 4 + roadSamples.length) % roadSamples.length;
        const sp = roadSamples[spawnIdx];
        const lane = i % 2 === 0 ? -3.0 : 3.0;
        unit.x = sp.x + sp.rx * lane;
        unit.z = sp.z + sp.rz * lane;
        unit.headingRad = Math.atan2(sp.tx, sp.tz);
        unit.speedMs = 24;
      } else if (!shouldBeActive && unit.active) {
        unit.active = false;
        unit.mesh.visible = false;
        unit.shadow.visible = false;
        continue;
      }

      if (!unit.active) continue;

      if (unit.hitCooldown > 0) unit.hitCooldown -= dt;

      // Red & Blue alternating LED rooftop strobe (faster & brighter during active chase!)
      unit.isChasing = wantedStars >= 1;
      const flashFreq = unit.isChasing ? 15.0 : 5.2;
      const phase = Math.sin(elapsedSec * flashFreq + unit.sirenPhase);
      const isRed = phase > 0;
      unit.redLensMat.emissiveIntensity = isRed ? (unit.isChasing ? 4.2 : 2.2) : 0.18;
      unit.blueLensMat.emissiveIntensity = !isRed ? (unit.isChasing ? 4.2 : 2.2) : 0.18;
      unit.strobeLight.color.setHex(isRed ? 0xff2222 : 0x2288ff);
      unit.strobeLight.intensity = unit.isChasing ? 2.6 : 0.9;

      // Steering target: direct aggressive pursuit when Wanted >= 1 star, else smooth highway patrol!
      let targetX = unit.x;
      let targetZ = unit.z;
      let targetSpeed = 16;

      if (unit.isChasing) {
        const dxP = playerX - unit.x;
        const dzP = playerZ - unit.z;
        const distP = Math.hypot(dxP, dzP);

        // Spread units slightly laterally so multiple interceptors try to box the player in!
        const flankOffset = (i - 1) * 2.2;
        const sideX = Math.cos(unit.headingRad) * flankOffset;
        const sideZ = -Math.sin(unit.headingRad) * flankOffset;
        targetX = playerX + sideX * Math.min(1, distP / 18);
        targetZ = playerZ + sideZ * Math.min(1, distP / 18);

        // Catch-up speed scales with wanted heat stars (up to ~195 km/h at 5★!)
        const baseChase = 24 + wantedStars * 5.2;
        targetSpeed = distP > 55 ? baseChase * 1.25 : distP < 10 ? baseChase * 0.92 : baseChase;

        // If hopelessly far away (>185m), teleport-reposition along highway behind player for non-stop GTA action
        if (distP > 185) {
          let bestIdx = 0;
          let bestDistSq = Infinity;
          for (let k = 0; k < roadSamples.length; k++) {
            const dx = playerX - roadSamples[k].x;
            const dz = playerZ - roadSamples[k].z;
            const dSq = dx * dx + dz * dz;
            if (dSq < bestDistSq) {
              bestDistSq = dSq;
              bestIdx = k;
            }
          }
          const spawnIdx = (bestIdx - 18 - i * 4 + roadSamples.length) % roadSamples.length;
          const sp = roadSamples[spawnIdx];
          unit.x = sp.x + sp.rx * (i % 2 === 0 ? -3.0 : 3.0);
          unit.z = sp.z + sp.rz * (i % 2 === 0 ? -3.0 : 3.0);
          unit.headingRad = Math.atan2(sp.tx, sp.tz);
          unit.speedMs = 28;
        }
      } else {
        // Highway patrol loop
        const stepT = (15 * dt) / 950;
        unit.patrolT = (unit.patrolT + stepT) % 1;
        this.curve.getPointAt(unit.patrolT, this._pos);
        this.curve.getTangentAt(unit.patrolT, this._tan).normalize();
        this._right.crossVectors(this._tan, this._up).normalize();
        targetX = this._pos.x + this._right.x * unit.laneOffset;
        targetZ = this._pos.z + this._right.z * unit.laneOffset;
        targetSpeed = 14.5;
      }

      // Smooth steering toward target heading
      const desiredHeading = Math.atan2(targetX - unit.x, targetZ - unit.z);
      let angleDiff = desiredHeading - unit.headingRad;
      while (angleDiff > Math.PI) angleDiff -= Math.PI * 2;
      while (angleDiff < -Math.PI) angleDiff += Math.PI * 2;
      const maxTurnRate = unit.isChasing ? 2.45 : 2.1;
      unit.headingRad += Math.max(-maxTurnRate * dt, Math.min(maxTurnRate * dt, angleDiff * 3.8 * dt));

      unit.speedMs += (targetSpeed - unit.speedMs) * Math.min(1, dt * (unit.isChasing ? 2.6 : 1.8));
      const fx = Math.sin(unit.headingRad);
      const fz = Math.cos(unit.headingRad);
      unit.vx = fx * unit.speedMs;
      unit.vz = fz * unit.speedMs;
      unit.x += unit.vx * dt;
      unit.z += unit.vz * dt;

      // Keep police cruisers solidly inside highway guardrails
      let bestIdx = 0;
      let bestDistSq = Infinity;
      for (let k = 0; k < roadSamples.length; k++) {
        const dx = unit.x - roadSamples[k].x;
        const dz = unit.z - roadSamples[k].z;
        const dSq = dx * dx + dz * dz;
        if (dSq < bestDistSq) {
          bestDistSq = dSq;
          bestIdx = k;
        }
      }
      const s = roadSamples[bestIdx];
      const signedLat = (unit.x - s.x) * s.rx + (unit.z - s.z) * s.rz;
      const maxLat = roadHalfWidth - 0.55;
      if (Math.abs(signedLat) > maxLat) {
        const side = signedLat >= 0 ? 1 : -1;
        const over = Math.abs(signedLat) - maxLat;
        unit.x -= s.rx * side * over;
        unit.z -= s.rz * side * over;
      }

      unit.mesh.position.set(unit.x, 0.04, unit.z);
      unit.mesh.rotation.set(0, unit.headingRad, 0);
      unit.shadow.position.set(unit.x, 0.06, unit.z);
      unit.shadow.rotation.y = unit.headingRad;

      const spin = (unit.speedMs * dt) / 0.35;
      for (let w = 0; w < unit.wheels.length; w++) {
        unit.wheels[w].rotation.x += spin;
      }
    }
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
