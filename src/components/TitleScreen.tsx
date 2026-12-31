interface TitleScreenProps {
  onStart: () => void;
}

export function TitleScreen({ onStart }: TitleScreenProps) {
  return (
    <div
      className="fixed inset-0 z-20 flex flex-col justify-between p-6 md:p-10 pointer-events-none"
      style={{
        background:
          'linear-gradient(90deg, rgba(10,13,20,0.68) 0%, rgba(10,13,20,0.22) 45%, rgba(10,13,20,0.0) 75%), linear-gradient(0deg, rgba(10,13,20,0.58) 0%, rgba(10,13,20,0) 30%)',
      }}
    >
      {/* Left negative-space brand emblem & primary Start action */}
      <div className="my-auto max-w-md pointer-events-auto">
        <svg
          viewBox="0 0 380 96"
          className="w-[300px] sm:w-[360px] h-auto mb-5"
          role="img"
          aria-label="Apex Horizon"
        >
          <path d="M8 78 L34 16 L60 78 L47 78 L34 45 L21 78 Z" fill="#f59e0b" />
          <path d="M24 70 L44 70 L48 78 L20 78 Z" fill="#ffffff" />
          <line x1="74" y1="22" x2="74" y2="74" stroke="rgba(255,255,255,0.28)" strokeWidth="2" />
          <text
            x="92"
            y="50"
            fill="#ffffff"
            fontFamily="Oxanium, sans-serif"
            fontWeight="800"
            fontSize="44"
            letterSpacing="4"
          >
            APEX
          </text>
          <text
            x="94"
            y="78"
            fill="#f59e0b"
            fontFamily="Oxanium, sans-serif"
            fontWeight="600"
            fontSize="22"
            letterSpacing="9"
          >
            HORIZON
          </text>
        </svg>

        <button
          type="button"
          data-start="true"
          onClick={(e) => {
            e.currentTarget.blur();
            onStart();
          }}
          className="inline-flex items-center gap-3 px-8 py-3.5 bg-[#f59e0b] hover:bg-[#fbbf24] active:scale-[0.98] text-[#0b0e14] font-display font-bold text-lg tracking-wider rounded-md shadow-[0_10px_28px_rgba(245,158,11,0.38)] transition-all cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
        >
          <span>Start Driving</span>
          <svg viewBox="0 0 24 24" className="w-5 h-5" fill="currentColor" aria-hidden="true">
            <path d="M8 5.5v13l10-6.5z" />
          </svg>
        </button>
      </div>

      {/* Flat borderless bottom control hint line */}
      <div className="flex items-center justify-between text-xs sm:text-sm text-white/85 hud-text-shadow">
        <p className="font-medium tracking-wide">
          WASD Drive · Shift Nitro · Space Drift · Drag 360° Look · Q Look Back · C Camera · Esc Pause
        </p>
      </div>
    </div>
  );
}
