interface PauseModalProps {
  onResume: () => void;
  onRestart: () => void;
  onTitle: () => void;
}

export function PauseModal({ onResume, onRestart, onTitle }: PauseModalProps) {
  return (
    <div className="fixed inset-0 z-30 flex items-center justify-center bg-black/55 p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pause-title"
        className="hud-panel w-full max-w-sm rounded-lg p-6 text-center"
      >
        <h2 id="pause-title" className="font-display text-3xl font-extrabold tracking-wide text-white mb-1">
          Paused
        </h2>
        <p className="text-xs text-white/65 mb-6">
          Press Esc or P to resume driving
        </p>

        <div className="flex flex-col gap-2.5">
          <button
            type="button"
            onClick={onResume}
            className="w-full py-2.5 rounded-md bg-[#f59e0b] hover:bg-[#fbbf24] text-[#0b0e14] font-display font-bold text-sm tracking-wider cursor-pointer transition-colors"
          >
            Resume
          </button>
          <button
            type="button"
            onClick={onRestart}
            className="w-full py-2.5 rounded-md bg-white/10 hover:bg-white/20 text-white font-semibold text-sm cursor-pointer transition-colors"
          >
            Restart Session
          </button>
          <button
            type="button"
            onClick={onTitle}
            className="w-full py-2.5 rounded-md border border-white/15 hover:bg-white/10 text-white/80 font-medium text-sm cursor-pointer transition-colors"
          >
            Return to Title
          </button>
        </div>
      </div>
    </div>
  );
}
