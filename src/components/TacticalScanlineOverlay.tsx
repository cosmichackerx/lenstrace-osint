interface TacticalScanlineOverlayProps {
  active: boolean;
  label?: string;
  compact?: boolean;
  testId?: string;
}

/**
 * Smooth GPU-accelerated tactical scanline sweep & corner reticle HUD overlay
 * displayed over forensic image inspection canvases during active analysis.
 */
export function TacticalScanlineOverlay({
  active,
  label = 'FORENSIC SCAN ACTIVE',
  compact = false,
  testId = 'canvas-tactical-scanline',
}: TacticalScanlineOverlayProps) {
  if (!active) return null;

  return (
    <div
      data-testid={testId}
      data-scan-active="true"
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 z-10 overflow-hidden"
    >
      {/* Subtle tactical measurement grid */}
      <div className="lenstrace-tactical-scan-grid absolute inset-0" />

      {/* Sweeping tactical laser scanline beam with trailing soft wash */}
      <div className="lenstrace-tactical-scanline-beam absolute inset-x-0 top-0 h-16">
        <div className="absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-transparent via-sky-400/18 to-sky-400/40" />
        <div className="absolute inset-x-0 bottom-0 h-[2px] bg-gradient-to-r from-transparent via-sky-300 to-transparent shadow-[0_0_12px_2px_rgba(56,189,248,0.85)]" />
      </div>

      {/* Tactical corner reticle brackets */}
      <span className="absolute top-2 left-2 w-3.5 h-3.5 border-t-2 border-l-2 border-sky-400/90" />
      <span className="absolute top-2 right-2 w-3.5 h-3.5 border-t-2 border-r-2 border-sky-400/90" />
      <span className="absolute bottom-2 left-2 w-3.5 h-3.5 border-b-2 border-l-2 border-sky-400/90" />
      <span className="absolute bottom-2 right-2 w-3.5 h-3.5 border-b-2 border-r-2 border-sky-400/90" />

      {/* Minimal status readout chip */}
      <div
        className={`absolute bottom-2 left-1/2 -translate-x-1/2 inline-flex items-center gap-1.5 rounded bg-slate-950/80 border border-sky-500/40 text-sky-200 font-mono uppercase tracking-wider shadow-sm ${
          compact ? 'px-2 py-0.5 text-[9px]' : 'px-2.5 py-1 text-[10px]'
        }`}
      >
        <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-ping" />
        <span>{label}</span>
      </div>
    </div>
  );
}
