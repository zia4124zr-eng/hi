import { useEffect, useRef, useState } from 'react';
import { ApexGameEngine } from './game/gameEngine';
import {
  CameraMode,
  CAR_PAINTS,
  CarPaintOption,
  ControlInput,
  GamePhase,
  HudDomRefs,
  TimeOfDay,
  WheelDetectionInfo,
} from './game/types';
import { TitleScreen } from './components/TitleScreen';
import { RacingHud } from './components/RacingHud';
import { PauseModal } from './components/PauseModal';

export default function App() {
  const canvasMountRef = useRef<HTMLDivElement | null>(null);
  const engineRef = useRef<ApexGameEngine | null>(null);
  const hudRefs = useRef<HudDomRefs>({
    speedValue: null,
    gearValue: null,
    rpmArc: null,
    rpmNumber: null,
    driftBox: null,
    driftValue: null,
    totalDriftValue: null,
    topSpeedValue: null,
    distanceValue: null,
    speedTrapBanner: null,
    speedTrapValue: null,
    minimapCanvas: null,
    nitroBar: null,
    heatStars: null,
    heatRing: null,
    cashValue: null,
    pickupBanner: null,
    pickupText: null,
  });

  const [phase, setPhase] = useState<GamePhase>('title');
  const [cameraMode, setCameraMode] = useState<CameraMode>('chase');
  const [timeOfDay, setTimeOfDay] = useState<TimeOfDay>('night');
  const [activePaint, setActivePaint] = useState<CarPaintOption>(CAR_PAINTS[0]);
  const [muted, setMuted] = useState(false);
  const [headlightsOn, setHeadlightsOn] = useState(true);
  const [garageOpen, setGarageOpen] = useState(false);
  const [webGlError, setWebGlError] = useState<string | null>(null);
  const [carInfo, setCarInfo] = useState<WheelDetectionInfo>({
    modelName: 'Apex GT Concept',
    detectedWheels: 4,
    isCustom: false,
  });

  useEffect(() => {
    const mount = canvasMountRef.current;
    if (!mount) return;

    const engine = new ApexGameEngine(mount, hudRefs, {
      onPhaseChange: (p) => setPhase(p),
      onCameraChange: (c) => setCameraMode(c),
      onCarInfoChange: (info) => setCarInfo(info),
      onAudioChange: (m) => setMuted(m),
      onHeadlightsChange: (on) => setHeadlightsOn(on),
      onWebGlError: (msg) => setWebGlError(msg),
    });
    engineRef.current = engine;

    const params = new URLSearchParams(window.location.search);
    if (params.get('autostart') === '1') {
      engine.startGame();
    } else {
      document.body.dataset.state = 'title';
    }

    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  const handleStart = () => engineRef.current?.startGame();
  const handleToggleGarage = () => setGarageOpen((v) => !v);
  const handleCycleCamera = () => engineRef.current?.cycleCamera();
  const handleSelectCamera = (mode: CameraMode) => engineRef.current?.setCameraMode(mode);
  const handleSelectPaint = (paint: CarPaintOption) => {
    setActivePaint(paint);
    engineRef.current?.setPaint(paint);
  };
  const handleSelectTime = (t: TimeOfDay) => {
    setTimeOfDay(t);
    engineRef.current?.applyTimeOfDay(t);
  };
  const handleToggleMute = () => engineRef.current?.toggleMute();
  const handleToggleHeadlights = () => engineRef.current?.toggleHeadlights();
  const handleResetCar = () => engineRef.current?.resetCarPosition();
  const handlePause = () => engineRef.current?.setPhase('paused');
  const handleResume = () => engineRef.current?.setPhase('playing');
  const handleRestart = () => {
    setGarageOpen(false);
    engineRef.current?.restartGame();
  };
  const handleTitle = () => {
    setGarageOpen(false);
    engineRef.current?.setPhase('title');
  };
  const handleUploadGlb = (file: File) => {
    setGarageOpen(true);
    void engineRef.current?.loadCustomCar(file);
  };
  const handleRotateCar = (deltaRad: number) => engineRef.current?.rotateCustomCar(deltaRad);
  const handleResetDefaultCar = () => engineRef.current?.resetDefaultCar();
  const handleTouchChange = (partial: Partial<ControlInput>) => {
    engineRef.current?.setTouchInput(partial);
  };

  return (
    <main className="relative w-screen h-screen overflow-hidden bg-[#0b0e14]">
      {/* Isolated WebGL canvas mount — React re-renders never unmount or interrupt the 60fps loop */}
      <div ref={canvasMountRef} className="fixed inset-0 z-0" />

      {webGlError && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#0b0e14] p-6 text-center">
          <div className="hud-panel max-w-md rounded-lg p-6">
            <h1 className="font-display text-2xl font-bold mb-2">WebGL Unavailable</h1>
            <p className="text-sm text-white/75">{webGlError}</p>
          </div>
        </div>
      )}

      {!webGlError && phase === 'title' && <TitleScreen onStart={handleStart} />}

      {!webGlError && (phase === 'playing' || phase === 'paused') && (
        <RacingHud
          hudRefs={hudRefs}
          cameraMode={cameraMode}
          timeOfDay={timeOfDay}
          activePaint={activePaint}
          muted={muted}
          headlightsOn={headlightsOn}
          garageOpen={garageOpen}
          carInfo={carInfo}
          onToggleGarage={handleToggleGarage}
          onCycleCamera={handleCycleCamera}
          onSelectCamera={handleSelectCamera}
          onSelectPaint={handleSelectPaint}
          onSelectTime={handleSelectTime}
          onToggleMute={handleToggleMute}
          onToggleHeadlights={handleToggleHeadlights}
          onResetCar={handleResetCar}
          onPause={handlePause}
          onUploadGlb={handleUploadGlb}
          onRotateCar={handleRotateCar}
          onResetDefaultCar={handleResetDefaultCar}
          onTouchChange={handleTouchChange}
        />
      )}

      {!webGlError && phase === 'paused' && (
        <PauseModal onResume={handleResume} onRestart={handleRestart} onTitle={handleTitle} />
      )}
    </main>
  );
}
