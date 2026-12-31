export type GamePhase = 'title' | 'playing' | 'paused';

export type CameraMode = 'chase' | 'hood' | 'orbit';

export type TimeOfDay = 'night' | 'dusk' | 'golden' | 'noon';

export interface CarPaintOption {
  id: string;
  name: string;
  hex: number;
  css: string;
  metalness: number;
  roughness: number;
  clearcoat: number;
  clearcoatRoughness: number;
}

export const CAR_PAINTS: CarPaintOption[] = [
  {
    id: 'rosso',
    name: 'Rosso Corsa',
    hex: 0xd92626,
    css: '#d92626',
    metalness: 0.72,
    roughness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
  },
  {
    id: 'sapphire',
    name: 'Horizon Blue',
    hex: 0x0ea5e9,
    css: '#0ea5e9',
    metalness: 0.82,
    roughness: 0.22,
    clearcoat: 1.0,
    clearcoatRoughness: 0.05,
  },
  {
    id: 'amber',
    name: 'Solar Amber',
    hex: 0xf59e0b,
    css: '#f59e0b',
    metalness: 0.78,
    roughness: 0.24,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
  },
  {
    id: 'verde',
    name: 'Verde Mantis',
    hex: 0x22c55e,
    css: '#22c55e',
    metalness: 0.76,
    roughness: 0.23,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
  },
  {
    id: 'pearl',
    name: 'Alpine Pearl',
    hex: 0xf1f5f9,
    css: '#f1f5f9',
    metalness: 0.35,
    roughness: 0.2,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04,
  },
  {
    id: 'obsidian',
    name: 'Satin Carbon',
    hex: 0x1e242e,
    css: '#1e242e',
    metalness: 0.65,
    roughness: 0.42,
    clearcoat: 0.35,
    clearcoatRoughness: 0.28,
  },
];

export interface TimePreset {
  id: TimeOfDay;
  label: string;
  elevation: number;
  azimuth: number;
  sunColor: number;
  sunIntensity: number;
  hemiSky: number;
  hemiGround: number;
  hemiIntensity: number;
  fogColor: number;
  fogDensity: number;
  exposure: number;
  turbidity: number;
  rayleigh: number;
  mieCoefficient: number;
  mieDirectionalG: number;
  lampEmissive: number;
  isNight?: boolean;
  isWet?: boolean;
  skyTop?: number;
  skyHorizon?: number;
  bloomStrength: number;
  bloomThreshold: number;
}

export const TIME_PRESETS: Record<TimeOfDay, TimePreset> = {
  night: {
    id: 'night',
    label: 'Midnight Rain',
    elevation: -6,
    azimuth: 140,
    sunColor: 0x3b6ea5,
    sunIntensity: 0.78,
    hemiSky: 0x1a2c4a,
    hemiGround: 0x0b0f1a,
    hemiIntensity: 0.58,
    fogColor: 0x060b16,
    fogDensity: 0.0028,
    exposure: 0.92,
    turbidity: 10,
    rayleigh: 0.5,
    mieCoefficient: 0.004,
    mieDirectionalG: 0.85,
    lampEmissive: 1.85,
    isNight: true,
    isWet: true,
    bloomStrength: 0.16,
    bloomThreshold: 1.25,
  },
  golden: {
    id: 'golden',
    label: 'Golden Hour',
    elevation: 11,
    azimuth: 132,
    sunColor: 0xffd2a0,
    sunIntensity: 2.35,
    hemiSky: 0x89b4e8,
    hemiGround: 0x6b563e,
    hemiIntensity: 0.85,
    fogColor: 0xd9b896,
    fogDensity: 0.00145,
    exposure: 0.85,
    turbidity: 6.5,
    rayleigh: 1.8,
    mieCoefficient: 0.0055,
    mieDirectionalG: 0.84,
    lampEmissive: 0.5,
    bloomStrength: 0.06,
    bloomThreshold: 1.85,
  },
  noon: {
    id: 'noon',
    label: 'Midday Sun',
    elevation: 46,
    azimuth: 155,
    sunColor: 0xfff5e4,
    sunIntensity: 2.5,
    hemiSky: 0xaad4ff,
    hemiGround: 0x5c6b4d,
    hemiIntensity: 0.95,
    fogColor: 0xb5cfe6,
    fogDensity: 0.0011,
    exposure: 0.78,
    turbidity: 3.2,
    rayleigh: 0.9,
    mieCoefficient: 0.003,
    mieDirectionalG: 0.78,
    lampEmissive: 0.05,
    bloomStrength: 0.04,
    bloomThreshold: 2.1,
  },
  dusk: {
    id: 'dusk',
    label: 'Twilight',
    elevation: 2.2,
    azimuth: 118,
    sunColor: 0xff8c5a,
    sunIntensity: 1.65,
    hemiSky: 0x4b5c8c,
    hemiGround: 0x222634,
    hemiIntensity: 0.72,
    fogColor: 0x2d364f,
    fogDensity: 0.0016,
    exposure: 0.94,
    turbidity: 10,
    rayleigh: 3.2,
    mieCoefficient: 0.009,
    mieDirectionalG: 0.88,
    lampEmissive: 1.45,
    isWet: true,
    bloomStrength: 0.12,
    bloomThreshold: 1.4,
  },
};

export interface ControlInput {
  throttle: boolean;
  brake: boolean;
  left: boolean;
  right: boolean;
  handbrake: boolean;
  nitro?: boolean;
}

export interface HudTelemetry {
  speedKmh: number;
  rpm: number; // 0..9000
  gear: string; // 'R', 'N', '1'..'6'
  driftScore: number;
  activeDrift: number;
  isDrifting: boolean;
  topSpeedKmh: number;
  distanceKm: number;
  carX: number;
  carZ: number;
  carHeading: number;
  lastSpeedTrap: number | null;
}

export interface WheelDetectionInfo {
  modelName: string;
  detectedWheels: number;
  isCustom: boolean;
  error?: string;
}

export interface HudDomRefs {
  speedValue: HTMLSpanElement | null;
  gearValue: HTMLSpanElement | null;
  rpmArc: SVGPathElement | null;
  rpmNumber: HTMLSpanElement | null;
  driftBox: HTMLDivElement | null;
  driftValue: HTMLSpanElement | null;
  totalDriftValue: HTMLSpanElement | null;
  topSpeedValue: HTMLSpanElement | null;
  distanceValue: HTMLSpanElement | null;
  speedTrapBanner: HTMLDivElement | null;
  speedTrapValue: HTMLSpanElement | null;
  minimapCanvas: HTMLCanvasElement | null;
  nitroBar: HTMLDivElement | null;
  heatStars: HTMLDivElement | null;
  heatRing: HTMLDivElement | null;
  cashValue: HTMLSpanElement | null;
  pickupBanner: HTMLDivElement | null;
  pickupText: HTMLSpanElement | null;
}
