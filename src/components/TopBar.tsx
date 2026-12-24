import type { DiagnosticsSocketState } from '../hooks/useDiagnosticsSocket';
import { LiveStatusTickerBar } from './LiveStatusTickerBar';
import { RadarSweepBadge } from './RadarSweepBadge';

export type TopWorkspaceTab =
  | 'autopilot'
  | 'ai-detector'
  | 'geo-solar'
  | 'dork-archive'
  | 'face-object'
  | 'pivot-graph';

interface TopBarProps {
  activeTopTab: TopWorkspaceTab;
  onSelectTopTab: (tab: TopWorkspaceTab) => void;
  onFocusPipelineTop: () => void;
  onOpenExport: () => void;
  diagnostics: DiagnosticsSocketState;
  onOpenDiagnostics: () => void;
}

const TOP_TABS: Array<{
  id: TopWorkspaceTab;
  label: string;
  testId: string;
  radarLabel: string;
}> = [
  {
    id: 'autopilot',
    label: 'AutoPilot Reverse Image',
    testId: 'top-tab-autopilot',
    radarLabel: 'AutoPilot forensic workspace radar active',
  },
  {
    id: 'ai-detector',
    label: 'AI Image Detector',
    testId: 'top-tab-ai-detector',
    radarLabel: 'AI Image Detector forensic workspace radar active',
  },
  {
    id: 'geo-solar',
    label: 'Visual Geolocation',
    testId: 'top-tab-geo-solar',
    radarLabel: 'Visual Geolocation and SunCalc workspace radar active',
  },
  {
    id: 'dork-archive',
    label: 'Social & First Seen',
    testId: 'top-tab-dork-archive',
    radarLabel: 'Social Graph and First Seen workspace radar active',
  },
  {
    id: 'face-object',
    label: 'Face & Object Intel',
    testId: 'top-tab-face-object',
    radarLabel: 'Face and Object Intelligence workspace radar active',
  },
  {
    id: 'pivot-graph',
    label: 'Pivot & Hash Matrix',
    testId: 'top-tab-pivot-graph',
    radarLabel: 'Entity Pivot Graph and Hash Matrix workspace radar active',
  },
];

export function TopBar({
  activeTopTab,
  onSelectTopTab,
  onFocusPipelineTop,
  onOpenExport,
  diagnostics,
  onOpenDiagnostics,
}: TopBarProps) {
  const isTelemetryActive = diagnostics.activeThreads > 0;

  return (
    <header className="surface-card sticky top-0 z-30 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800">
      <LiveStatusTickerBar
        diagnostics={diagnostics}
        onOpenDiagnostics={onOpenDiagnostics}
      />
      <div className="max-w-[1440px] mx-auto px-4 sm:px-6 h-14 flex items-center justify-between gap-3 lg:gap-4">
        {/* Zone 1: Single-element brand wordmark */}
        <a
          href="#top"
          onClick={(e) => {
            e.preventDefault();
            onFocusPipelineTop();
          }}
          className="text-lg font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700 rounded"
        >
          LensTrace
        </a>

        {/* Zone 2: 6 Clean Top-Level Workspace Navigation Tabs */}
        <nav
          aria-label="Investigation workspace"
          className="flex items-center justify-start lg:justify-center gap-3.5 xl:gap-5 min-w-0 overflow-x-auto"
        >
          {TOP_TABS.map((tab) => {
            const isActive = activeTopTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                data-testid={tab.testId}
                onClick={() => onSelectTopTab(tab.id)}
                aria-current={isActive ? 'page' : undefined}
                className={`relative inline-flex items-center gap-1.5 py-4 text-xs xl:text-[13px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700 ${
                  isActive
                    ? 'text-sky-800 dark:text-sky-400'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                {isActive && (
                  <RadarSweepBadge
                    size="sm"
                    active={isTelemetryActive}
                    label={tab.radarLabel}
                  />
                )}
                {tab.label}
                {isActive && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-0 bottom-0 h-0.5 bg-sky-700 dark:bg-sky-400"
                  />
                )}
              </button>
            );
          })}
        </nav>

        {/* Zone 3: Single primary action */}
        <div className="shrink-0">
          <button
            type="button"
            onClick={onOpenExport}
            className="px-3.5 py-2 text-xs sm:text-sm font-medium text-white bg-sky-700 hover:bg-sky-800 active:bg-sky-900 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-700"
          >
            Export Dossier
          </button>
        </div>
      </div>
    </header>
  );
}
