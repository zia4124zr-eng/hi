import * as THREE from 'three';
import * as CANNON from 'cannon-es';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { Sky } from 'three/addons/objects/Sky.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import {
  CameraMode,
  CAR_PAINTS,
  CarPaintOption,
  ControlInput,
  GamePhase,
  HudDomRefs,
  TIME_PRESETS,
  TimeOfDay,
  WheelDetectionInfo,
} from './types';
import { createProceduralTextures, ProceduralTextures } from './textures';
import { buildOpenWorld, WorldEnvironment } from './roadNetwork';
import { buildSculptedSupercar, BuiltCarRig, loadCustomGlbCar } from './carBuilder';
import { NpcTrafficSystem } from './npcTraffic';
import { PoliceSystem } from './policeSystem';
import { GtaWorldItems } from './gtaWorldItems';
import { AudioEngine } from './audioEngine';
import {
  computeActiveWingState,
  computeAeroForces,
  computeBrakeHeat,
  computeCountersteerAssist,
  computeCurbRumble,
  computeDrivetrain,
  computeDriftState,
  computeExhaustFlameState,
  computeSteeringLimit,
  computeTireSlipRatio,
  computeTorqueCurve,
  computeWeightTransfer,
  dampValue,
  GEAR_DRIVE_RATIOS,
  MAX_RPM,
  msToKmh,
  resolveCircleCollision,
  ROAD_HALF_WIDTH,
} from './vehicleMath';

function detectSoftwareWebGl(): boolean {
  try {
    const gl = document.createElement('canvas').getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param));
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

// Custom GLSL radial motion blur + speed chromatic aberration + cinematic teal/amber color grading pass
const SpeedGradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uBlurStrength: { value: 0.0 },
    uChroma: { value: 0.0 },
    uTintCool: { value: new THREE.Color(0x0a1c30) },
    uTintWarm: { value: new THREE.Color(0xffb470) },
    uContrast: { value: 1.04 },
    uSaturation: { value: 1.12 },
    uVignette: { value: 0.26 },
  },
  vertexShader: `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform sampler2D tDiffuse;
    uniform float uBlurStrength;
    uniform float uChroma;
    uniform vec3 uTintCool;
    uniform vec3 uTintWarm;
    uniform float uContrast;
    uniform float uSaturation;
    uniform float uVignette;
    varying vec2 vUv;

    void main() {
      vec2 center = vec2(0.5, 0.5);
      vec2 dir = vUv - center;
      float dist = length(dir);

      vec3 col = vec3(0.0);
      if (uBlurStrength > 0.001) {
        // 8-tap radial velocity zoom blur (makes 200 KM/H feel like 400!)
        float total = 0.0;
        for (int i = 0; i < 8; i++) {
          float scale = 1.0 - (float(i) / 7.0) * uBlurStrength * dist;
          vec2 uv = clamp(center + dir * scale, vec2(0.0), vec2(1.0));
          float w = 1.0 - float(i) * 0.08;
          col += texture2D(tDiffuse, uv).rgb * w;
          total += w;
        }
        col /= total;
      } else {
        col = texture2D(tDiffuse, vUv).rgb;
      }

      // Subtle radial chromatic aberration at high speed or crash trauma
      if (uChroma > 0.0005) {
        vec2 offset = dir * uChroma * dist;
        col.r = mix(col.r, texture2D(tDiffuse, clamp(vUv + offset, 0.0, 1.0)).r, 0.55);
        col.b = mix(col.b, texture2D(tDiffuse, clamp(vUv - offset, 0.0, 1.0)).b, 0.55);
      }

      // Clamp extreme HDR spikes before grading so lights never wash out the screen
      col = min(max(col, vec3(0.0)), vec3(6.0));

      // Subtle cinematic split-tone color grading (deep cool shadows + warm highlights)
      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(col, col * mix(vec3(1.0), uTintCool * 1.4, 0.12), (1.0 - smoothstep(0.0, 0.35, luma)));
      col = mix(col, col * mix(vec3(1.0), uTintWarm, 0.08), smoothstep(0.7, 1.8, luma));

      // HDR-safe contrast curve & subtle saturation
      col = pow(max(col, vec3(0.0)), vec3(uContrast));
      luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      col = mix(vec3(luma), col, uSaturation);

      // Subtle lens vignette
      float vig = 1.0 - smoothstep(0.48, 1.15, dist) * uVignette;
      col *= vig;

      gl_FragColor = vec4(max(col, vec3(0.0)), 1.0);
    }
  `,
};

interface SmokeParticle {
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
  size: number;
}

interface SparkParticle {
  life: number;
  maxLife: number;
  pos: THREE.Vector3;
  vel: THREE.Vector3;
}

export interface EngineCallbacks {
  onPhaseChange?: (phase: GamePhase) => void;
  onCameraChange?: (mode: CameraMode) => void;
  onCarInfoChange?: (info: WheelDetectionInfo) => void;
  onAudioChange?: (muted: boolean) => void;
  onHeadlightsChange?: (on: boolean) => void;
  onWebGlError?: (msg: string) => void;
}

export class ApexGameEngine {
  private container: HTMLElement;
  private hudRefs: React.MutableRefObject<HudDomRefs>;
  private callbacks: EngineCallbacks;

  private isSoftwareGl: boolean;
  private renderer!: THREE.WebGLRenderer;
  private scene!: THREE.Scene;
  private camera!: THREE.PerspectiveCamera;
  private composer: EffectComposer | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private speedGradePass: ShaderPass | null = null;
  private reflector: Reflector | null = null;
  private wetMirrorFallback: THREE.Mesh | null = null;
  private sky!: Sky;
  private sunLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private textures!: ProceduralTextures;
  private worldEnv!: WorldEnvironment;
  private npcTraffic!: NpcTrafficSystem;
  private policeSystem!: PoliceSystem;
  private gtaItems!: GtaWorldItems;
  private carRig!: BuiltCarRig;
  private audio = new AudioEngine();

  // Falling rain streaks & high-speed camera wind lines
  private rainLines!: THREE.LineSegments;
  private rainBasePos!: Float32Array;
  private speedLines!: THREE.LineSegments;
  private speedLinesMat!: THREE.LineBasicMaterial;
  private readonly rainCount = 650;
  private rainActive = true;

  // Cannon-es physics world
  private physicsWorld!: CANNON.World;
  private chassisBody!: CANNON.Body;
  private vehicle!: CANNON.RaycastVehicle;
  private steerValue = 0;

  // Weight transfer dynamic body attitude
  private bodyPitch = 0;
  private bodyRoll = 0;
  private prevForwardSpeed = 0;
  private prevLateralSpeed = 0;
  private elapsedSec = 0;
  private impactCooldown = 0;

  // Game & camera state
  private phase: GamePhase = 'title';
  private cameraMode: CameraMode = 'chase';
  private timeOfDay: TimeOfDay = 'night';
  private currentPaint: CarPaintOption = CAR_PAINTS[0];
  private headlightsOn = true;

  // Input state
  private keys = new Set<string>();
  private touchInput: ControlInput = {
    throttle: false,
    brake: false,
    left: false,
    right: false,
    handbrake: false,
  };

  // 360° GTA-style free-look camera state (works in Chase, Cockpit, Orbit, & Title!)
  private orbitYaw = 0.6;
  private orbitPitch = 0.24;
  private orbitDistance = 7.2;
  private chaseYawOffset = 0; // 0 = directly behind car, ±PI = front facing
  private chasePitch = 0.24;
  private chaseDistance = 7.1;
  private hoodYawOffset = 0;
  private cameraIdleTimer = 0;
  private orbitAutoSpinCooldown = 0;
  private lookBackHeld = false;
  private isDraggingOrbit = false;
  private lastPointerX = 0;
  private lastPointerY = 0;

  // GTA 6–inspired Nitro boost, Cash, & Wanted Heat stars
  private nitroFuel = 100;
  private isNitroActive = false;
  private wantedHeat = 0; // 0..5.0 continuous -> 0..5 stars
  private wantedCooldown = 0;
  private lastDisplayedStars = -1;
  private cashBalance = 0;
  private pickupToastTimer = 0;

  // Dynamic vehicle animation & realistic drivetrain state
  private wingLift = 0;
  private wingPitchRad = 0;
  private brakeHeat = 0;
  private backfireTimer = 0;
  private shiftCutTimer = 0;
  private prevThrottle = false;
  private bodyHeaveY = 0;
  private bodyHeaveVel = 0;
  private curRpmNorm = 0.1;

  // Gameplay telemetry
  private totalDriftScore = 0;
  private activeDriftScore = 0;
  private driftGraceTimer = 0;
  private topSpeedKmh = 0;
  private distanceKm = 0;
  private lastPos = new THREE.Vector3();
  private speedTrapTimer = 0;
  private cameraTrauma = 0;
  private smoothCamPos = new THREE.Vector3(0, 5, -12);
  private smoothLookAt = new THREE.Vector3();
  private titleAngle = 0.68;
  private lastGearIndex = 0;

  // Pooled tire skid marks
  private readonly maxSkids = 360;
  private skidInst!: THREE.InstancedMesh;
  private skidHead = 0;
  private lastWheelSkidPos: Array<THREE.Vector3 | null> = [null, null, null, null];

  // Pooled tire smoke particles
  private readonly maxSmoke = 90;
  private smokeInst!: THREE.InstancedMesh;
  private smokePool: SmokeParticle[] = [];
  private smokeHead = 0;
  private smokeAccum = 0;

  // Pooled collision sparks
  private readonly maxSparks = 80;
  private sparkInst!: THREE.InstancedMesh;
  private sparkPool: SparkParticle[] = [];
  private sparkHead = 0;

  // Scratch objects (zero GC inside render loop)
  private readonly _vec3A = new THREE.Vector3();
  private readonly _vec3B = new THREE.Vector3();
  private readonly _vec3C = new THREE.Vector3();
  private readonly _quatA = new THREE.Quaternion();
  private readonly _dummy = new THREE.Object3D();
  private readonly _fwd = new THREE.Vector3();
  private readonly _right = new THREE.Vector3();
  private readonly _sunDir = new THREE.Vector3();

  // Loop & lifecycle
  private frameId = 0;
  private isTimeoutFrame = false;
  private disposed = false;
  private lastTime = 0;
  private minimapCtx: CanvasRenderingContext2D | null = null;
  private minimapTick = 0;
  private resizeObserver: ResizeObserver | null = null;

  constructor(
    container: HTMLElement,
    hudRefs: React.MutableRefObject<HudDomRefs>,
    callbacks: EngineCallbacks
  ) {
    this.container = container;
    this.hudRefs = hudRefs;
    this.callbacks = callbacks;
    this.isSoftwareGl = detectSoftwareWebGl();

    try {
      this.initThree();
      this.initPhysics();
      this.initParticlesAndWeather();
      this.applyTimeOfDay(this.timeOfDay);
      this.bindEvents();
      this.lastPos.set(
        this.chassisBody.position.x,
        this.chassisBody.position.y,
        this.chassisBody.position.z
      );
      this.updateCamera(0.016);
      this.updateSunShadowFollow();
      this.updateWeatherAndSpeedLines(0.016, 0);
      // Render initial frame synchronously so Title Screen never flashes black
      this.renderer.render(this.scene, this.camera);
      this.lastTime = performance.now();
      this.scheduleNextFrame();
    } catch (err) {
      callbacks.onWebGlError?.(err instanceof Error ? err.message : 'WebGL initialization failed.');
    }
  }

  private initThree(): void {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = TIME_PRESETS.night.exposure;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio || 1, 2));
    this.renderer.setSize(w, h);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.renderer.domElement.dataset.testid = 'game-canvas';
    this.container.appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(TIME_PRESETS.night.fogColor);
    this.scene.fog = new THREE.FogExp2(TIME_PRESETS.night.fogColor, TIME_PRESETS.night.fogDensity);

    this.camera = new THREE.PerspectiveCamera(60, w / h, 0.25, 1100);

    // Studio PBR Environment reflections via RoomEnvironment + PMREMGenerator
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();

    // Procedural atmospheric Sky dome (hidden in deep Midnight Rain mode so storm sky stays moody dark!)
    this.sky = new Sky();
    this.sky.scale.setScalar(950);
    this.scene.add(this.sky);

    this.hemiLight = new THREE.HemisphereLight(0x16243d, 0x0a0d16, 0.62);
    this.scene.add(this.hemiLight);

    this.sunLight = new THREE.DirectionalLight(0x3b6ea5, 0.72);
    this.sunLight.castShadow = !this.isSoftwareGl;
    this.sunLight.shadow.mapSize.set(1024, 1024);
    this.sunLight.shadow.camera.near = 1;
    this.sunLight.shadow.camera.far = 160;
    const d = 42;
    this.sunLight.shadow.camera.left = -d;
    this.sunLight.shadow.camera.right = d;
    this.sunLight.shadow.camera.top = d;
    this.sunLight.shadow.camera.bottom = -d;
    this.sunLight.shadow.bias = -0.0005;
    this.sunLight.shadow.normalBias = 0.025;
    this.scene.add(this.sunLight);
    this.scene.add(this.sunLight.target);

    // Procedural PBR textures (including wet puddle mask, car panel seams, flake bump & neon signs!)
    this.textures = createProceduralTextures(this.renderer.capabilities.getMaxAnisotropy());

    // Open-world neon rain highway & skyline
    this.worldEnv = buildOpenWorld(this.textures);
    this.scene.add(this.worldEnv.group);

    // Sculpted clearcoat NPC traffic cruising both highway lanes
    this.npcTraffic = new NpcTrafficSystem(this.worldEnv.curve, this.worldEnv.roadLength, this.textures);
    this.scene.add(this.npcTraffic.group);

    // Real Police Interceptor fleet (patrols visible from spawn + escalates up to 4 active chasers!)
    this.policeSystem = new PoliceSystem(this.worldEnv.curve, this.textures);
    this.scene.add(this.policeSystem.group);

    // GTA 6 highway collectibles (Cash stacks, NOS canisters, Bribe stars, Turbo Boost Pads, destructible cones)
    this.gtaItems = new GtaWorldItems(this.worldEnv.curve);
    this.scene.add(this.gtaItems.group);

    // PLANAR REFLECTIONS: Real Reflector water-mirror plane right underneath the wet puddle asphalt!
    const reflGeo = new THREE.PlaneGeometry(430, 430);
    if (!this.isSoftwareGl) {
      this.reflector = new Reflector(reflGeo, {
        clipBias: 0.003,
        textureWidth: 512,
        textureHeight: 512,
        color: 0x161f2e,
      });
      this.reflector.rotation.x = -Math.PI / 2;
      this.reflector.position.y = 0.01;
      this.reflector.renderOrder = 1;
      this.scene.add(this.reflector);
    } else {
      // Lightweight dark wet tarmac mirror fallback under puddle cutouts for software WebGL
      const fbMat = new THREE.MeshStandardMaterial({
        color: 0x060b15,
        metalness: 0.25,
        roughness: 0.55,
        envMapIntensity: 0.14,
      });
      this.wetMirrorFallback = new THREE.Mesh(reflGeo, fbMat);
      this.wetMirrorFallback.rotation.x = -Math.PI / 2;
      this.wetMirrorFallback.position.y = 0.01;
      this.wetMirrorFallback.renderOrder = 1;
      this.scene.add(this.wetMirrorFallback);
    }

    // Default sculpted hard-surface supercar
    this.carRig = buildSculptedSupercar(this.textures, this.currentPaint);
    this.scene.add(this.carRig.root);
    this.scene.add(this.carRig.contactShadow);
    this.carRig.setHeadlights(this.headlightsOn);

    // GPU Post-Processing pipeline: RenderPass -> tight UnrealBloomPass -> HDR-safe SpeedGradePass -> OutputPass
    if (!this.isSoftwareGl) {
      this.composer = new EffectComposer(this.renderer);
      this.composer.addPass(new RenderPass(this.scene, this.camera));
      this.bloomPass = new UnrealBloomPass(
        new THREE.Vector2(w, h),
        TIME_PRESETS.night.bloomStrength,
        0.26,
        TIME_PRESETS.night.bloomThreshold
      );
      this.composer.addPass(this.bloomPass);
      this.speedGradePass = new ShaderPass(SpeedGradeShader);
      this.composer.addPass(this.speedGradePass);
      this.composer.addPass(new OutputPass());
      this.renderer.compile(this.scene, this.camera);
    }

    this.renderer.domElement.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.callbacks.onWebGlError?.('Graphics context was lost. Please reload the page.');
    });
  }

  private initPhysics(): void {
    const world = new CANNON.World();
    world.broadphase = new CANNON.SAPBroadphase(world);
    world.gravity.set(0, -14.5, 0);
    world.defaultContactMaterial.friction = 0.25;
    world.allowSleep = false;

    const groundMat = new CANNON.Material('ground');
    const wheelMat = new CANNON.Material('wheel');
    const contactMat = new CANNON.ContactMaterial(wheelMat, groundMat, {
      friction: 0.45,
      restitution: 0.0,
      contactEquationStiffness: 1000,
    });
    world.addContactMaterial(contactMat);

    const groundBody = new CANNON.Body({ mass: 0, material: groundMat });
    groundBody.addShape(new CANNON.Plane());
    groundBody.quaternion.setFromEuler(-Math.PI / 2, 0, 0);
    groundBody.position.set(0, 0.04, 0);
    world.addBody(groundBody);

    const chassisShape = new CANNON.Box(new CANNON.Vec3(0.95, 0.36, 2.2));
    const chassisBody = new CANNON.Body({ mass: 1380 });
    chassisBody.addShape(chassisShape, new CANNON.Vec3(0, 0.12, 0));
    chassisBody.linearDamping = 0.05;
    chassisBody.angularDamping = 0.44;
    chassisBody.position.set(
      this.worldEnv.spawnPosition.x,
      this.worldEnv.spawnPosition.y,
      this.worldEnv.spawnPosition.z
    );
    chassisBody.quaternion.setFromEuler(0, this.worldEnv.spawnRotationY, 0);

    const vehicle = new CANNON.RaycastVehicle({
      chassisBody,
      indexRightAxis: 0,
      indexUpAxis: 1,
      indexForwardAxis: 2,
    });

    const wheelOptions: CANNON.WheelInfoOptions = {
      radius: 0.36,
      directionLocal: new CANNON.Vec3(0, -1, 0),
      suspensionStiffness: 42,
      suspensionRestLength: 0.28,
      frictionSlip: 2.38,
      dampingRelaxation: 3.1,
      dampingCompression: 4.8,
      maxSuspensionForce: 100000,
      rollInfluence: 0.14,
      axleLocal: new CANNON.Vec3(-1, 0, 0),
      chassisConnectionPointLocal: new CANNON.Vec3(0, 0, 0),
      maxSuspensionTravel: 0.26,
      customSlidingRotationalSpeed: -30,
      useCustomSlidingRotationalSpeed: true,
    };

    const connections: Array<[number, number, number]> = [
      [0.92, -0.02, 1.36],
      [-0.92, -0.02, 1.36],
      [0.94, -0.02, -1.38],
      [-0.94, -0.02, -1.38],
    ];
    connections.forEach(([x, y, z], idx) => {
      wheelOptions.chassisConnectionPointLocal = new CANNON.Vec3(x, y, z);
      wheelOptions.frictionSlip = idx < 2 ? 2.65 : 2.15;
      wheelOptions.radius = idx < 2 ? 0.36 : 0.375;
      vehicle.addWheel(wheelOptions);
    });

    vehicle.addToWorld(world);

    this.physicsWorld = world;
    this.chassisBody = chassisBody;
    this.vehicle = vehicle;

    this.syncCarVisuals(0.016);
    this.snapCameraBehindCar();
  }

  private initParticlesAndWeather(): void {
    // 1. Pooled tire skid marks
    const skidGeo = new THREE.PlaneGeometry(0.32, 0.9);
    skidGeo.rotateX(-Math.PI / 2);
    const skidMat = new THREE.MeshBasicMaterial({
      color: 0x050608,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.skidInst = new THREE.InstancedMesh(skidGeo, skidMat, this.maxSkids);
    this.skidInst.frustumCulled = false;
    this._dummy.scale.set(0, 0, 0);
    this._dummy.updateMatrix();
    for (let i = 0; i < this.maxSkids; i++) {
      this.skidInst.setMatrixAt(i, this._dummy.matrix);
    }
    this.skidInst.instanceMatrix.needsUpdate = true;
    this.scene.add(this.skidInst);

    // 2. Pooled tire smoke puffs
    const smokeGeo = new THREE.PlaneGeometry(1, 1);
    const smokeMat = new THREE.MeshBasicMaterial({
      map: this.textures.smokeSprite,
      color: 0xcbd5e1,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    this.smokeInst = new THREE.InstancedMesh(smokeGeo, smokeMat, this.maxSmoke);
    this.smokeInst.frustumCulled = false;
    for (let i = 0; i < this.maxSmoke; i++) {
      this.smokePool.push({
        life: 0,
        maxLife: 1,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        size: 0.5,
      });
      this.smokeInst.setMatrixAt(i, this._dummy.matrix);
    }
    this.smokeInst.instanceMatrix.needsUpdate = true;
    this.scene.add(this.smokeInst);

    // 3. Pooled bright metallic impact spark bursts
    const sparkGeo = new THREE.CylinderGeometry(0.025, 0.01, 0.55, 4);
    const sparkMat = new THREE.MeshBasicMaterial({
      color: 0xffd066,
      blending: THREE.AdditiveBlending,
      transparent: true,
      opacity: 0.95,
      depthWrite: false,
    });
    this.sparkInst = new THREE.InstancedMesh(sparkGeo, sparkMat, this.maxSparks);
    this.sparkInst.frustumCulled = false;
    for (let i = 0; i < this.maxSparks; i++) {
      this.sparkPool.push({
        life: 1,
        maxLife: 0,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
      });
      this.sparkInst.setMatrixAt(i, this._dummy.matrix);
    }
    this.sparkInst.instanceMatrix.needsUpdate = true;
    this.scene.add(this.sparkInst);

    // 4. Falling diagonal rain streaks catching headlight god rays!
    const rainPos = new Float32Array(this.rainCount * 6);
    this.rainBasePos = new Float32Array(this.rainCount * 3);
    for (let i = 0; i < this.rainCount; i++) {
      const rx = (Math.random() - 0.5) * 48;
      const ry = Math.random() * 22;
      const rz = (Math.random() - 0.5) * 48;
      this.rainBasePos[i * 3] = rx;
      this.rainBasePos[i * 3 + 1] = ry;
      this.rainBasePos[i * 3 + 2] = rz;
      rainPos[i * 6] = rx;
      rainPos[i * 6 + 1] = ry;
      rainPos[i * 6 + 2] = rz;
      rainPos[i * 6 + 3] = rx;
      rainPos[i * 6 + 4] = ry - 1.1;
      rainPos[i * 6 + 5] = rz;
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
    const rainMat = new THREE.LineBasicMaterial({
      color: 0xaad4ff,
      transparent: true,
      opacity: 0.36,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.rainLines = new THREE.LineSegments(rainGeo, rainMat);
    this.rainLines.frustumCulled = false;
    this.scene.add(this.rainLines);

    // 5. High-speed radial wind/motion streaks around camera frustum (works on GPU & SwiftShader!)
    const streakCount = 48;
    const streakPos = new Float32Array(streakCount * 6);
    for (let i = 0; i < streakCount; i++) {
      const ang = (i / streakCount) * Math.PI * 2 + Math.random() * 0.1;
      const rad = 3.2 + Math.random() * 5.2;
      const z = -2 - Math.random() * 20;
      streakPos[i * 6] = Math.cos(ang) * rad;
      streakPos[i * 6 + 1] = Math.sin(ang) * rad * 0.65;
      streakPos[i * 6 + 2] = z;
      streakPos[i * 6 + 3] = Math.cos(ang) * rad;
      streakPos[i * 6 + 4] = Math.sin(ang) * rad * 0.65;
      streakPos[i * 6 + 5] = z - 2.6;
    }
    const speedGeo = new THREE.BufferGeometry();
    speedGeo.setAttribute('position', new THREE.BufferAttribute(streakPos, 3));
    this.speedLinesMat = new THREE.LineBasicMaterial({
      color: 0xdff6ff,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    this.speedLines = new THREE.LineSegments(speedGeo, this.speedLinesMat);
    this.speedLines.frustumCulled = false;
    this.camera.add(this.speedLines);
    this.scene.add(this.camera);
  }

  private bindEvents(): void {
    window.addEventListener('keydown', this.handleKeyDown, { passive: false });
    window.addEventListener('keyup', this.handleKeyUp);
    window.addEventListener('blur', this.handleBlur);
    document.addEventListener('visibilitychange', this.handleBlur);
    this.renderer.domElement.addEventListener('pointerdown', this.handlePointerDown);
    this.renderer.domElement.addEventListener('dblclick', this.handleDoubleClick);
    this.renderer.domElement.addEventListener('contextmenu', this.handleContextMenu);
    window.addEventListener('pointermove', this.handlePointerMove);
    window.addEventListener('pointerup', this.handlePointerUp);
    this.renderer.domElement.addEventListener('wheel', this.handleWheel, { passive: true });
    this.renderer.domElement.style.touchAction = 'none';

    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.container);
  }

  private handleKeyDown = (e: KeyboardEvent): void => {
    const code = e.code;
    if (
      ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code) &&
      !(e.target instanceof HTMLInputElement)
    ) {
      e.preventDefault();
    }

    if (this.phase === 'title') {
      if (code === 'Enter' || code === 'Space') {
        this.startGame();
        return;
      }
    }

    if (e.repeat) return;

    if (code === 'Escape' || code === 'KeyP') {
      if (this.phase === 'playing') this.setPhase('paused');
      else if (this.phase === 'paused') this.setPhase('playing');
      return;
    }

    if (code === 'KeyC' && this.phase === 'playing') {
      this.cycleCamera();
      return;
    }
    if (code === 'KeyM') {
      this.toggleMute();
      return;
    }
    if (code === 'KeyH') {
      this.toggleHeadlights();
      return;
    }
    if (code === 'KeyR' && this.phase === 'playing') {
      this.resetCarPosition();
      return;
    }
    if ((code === 'KeyB' || code === 'KeyQ') && this.phase === 'playing') {
      this.lookBackHeld = true;
      return;
    }

    this.keys.add(code);
  };

  private handleKeyUp = (e: KeyboardEvent): void => {
    if (e.code === 'KeyB' || e.code === 'KeyQ') {
      this.lookBackHeld = false;
    }
    this.keys.delete(e.code);
  };

  private handleBlur = (): void => {
    this.keys.clear();
    this.lookBackHeld = false;
    this.touchInput = {
      throttle: false,
      brake: false,
      left: false,
      right: false,
      handbrake: false,
      nitro: false,
    };
    this.isDraggingOrbit = false;
  };

  private handleContextMenu = (e: MouseEvent): void => {
    e.preventDefault();
  };

  private handleDoubleClick = (): void => {
    if (this.phase === 'playing') {
      this.chaseYawOffset = 0;
      this.chasePitch = 0.24;
      this.hoodYawOffset = 0;
    }
  };

  private handlePointerDown = (e: PointerEvent): void => {
    this.audio.unlock();
    // 360° free look works on ANY drag (left or right mouse button, or touch) in all camera modes!
    this.isDraggingOrbit = true;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.cameraIdleTimer = 0;
    this.orbitAutoSpinCooldown = 4.0;
  };

  private handlePointerMove = (e: PointerEvent): void => {
    if (!this.isDraggingOrbit) return;
    const dx = e.clientX - this.lastPointerX;
    const dy = e.clientY - this.lastPointerY;
    this.lastPointerX = e.clientX;
    this.lastPointerY = e.clientY;
    this.cameraIdleTimer = 0;
    this.orbitAutoSpinCooldown = 4.0;

    if (this.phase === 'title') {
      this.orbitYaw -= dx * 0.007;
      this.orbitPitch = Math.max(0.08, Math.min(1.15, this.orbitPitch + dy * 0.005));
      this.titleAngle = this.orbitYaw;
      return;
    }

    if (this.cameraMode === 'chase') {
      // Smooth full 360° yaw around car + safe vertical pitch
      this.chaseYawOffset -= dx * 0.0075;
      this.chasePitch = Math.max(0.06, Math.min(1.02, this.chasePitch + dy * 0.005));
    } else if (this.cameraMode === 'hood') {
      this.hoodYawOffset -= dx * 0.0065;
    } else {
      this.orbitYaw -= dx * 0.0075;
      this.orbitPitch = Math.max(0.08, Math.min(1.15, this.orbitPitch + dy * 0.005));
    }
  };

  private handlePointerUp = (): void => {
    this.isDraggingOrbit = false;
  };

  private handleWheel = (e: WheelEvent): void => {
    if (this.cameraMode === 'orbit') {
      this.orbitDistance = Math.max(4.5, Math.min(14, this.orbitDistance + e.deltaY * 0.004));
    } else if (this.cameraMode === 'chase') {
      this.chaseDistance = Math.max(4.8, Math.min(12, this.chaseDistance + e.deltaY * 0.004));
    }
  };

  private handleResize(): void {
    const w = Math.max(1, this.container.clientWidth || window.innerWidth);
    const h = Math.max(1, this.container.clientHeight || window.innerHeight);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
    if (this.composer) this.composer.setSize(w, h);
    if (this.bloomPass) this.bloomPass.resolution.set(w, h);
    // Immediately re-render so resizing never shows a blank cleared WebGL buffer
    if (this.scene && this.camera) {
      if (this.composer && !this.isSoftwareGl) this.composer.render();
      else this.renderer.render(this.scene, this.camera);
    }
  }

  public startGame(): void {
    this.audio.unlock();
    this.keys.clear();
    if (document.activeElement instanceof HTMLElement) {
      document.activeElement.blur();
    }
    this.setPhase('playing');
    this.snapCameraBehindCar();
  }

  public setPhase(phase: GamePhase): void {
    this.phase = phase;
    document.body.dataset.state = phase;
    if (phase === 'paused') {
      this.keys.clear();
    }
    this.callbacks.onPhaseChange?.(phase);
  }

  public cycleCamera(): void {
    const order: CameraMode[] = ['chase', 'hood', 'orbit'];
    const next = order[(order.indexOf(this.cameraMode) + 1) % order.length];
    this.cameraMode = next;
    this.callbacks.onCameraChange?.(next);
  }

  public setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.callbacks.onCameraChange?.(mode);
  }

  public setTouchInput(partial: Partial<ControlInput>): void {
    this.audio.unlock();
    this.touchInput = { ...this.touchInput, ...partial };
  }

  public setPaint(paint: CarPaintOption): void {
    this.currentPaint = paint;
    this.carRig.setPaint(paint);
  }

  public applyTimeOfDay(id: TimeOfDay): void {
    this.timeOfDay = id;
    const preset = TIME_PRESETS[id];
    const isNight = Boolean(preset.isNight);
    const isWet = Boolean(preset.isWet);
    this.rainActive = isWet;

    this.sky.visible = !isNight;
    if (!isNight) {
      const uniforms = this.sky.material.uniforms;
      uniforms['rayleigh'].value = preset.rayleigh;
      uniforms['mieCoefficient'].value = preset.mieCoefficient * (preset.turbidity / 2);
      uniforms['mieDirectionalG'].value = preset.mieDirectionalG;
      const phi = THREE.MathUtils.degToRad(90 - preset.elevation);
      const theta = THREE.MathUtils.degToRad(preset.azimuth);
      this._sunDir.setFromSphericalCoords(1, phi, theta);
      uniforms['sunPosition'].value.copy(this._sunDir);
    } else {
      this._sunDir.set(0.3, 0.5, 0.8).normalize();
    }

    this.scene.background = new THREE.Color(preset.fogColor);
    const fog = this.scene.fog as THREE.FogExp2;
    fog.color.setHex(preset.fogColor);
    fog.density = preset.fogDensity;

    this.sunLight.color.setHex(preset.sunColor);
    this.sunLight.intensity = preset.sunIntensity;
    this.hemiLight.color.setHex(preset.hemiSky);
    this.hemiLight.groundColor.setHex(preset.hemiGround);
    this.hemiLight.intensity = preset.hemiIntensity;

    this.renderer.toneMappingExposure = preset.exposure;
    this.scene.environmentIntensity = isNight ? 0.3 : isWet ? 0.5 : 0.72;
    this.worldEnv.setWetNightMode(isNight, isWet, preset.lampEmissive);

    if (this.reflector) this.reflector.visible = isWet;
    if (this.wetMirrorFallback) this.wetMirrorFallback.visible = isWet;
    this.rainLines.visible = isWet;

    if (this.bloomPass) {
      this.bloomPass.strength = preset.bloomStrength;
      this.bloomPass.threshold = preset.bloomThreshold;
    }

    const autoLights = id !== 'noon';
    this.headlightsOn = autoLights;
    this.carRig.setHeadlights(autoLights);
    this.npcTraffic.setHeadlightVisibility(isNight || isWet);
    this.policeSystem.setHeadlightVisibility(isNight || isWet);
    this.callbacks.onHeadlightsChange?.(autoLights);
  }

  public toggleHeadlights(): void {
    this.headlightsOn = !this.headlightsOn;
    this.carRig.setHeadlights(this.headlightsOn);
    this.callbacks.onHeadlightsChange?.(this.headlightsOn);
  }

  public toggleMute(): void {
    this.audio.unlock();
    const next = !this.audio.isMuted();
    this.audio.setMuted(next);
    this.callbacks.onAudioChange?.(next);
  }

  public resetCarPosition(): void {
    const p = this.worldEnv.spawnPosition;
    this.chassisBody.position.set(p.x, p.y + 0.35, p.z);
    this.chassisBody.velocity.set(0, 0, 0);
    this.chassisBody.angularVelocity.set(0, 0, 0);
    this.chassisBody.quaternion.setFromEuler(0, this.worldEnv.spawnRotationY, 0);
    this.bodyPitch = 0;
    this.bodyRoll = 0;
    this.bodyHeaveY = 0;
    this.bodyHeaveVel = 0;
    this.wingLift = 0;
    this.wingPitchRad = 0;
    this.brakeHeat = 0;
    this.backfireTimer = 0;
    this.shiftCutTimer = 0;
    this.prevThrottle = false;
    this.curRpmNorm = 0.1;
    this.prevForwardSpeed = 0;
    this.prevLateralSpeed = 0;
    this.lastPos.set(p.x, p.y, p.z);
    this.lastWheelSkidPos = [null, null, null, null];
    this.activeDriftScore = 0;
    this.syncCarVisuals(0.016);
    this.snapCameraBehindCar();
  }

  public restartGame(): void {
    this.totalDriftScore = 0;
    this.activeDriftScore = 0;
    this.topSpeedKmh = 0;
    this.distanceKm = 0;
    this.cashBalance = 0;
    this.wantedHeat = 0;
    this.wantedCooldown = 0;
    this.nitroFuel = 100;
    this.pickupToastTimer = 0;
    if (this.hudRefs.current.pickupBanner) this.hudRefs.current.pickupBanner.style.opacity = '0';
    this.resetCarPosition();
    this.setPhase('playing');
  }

  public async loadCustomCar(file: File): Promise<WheelDetectionInfo> {
    try {
      const { rig, info } = await loadCustomGlbCar(file, this.textures, this.currentPaint);
      this.scene.remove(this.carRig.root);
      this.scene.remove(this.carRig.contactShadow);
      this.carRig.dispose();

      this.carRig = rig;
      this.carRig.setHeadlights(this.headlightsOn);
      this.scene.add(this.carRig.root);
      this.scene.add(this.carRig.contactShadow);
      this.syncCarVisuals(0.016);
      this.callbacks.onCarInfoChange?.(info);
      return info;
    } catch (err) {
      const info: WheelDetectionInfo = {
        modelName: file.name,
        detectedWheels: 0,
        isCustom: false,
        error: err instanceof Error ? err.message : 'Unable to parse GLB file.',
      };
      this.callbacks.onCarInfoChange?.(info);
      return info;
    }
  }

  public rotateCustomCar(deltaRad: number): void {
    this.carRig.rotateModelY?.(deltaRad);
    this.syncCarVisuals(0.016);
  }

  public resetDefaultCar(): void {
    this.scene.remove(this.carRig.root);
    this.scene.remove(this.carRig.contactShadow);
    this.carRig.dispose();

    this.carRig = buildSculptedSupercar(this.textures, this.currentPaint);
    this.carRig.setHeadlights(this.headlightsOn);
    this.scene.add(this.carRig.root);
    this.scene.add(this.carRig.contactShadow);
    this.syncCarVisuals(0.016);
    this.callbacks.onCarInfoChange?.({
      modelName: 'Apex GT Concept',
      detectedWheels: 4,
      isCustom: false,
    });
  }

  private readInput(): ControlInput {
    return {
      throttle:
        this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touchInput.throttle,
      brake:
        this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchInput.brake,
      left:
        this.keys.has('KeyA') || this.keys.has('ArrowLeft') || this.touchInput.left,
      right:
        this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.touchInput.right,
      handbrake: this.keys.has('Space') || this.touchInput.handbrake,
      nitro:
        this.keys.has('ShiftLeft') ||
        this.keys.has('ShiftRight') ||
        Boolean(this.touchInput.nitro),
    };
  }

  private snapCameraBehindCar(): void {
    this._quatA.set(
      this.chassisBody.quaternion.x,
      this.chassisBody.quaternion.y,
      this.chassisBody.quaternion.z,
      this.chassisBody.quaternion.w
    );
    this._fwd.set(0, 0, 1).applyQuaternion(this._quatA).normalize();
    this.smoothCamPos.set(
      this.chassisBody.position.x - this._fwd.x * 7.4,
      this.chassisBody.position.y + 2.5,
      this.chassisBody.position.z - this._fwd.z * 7.4
    );
    this.smoothLookAt.set(
      this.chassisBody.position.x + this._fwd.x * 5,
      this.chassisBody.position.y + 1.05,
      this.chassisBody.position.z + this._fwd.z * 5
    );
    this.camera.position.copy(this.smoothCamPos);
    this.camera.lookAt(this.smoothLookAt);
  }

  private scheduleNextFrame(): void {
    if (this.disposed) return;
    if (this.isSoftwareGl) {
      this.isTimeoutFrame = true;
      const gl = this.renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
      gl.flush();
      const poll = () => {
        if (this.disposed) {
          if (sync) gl.deleteSync(sync);
          return;
        }
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (sync && state === gl.UNSIGNALED) {
          this.frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          this.frameId = window.setTimeout(() => this.tick(), 80);
        }
      };
      this.frameId = window.setTimeout(poll, 5);
    } else {
      this.isTimeoutFrame = false;
      this.frameId = requestAnimationFrame(() => this.tick());
    }
  }

  private tick(): void {
    if (this.disposed) return;
    const now = performance.now();
    const rawDt = (now - this.lastTime) / 1000;
    this.lastTime = now;
    const dt = Math.min(Math.max(rawDt, 0.001), 0.05);
    this.elapsedSec += dt;
    if (this.impactCooldown > 0) this.impactCooldown -= dt;

    let speedKmh = 0;
    if (this.phase === 'playing') {
      speedKmh = this.stepSimulation(dt);
    } else if (this.phase === 'title') {
      this.physicsWorld.step(1 / 60, dt, 2);
      this.syncCarVisuals(dt);
      const idleRpm = 0.12 + 0.04 * Math.sin(this.elapsedSec * 2.1);
      this.carRig.updateAnimations(0, 0.02, 0, 0, 0.01, 0, 0, idleRpm, this.elapsedSec);
      this.worldEnv.update(dt, this.elapsedSec);
      this.npcTraffic.update(dt, true);
      this.policeSystem.update(
        dt,
        this.elapsedSec,
        0,
        this.chassisBody.position.x,
        this.chassisBody.position.z,
        this.worldEnv.roadSamples,
        ROAD_HALF_WIDTH
      );
      this.gtaItems.update(dt, this.elapsedSec);
      this.audio.update(0.08, 0, false, 0, 0, false);
    } else {
      this.audio.update(0, 0, false, 0, 0, false);
    }

    if (this.carRig.godRayMat) {
      this.carRig.godRayMat.uniforms['uTime'].value = this.elapsedSec;
    }

    this.updateCamera(dt);
    this.updateSunShadowFollow();
    this.updateParticles(dt);
    this.updateWeatherAndSpeedLines(dt, speedKmh);

    // Update GPU radial motion blur & chromatic aberration pass (+ extra punch during Nitro!)
    if (this.speedGradePass) {
      const speedNorm = Math.max(0, Math.min(1, (speedKmh - 75) / 215));
      const nitroPunch = this.isNitroActive ? 0.08 : 0;
      this.speedGradePass.uniforms['uBlurStrength'].value = speedNorm * 0.14 + nitroPunch;
      this.speedGradePass.uniforms['uChroma'].value =
        speedNorm * 0.009 + (this.isNitroActive ? 0.006 : 0) + this.cameraTrauma * 0.012;
    }

    if (this.composer && !this.isSoftwareGl) {
      this.composer.render();
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    this.scheduleNextFrame();
  }

  private stepSimulation(dt: number): number {
    const input = this.readInput();
    this.worldEnv.update(dt, this.elapsedSec);
    this.npcTraffic.update(dt, true);
    this.policeSystem.update(
      dt,
      this.elapsedSec,
      Math.floor(this.wantedHeat),
      this.chassisBody.position.x,
      this.chassisBody.position.z,
      this.worldEnv.roadSamples,
      ROAD_HALF_WIDTH
    );
    this.gtaItems.update(dt, this.elapsedSec);

    const body = this.chassisBody;
    this._quatA.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
    this._fwd.set(0, 0, 1).applyQuaternion(this._quatA).normalize();
    this._right.set(1, 0, 0).applyQuaternion(this._quatA).normalize();

    const vel = body.velocity;
    const forwardSpeed = vel.x * this._fwd.x + vel.y * this._fwd.y + vel.z * this._fwd.z;
    const lateralSpeed = vel.x * this._right.x + vel.y * this._right.y + vel.z * this._right.z;
    const speedKmh = msToKmh(forwardSpeed);

    // Speed-sensitive steering + automatic countersteer stabilization during slides!
    const steerLimit = computeSteeringLimit(speedKmh);
    const steerInput = (input.left ? 1 : 0) - (input.right ? 1 : 0);
    const targetSteer = computeCountersteerAssist(steerInput, forwardSpeed, lateralSpeed, steerLimit);
    this.steerValue = dampValue(this.steerValue, targetSteer, 8.2, dt);
    this.vehicle.setSteeringValue(this.steerValue, 0);
    this.vehicle.setSteeringValue(this.steerValue, 1);

    // Nitro boost activation & fuel recharge (like GTA!)
    const wantsNitro = Boolean(input.nitro) && input.throttle && forwardSpeed >= -1;
    if (wantsNitro && this.nitroFuel > 1) {
      this.isNitroActive = true;
      this.nitroFuel = Math.max(0, this.nitroFuel - 30 * dt);
    } else {
      this.isNitroActive = false;
      this.nitroFuel = Math.min(100, this.nitroFuel + 8.5 * dt);
    }

    // Compute live drivetrain RPM & gear first so real torque curve + shift cut + backfire work accurately
    const dtOut = computeDrivetrain(forwardSpeed, input.throttle, input.brake);
    this.curRpmNorm = dtOut.normalizedRpm;

    // Detect dual-clutch upshift (brief torque cut + forward pitch nod + fiery exhaust backfire pop!)
    if (dtOut.gearIndex > this.lastGearIndex && this.lastGearIndex > 0 && input.throttle) {
      this.shiftCutTimer = 0.085;
      this.backfireTimer = 0.19;
      this.bodyPitch += 0.018; // crisp forward nod during clutch disengagement
      this.bodyHeaveVel -= 0.16;
    }
    // Detect high-RPM throttle lift-off crackle/backfire pop!
    if (this.prevThrottle && !input.throttle && this.curRpmNorm > 0.66 && speedKmh > 60) {
      this.backfireTimer = Math.max(this.backfireTimer, 0.16);
    }
    this.prevThrottle = input.throttle;
    if (this.shiftCutTimer > 0) this.shiftCutTimer = Math.max(0, this.shiftCutTimer - dt);
    if (this.backfireTimer > 0) this.backfireTimer = Math.max(0, this.backfireTimer - dt);

    // Realistic gear-ratio × twin-turbo V10 torque curve (+ Nitro 1.65x surge & clutch cut!)
    const gearRatio = GEAR_DRIVE_RATIOS[Math.max(0, Math.min(GEAR_DRIVE_RATIOS.length - 1, dtOut.gearIndex))];
    const torqueMul = computeTorqueCurve(dtOut.normalizedRpm);
    const shiftCutMul = this.shiftCutTimer > 0 ? 0.25 : 1.0;
    const basePeakDrive = this.isNitroActive ? 13200 : 8100;
    let engineForce = 0;
    let brakeForce = 0;
    let reversing = false;

    if (input.throttle) {
      if (forwardSpeed < -1.5) {
        brakeForce = 128;
      } else {
        engineForce = basePeakDrive * torqueMul * gearRatio * shiftCutMul;
      }
    } else if (input.brake) {
      if (forwardSpeed > 1.8) {
        // Strong progressive ABS-modulated braking
        brakeForce = 118;
      } else {
        engineForce = -3600;
        reversing = true;
      }
    } else {
      // Natural engine braking proportional to RPM in gear when coasting
      engineForce = 0;
      brakeForce = forwardSpeed > 1.5 ? 2.8 + dtOut.normalizedRpm * 4.2 : 3.5;
    }

    // Weight transfer calculations (squat on launch, nose dive on braking, roll in corners!)
    const longAccelMs2 = (forwardSpeed - this.prevForwardSpeed) / Math.max(0.004, dt);
    const latAccelMs2 = (lateralSpeed - this.prevLateralSpeed) / Math.max(0.004, dt);
    this.prevForwardSpeed = forwardSpeed;
    this.prevLateralSpeed = lateralSpeed;
    const wt = computeWeightTransfer(longAccelMs2, latAccelMs2, this.bodyPitch, this.bodyRoll, dt);
    this.bodyPitch = wt.pitchRad;
    this.bodyRoll = wt.rollRad;

    // Active rear wing aero state (raises with speed, DRS flat on Nitro, steep airbrake under hard braking!)
    const isBrakingHard = input.brake && forwardSpeed > 1.8;
    const wingState = computeActiveWingState(
      speedKmh,
      isBrakingHard || input.handbrake,
      this.isNitroActive,
      this.wingLift,
      this.wingPitchRad,
      dt
    );
    this.wingLift = wingState.liftMeters;
    this.wingPitchRad = wingState.pitchRad;

    // Carbon-ceramic brake rotor thermal glow heating & airflow cooling
    this.brakeHeat = computeBrakeHeat(
      this.brakeHeat,
      isBrakingHard ? 1 : input.handbrake ? 0.65 : 0,
      speedKmh,
      dt
    );

    // Rear-biased AWD torque (negative applyEngineForce = forward +Z in Cannon-es RaycastVehicle)
    this.vehicle.applyEngineForce(-engineForce * 0.34, 0);
    this.vehicle.applyEngineForce(-engineForce * 0.34, 1);
    this.vehicle.applyEngineForce(-engineForce * 0.96, 2);
    this.vehicle.applyEngineForce(-engineForce * 0.96, 3);

    // Realistic 62/38 front/rear brake bias + weight-transfer grip modulation + ABS pulse
    const drift = computeDriftState(forwardSpeed, lateralSpeed, input.handbrake);
    const wetGripMul = this.rainActive ? 0.89 : 1.0;
    const absPulse = isBrakingHard && speedKmh > 30 ? 0.88 + 0.12 * Math.sin(this.elapsedSec * 42) : 1.0;
    for (let i = 0; i < 4; i++) {
      let b = brakeForce;
      if (isBrakingHard) {
        b = (i < 2 ? brakeForce * 1.18 : brakeForce * 0.72) * absPulse;
      }
      if (input.handbrake && i >= 2) b = 152;
      this.vehicle.setBrake(b, i);
      const wheel = this.vehicle.wheelInfos[i];
      if (i >= 2) {
        const rearGrip = input.handbrake ? 0.84 : drift.isDrifting ? 1.32 : 2.18;
        wheel.frictionSlip = rearGrip * wetGripMul * (1.16 - wt.frontLoadRatio * 0.34);
      } else {
        wheel.frictionSlip = 2.72 * wetGripMul * (0.72 + wt.frontLoadRatio * 0.56);
      }
    }

    // Subtle balanced handbrake yaw initiation (no arcade spinout!)
    if (input.handbrake && speedKmh > 25 && steerInput !== 0) {
      body.angularVelocity.y += steerInput * 1.05 * dt;
    }

    // Natural quadratic aerodynamic drag + tire rolling resistance + active-wing downforce!
    const aero = computeAeroForces(forwardSpeed, this.wingPitchRad, body.mass);
    const netResist = aero.dragForceN + aero.rollingResistanceN;
    body.applyLocalForce(new CANNON.Vec3(0, 0, -netResist), new CANNON.Vec3(0, 0, 0));
    body.applyLocalForce(new CANNON.Vec3(0, -aero.frontDownforceN, 0), new CANNON.Vec3(0, 0, 1.36));
    body.applyLocalForce(new CANNON.Vec3(0, -aero.rearDownforceN, 0), new CANNON.Vec3(0, 0, -1.38));

    this.physicsWorld.step(1 / 60, dt, 3);

    // REAL solid guardrail containment & hard obstacle collision stopping!
    const curbRumble = this.resolveWorldBoundsAndCollisions(speedKmh);

    // Spring-damper chassis vertical heave (curb rumble + micro road undulation + impact rebound!)
    const targetHeave =
      curbRumble.verticalImpulse * 0.022 +
      (speedKmh > 25 ? Math.sin(this.elapsedSec * (9 + speedKmh * 0.08)) * 0.008 : 0);
    const springK = 140;
    const dampC = 14.5;
    this.bodyHeaveVel += ((targetHeave - this.bodyHeaveY) * springK - this.bodyHeaveVel * dampC) * dt;
    this.bodyHeaveY = Math.max(-0.075, Math.min(0.075, this.bodyHeaveY + this.bodyHeaveVel * dt));

    // Update exhaust flame shader state (electric blue Nitro jet vs orange backfire pops)
    const flameState = computeExhaustFlameState(
      this.isNitroActive,
      this.backfireTimer,
      this.elapsedSec
    );

    // Update car visuals including live weight-transfer pitch, roll, active wing, glowing brakes, exhaust flames, and heave!
    this.syncCarVisuals(dt);
    this.carRig.setBrakeState(isBrakingHard || input.handbrake, reversing);
    this.carRig.setSteeringVisual(this.steerValue);
    this.carRig.updateAnimations(
      this.wingLift,
      this.wingPitchRad,
      this.brakeHeat,
      flameState.intensity,
      flameState.length,
      flameState.blueMix,
      this.bodyHeaveY,
      this.curRpmNorm,
      this.elapsedSec
    );

    this.audio.update(
      dtOut.normalizedRpm,
      speedKmh,
      input.throttle || (input.brake && reversing),
      drift.intensity,
      dtOut.gearIndex,
      true,
      this.isNitroActive,
      Math.floor(this.wantedHeat)
    );
    this.lastGearIndex = dtOut.gearIndex;

    const dx = body.position.x - this.lastPos.x;
    const dz = body.position.z - this.lastPos.z;
    const moved = Math.hypot(dx, dz);
    if (moved < 25) this.distanceKm += moved / 1000;
    this.lastPos.set(body.position.x, body.position.y, body.position.z);
    if (speedKmh > this.topSpeedKmh) this.topSpeedKmh = speedKmh;

    if (drift.isDrifting) {
      this.activeDriftScore += drift.slipAngleDeg * speedKmh * dt * 0.28;
      this.driftGraceTimer = 1.1;
      // Drifting recharges Nitro faster!
      this.nitroFuel = Math.min(100, this.nitroFuel + 18 * dt);
    } else if (this.driftGraceTimer > 0) {
      this.driftGraceTimer -= dt;
      if (this.driftGraceTimer <= 0 && this.activeDriftScore > 0) {
        this.totalDriftScore += Math.round(this.activeDriftScore);
        this.activeDriftScore = 0;
      }
    }

    // GTA Wanted Heat cooldown decay when driving clean
    if (this.wantedCooldown > 0) {
      this.wantedCooldown -= dt;
    } else if (this.wantedHeat > 0) {
      this.wantedHeat = Math.max(0, this.wantedHeat - 0.14 * dt);
    }

    // Check rear wheel slip ratio for aggressive launch/drift tire marks & smoke
    const rearWi = this.vehicle.wheelInfos[2];
    const slipRatio = Math.abs(
      computeTireSlipRatio((rearWi.deltaRotation / Math.max(0.005, dt)) * rearWi.radius, forwardSpeed)
    );
    const emitSkids =
      drift.isDrifting ||
      (input.handbrake && speedKmh > 14) ||
      (input.brake && speedKmh > 46) ||
      (input.throttle && slipRatio > 0.42 && speedKmh > 6);
    if (emitSkids) {
      this.emitSkidMarksAndSmoke(dt, Math.max(drift.intensity, slipRatio * 0.6));
    } else {
      this.lastWheelSkidPos = [null, null, null, null];
    }

    // Speed trap arches (+ Heat escalation if speeding > 110 KM/H!)
    for (const gate of this.worldEnv.speedGates) {
      if (gate.cooldown <= 0) {
        const dist = Math.hypot(body.position.x - gate.position.x, body.position.z - gate.position.z);
        if (dist < gate.radius && speedKmh > 45) {
          gate.cooldown = 6;
          this.audio.playCheckpointChime();
          this.speedTrapTimer = 2.6;
          if (speedKmh > 110) {
            this.addWantedHeat(0.75);
          }
          const refs = this.hudRefs.current;
          if (refs.speedTrapValue) refs.speedTrapValue.textContent = String(Math.round(speedKmh));
          if (refs.speedTrapBanner) refs.speedTrapBanner.style.opacity = '1';
        }
      }
    }
    if (this.speedTrapTimer > 0) {
      this.speedTrapTimer -= dt;
      if (this.speedTrapTimer <= 0 && this.hudRefs.current.speedTrapBanner) {
        this.hudRefs.current.speedTrapBanner.style.opacity = '0';
      }
    }

    this.updateHudDom(speedKmh, dtOut.rpm, dtOut.gear, drift.isDrifting);
    return speedKmh;
  }

  private spawnSparks(wx: number, wy: number, wz: number, count: number): void {
    for (let i = 0; i < count; i++) {
      const sp = this.sparkPool[this.sparkHead];
      sp.life = 0;
      sp.maxLife = 0.25 + Math.random() * 0.28;
      sp.pos.set(wx + (Math.random() - 0.5) * 0.4, wy + 0.35, wz + (Math.random() - 0.5) * 0.4);
      sp.vel.set(
        (Math.random() - 0.5) * 14,
        2.5 + Math.random() * 6.5,
        (Math.random() - 0.5) * 14
      );
      this.sparkHead = (this.sparkHead + 1) % this.maxSparks;
    }
  }

  private resolveWorldBoundsAndCollisions(speedKmh = 0): {
    onCurb: boolean;
    verticalImpulse: number;
    intensity: number;
  } {
    const body = this.chassisBody;
    const x = body.position.x;
    const z = body.position.z;
    const carRadius = 1.65;

    // 1. CONTINUOUS SOLID GUARDRAIL CONTAINMENT along entire highway spline!
    let bestIdx = 0;
    let bestDistSq = Infinity;
    const samples = this.worldEnv.roadSamples;
    for (let i = 0; i < samples.length; i++) {
      const dx = x - samples[i].x;
      const dz = z - samples[i].z;
      const dSq = dx * dx + dz * dz;
      if (dSq < bestDistSq) {
        bestDistSq = dSq;
        bestIdx = i;
      }
    }
    const s = samples[bestIdx];
    const relX = x - s.x;
    const relZ = z - s.z;
    const signedLat = relX * s.rx + relZ * s.rz;
    const curbRumble = computeCurbRumble(Math.abs(signedLat), ROAD_HALF_WIDTH, speedKmh, this.elapsedSec);
    if (curbRumble.onCurb) {
      this.cameraTrauma = Math.min(0.28, Math.max(this.cameraTrauma, curbRumble.intensity * 0.08));
    }

    const maxLat = ROAD_HALF_WIDTH - 0.15; // Car outer flank meets W-beam steel guardrail cleanly!
    if (Math.abs(signedLat) > maxLat) {
      const side = signedLat >= 0 ? 1 : -1;
      const overshoot = Math.abs(signedLat) - maxLat;
      // Push car flush back inside guardrail (no phasing through!)
      body.position.x -= s.rx * side * overshoot;
      body.position.z -= s.rz * side * overshoot;

      // Cancel outward normal velocity and damp scrape velocity realistically
      const vOut = body.velocity.x * (s.rx * side) + body.velocity.z * (s.rz * side);
      if (vOut > 0) {
        const outBounce = vOut < 2.2 ? 0 : -vOut * 0.22;
        const vTan = body.velocity.x * s.tx + body.velocity.z * s.tz;
        const dampedTan = vTan * 0.82;
        body.velocity.x = s.rx * side * outBounce + s.tx * dampedTan;
        body.velocity.z = s.rz * side * outBounce + s.tz * dampedTan;
        body.angularVelocity.y *= 0.45;
        if (this.impactCooldown <= 0 && vOut > 1.8) {
          this.impactCooldown = 0.14;
          this.bodyHeaveVel -= Math.min(0.55, vOut * 0.03);
          this.cameraTrauma = Math.min(1, this.cameraTrauma + Math.min(0.75, vOut / 18));
          this.audio.playImpactThud(Math.min(1, vOut / 18));
          this.spawnSparks(body.position.x + s.rx * side * 0.9, 0.55, body.position.z + s.rz * side * 0.9, 10);
        }
      }
    }

    // 2. SOLID OBSTACLE COLLISIONS (arch pillars, billboard poles, safety barrier drums, city towers, trees, rocks!)
    for (const col of this.worldEnv.colliders) {
      const hit = resolveCircleCollision(
        body.position.x,
        body.position.z,
        body.velocity.x,
        body.velocity.z,
        carRadius,
        col.x,
        col.z,
        col.radius,
        0.16,
        0.48
      );
      if (hit.collided) {
        body.position.x = hit.newX;
        body.position.z = hit.newZ;
        body.velocity.x = hit.newVx;
        body.velocity.z = hit.newVz;
        body.angularVelocity.y *= 0.25;
        if (this.impactCooldown <= 0 && hit.impactSpeed > 1.2) {
          this.impactCooldown = 0.16;
          this.addWantedHeat(0.4);
          this.cameraTrauma = Math.min(1, this.cameraTrauma + Math.min(1, hit.impactSpeed / 14));
          this.audio.playImpactThud(Math.min(1, hit.impactSpeed / 16));
          this.spawnSparks(
            (body.position.x + col.x) * 0.5,
            0.7,
            (body.position.z + col.z) * 0.5,
            14
          );
        }
      }
    }

    // 3. SOLID NPC TRAFFIC CAR COLLISIONS (both player and NPC cars react physically!)
    for (const npc of this.npcTraffic.cars) {
      const hit = resolveCircleCollision(
        body.position.x,
        body.position.z,
        body.velocity.x,
        body.velocity.z,
        carRadius,
        npc.worldX,
        npc.worldZ,
        npc.radius,
        0.22,
        0.58
      );
      if (hit.collided) {
        body.position.x = hit.newX;
        body.position.z = hit.newZ;
        body.velocity.x = hit.newVx;
        body.velocity.z = hit.newVz;
        body.angularVelocity.y *= 0.35;
        const dx = npc.worldX - body.position.x;
        const dz = npc.worldZ - body.position.z;
        const len = Math.max(0.01, Math.hypot(dx, dz));
        this.npcTraffic.triggerImpact(npc, dx / len, dz / len);
        if (this.impactCooldown <= 0 && hit.impactSpeed > 1.0) {
          this.impactCooldown = 0.16;
          this.addWantedHeat(1.15);
          this.cameraTrauma = Math.min(1, this.cameraTrauma + Math.min(1, hit.impactSpeed / 14));
          this.audio.playImpactThud(Math.min(1, hit.impactSpeed / 15));
          this.spawnSparks(
            (body.position.x + npc.worldX) * 0.5,
            0.7,
            (body.position.z + npc.worldZ) * 0.5,
            16
          );
        }
      }
    }

    // 4. SOLID POLICE INTERCEPTOR COLLISIONS (ramming cops raises Wanted Heat & sparks dramatically!)
    for (const cop of this.policeSystem.units) {
      if (!cop.active) continue;
      const hit = resolveCircleCollision(
        body.position.x,
        body.position.z,
        body.velocity.x,
        body.velocity.z,
        carRadius,
        cop.x,
        cop.z,
        cop.radius,
        0.24,
        0.6
      );
      if (hit.collided) {
        body.position.x = hit.newX;
        body.position.z = hit.newZ;
        body.velocity.x = hit.newVx;
        body.velocity.z = hit.newVz;
        body.angularVelocity.y *= 0.35;
        const dx = cop.x - body.position.x;
        const dz = cop.z - body.position.z;
        const len = Math.max(0.01, Math.hypot(dx, dz));
        this.policeSystem.triggerImpact(cop, dx / len, dz / len);
        if (this.impactCooldown <= 0 && hit.impactSpeed > 1.0) {
          this.impactCooldown = 0.16;
          this.addWantedHeat(1.05);
          this.cameraTrauma = Math.min(1, this.cameraTrauma + Math.min(1, hit.impactSpeed / 12));
          this.audio.playImpactThud(Math.min(1, hit.impactSpeed / 14));
          this.spawnSparks((body.position.x + cop.x) * 0.5, 0.75, (body.position.z + cop.z) * 0.5, 18);
        }
      }
    }

    // 5. GTA 6 HIGHWAY ITEMS (Cash stacks, NOS canisters, Bribe stars, Turbo Boost Pads, Destructible Cones!)
    for (const p of this.gtaItems.pickups) {
      if (p.respawnTimer > 0) continue;
      const d = Math.hypot(body.position.x - p.x, body.position.z - p.z);
      if (d < 2.6) {
        p.respawnTimer = 18;
        p.mesh.visible = false;
        p.ring.visible = false;
        this.audio.playCheckpointChime();
        this.spawnSparks(p.x, 0.9, p.z, 12);
        if (p.kind === 'cash') {
          this.cashBalance += 250;
          this.showPickupToast('+$250 CASH', '#4ade80');
        } else if (p.kind === 'nitro') {
          this.nitroFuel = Math.min(100, this.nitroFuel + 60);
          this.showPickupToast('NOS +60%', '#38bdf8');
        } else {
          this.wantedHeat = Math.max(0, this.wantedHeat - 1.5);
          this.showPickupToast('HEAT CLEARED ★', '#facc15');
        }
      }
    }
    for (const pad of this.gtaItems.boostPads) {
      if (pad.cooldown > 0) continue;
      const d = Math.hypot(body.position.x - pad.x, body.position.z - pad.z);
      if (d < 3.4) {
        pad.cooldown = 2.4;
        body.velocity.x += Math.sin(pad.headingRad) * 14;
        body.velocity.z += Math.cos(pad.headingRad) * 14;
        this.backfireTimer = Math.max(this.backfireTimer, 0.25);
        this.cameraTrauma = Math.min(0.45, this.cameraTrauma + 0.16);
        this.audio.playCheckpointChime();
        this.showPickupToast('TURBO BOOST!', '#38bdf8');
      }
    }
    for (const cone of this.gtaItems.cones) {
      if (cone.hit) continue;
      const d = Math.hypot(body.position.x - cone.x, body.position.z - cone.z);
      if (d < 2.05) {
        this.gtaItems.hitCone(cone, body.velocity.x, body.velocity.z);
        this.cashBalance += 25;
        this.bodyHeaveVel += 0.08;
        this.spawnSparks(cone.x, 0.4, cone.z, 6);
      }
    }

    if (body.position.y < -2) {
      this.resetCarPosition();
    }
    return curbRumble;
  }

  private addWantedHeat(amount: number): void {
    this.wantedHeat = Math.min(5.0, this.wantedHeat + amount);
    this.wantedCooldown = 6.5;
  }

  private syncCarVisuals(dt: number): void {
    void dt;
    const body = this.chassisBody;
    this.carRig.root.position.set(body.position.x, body.position.y, body.position.z);
    this.carRig.root.quaternion.set(
      body.quaternion.x,
      body.quaternion.y,
      body.quaternion.z,
      body.quaternion.w
    );

    // Live visible weight-transfer pitch (squat/dive) & cornering body roll
    this.carRig.bodyGroup.rotation.x = this.bodyPitch;
    this.carRig.bodyGroup.rotation.z = this.bodyRoll;

    // Soft contact shadow flat on wet tarmac
    this.carRig.contactShadow.position.set(body.position.x, 0.06, body.position.z);
    this.carRig.contactShadow.rotation.y = Math.atan2(
      2 * (body.quaternion.w * body.quaternion.y + body.quaternion.x * body.quaternion.z),
      1 - 2 * (body.quaternion.y * body.quaternion.y + body.quaternion.z * body.quaternion.z)
    );

    for (let i = 0; i < this.vehicle.wheelInfos.length; i++) {
      this.vehicle.updateWheelTransform(i);
      const wv = this.carRig.wheels[i];
      if (!wv) continue;
      const wi = this.vehicle.wheelInfos[i];
      if (!this.carRig.bodyGroup.children.length) continue;

      if (this.carRig.hasProceduralSuspension) {
        const t = wi.worldTransform;
        this._vec3A.set(t.position.x, t.position.y, t.position.z);
        this.carRig.root.worldToLocal(this._vec3A);
        wv.pivot.position.copy(this._vec3A);
        wv.pivot.rotation.y = wi.steering;
        wv.spinGroup.rotation.x = wi.rotation;
      } else {
        if (wv.isFront) wv.pivot.rotation.y = wi.steering;
        wv.spinGroup.rotation.x = wi.rotation;
      }
    }
  }

  private emitSkidMarksAndSmoke(dt: number, intensity: number): void {
    this.smokeAccum += dt;
    const shouldSmoke = this.smokeAccum >= 0.032;
    if (shouldSmoke) this.smokeAccum = 0;

    for (let i = 2; i < 4; i++) {
      const wi = this.vehicle.wheelInfos[i];
      if (!wi.isInContact) {
        this.lastWheelSkidPos[i] = null;
        continue;
      }
      const cp = wi.raycastResult.hitPointWorld;
      const prev = this.lastWheelSkidPos[i];
      if (prev) {
        const dx = cp.x - prev.x;
        const dz = cp.z - prev.z;
        const len = Math.hypot(dx, dz);
        if (len > 0.35 && len < 4.0) {
          this._dummy.position.set((cp.x + prev.x) * 0.5, 0.055, (cp.z + prev.z) * 0.5);
          this._dummy.rotation.set(0, Math.atan2(dx, dz), 0);
          this._dummy.scale.set(1, 1, len * 1.15);
          this._dummy.updateMatrix();
          this.skidInst.setMatrixAt(this.skidHead, this._dummy.matrix);
          this.skidInst.instanceMatrix.needsUpdate = true;
          this.skidHead = (this.skidHead + 1) % this.maxSkids;
          this.lastWheelSkidPos[i] = new THREE.Vector3(cp.x, cp.y, cp.z);
        }
      } else {
        this.lastWheelSkidPos[i] = new THREE.Vector3(cp.x, cp.y, cp.z);
      }

      if (shouldSmoke && intensity > 0.08) {
        const sp = this.smokePool[this.smokeHead];
        sp.life = 0;
        sp.maxLife = 0.55 + Math.random() * 0.35;
        sp.pos.set(cp.x + (Math.random() - 0.5) * 0.25, cp.y + 0.18, cp.z + (Math.random() - 0.5) * 0.25);
        sp.vel.set((Math.random() - 0.5) * 1.2, 0.9 + Math.random() * 0.8, (Math.random() - 0.5) * 1.2);
        sp.size = 0.65 + intensity * 0.75;
        this.smokeHead = (this.smokeHead + 1) % this.maxSmoke;
      }
    }
  }

  private updateParticles(dt: number): void {
    let smokeDirty = false;
    for (let i = 0; i < this.maxSmoke; i++) {
      const p = this.smokePool[i];
      if (p.maxLife <= 0 || p.life >= p.maxLife) continue;
      p.life += dt;
      if (p.life >= p.maxLife) {
        this._dummy.scale.set(0, 0, 0);
        this._dummy.updateMatrix();
        this.smokeInst.setMatrixAt(i, this._dummy.matrix);
        smokeDirty = true;
        continue;
      }
      const t = p.life / p.maxLife;
      p.pos.addScaledVector(p.vel, dt);
      const scale = p.size * (0.7 + t * 2.1) * (1 - t * 0.35);
      this._dummy.position.copy(p.pos);
      this._dummy.quaternion.copy(this.camera.quaternion);
      this._dummy.scale.set(scale, scale, 1);
      this._dummy.updateMatrix();
      this.smokeInst.setMatrixAt(i, this._dummy.matrix);
      smokeDirty = true;
    }
    if (smokeDirty) this.smokeInst.instanceMatrix.needsUpdate = true;

    let sparkDirty = false;
    for (let i = 0; i < this.maxSparks; i++) {
      const s = this.sparkPool[i];
      if (s.maxLife <= 0 || s.life >= s.maxLife) continue;
      s.life += dt;
      if (s.life >= s.maxLife) {
        this._dummy.scale.set(0, 0, 0);
        this._dummy.updateMatrix();
        this.sparkInst.setMatrixAt(i, this._dummy.matrix);
        sparkDirty = true;
        continue;
      }
      s.vel.y -= 18 * dt;
      s.pos.addScaledVector(s.vel, dt);
      this._dummy.position.copy(s.pos);
      this._dummy.lookAt(s.pos.x + s.vel.x, s.pos.y + s.vel.y, s.pos.z + s.vel.z);
      this._dummy.rotateX(Math.PI / 2);
      const fade = 1 - s.life / s.maxLife;
      this._dummy.scale.set(fade, fade, fade);
      this._dummy.updateMatrix();
      this.sparkInst.setMatrixAt(i, this._dummy.matrix);
      sparkDirty = true;
    }
    if (sparkDirty) this.sparkInst.instanceMatrix.needsUpdate = true;
  }

  private updateWeatherAndSpeedLines(dt: number, speedKmh: number): void {
    // Update falling rain box centered tightly around the car
    if (this.rainLines.visible) {
      const cx = this.chassisBody.position.x;
      const cz = this.chassisBody.position.z;
      const attr = this.rainLines.geometry.attributes.position as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const vx = this.chassisBody.velocity.x * 0.035;
      const vz = this.chassisBody.velocity.z * 0.035;
      for (let i = 0; i < this.rainCount; i++) {
        let ry = this.rainBasePos[i * 3 + 1] - 28 * dt;
        if (ry < 0) ry += 22;
        this.rainBasePos[i * 3 + 1] = ry;
        const wx = cx + this.rainBasePos[i * 3];
        const wz = cz + this.rainBasePos[i * 3 + 2];
        arr[i * 6] = wx;
        arr[i * 6 + 1] = ry;
        arr[i * 6 + 2] = wz;
        arr[i * 6 + 3] = wx - vx - 0.14;
        arr[i * 6 + 4] = ry - 1.35;
        arr[i * 6 + 5] = wz - vz;
      }
      attr.needsUpdate = true;
    }

    // Update high-speed wind/warp streak lines attached to camera
    const streakNorm = Math.max(0, Math.min(1, (speedKmh - 80) / 180));
    this.speedLinesMat.opacity = this.phase === 'playing' ? streakNorm * 0.45 : 0;
    if (streakNorm > 0.01) {
      const attr = this.speedLines.geometry.attributes.position as THREE.BufferAttribute;
      const arr = attr.array as Float32Array;
      const zVel = (26 + streakNorm * 52) * dt;
      for (let i = 0; i < arr.length; i += 6) {
        arr[i + 2] += zVel;
        arr[i + 5] += zVel;
        if (arr[i + 2] > 0) {
          arr[i + 2] -= 24;
          arr[i + 5] = arr[i + 2] - (2.2 + streakNorm * 3.8);
        }
      }
      attr.needsUpdate = true;
    }
  }

  private updateCamera(dt: number): void {
    const body = this.chassisBody;
    this._quatA.set(body.quaternion.x, body.quaternion.y, body.quaternion.z, body.quaternion.w);
    this._fwd.set(0, 0, 1).applyQuaternion(this._quatA).normalize();
    this._right.set(1, 0, 0).applyQuaternion(this._quatA).normalize();
    const speedKmh = msToKmh(Math.hypot(body.velocity.x, body.velocity.z));

    if (this.phase === 'title') {
      if (!this.isDraggingOrbit) {
        this.titleAngle += dt * 0.18;
      }
      const r = 7.0;
      const cx = body.position.x + Math.sin(this.titleAngle) * r;
      const cz = body.position.z + Math.cos(this.titleAngle) * r;
      const cy = body.position.y + 1.65 + Math.sin(this.titleAngle * 0.6) * 0.18;
      this.camera.position.set(cx, cy, cz);
      this._vec3B.set(body.position.x - 1.1, body.position.y + 0.85, body.position.z);
      this.camera.lookAt(this._vec3B);
      this.camera.fov = dampValue(this.camera.fov, 48, 4, dt);
      this.camera.updateProjectionMatrix();
      return;
    }

    if (this.cameraMode === 'chase') {
      const nitroFov = this.isNitroActive ? 10 : 0;
      const targetFov = 58 + Math.min(24, (speedKmh / 240) * 24) + nitroFov;
      this.camera.fov = dampValue(this.camera.fov, targetFov, 4.8, dt);
      this.camera.updateProjectionMatrix();

      // Smooth GTA auto-recenter behind car after dragging stops while driving
      if (!this.isDraggingOrbit && !this.lookBackHeld) {
        this.cameraIdleTimer += dt;
        if (this.cameraIdleTimer > 1.8 && speedKmh > 12) {
          // Wrap yaw offset to shortest path back to 0
          const wrapped = Math.atan2(Math.sin(this.chaseYawOffset), Math.cos(this.chaseYawOffset));
          this.chaseYawOffset = dampValue(wrapped, 0, 2.8, dt);
          this.chasePitch = dampValue(this.chasePitch, 0.24, 2.5, dt);
        }
      }

      const activeYaw = this.lookBackHeld ? Math.PI : this.chaseYawOffset;
      const carHeading = Math.atan2(this._fwd.x, this._fwd.z);
      // World-space angle around the car: behind car = carHeading + PI + activeYaw
      const camAngle = carHeading + Math.PI + activeYaw;
      const camDist = this.chaseDistance + Math.min(1.6, speedKmh / 210);
      const horizDist = Math.cos(this.chasePitch) * camDist;
      const camHeight = Math.sin(this.chasePitch) * camDist + 0.95 + Math.min(0.35, speedKmh / 340);

      this._vec3A.set(
        body.position.x + Math.sin(camAngle) * horizDist,
        Math.max(1.05, body.position.y + camHeight),
        body.position.z + Math.cos(camAngle) * horizDist
      );
      this._vec3B.set(
        body.position.x - Math.sin(camAngle) * 4.4,
        body.position.y + 1.0,
        body.position.z - Math.cos(camAngle) * 4.4
      );

      const alpha = 1 - Math.exp((this.isDraggingOrbit || this.lookBackHeld ? -18 : -8.5) * dt);
      this.smoothCamPos.lerp(this._vec3A, alpha);
      this.smoothLookAt.lerp(this._vec3B, alpha);

      this.camera.position.copy(this.smoothCamPos);
      if (this.cameraTrauma > 0) {
        const shake = this.cameraTrauma * this.cameraTrauma * 0.42;
        this.camera.position.x += (Math.random() - 0.5) * shake;
        this.camera.position.y += (Math.random() - 0.5) * shake;
        this.cameraTrauma = Math.max(0, this.cameraTrauma - dt * 1.9);
      }
      this.camera.lookAt(this.smoothLookAt);
    } else if (this.cameraMode === 'hood') {
      const nitroFov = this.isNitroActive ? 8 : 0;
      const targetFov = 68 + Math.min(18, (speedKmh / 250) * 18) + nitroFov;
      this.camera.fov = dampValue(this.camera.fov, targetFov, 5, dt);
      this.camera.updateProjectionMatrix();

      if (!this.isDraggingOrbit && !this.lookBackHeld) {
        this.cameraIdleTimer += dt;
        if (this.cameraIdleTimer > 1.6 && speedKmh > 10) {
          const wrapped = Math.atan2(Math.sin(this.hoodYawOffset), Math.cos(this.hoodYawOffset));
          this.hoodYawOffset = dampValue(wrapped, 0, 3.2, dt);
        }
      }

      this._vec3C.set(0.0, 0.84, 0.96).applyQuaternion(this._quatA);
      this.camera.position.set(
        body.position.x + this._vec3C.x,
        body.position.y + this._vec3C.y,
        body.position.z + this._vec3C.z
      );
      const carHeading = Math.atan2(this._fwd.x, this._fwd.z);
      const lookYaw = carHeading + (this.lookBackHeld ? Math.PI : this.hoodYawOffset);
      this._vec3B.set(
        this.camera.position.x + Math.sin(lookYaw) * 24,
        this.camera.position.y + this._fwd.y * 24 - 0.85,
        this.camera.position.z + Math.cos(lookYaw) * 24
      );
      this.camera.lookAt(this._vec3B);
    } else {
      if (!this.isDraggingOrbit) {
        if (this.orbitAutoSpinCooldown > 0) {
          this.orbitAutoSpinCooldown -= dt;
        } else {
          this.orbitYaw += dt * 0.24;
        }
      }
      const d = this.orbitDistance;
      const ox = Math.sin(this.orbitYaw) * Math.cos(this.orbitPitch) * d;
      const oy = Math.sin(this.orbitPitch) * d + 0.9;
      const oz = Math.cos(this.orbitYaw) * Math.cos(this.orbitPitch) * d;
      this._vec3A.set(body.position.x + ox, Math.max(1.2, body.position.y + oy), body.position.z + oz);
      this.smoothCamPos.lerp(this._vec3A, 1 - Math.exp(-9 * dt));
      this.camera.position.copy(this.smoothCamPos);
      this.camera.lookAt(body.position.x, body.position.y + 0.85, body.position.z);
      this.camera.fov = dampValue(this.camera.fov, 54, 4, dt);
      this.camera.updateProjectionMatrix();
    }
  }

  private updateSunShadowFollow(): void {
    const bx = this.chassisBody.position.x;
    const bz = this.chassisBody.position.z;
    this.sunLight.position.set(
      bx + this._sunDir.x * 65,
      this._sunDir.y * 65 + 12,
      bz + this._sunDir.z * 65
    );
    this.sunLight.target.position.set(bx, 0, bz);
    this.sunLight.target.updateMatrixWorld();
  }

  private updateHudDom(speedKmh: number, rpm: number, gear: string, isDrifting: boolean): void {
    const refs = this.hudRefs.current;
    if (refs.speedValue) refs.speedValue.textContent = String(Math.round(speedKmh));
    if (refs.gearValue) refs.gearValue.textContent = gear;
    if (refs.rpmNumber) refs.rpmNumber.textContent = (rpm / 1000).toFixed(1);
    if (refs.rpmArc) {
      const pct = Math.min(1, Math.max(0, rpm / MAX_RPM));
      const totalLen = 252;
      refs.rpmArc.style.strokeDashoffset = String(totalLen * (1 - pct));
      refs.rpmArc.style.stroke = rpm > 7700 ? '#ef4444' : rpm > 6200 ? '#f59e0b' : '#22d3ee';
    }
    if (refs.driftBox && refs.driftValue) {
      const showDrift = this.activeDriftScore >= 10 || isDrifting;
      refs.driftBox.style.opacity = showDrift ? '1' : '0';
      refs.driftValue.textContent = `+${Math.round(this.activeDriftScore)}`;
    }
    if (refs.totalDriftValue) refs.totalDriftValue.textContent = Math.round(this.totalDriftScore).toLocaleString();
    if (refs.topSpeedValue) refs.topSpeedValue.textContent = String(Math.round(this.topSpeedKmh));
    if (refs.distanceValue) refs.distanceValue.textContent = this.distanceKm.toFixed(2);
    if (refs.cashValue) refs.cashValue.textContent = `$${this.cashBalance.toLocaleString()}`;
    if (this.pickupToastTimer > 0) {
      this.pickupToastTimer -= 0.016;
      if (this.pickupToastTimer <= 0 && refs.pickupBanner) {
        refs.pickupBanner.style.opacity = '0';
      }
    }
    if (refs.nitroBar) {
      refs.nitroBar.style.width = `${Math.round(this.nitroFuel)}%`;
      refs.nitroBar.style.background = this.isNitroActive
        ? 'linear-gradient(90deg, #38bdf8, #e879f9)'
        : 'linear-gradient(90deg, #0ea5e9, #22d3ee)';
    }

    const stars = Math.floor(this.wantedHeat);
    if (refs.heatStars) {
      const policeFlash = Math.sin(this.elapsedSec * 9.5) > 0;
      const children = refs.heatStars.children;
      for (let i = 0; i < children.length; i++) {
        const el = children[i] as HTMLElement;
        if (i < stars) {
          el.style.color = stars >= 2 ? (policeFlash ? '#ef4444' : '#3b82f6') : '#fbbf24';
          el.style.opacity = '1';
        } else {
          el.style.color = '#ffffff';
          el.style.opacity = '0.34';
        }
      }
      this.lastDisplayedStars = stars;
    }
    if (refs.heatRing) {
      if (stars >= 2) {
        const flashRed = Math.sin(this.elapsedSec * 9.5) > 0;
        refs.heatRing.style.opacity = String(Math.min(0.16, 0.06 + stars * 0.02));
        refs.heatRing.style.boxShadow = flashRed
          ? 'inset 0 0 90px rgba(239, 68, 68, 0.7)'
          : 'inset 0 0 90px rgba(59, 130, 246, 0.7)';
      } else {
        refs.heatRing.style.opacity = '0';
      }
    }

    this.minimapTick++;
    if (refs.minimapCanvas && (this.minimapTick <= 1 || this.minimapTick % 3 === 0)) {
      if (!this.minimapCtx) this.minimapCtx = refs.minimapCanvas.getContext('2d');
      this.drawMinimap(this.minimapCtx, refs.minimapCanvas);
    }
  }

  private drawMinimap(ctx: CanvasRenderingContext2D | null, canvas: HTMLCanvasElement): void {
    if (!ctx) return;
    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    const stars = Math.floor(this.wantedHeat);
    const policeFlash = Math.sin(this.elapsedSec * 9.5) > 0;

    ctx.save();
    ctx.beginPath();
    ctx.arc(w / 2, h / 2, w / 2 - 2, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(7, 11, 20, 0.88)';
    ctx.fill();
    ctx.lineWidth = stars >= 2 ? 2.5 : 1.5;
    ctx.strokeStyle =
      stars >= 2
        ? policeFlash
          ? 'rgba(239, 68, 68, 0.9)'
          : 'rgba(59, 130, 246, 0.9)'
        : 'rgba(34, 211, 238, 0.45)';
    ctx.stroke();
    ctx.clip();

    // GTA-style HEADING-UP rotating radar centered on the player car!
    const scale = 0.62;
    const cx = w / 2;
    const cy = h / 2 + 8;
    const playerX = this.chassisBody.position.x;
    const playerZ = this.chassisBody.position.z;
    const heading = Math.atan2(this._fwd.x, this._fwd.z);

    ctx.save();
    ctx.translate(cx, cy);
    // Rotate world so car's forward vector points straight UP (-Y on canvas)
    ctx.rotate(heading - Math.PI);

    // Highway loop
    ctx.beginPath();
    const pts = this.worldEnv.minimapPoints;
    pts.forEach((pt, idx) => {
      const mx = (pt.x - playerX) * scale;
      const my = (pt.z - playerZ) * scale;
      if (idx === 0) ctx.moveTo(mx, my);
      else ctx.lineTo(mx, my);
    });
    ctx.closePath();
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(100, 116, 139, 0.45)';
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(241, 245, 249, 0.85)';
    ctx.stroke();

    // Speed gate markers
    this.worldEnv.speedGates.forEach((g, idx) => {
      ctx.beginPath();
      ctx.arc((g.position.x - playerX) * scale, (g.position.z - playerZ) * scale, 3.2, 0, Math.PI * 2);
      ctx.fillStyle = idx === 0 ? '#ff2e97' : '#22d3ee';
      ctx.fill();
    });

    // Moving NPC traffic blips matching EXACT paint color (Red, Blue, Yellow)!
    for (const npc of this.npcTraffic.cars) {
      ctx.beginPath();
      ctx.arc((npc.worldX - playerX) * scale, (npc.worldZ - playerZ) * scale, 2.8, 0, Math.PI * 2);
      ctx.fillStyle = npc.colorCss;
      ctx.fill();
    }

    // GTA 6 Pickup blips (Cash green, Nitro cyan, Bribe gold)
    for (const p of this.gtaItems.pickups) {
      if (p.respawnTimer > 0) continue;
      ctx.beginPath();
      ctx.arc((p.x - playerX) * scale, (p.z - playerZ) * scale, 2.4, 0, Math.PI * 2);
      ctx.fillStyle = p.colorCss;
      ctx.fill();
    }

    // Flashing Red/Blue POLICE INTERCEPTOR blips (larger, unmistakable!)
    for (const cop of this.policeSystem.units) {
      if (!cop.active) continue;
      const copFlash = Math.sin(this.elapsedSec * 14 + cop.sirenPhase) > 0;
      ctx.beginPath();
      ctx.arc((cop.x - playerX) * scale, (cop.z - playerZ) * scale, 4.2, 0, Math.PI * 2);
      ctx.fillStyle = copFlash ? '#ef4444' : '#3b82f6';
      ctx.fill();
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
    }
    ctx.restore();

    // Player chevron always centered & pointing UP (GTA radar style)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.beginPath();
    ctx.moveTo(0, -6.5);
    ctx.lineTo(4.8, 4.8);
    ctx.lineTo(0, 2.0);
    ctx.lineTo(-4.8, 4.8);
    ctx.closePath();
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#0b0e14';
    ctx.lineWidth = 1.2;
    ctx.stroke();
    ctx.restore();

    ctx.restore();
  }

  private showPickupToast(text: string, colorCss: string): void {
    this.pickupToastTimer = 1.6;
    const refs = this.hudRefs.current;
    if (refs.pickupText) {
      refs.pickupText.textContent = text;
      refs.pickupText.style.color = colorCss;
    }
    if (refs.pickupBanner) {
      refs.pickupBanner.style.opacity = '1';
    }
  }

  public getLastGearIndex(): number {
    return this.lastGearIndex;
  }

  public dispose(): void {
    this.disposed = true;
    if (this.isTimeoutFrame) clearTimeout(this.frameId);
    else cancelAnimationFrame(this.frameId);

    window.removeEventListener('keydown', this.handleKeyDown);
    window.removeEventListener('keyup', this.handleKeyUp);
    window.removeEventListener('blur', this.handleBlur);
    document.removeEventListener('visibilitychange', this.handleBlur);
    this.renderer?.domElement?.removeEventListener('pointerdown', this.handlePointerDown);
    this.renderer?.domElement?.removeEventListener('dblclick', this.handleDoubleClick);
    this.renderer?.domElement?.removeEventListener('contextmenu', this.handleContextMenu);
    window.removeEventListener('pointermove', this.handlePointerMove);
    window.removeEventListener('pointerup', this.handlePointerUp);
    this.renderer?.domElement?.removeEventListener('wheel', this.handleWheel);
    this.resizeObserver?.disconnect();

    this.audio.dispose();
    this.worldEnv?.dispose();
    this.npcTraffic?.dispose();
    this.policeSystem?.dispose();
    this.gtaItems?.dispose();
    this.carRig?.dispose();
    this.textures?.dispose();
    this.reflector?.geometry.dispose();
    this.reflector?.dispose();
    this.wetMirrorFallback?.geometry.dispose();
    (this.wetMirrorFallback?.material as THREE.Material | undefined)?.dispose();
    this.skidInst?.geometry.dispose();
    (this.skidInst?.material as THREE.Material | undefined)?.dispose();
    this.smokeInst?.geometry.dispose();
    (this.smokeInst?.material as THREE.Material | undefined)?.dispose();
    this.sparkInst?.geometry.dispose();
    (this.sparkInst?.material as THREE.Material | undefined)?.dispose();
    this.rainLines?.geometry.dispose();
    (this.rainLines?.material as THREE.Material | undefined)?.dispose();
    this.speedLines?.geometry.dispose();
    this.speedLinesMat?.dispose();
    this.composer?.dispose();
    this.renderer?.dispose();
    if (this.renderer?.domElement?.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
