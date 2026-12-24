import type { CSSProperties } from 'react';

interface RadarSweepBadgeProps {
  /** Speeds up sweep cadence and intensifies glow while a live forensic scan is executing */
  active?: boolean;
  /** Compact variant for sticky top navigation tab or full variant for active workspace header */
  size?: 'sm' | 'md';
  /** Accessible status label describing the active forensic scanner */
  label?: string;
}

/**
 * Tactical pulsing radar sweep emblem for active forensic workspace headers.
 * Renders concentric range rings, crosshairs, a 360° rotating conic sweep rotor,
 * dual expanding sonar pulse rings, and glowing contact blips.
 */
export function RadarSweepBadge({
  active = false,
  size = 'md',
  label = 'Active forensic radar sweep',
}: RadarSweepBadgeProps) {
  const timingVars = {
    '--radar-duration': active ? '1.5s' : '3.0s',
    '--radar-pulse-duration': active ? '1.4s' : '2.4s',
  } as CSSProperties;

  const isSmall = size === 'sm';

  return (
    <span
      data-testid={isSmall ? 'topbar-radar-sweep' : 'workspace-radar-sweep'}
      data-radar-active={active ? 'scanning' : 'standby'}
      role="img"
      aria-label={label}
      style={timingVars}
      className={`relative inline-flex items-center justify-center rounded-full shrink-0 select-none ${
        isSmall ? 'w-5 h-5' : 'w-9 h-9'
      }`}
    >
      {/* External expanding pulsing sonar wave halo */}
      <span
        aria-hidden="true"
        className={`lenstrace-radar-ring-pulse pointer-events-none absolute -inset-1 rounded-full border ${
          active
            ? 'border-emerald-400/75 dark:border-emerald-400/70'
            : 'border-sky-500/60 dark:border-sky-400/60'
        }`}
      />
      {!isSmall && (
        <span
          aria-hidden="true"
          className={`lenstrace-radar-ring-pulse-delayed pointer-events-none absolute -inset-1 rounded-full border ${
            active
              ? 'border-sky-400/65 dark:border-sky-300/60'
              : 'border-cyan-400/50 dark:border-cyan-300/50'
          }`}
        />
      )}

      {/* Inner tactical dark radar scope */}
      <span
        className={`relative inline-flex items-center justify-center w-full h-full rounded-full bg-slate-950 border shadow-xs overflow-hidden ${
          active
            ? 'border-emerald-400/75 shadow-emerald-500/20'
            : 'border-sky-500/60 shadow-sky-500/15'
        }`}
      >
        {/* Static concentric range grid & crosshairs */}
        <svg
          viewBox="0 0 36 36"
          className="absolute inset-0 w-full h-full pointer-events-none"
          aria-hidden="true"
        >
          <circle cx="18" cy="18" r="13" fill="none" stroke="rgba(56,189,248,0.34)" strokeWidth="0.85" />
          <circle cx="18" cy="18" r="7.5" fill="none" stroke="rgba(56,189,248,0.34)" strokeWidth="0.85" />
          <line x1="18" y1="2" x2="18" y2="34" stroke="rgba(56,189,248,0.26)" strokeWidth="0.75" />
          <line x1="2" y1="18" x2="34" y2="18" stroke="rgba(56,189,248,0.26)" strokeWidth="0.75" />
        </svg>

        {/* Rotating 360° conic sweep beam */}
        <span
          aria-hidden="true"
          className="lenstrace-radar-rotor pointer-events-none absolute inset-0 rounded-full"
        />

        {/* Contact blips */}
        {!isSmall && (
          <>
            <span
              aria-hidden="true"
              className="lenstrace-radar-blip pointer-events-none absolute top-[8px] right-[9px] w-1.5 h-1.5 rounded-full bg-emerald-400 shadow-[0_0_5px_#34d399]"
            />
            <span
              aria-hidden="true"
              style={{ animationDelay: '1.1s' }}
              className="lenstrace-radar-blip pointer-events-none absolute bottom-[9px] left-[10px] w-1 h-1 rounded-full bg-sky-300 shadow-[0_0_4px_#7dd3fc]"
            />
          </>
        )}

        {/* Center radar emitter dot */}
        <span
          aria-hidden="true"
          className={`relative z-10 rounded-full ${
            isSmall ? 'w-1 h-1' : 'w-1.5 h-1.5'
          } ${
            active
              ? 'bg-emerald-300 shadow-[0_0_6px_#34d399]'
              : 'bg-sky-300 shadow-[0_0_6px_#38bdf8]'
          }`}
        />
      </span>
    </span>
  );
}

interface WorkspaceHeaderRadarBarProps {
  active?: boolean;
}

/**
 * Full-width pulsing radar sweep scanline + luminous atmospheric wash across
 * the active forensic workspace header band.
 */
export function WorkspaceHeaderRadarBar({ active = false }: WorkspaceHeaderRadarBarProps) {
  const barVars = {
    '--header-sweep-duration': active ? '2.0s' : '3.8s',
  } as CSSProperties;

  return (
    <>
      {/* Top crisp radar scanline beam */}
      <div
        data-testid="workspace-header-radar-bar"
        aria-hidden="true"
        style={barVars}
        className="pointer-events-none absolute inset-x-0 top-0 h-[3px] overflow-hidden rounded-t-lg bg-sky-500/12 dark:bg-sky-400/12"
      >
        <div
          className={`lenstrace-header-radar-beam h-full w-1/3 ${
            active
              ? 'bg-gradient-to-r from-transparent via-emerald-400 to-sky-400'
              : 'bg-gradient-to-r from-transparent via-sky-500 to-cyan-300'
          }`}
        />
      </div>

      {/* Subtle luminous sweeping radar wash across the header band */}
      <div
        aria-hidden="true"
        style={barVars}
        className="pointer-events-none absolute inset-x-0 top-0 h-24 overflow-hidden rounded-t-lg"
      >
        <div
          className={`lenstrace-header-radar-wash h-full w-1/3 ${
            active
              ? 'bg-gradient-to-r from-transparent via-emerald-400/12 to-transparent dark:via-emerald-400/10'
              : 'bg-gradient-to-r from-transparent via-sky-500/10 to-transparent dark:via-sky-400/10'
          }`}
        />
      </div>
    </>
  );
}
