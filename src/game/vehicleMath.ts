export interface DrivetrainOutput {
  gear: string;
  gearIndex: number; // -1 = reverse, 0 = neutral, 1..6 = forward
  rpm: number; // 900..9000
  normalizedRpm: number; // 0..1
}

export const MAX_RPM = 9000;
export const IDLE_RPM = 950;
export const REDLINE_RPM = 7800;

// Speed thresholds in KM/H for 6-speed close-ratio dual-clutch transmission
export const GEAR_MAX_SPEEDS = [0, 58, 102, 148, 198, 248, 315];

export function msToKmh(speedMs: number): number {
  return Math.abs(speedMs) * 3.6;
}

export function computeDrivetrain(
  forwardSpeedMs: number,
  throttleActive: boolean,
  brakingActive: boolean
): DrivetrainOutput {
  const speedKmh = forwardSpeedMs * 3.6;
  const absSpeed = Math.abs(speedKmh);

  if (speedKmh < -1.5) {
    const revNorm = Math.min(1, absSpeed / 58);
    const rpm = Math.round(IDLE_RPM + revNorm * 6800 + (brakingActive ? 400 : 0));
    return {
      gear: 'R',
      gearIndex: -1,
      rpm: Math.min(MAX_RPM, rpm),
      normalizedRpm: Math.min(1, rpm / MAX_RPM),
    };
  }

  if (absSpeed < 1.2 && !throttleActive) {
    return {
      gear: 'N',
      gearIndex: 0,
      rpm: IDLE_RPM,
      normalizedRpm: IDLE_RPM / MAX_RPM,
    };
  }

  let gearIndex = 1;
  for (let i = 1; i < GEAR_MAX_SPEEDS.length; i++) {
    if (absSpeed <= GEAR_MAX_SPEEDS[i] * 0.94 || i === GEAR_MAX_SPEEDS.length - 1) {
      gearIndex = i;
      break;
    }
  }

  const prevMax = gearIndex === 1 ? 0 : GEAR_MAX_SPEEDS[gearIndex - 1] * 0.62;
  const currMax = GEAR_MAX_SPEEDS[gearIndex];
  const span = Math.max(1, currMax - prevMax);
  const ratio = Math.max(0, Math.min(1, (absSpeed - prevMax) / span));

  let rpm = IDLE_RPM + ratio * (REDLINE_RPM - IDLE_RPM + 750);
  if (throttleActive && absSpeed < 18) {
    rpm = Math.max(rpm, 2600 + (absSpeed / 18) * 1800);
  }
  const clampedRpm = Math.round(Math.max(IDLE_RPM, Math.min(MAX_RPM, rpm)));

  return {
    gear: String(gearIndex),
    gearIndex,
    rpm: clampedRpm,
    normalizedRpm: clampedRpm / MAX_RPM,
  };
}

export function computeSteeringLimit(speedKmh: number): number {
  // Progressive speed-sensitive steering so high-speed highway driving feels planted
  const t = Math.min(1, Math.max(0, speedKmh / 240));
  return 0.56 * (1 - t * 0.58);
}

export function computeDriftState(
  forwardSpeedMs: number,
  lateralSpeedMs: number,
  handbrakeActive: boolean
): { isDrifting: boolean; slipAngleDeg: number; intensity: number } {
  const speedKmh = Math.abs(forwardSpeedMs) * 3.6;
  const absLat = Math.abs(lateralSpeedMs);
  if (speedKmh < 18 || absLat < 1.1) {
    return { isDrifting: false, slipAngleDeg: 0, intensity: 0 };
  }
  const slipRad = Math.atan2(absLat, Math.max(0.5, Math.abs(forwardSpeedMs)));
  const slipAngleDeg = (slipRad * 180) / Math.PI;
  const threshold = handbrakeActive ? 6 : 11;
  const isDrifting = slipAngleDeg >= threshold && absLat > 1.8;
  const intensity = isDrifting
    ? Math.min(1, (slipAngleDeg - threshold) / 28 + (handbrakeActive ? 0.25 : 0))
    : 0;
  return {
    isDrifting,
    slipAngleDeg: Math.round(slipAngleDeg),
    intensity,
  };
}

export function classifyWheelName(name: string): {
  isWheel: boolean;
  isFront: boolean;
  isLeft: boolean;
  score: number;
} {
  const n = name.toLowerCase();
  const isBrake = /caliper|brake|disc|rotor|hub|suspension|arm|axle|fender|arch|well/.test(n);
  const wheelToken = /(wheel|tire|tyre|rim|w_[fr][lr]|wh_[fr][lr])/.test(n);
  if (!wheelToken || isBrake) {
    return { isWheel: false, isFront: false, isLeft: false, score: 0 };
  }

  let isFront = false;
  let isLeft = false;
  let score = 2;

  if (/(front|(^|[_-])f([_-]|$)|(^|[_-])f[lr]([_-]|$)|fwd|steer)/.test(n)) {
    isFront = true;
    score += 2;
  }
  if (/(rear|back|(^|[_-])r([_-]|$)|(^|[_-])r[lr]([_-]|$))/.test(n)) {
    isFront = false;
    score += 2;
  }
  if (/(left|(^|[_-])l([_-]|$)|(^|[_-])[fr]l([_-]|$)|lh)/.test(n)) {
    isLeft = true;
    score += 1;
  }
  if (/(right|(^|[_-])r([_-]|$)|(^|[_-])[fr]r([_-]|$)|rh)/.test(n)) {
    isLeft = false;
    score += 1;
  }

  return { isWheel: true, isFront, isLeft, score };
}

export function dampValue(current: number, target: number, lambda: number, dt: number): number {
  return current + (target - current) * (1 - Math.exp(-lambda * dt));
}

// Closed-loop highway control points (XZ plane, Y = 0 on the flat highway valley floor)
export const HIGHWAY_WAYPOINTS: ReadonlyArray<[number, number]> = [
  [0, -145],
  [95, -140],
  [165, -75],
  [175, 25],
  [115, 118],
  [22, 152],
  [-88, 134],
  [-160, 66],
  [-168, -42],
  [-108, -124],
];

export const ROAD_HALF_WIDTH = 10.5;
export const ROAD_WIDTH = ROAD_HALF_WIDTH * 2;

// Distance to nearest segment of HIGHWAY_WAYPOINTS (used for keeping trees/hills clear of asphalt)
export function minDistanceToWaypoints(x: number, z: number): number {
  let minDist = Infinity;
  const pts = HIGHWAY_WAYPOINTS;
  for (let i = 0; i < pts.length; i++) {
    const [ax, az] = pts[i];
    const [bx, bz] = pts[(i + 1) % pts.length];
    const abx = bx - ax;
    const abz = bz - az;
    const apx = x - ax;
    const apz = z - az;
    const abLenSq = abx * abx + abz * abz;
    const t = abLenSq > 0 ? Math.max(0, Math.min(1, (apx * abx + apz * abz) / abLenSq)) : 0;
    const cx = ax + abx * t;
    const cz = az + abz * t;
    const dx = x - cx;
    const dz = z - cz;
    const d = Math.hypot(dx, dz);
    if (d < minDist) minDist = d;
  }
  return minDist;
}

// Procedural smooth hills outside the flat highway basin so the road always stays flush & driveable
export function computeTerrainHeight(x: number, z: number, distanceFromRoad: number): number {
  const flatClearance = 18;
  const blend = Math.max(0, Math.min(1, (distanceFromRoad - flatClearance) / 55));
  const smoothBlend = blend * blend * (3 - 2 * blend);

  const distFromCenter = Math.hypot(x, z);
  const rimBlend = Math.max(0, Math.min(1, (distFromCenter - 195) / 145));
  const rimSmooth = rimBlend * rimBlend * (3 - 2 * rimBlend);

  const rolling =
    Math.sin(x * 0.017) * Math.cos(z * 0.016) * 14 +
    Math.sin(x * 0.031 + z * 0.021) * 6.5 +
    Math.cos(x * 0.008 - z * 0.011) * 11;

  const ridge =
    (Math.abs(Math.sin(x * 0.009 + 0.5) * Math.cos(z * 0.008 - 0.3)) * 58 +
      Math.sin(x * 0.022 - z * 0.018) * 18 +
      24) *
    rimSmooth;

  // Keep inner plaza basin flat and slightly sunken valley feel
  const innerHillSuppress = distFromCenter < 120 ? 0.12 : 1.0;

  return Math.max(-0.35, rolling * smoothBlend * innerHillSuppress + ridge - 0.18 * (1 - smoothBlend));
}

export interface WeightTransferState {
  pitchRad: number; // + dives nose under braking, - squats rear under acceleration
  rollRad: number;  // body leans outward during cornering
  frontLoadRatio: number; // 0.35..0.68 fraction of weight on front axle
}

export function computeWeightTransfer(
  longAccelMs2: number,
  latAccelMs2: number,
  currentPitch: number,
  currentRoll: number,
  dt: number
): WeightTransferState {
  // Clamp accelerations to realistic supercar g-limits (~1.4g braking, ~1.1g accel, ~1.35g corner)
  const clampedLong = Math.max(-16, Math.min(13, longAccelMs2));
  const clampedLat = Math.max(-15, Math.min(15, latAccelMs2));
  // Positive longAccel = accelerating -> nose lifts (negative pitch in +Z forward right-hand chassis frame)
  const targetPitch = Math.max(-0.068, Math.min(0.075, -clampedLong * 0.0042));
  // Positive latAccel = pushing right -> body rolls left (negative Z roll)
  const targetRoll = Math.max(-0.088, Math.min(0.088, -clampedLat * 0.0052));
  const pitchRad = dampValue(currentPitch, targetPitch, 9.0, dt);
  const rollRad = dampValue(currentRoll, targetRoll, 9.5, dt);
  const frontLoadRatio = Math.max(0.32, Math.min(0.7, 0.48 - clampedLong * 0.011));
  return { pitchRad, rollRad, frontLoadRatio };
}

export function computeTireSlipRatio(
  wheelLinearSpeedMs: number,
  vehicleForwardSpeedMs: number
): number {
  const denom = Math.max(2.0, Math.abs(vehicleForwardSpeedMs), Math.abs(wheelLinearSpeedMs));
  const raw = (wheelLinearSpeedMs - vehicleForwardSpeedMs) / denom;
  return Math.max(-1, Math.min(1, raw));
}

export function computeCountersteerAssist(
  steerInput: number,
  forwardSpeedMs: number,
  lateralSpeedMs: number,
  steerLimitRad: number
): number {
  const speed = Math.abs(forwardSpeedMs);
  if (speed < 5.5 || Math.abs(lateralSpeedMs) < 1.2) {
    return steerInput * steerLimitRad;
  }
  // When rear kicks out to the right (+lateralSpeed in local +X), nose rotates left -> countersteer slightly right (-)
  const slipRad = Math.atan2(lateralSpeedMs, Math.max(4.0, speed));
  const autoCounter = -slipRad * 0.42;
  // Blend driver intent with stabilization assist so high-speed drifts feel heroic and controlled
  const combined = steerInput * steerLimitRad + autoCounter;
  const maxSteer = steerLimitRad * 1.15;
  return Math.max(-maxSteer, Math.min(maxSteer, combined));
}

export interface SolidCollisionResult {
  collided: boolean;
  newX: number;
  newZ: number;
  newVx: number;
  newVz: number;
  impactSpeed: number;
}

export function resolveCircleCollision(
  carX: number,
  carZ: number,
  carVx: number,
  carVz: number,
  carRadius: number,
  obsX: number,
  obsZ: number,
  obsRadius: number,
  restitution = 0.16,
  tangentDamp = 0.62
): SolidCollisionResult {
  const dx = carX - obsX;
  const dz = carZ - obsZ;
  const dist = Math.hypot(dx, dz);
  const minDist = carRadius + obsRadius;
  if (dist >= minDist || dist < 0.0001) {
    return { collided: false, newX: carX, newZ: carZ, newVx: carVx, newVz: carVz, impactSpeed: 0 };
  }
  const nx = dx / dist;
  const nz = dz / dist;
  const newX = obsX + nx * (minDist + 0.03);
  const newZ = obsZ + nz * (minDist + 0.03);

  const vNormal = carVx * nx + carVz * nz;
  if (vNormal >= 0) {
    return { collided: true, newX, newZ, newVx: carVx, newVz: carVz, impactSpeed: 0 };
  }
  // Decompose into normal + tangential components so head-on hits stop the car HARD instead of ghosting
  const tx = -nz;
  const tz = nx;
  const vTangent = carVx * tx + carVz * tz;
  const outNormal = Math.abs(vNormal) < 3.0 ? 0 : -vNormal * restitution;
  const outTangent = vTangent * tangentDamp;
  return {
    collided: true,
    newX,
    newZ,
    newVx: nx * outNormal + tx * outTangent,
    newVz: nz * outNormal + tz * outTangent,
    impactSpeed: Math.abs(vNormal),
  };
}

// Effective torque multiplication across a 6-speed close-ratio dual-clutch gearbox
export const GEAR_DRIVE_RATIOS: ReadonlyArray<number> = [
  1.0, // neutral fallback
  1.48, // 1st: explosive launch
  1.15, // 2nd
  0.90, // 3rd
  0.74, // 4th
  0.62, // 5th
  0.52, // 6th: overdrive cruise / top speed
];

// Realistic twin-turbo V10 torque curve normalized by RPM (0..1 -> ~0.58..1.08)
export function computeTorqueCurve(normalizedRpm: number): number {
  const r = Math.max(0, Math.min(1, normalizedRpm));
  if (r < 0.25) {
    return 0.58 + (r / 0.25) * 0.24;
  }
  if (r <= 0.76) {
    const t = (r - 0.25) / 0.51;
    // Smooth swell peaking at ~1.08 around 65% RPM
    return 0.82 + Math.sin(t * Math.PI * 0.65) * 0.26;
  }
  const t = (r - 0.76) / 0.24;
  return 1.04 - t * 0.16; // gentle taper approaching fuel cutoff
}

export interface AeroForcesOutput {
  dragForceN: number;        // opposes forward motion (signed with velocity)
  rollingResistanceN: number;
  downforceN: number;        // downward aerodynamic load in Newtons
  frontDownforceN: number;
  rearDownforceN: number;
}

export function computeAeroForces(
  forwardSpeedMs: number,
  wingPitchRad: number,
  massKg = 1380
): AeroForcesOutput {
  const rho = 1.225;
  const v = forwardSpeedMs;
  const absV = Math.abs(v);
  const sign = v >= 0 ? 1 : -1;

  // Base supercar Cd*A ~ 0.68 m^2, plus active rear wing/airbrake drag
  const extraWingDrag = Math.max(0, wingPitchRad) * 0.92;
  const dragForceN = 0.5 * rho * (0.68 + extraWingDrag) * absV * absV * sign;

  // Tire rolling resistance tapers cleanly to 0 below 0.3 m/s to prevent jitter at rest
  const rrScale = Math.min(1, absV / 0.6);
  const rollingResistanceN = 0.016 * massKg * 9.81 * rrScale * sign;

  // Real aerodynamic downforce grows quadratically with speed + active rear wing angle
  const wingDownforceCoeff = Math.max(0, wingPitchRad) * 1.45;
  const baseClA = 0.95;
  const downforceN = Math.min(12500, 0.5 * rho * (baseClA + wingDownforceCoeff) * absV * absV);

  const rearRatio = Math.min(0.72, 0.56 + Math.max(0, wingPitchRad) * 0.25);
  return {
    dragForceN,
    rollingResistanceN,
    downforceN,
    frontDownforceN: downforceN * (1 - rearRatio),
    rearDownforceN: downforceN * rearRatio,
  };
}

export interface ActiveWingState {
  liftMeters: number;
  pitchRad: number; // + lifts trailing edge upward into airflow (high downforce / airbrake)
}

export function computeActiveWingState(
  speedKmh: number,
  braking: boolean,
  nitroActive: boolean,
  currentLift: number,
  currentPitch: number,
  dt: number
): ActiveWingState {
  let targetLift = 0.0;
  let targetPitch = 0.0;

  if (braking && speedKmh > 42) {
    // Full airbrake deployment!
    targetLift = 0.14;
    targetPitch = 0.62;
  } else if (nitroActive && speedKmh > 30) {
    // Low-drag DRS profile during Nitro boost
    targetLift = 0.065;
    targetPitch = -0.04;
  } else if (speedKmh > 75) {
    const t = Math.min(1, (speedKmh - 75) / 150);
    targetLift = 0.05 + t * 0.065;
    targetPitch = 0.08 + t * 0.16;
  }

  return {
    liftMeters: dampValue(currentLift, targetLift, 7.5, dt),
    pitchRad: dampValue(currentPitch, targetPitch, braking ? 12.0 : 6.5, dt),
  };
}

export function computeBrakeHeat(
  currentHeat: number,
  brakeIntensity: number,
  speedKmh: number,
  dt: number
): number {
  const clampedBrake = Math.max(0, Math.min(1, brakeIntensity));
  const speedFactor = Math.min(1.5, Math.max(0, speedKmh / 160));
  const heatGain = clampedBrake * speedFactor * 0.85 * dt;
  const coolingRate = (0.11 + Math.min(0.45, speedKmh / 520)) * currentHeat * dt;
  return Math.max(0, Math.min(1, currentHeat + heatGain - coolingRate));
}

export interface ExhaustFlameState {
  intensity: number; // 0..1
  length: number;    // flame scale multiplier
  blueMix: number;   // 0 = orange/amber backfire, 1 = electric blue-violet Nitro jet
}

export function computeExhaustFlameState(
  nitroActive: boolean,
  backfireTimer: number,
  elapsedSec: number
): ExhaustFlameState {
  const flicker = 0.88 + 0.16 * Math.sin(elapsedSec * 58.0) + 0.08 * Math.cos(elapsedSec * 93.0);
  if (nitroActive) {
    return {
      intensity: Math.min(1, 0.92 * flicker),
      length: 1.05 * flicker,
      blueMix: 1.0,
    };
  }
  if (backfireTimer > 0) {
    const burst = Math.min(1, backfireTimer / 0.14);
    return {
      intensity: burst * flicker,
      length: (0.45 + burst * 0.65) * flicker,
      blueMix: 0.12,
    };
  }
  return { intensity: 0, length: 0.01, blueMix: 0 };
}

export function computeCurbRumble(
  absLatFromCenter: number,
  roadHalfWidth: number,
  speedKmh: number,
  elapsedSec: number
): { onCurb: boolean; verticalImpulse: number; intensity: number } {
  const curbStart = roadHalfWidth - 1.35;
  if (absLatFromCenter < curbStart || speedKmh < 12) {
    return { onCurb: false, verticalImpulse: 0, intensity: 0 };
  }
  const depth = Math.min(1, (absLatFromCenter - curbStart) / 1.1);
  const freq = 22 + Math.min(34, speedKmh * 0.25);
  const wave = Math.sin(elapsedSec * freq);
  return {
    onCurb: true,
    verticalImpulse: wave * depth * Math.min(1, speedKmh / 90),
    intensity: depth,
  };
}


