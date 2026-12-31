import * as THREE from 'three';

export type PickupKind = 'cash' | 'nitro' | 'bribe';

export interface WorldPickup {
  kind: PickupKind;
  mesh: THREE.Group;
  ring: THREE.Mesh;
  x: number;
  z: number;
  respawnTimer: number;
  phase: number;
  colorCss: string;
}

export interface BoostPad {
  mesh: THREE.Group;
  x: number;
  z: number;
  headingRad: number;
  cooldown: number;
}

export interface DestructibleCone {
  mesh: THREE.Group;
  homeX: number;
  homeZ: number;
  x: number;
  y: number;
  z: number;
  vx: number;
  vy: number;
  vz: number;
  rx: number;
  rz: number;
  hit: boolean;
  resetTimer: number;
}

export class GtaWorldItems {
  public readonly group = new THREE.Group();
  public readonly pickups: WorldPickup[] = [];
  public readonly boostPads: BoostPad[] = [];
  public readonly cones: DestructibleCone[] = [];
  private disposables: Array<{ dispose: () => void }> = [];

  private readonly _pos = new THREE.Vector3();
  private readonly _tan = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _up = new THREE.Vector3(0, 1, 0);

  constructor(curve: THREE.CatmullRomCurve3) {
    // Shared materials
    const cashMat = new THREE.MeshStandardMaterial({
      color: 0x22c55e,
      emissive: 0x16a34a,
      emissiveIntensity: 1.5,
      roughness: 0.3,
    });
    const cashBandMat = new THREE.MeshStandardMaterial({
      color: 0xfef08a,
      roughness: 0.5,
    });
    const nitroMat = new THREE.MeshPhysicalMaterial({
      color: 0x0ea5e9,
      emissive: 0x0284c7,
      emissiveIntensity: 1.9,
      metalness: 0.75,
      roughness: 0.2,
      clearcoat: 1.0,
    });
    const bribeMat = new THREE.MeshStandardMaterial({
      color: 0xfacc15,
      emissive: 0xf59e0b,
      emissiveIntensity: 2.2,
      metalness: 0.85,
      roughness: 0.18,
    });
    const ringGeo = new THREE.RingGeometry(0.95, 1.25, 24);
    ringGeo.rotateX(-Math.PI / 2);

    const cashGeo = new THREE.BoxGeometry(0.82, 0.36, 0.44);
    const bandGeo = new THREE.BoxGeometry(0.2, 0.39, 0.46);
    const bottleGeo = new THREE.CapsuleGeometry(0.16, 0.56, 6, 12);
    const valveGeo = new THREE.CylinderGeometry(0.06, 0.08, 0.18, 8);
    const starShape = new THREE.Shape();
    for (let i = 0; i < 10; i++) {
      const a = (i / 10) * Math.PI * 2 - Math.PI / 2;
      const r = i % 2 === 0 ? 0.58 : 0.26;
      const px = Math.cos(a) * r;
      const py = Math.sin(a) * r;
      if (i === 0) starShape.moveTo(px, py);
      else starShape.lineTo(px, py);
    }
    starShape.closePath();
    const starGeo = new THREE.ExtrudeGeometry(starShape, {
      depth: 0.16,
      bevelEnabled: true,
      bevelThickness: 0.04,
      bevelSize: 0.03,
      bevelSegments: 2,
    });
    starGeo.center();

    this.disposables.push(
      cashMat,
      cashBandMat,
      nitroMat,
      bribeMat,
      ringGeo,
      cashGeo,
      bandGeo,
      bottleGeo,
      valveGeo,
      starGeo
    );

    // 1. Floating Collectibles around highway loop (first items immediately visible ahead of spawn!)
    const pickupConfigs: Array<{ t: number; lane: number; kind: PickupKind }> = [
      { t: 0.02, lane: 1.5, kind: 'cash' },   // Right in front of spawn!
      { t: 0.062, lane: 0.2, kind: 'nitro' }, // Right ahead past the gantry!
      { t: 0.11, lane: -2.8, kind: 'bribe' },
      { t: 0.18, lane: 3.2, kind: 'cash' },
      { t: 0.26, lane: -2.5, kind: 'cash' },
      { t: 0.34, lane: 2.0, kind: 'nitro' },
      { t: 0.41, lane: 0.0, kind: 'cash' },
      { t: 0.49, lane: -3.2, kind: 'bribe' },
      { t: 0.58, lane: 3.0, kind: 'cash' },
      { t: 0.66, lane: -2.2, kind: 'nitro' },
      { t: 0.74, lane: 2.4, kind: 'cash' },
      { t: 0.83, lane: -2.6, kind: 'cash' },
      { t: 0.90, lane: 0.5, kind: 'bribe' },
      { t: 0.96, lane: 2.2, kind: 'nitro' },
    ];

    pickupConfigs.forEach((cfg, idx) => {
      curve.getPointAt(cfg.t, this._pos);
      curve.getTangentAt(cfg.t, this._tan).normalize();
      this._right.crossVectors(this._tan, this._up).normalize();
      const x = this._pos.x + this._right.x * cfg.lane;
      const z = this._pos.z + this._right.z * cfg.lane;

      const mesh = new THREE.Group();
      mesh.position.set(x, 1.15, z);

      let colorHex = 0x22c55e;
      let colorCss = '#22c55e';
      if (cfg.kind === 'cash') {
        const stack = new THREE.Mesh(cashGeo, cashMat);
        const band = new THREE.Mesh(bandGeo, cashBandMat);
        mesh.add(stack, band);
      } else if (cfg.kind === 'nitro') {
        colorHex = 0x38bdf8;
        colorCss = '#38bdf8';
        for (const s of [-0.2, 0.2]) {
          const b = new THREE.Mesh(bottleGeo, nitroMat);
          b.position.x = s;
          b.rotation.z = s * 0.25;
          const v = new THREE.Mesh(valveGeo, cashBandMat);
          v.position.set(s, 0.45, 0);
          mesh.add(b, v);
        }
      } else {
        colorHex = 0xfacc15;
        colorCss = '#facc15';
        const st = new THREE.Mesh(starGeo, bribeMat);
        mesh.add(st);
      }

      const ringMat = new THREE.MeshBasicMaterial({
        color: colorHex,
        transparent: true,
        opacity: 0.65,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      this.disposables.push(ringMat);
      const ring = new THREE.Mesh(ringGeo, ringMat);
      ring.position.set(x, 0.08, z);

      this.group.add(mesh, ring);
      this.pickups.push({
        kind: cfg.kind,
        mesh,
        ring,
        x,
        z,
        respawnTimer: 0,
        phase: idx * 0.9,
        colorCss,
      });
    });

    // 2. Glowing Highway Speed Boost Pads (chevron turbo strips!)
    const padCanvas = document.createElement('canvas');
    padCanvas.width = 128;
    padCanvas.height = 256;
    const pctx = padCanvas.getContext('2d');
    if (pctx) {
      pctx.fillStyle = 'rgba(2, 132, 199, 0.16)';
      pctx.fillRect(0, 0, 128, 256);
      for (let i = 0; i < 4; i++) {
        const y = i * 64 + 14;
        pctx.strokeStyle = i % 2 === 0 ? '#38bdf8' : '#facc15';
        pctx.lineWidth = 10;
        pctx.lineCap = 'round';
        pctx.beginPath();
        pctx.moveTo(20, y + 36);
        pctx.lineTo(64, y + 4);
        pctx.lineTo(108, y + 36);
        pctx.stroke();
      }
    }
    const padTex = new THREE.CanvasTexture(padCanvas);
    padTex.colorSpace = THREE.SRGBColorSpace;
    const padGeo = new THREE.PlaneGeometry(3.8, 7.8);
    padGeo.rotateX(-Math.PI / 2);
    const padMat = new THREE.MeshBasicMaterial({
      map: padTex,
      transparent: true,
      opacity: 1.0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.disposables.push(padTex, padGeo, padMat);

    const padConfigs: Array<{ t: number; lane: number }> = [
      { t: 0.024, lane: 4.8 }, // Immediately visible straight ahead in right lane!
      { t: 0.28, lane: 3.2 },
      { t: 0.52, lane: -3.2 },
      { t: 0.78, lane: 3.0 },
    ];
    padConfigs.forEach((cfg) => {
      curve.getPointAt(cfg.t, this._pos);
      curve.getTangentAt(cfg.t, this._tan).normalize();
      this._right.crossVectors(this._tan, this._up).normalize();
      const x = this._pos.x + this._right.x * cfg.lane;
      const z = this._pos.z + this._right.z * cfg.lane;
      const heading = Math.atan2(this._tan.x, this._tan.z);

      const g = new THREE.Group();
      g.position.set(x, 0.075, z);
      g.rotation.y = heading;
      g.add(new THREE.Mesh(padGeo, padMat));
      this.group.add(g);
      this.boostPads.push({ mesh: g, x, z, headingRad: heading, cooldown: 0 });
    });

    // 3. Destructible Physics Traffic Cones (blast through them and watch them tumble!)
    const coneOrangeMat = new THREE.MeshStandardMaterial({
      color: 0xff5a1f,
      emissive: 0xaa2800,
      emissiveIntensity: 0.25,
      roughness: 0.55,
    });
    const coneBandMat = new THREE.MeshStandardMaterial({
      color: 0xf8fafc,
      emissive: 0x94a3b8,
      emissiveIntensity: 0.35,
      roughness: 0.35,
    });
    const coneBaseGeo = new THREE.BoxGeometry(0.46, 0.06, 0.46);
    const coneBodyGeo = new THREE.ConeGeometry(0.18, 0.68, 12);
    const coneStripeGeo = new THREE.CylinderGeometry(0.085, 0.12, 0.14, 12);
    this.disposables.push(coneOrangeMat, coneBandMat, coneBaseGeo, coneBodyGeo, coneStripeGeo);

    const coneClusters = [0.015, 0.095, 0.36, 0.68];
    coneClusters.forEach((baseT) => {
      for (let c = 0; c < 4; c++) {
        const t = (baseT + c * 0.0045) % 1;
        curve.getPointAt(t, this._pos);
        curve.getTangentAt(t, this._tan).normalize();
        this._right.crossVectors(this._tan, this._up).normalize();
        const lane = c % 2 === 0 ? 7.2 : -7.2;
        const x = this._pos.x + this._right.x * lane;
        const z = this._pos.z + this._right.z * lane;

        const g = new THREE.Group();
        g.position.set(x, 0.04, z);
        const base = new THREE.Mesh(coneBaseGeo, coneOrangeMat);
        base.position.y = 0.03;
        const body = new THREE.Mesh(coneBodyGeo, coneOrangeMat);
        body.position.y = 0.38;
        const stripe = new THREE.Mesh(coneStripeGeo, coneBandMat);
        stripe.position.y = 0.44;
        g.add(base, body, stripe);
        this.group.add(g);

        this.cones.push({
          mesh: g,
          homeX: x,
          homeZ: z,
          x,
          y: 0.04,
          z,
          vx: 0,
          vy: 0,
          vz: 0,
          rx: 0,
          rz: 0,
          hit: false,
          resetTimer: 0,
        });
      }
    });
  }

  public update(dt: number, elapsedSec: number): void {
    // Animate floating pickups
    for (const p of this.pickups) {
      if (p.respawnTimer > 0) {
        p.respawnTimer -= dt;
        if (p.respawnTimer <= 0) {
          p.mesh.visible = true;
          p.ring.visible = true;
        }
        continue;
      }
      p.mesh.rotation.y = elapsedSec * 2.1 + p.phase;
      p.mesh.position.y = 1.05 + Math.sin(elapsedSec * 3.4 + p.phase) * 0.2;
      const pulse = 0.92 + 0.16 * Math.sin(elapsedSec * 4.2 + p.phase);
      p.ring.scale.set(pulse, pulse, 1);
    }

    // Cool down boost pads
    for (const pad of this.boostPads) {
      if (pad.cooldown > 0) pad.cooldown -= dt;
    }

    // Simulate flying/tumbling destructible cones
    for (const c of this.cones) {
      if (!c.hit) continue;
      c.resetTimer -= dt;
      if (c.resetTimer <= 0) {
        c.hit = false;
        c.x = c.homeX;
        c.y = 0.04;
        c.z = c.homeZ;
        c.vx = 0;
        c.vy = 0;
        c.vz = 0;
        c.rx = 0;
        c.rz = 0;
        c.mesh.position.set(c.x, c.y, c.z);
        c.mesh.rotation.set(0, 0, 0);
        continue;
      }
      c.vy -= 18 * dt;
      c.x += c.vx * dt;
      c.y += c.vy * dt;
      c.z += c.vz * dt;
      if (c.y < 0.08) {
        c.y = 0.08;
        c.vy = -c.vy * 0.35;
        c.vx *= 0.8;
        c.vz *= 0.8;
      }
      c.rx += c.vz * dt * 0.9;
      c.rz -= c.vx * dt * 0.9;
      c.mesh.position.set(c.x, c.y, c.z);
      c.mesh.rotation.set(c.rx, 0, c.rz);
    }
  }

  public hitCone(cone: DestructibleCone, carVx: number, carVz: number): void {
    cone.hit = true;
    cone.resetTimer = 9.0;
    cone.vx = carVx * 1.15 + (Math.random() - 0.5) * 6;
    cone.vz = carVz * 1.15 + (Math.random() - 0.5) * 6;
    cone.vy = 5.5 + Math.random() * 4.5;
  }

  public dispose(): void {
    this.disposables.forEach((d) => d.dispose());
  }
}
