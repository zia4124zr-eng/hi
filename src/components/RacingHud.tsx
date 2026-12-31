import React, { useRef } from 'react';
import {
  Camera,
  Download,
  Lightbulb,
  Pause,
  RotateCcw,
  SlidersHorizontal,
  Upload,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  CameraMode,
  CAR_PAINTS,
  CarPaintOption,
  ControlInput,
  HudDomRefs,
  TIME_PRESETS,
  TimeOfDay,
  WheelDetectionInfo,
} from '../game/types';
import { downloadStandaloneHtml } from '../game/standaloneExport';

interface RacingHudProps {
  hudRefs: React.MutableRefObject<HudDomRefs>;
  cameraMode: CameraMode;
  timeOfDay: TimeOfDay;
  activePaint: CarPaintOption;
  muted: boolean;
  headlightsOn: boolean;
  garageOpen: boolean;
  carInfo: WheelDetectionInfo;
  onToggleGarage: () => void;
  onCycleCamera: () => void;
  onSelectCamera: (mode: CameraMode) => void;
  onSelectPaint: (paint: CarPaintOption) => void;
  onSelectTime: (t: TimeOfDay) => void;
  onToggleMute: () => void;
  onToggleHeadlights: () => void;
  onResetCar: () => void;
  onPause: () => void;
  onUploadGlb: (file: File) => void;
  onRotateCar: (deltaRad: number) => void;
  onResetDefaultCar: () => void;
  onTouchChange: (partial: Partial<ControlInput>) => void;
}

const CAMERA_LABELS: Record<CameraMode, string> = {
  chase: 'Chase',
  hood: 'Cockpit',
  orbit: 'Orbit',
};

export function RacingHud({
  hudRefs,
  cameraMode,
  timeOfDay,
  activePaint,
  muted,
  headlightsOn,
  garageOpen,
  carInfo,
  onToggleGarage,
  onCycleCamera,
  onSelectCamera,
  onSelectPaint,
  onSelectTime,
  onToggleMute,
  onToggleHeadlights,
  onResetCar,
  onPause,
  onUploadGlb,
  onRotateCar,
  onResetDefaultCar,
  onTouchChange,
}: RacingHudProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      onUploadGlb(file);
    }
    e.target.value = '';
  };

  return (
    <div className="fixed inset-0 z-10 pointer-events-none flex flex-col justify-between p-4 sm:p-5">
      {/* Subtle full-screen GTA police strobe vignette at 2+ wanted stars */}
      <div
        ref={(el) => {
          hudRefs.current.heatRing = el;
        }}
        className="fixed inset-0 pointer-events-none"
        style={{ opacity: 0, transition: 'opacity 140ms ease' }}
        aria-hidden="true"
      />

      {/* Hidden GLB input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".glb,.gltf"
        className="hidden"
        onChange={handleFile}
        aria-label="Upload GLB car model"
      />

      {/* Top Row: minimal telemetry (left) + compact utility icon bar (right) */}
      <div className="flex items-start justify-between gap-4">
        {/* Top-left session telemetry + GTA 5-star Wanted Heat */}
        <div className="flex flex-col gap-2">
          <div className="hud-panel rounded-md px-3.5 py-2 flex items-baseline gap-5">
            <div>
              <span className="block text-[10px] font-semibold tracking-widest text-white/65">
                Drift
              </span>
              <span
                ref={(el) => {
                  hudRefs.current.totalDriftValue = el;
                }}
                className="font-mono-hud text-xl font-bold text-[#f59e0b]"
              >
                0
              </span>
            </div>
            <div>
              <span className="block text-[10px] font-semibold tracking-widest text-white/65">
                Top KM/H
              </span>
              <span
                ref={(el) => {
                  hudRefs.current.topSpeedValue = el;
                }}
                className="font-mono-hud text-xl font-bold text-white"
              >
                0
              </span>
            </div>
            <div className="hidden sm:block">
              <span className="block text-[10px] font-semibold tracking-widest text-white/65">
                Dist KM
              </span>
              <span
                ref={(el) => {
                  hudRefs.current.distanceValue = el;
                }}
                className="font-mono-hud text-xl font-bold text-white"
              >
                0.00
              </span>
            </div>
            <div>
              <span className="block text-[10px] font-semibold tracking-widest text-[#22c55e]">
                Cash
              </span>
              <span
                ref={(el) => {
                  hudRefs.current.cashValue = el;
                }}
                className="font-mono-hud text-xl font-bold text-[#4ade80]"
              >
                $0
              </span>
            </div>
          </div>

          {/* 5-star Wanted Heat row */}
          <div
            ref={(el) => {
              hudRefs.current.heatStars = el;
            }}
            className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-[#070b14]/55 w-fit"
            aria-label="Wanted heat level"
          >
            {[0, 1, 2, 3, 4].map((starIdx) => (
              <span
                key={starIdx}
                className="text-base sm:text-lg leading-none select-none transition-colors duration-100"
                style={{ color: '#ffffff', opacity: 0.34 }}
                aria-hidden="true"
              >
                ★
              </span>
            ))}
          </div>
        </div>

        {/* Top-right compact utility action bar */}
        <div className="flex items-center gap-2 pointer-events-auto">
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              fileInputRef.current?.click();
            }}
            className="hud-button h-9 px-3 rounded-md flex items-center gap-2 text-xs font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
            aria-label="Upload custom GLB car"
            title="Upload custom .glb car model"
          >
            <Upload className="w-3.5 h-3.5 text-[#f59e0b]" />
            <span className="hidden sm:inline">Upload .GLB</span>
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleGarage();
            }}
            className={`hud-button h-9 px-3 rounded-md flex items-center gap-2 text-xs font-semibold cursor-pointer whitespace-nowrap shrink-0 ${
              garageOpen ? 'border-[#f59e0b] text-[#f59e0b]' : 'text-white'
            }`}
            aria-label="Garage settings"
            aria-expanded={garageOpen}
          >
            <SlidersHorizontal className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Garage</span>
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onCycleCamera();
            }}
            className="hud-button h-9 px-2.5 rounded-md flex items-center gap-1.5 text-xs font-semibold text-white cursor-pointer whitespace-nowrap shrink-0"
            aria-label={`Switch camera mode (current ${CAMERA_LABELS[cameraMode]})`}
            title="Camera [C]"
          >
            <Camera className="w-3.5 h-3.5" />
            <span className="hidden md:inline">{CAMERA_LABELS[cameraMode]}</span>
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleHeadlights();
            }}
            className={`hud-button w-9 h-9 rounded-md flex items-center justify-center cursor-pointer ${
              headlightsOn ? 'text-[#fde68a]' : 'text-white/60'
            }`}
            aria-label={headlightsOn ? 'Turn headlights off' : 'Turn headlights on'}
            title="Headlights [H]"
          >
            <Lightbulb className="w-4 h-4" />
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onToggleMute();
            }}
            className="hud-button w-9 h-9 rounded-md flex items-center justify-center text-white cursor-pointer"
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            title="Audio [M]"
          >
            {muted ? <VolumeX className="w-4 h-4 text-white/60" /> : <Volume2 className="w-4 h-4" />}
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onResetCar();
            }}
            className="hud-button w-9 h-9 rounded-md flex items-center justify-center text-white cursor-pointer"
            aria-label="Reset car to highway"
            title="Reset [R]"
          >
            <RotateCcw className="w-4 h-4" />
          </button>

          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.currentTarget.blur();
              onPause();
            }}
            className="hud-button w-9 h-9 rounded-md flex items-center justify-center text-white cursor-pointer"
            aria-label="Pause game"
            title="Pause [Esc]"
          >
            <Pause className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Center transient notifications (Speed Trap / Active Drift Combo) */}
      <div className="flex flex-col items-center gap-2 pointer-events-none">
        <div
          ref={(el) => {
            hudRefs.current.speedTrapBanner = el;
          }}
          style={{ opacity: 0, transition: 'opacity 220ms ease' }}
          className="hud-panel px-5 py-2 rounded-md text-center"
        >
          <span className="block text-[10px] font-semibold tracking-widest text-[#22d3ee]">
            Speed Gate
          </span>
          <span className="font-mono-hud text-2xl font-bold text-white">
            <span
              ref={(el) => {
                hudRefs.current.speedTrapValue = el;
              }}
            >
              0
            </span>{' '}
            <span className="text-xs font-normal text-white/70">KM/H</span>
          </span>
        </div>

        <div
          ref={(el) => {
            hudRefs.current.driftBox = el;
          }}
          style={{ opacity: 0, transition: 'opacity 180ms ease' }}
          className="text-center hud-text-shadow"
        >
          <span className="block text-[11px] font-semibold tracking-widest text-[#f59e0b]">
            Drift
          </span>
          <span
            ref={(el) => {
              hudRefs.current.driftValue = el;
            }}
            className="font-display text-3xl font-extrabold text-white"
          >
            +0
          </span>
        </div>

        <div
          ref={(el) => {
            hudRefs.current.pickupBanner = el;
          }}
          style={{ opacity: 0, transition: 'opacity 180ms ease' }}
          className="hud-panel px-4 py-1.5 rounded-md text-center"
        >
          <span
            ref={(el) => {
              hudRefs.current.pickupText = el;
            }}
            className="font-display text-lg font-extrabold tracking-wide text-[#4ade80]"
          >
            +$250
          </span>
        </div>
      </div>

      {/* Collapsible Garage / Customize panel (compact bottom-center dock when open) */}
      {garageOpen && (
        <div className="pointer-events-auto mx-auto mb-2 w-full max-w-[760px] hud-panel rounded-lg p-4 text-white">
          <div className="flex items-center justify-between mb-3">
            <div className="flex items-center gap-2.5 text-sm font-semibold">
              <span>{carInfo.modelName}</span>
              <span className="text-white/45 text-xs font-normal">
                {carInfo.isCustom
                  ? `${carInfo.detectedWheels} wheels detected`
                  : 'Default sculpted supercar'}
              </span>
            </div>
            <button
              type="button"
              onClick={onToggleGarage}
              className="w-7 h-7 rounded flex items-center justify-center hover:bg-white/10 cursor-pointer"
              aria-label="Close garage panel"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {carInfo.error && (
            <p className="mb-3 text-xs text-red-400">
              Could not load model: {carInfo.error}
            </p>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            {/* Paint Finishes */}
            <div>
              <div className="text-[11px] font-medium text-white/65 mb-2">Paint Finish</div>
              <div className="flex items-center gap-2">
                {CAR_PAINTS.map((paint) => (
                  <button
                    key={paint.id}
                    type="button"
                    onClick={() => onSelectPaint(paint)}
                    title={paint.name}
                    aria-label={`Paint ${paint.name}`}
                    className={`w-7 h-7 rounded-full border-2 cursor-pointer transition-transform hover:scale-110 ${
                      activePaint.id === paint.id ? 'border-white scale-110' : 'border-white/25'
                    }`}
                    style={{ backgroundColor: paint.css }}
                  />
                ))}
              </div>
            </div>

            {/* Time of Day */}
            <div>
              <div className="text-[11px] font-medium text-white/65 mb-2">Lighting</div>
              <div className="flex flex-wrap items-center gap-1.5">
                {(Object.keys(TIME_PRESETS) as TimeOfDay[]).map((id) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => onSelectTime(id)}
                    className={`px-2 py-1 text-xs font-medium rounded cursor-pointer border transition-colors whitespace-nowrap ${
                      timeOfDay === id
                        ? 'bg-[#f59e0b] text-[#0b0e14] border-[#f59e0b]'
                        : 'bg-white/5 text-white/85 border-white/15 hover:bg-white/15'
                    }`}
                  >
                    {TIME_PRESETS[id].label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Camera preset row & Model actions */}
          <div className="mt-4 pt-3 border-t border-white/10 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              {(['chase', 'hood', 'orbit'] as CameraMode[]).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => onSelectCamera(m)}
                  className={`px-2.5 py-1 text-xs font-medium rounded cursor-pointer border transition-colors ${
                    cameraMode === m
                      ? 'bg-white text-[#0b0e14] border-white'
                      : 'bg-white/5 text-white/80 border-white/15 hover:bg-white/15'
                  }`}
                >
                  {CAMERA_LABELS[m]}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {carInfo.isCustom && (
                <>
                  <button
                    type="button"
                    onClick={() => onRotateCar(Math.PI)}
                    className="px-2.5 py-1 text-xs font-medium rounded border border-[#f59e0b]/60 text-[#fbbf24] hover:bg-[#f59e0b]/15 cursor-pointer"
                    title="Flip custom GLB car 180 degrees forward/backward"
                  >
                    Flip 180°
                  </button>
                  <button
                    type="button"
                    onClick={() => onRotateCar(Math.PI / 2)}
                    className="px-2.5 py-1 text-xs font-medium rounded border border-white/20 hover:bg-white/10 cursor-pointer"
                    title="Rotate custom GLB car 90 degrees"
                  >
                    Rotate 90°
                  </button>
                  <button
                    type="button"
                    onClick={onResetDefaultCar}
                    className="px-2.5 py-1 text-xs font-medium rounded border border-white/20 hover:bg-white/10 cursor-pointer"
                  >
                    Use Default Car
                  </button>
                </>
              )}
              <button
                type="button"
                onClick={() => downloadStandaloneHtml()}
                className="px-2.5 py-1 text-xs font-medium rounded border border-[#22d3ee]/45 text-[#67e8f9] hover:bg-[#22d3ee]/15 flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Save cargame.html</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bottom Row: Mobile touch pads + Minimap (left) and Tachometer Speedometer (right) */}
      <div className="flex flex-col gap-3">
        {/* Mobile/touch driving controls (shown on touch/narrow viewports) */}
        <div className="flex md:hidden items-center justify-between pointer-events-auto px-1">
          <div className="flex items-center gap-2.5">
            <button
              type="button"
              onPointerDown={() => onTouchChange({ left: true })}
              onPointerUp={() => onTouchChange({ left: false })}
              onPointerLeave={() => onTouchChange({ left: false })}
              onPointerCancel={() => onTouchChange({ left: false })}
              className="hud-button w-14 h-14 rounded-xl flex items-center justify-center text-white text-xl font-bold"
              aria-label="Steer left"
            >
              ◀
            </button>
            <button
              type="button"
              onPointerDown={() => onTouchChange({ right: true })}
              onPointerUp={() => onTouchChange({ right: false })}
              onPointerLeave={() => onTouchChange({ right: false })}
              onPointerCancel={() => onTouchChange({ right: false })}
              className="hud-button w-14 h-14 rounded-xl flex items-center justify-center text-white text-xl font-bold"
              aria-label="Steer right"
            >
              ▶
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onPointerDown={() => onTouchChange({ nitro: true })}
              onPointerUp={() => onTouchChange({ nitro: false })}
              onPointerLeave={() => onTouchChange({ nitro: false })}
              onPointerCancel={() => onTouchChange({ nitro: false })}
              className="hud-button w-12 h-14 rounded-xl flex items-center justify-center text-[#38bdf8] border-[#38bdf8]/50 text-xs font-extrabold"
              aria-label="Nitro boost"
            >
              NOS
            </button>
            <button
              type="button"
              onPointerDown={() => onTouchChange({ handbrake: true })}
              onPointerUp={() => onTouchChange({ handbrake: false })}
              onPointerLeave={() => onTouchChange({ handbrake: false })}
              onPointerCancel={() => onTouchChange({ handbrake: false })}
              className="hud-button w-12 h-14 rounded-xl flex items-center justify-center text-[#f59e0b] text-xs font-bold"
              aria-label="Handbrake drift"
            >
              DRIFT
            </button>
            <button
              type="button"
              onPointerDown={() => onTouchChange({ brake: true })}
              onPointerUp={() => onTouchChange({ brake: false })}
              onPointerLeave={() => onTouchChange({ brake: false })}
              onPointerCancel={() => onTouchChange({ brake: false })}
              className="hud-button w-14 h-14 rounded-xl flex items-center justify-center text-red-400 text-xs font-bold"
              aria-label="Brake or reverse"
            >
              BRK
            </button>
            <button
              type="button"
              onPointerDown={() => onTouchChange({ throttle: true })}
              onPointerUp={() => onTouchChange({ throttle: false })}
              onPointerLeave={() => onTouchChange({ throttle: false })}
              onPointerCancel={() => onTouchChange({ throttle: false })}
              className="hud-button w-16 h-14 rounded-xl flex items-center justify-center bg-[#f59e0b]/90 text-[#0b0e14] border-[#f59e0b] text-xs font-extrabold"
              aria-label="Accelerate"
            >
              GAS
            </button>
          </div>
        </div>

        {/* Lower corner clusters */}
        <div className="flex items-end justify-between">
          {/* Bottom-left circular highway minimap */}
          <div className="relative">
            <canvas
              ref={(el) => {
                hudRefs.current.minimapCanvas = el;
              }}
              width={132}
              height={132}
              className="w-[104px] h-[104px] sm:w-[132px] sm:h-[132px] block"
              aria-label="Highway minimap"
            />
          </div>

          {/* Bottom-right Forza-inspired SVG curved tachometer & digital speedometer */}
          <div className="relative w-[178px] h-[132px] sm:w-[216px] sm:h-[148px]">
            <svg viewBox="0 0 220 150" className="w-full h-full overflow-visible" aria-hidden="true">
              {/* Background tachometer track arc */}
              <path
                d="M 28 124 A 86 86 0 1 1 192 124"
                fill="rgba(11, 15, 22, 0.72)"
                stroke="rgba(255,255,255,0.16)"
                strokeWidth="12"
                strokeLinecap="round"
              />
              {/* Redline warning zone */}
              <path
                d="M 164 46 A 86 86 0 0 1 192 124"
                fill="none"
                stroke="rgba(239,68,68,0.45)"
                strokeWidth="12"
                strokeLinecap="round"
              />
              {/* Live RPM arc fill */}
              <path
                ref={(el) => {
                  hudRefs.current.rpmArc = el;
                }}
                d="M 28 124 A 86 86 0 1 1 192 124"
                fill="none"
                stroke="#22d3ee"
                strokeWidth="10"
                strokeLinecap="round"
                strokeDasharray="252"
                strokeDashoffset="225"
              />
            </svg>

            <div className="absolute inset-0 flex flex-col items-center justify-center pt-5">
              <div className="flex items-baseline gap-1.5">
                <span
                  ref={(el) => {
                    hudRefs.current.speedValue = el;
                  }}
                  className="font-display font-extrabold text-4xl sm:text-5xl leading-none text-white tabular-nums hud-text-shadow"
                >
                  0
                </span>
                <span
                  ref={(el) => {
                    hudRefs.current.gearValue = el;
                  }}
                  className="font-display font-bold text-xl sm:text-2xl text-[#f59e0b] hud-text-shadow"
                >
                  N
                </span>
              </div>
              <div className="flex items-center gap-2 mt-1 text-[10px] sm:text-[11px] font-mono-hud tracking-widest text-white/75 hud-text-shadow">
                <span>KM/H</span>
                <span aria-hidden="true">·</span>
                <span>
                  <span
                    ref={(el) => {
                      hudRefs.current.rpmNumber = el;
                    }}
                  >
                    1.0
                  </span>{' '}
                  RPM
                </span>
              </div>
            </div>

            {/* GTA-style Nitro / NOS fuel bar tucked beneath the tachometer */}
            <div className="absolute -bottom-1 left-5 right-5 flex items-center gap-2">
              <span className="text-[9px] font-mono-hud font-bold tracking-widest text-[#38bdf8] hud-text-shadow">
                NOS
              </span>
              <div className="flex-1 h-1.5 rounded-full bg-white/15 overflow-hidden">
                <div
                  ref={(el) => {
                    hudRefs.current.nitroBar = el;
                  }}
                  className="h-full rounded-full transition-[width] duration-75"
                  style={{
                    width: '100%',
                    background: 'linear-gradient(90deg, #0ea5e9, #22d3ee)',
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
