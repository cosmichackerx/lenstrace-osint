import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  FileText,
  X,
} from 'lucide-react';

export interface ExportToastState {
  id: number;
  state: 'compiling' | 'success' | 'error';
  format: 'pdf' | 'zip';
  title: string;
  detail: string;
  fileName?: string;
}

interface ExportToastProps {
  toast: ExportToastState | null;
  onDismiss: () => void;
}

const AUTO_DISMISS_MS = 5200;

export function ExportToast({ toast, onDismiss }: ExportToastProps) {
  useEffect(() => {
    if (!toast || toast.state === 'compiling') return;
    const timer = window.setTimeout(() => {
      onDismiss();
    }, AUTO_DISMISS_MS);
    return () => window.clearTimeout(timer);
  }, [toast, onDismiss]);

  return (
    <div
      aria-live="polite"
      aria-atomic="true"
      className="fixed bottom-5 right-5 z-[60] pointer-events-none w-[370px] max-w-[calc(100vw-2rem)]"
    >
      <AnimatePresence mode="wait">
        {toast && (
          <motion.div
            key={`${toast.id}-${toast.state}`}
            data-testid={
              toast.state === 'compiling'
                ? 'export-compiling-toast'
                : toast.state === 'success'
                  ? 'export-success-toast'
                  : 'export-error-toast'
            }
            initial={{ opacity: 0, y: 22, scale: 0.95 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 14, scale: 0.96 }}
            transition={{ type: 'spring', stiffness: 420, damping: 28 }}
            className="pointer-events-auto relative overflow-hidden rounded-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 shadow-2xl"
          >
            <div className="p-3.5 flex items-start gap-3">
              {/* Animated Status Visual */}
              {toast.state === 'compiling' ? (
                <div className="relative w-9 h-9 shrink-0 flex items-center justify-center">
                  <motion.span
                    animate={{ rotate: 360 }}
                    transition={{ repeat: Infinity, duration: 0.95, ease: 'linear' }}
                    className="absolute inset-0 rounded-full border-2 border-sky-200 dark:border-sky-900 border-t-sky-600 dark:border-t-sky-400"
                    aria-hidden="true"
                  />
                  <motion.span
                    animate={{ rotate: -360 }}
                    transition={{ repeat: Infinity, duration: 1.8, ease: 'linear' }}
                    className="absolute inset-1.5 rounded-full border-2 border-transparent border-b-emerald-500/80"
                    aria-hidden="true"
                  />
                  {toast.format === 'pdf' ? (
                    <FileText className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                  ) : (
                    <Archive className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                  )}
                </div>
              ) : toast.state === 'success' ? (
                <motion.div
                  initial={{ scale: 0.4, rotate: -18 }}
                  animate={{ scale: 1, rotate: 0 }}
                  transition={{ type: 'spring', stiffness: 480, damping: 20 }}
                  className="w-9 h-9 shrink-0 rounded-full bg-emerald-50 dark:bg-emerald-950/70 border border-emerald-200 dark:border-emerald-800 flex items-center justify-center"
                >
                  <CheckCircle2
                    className="w-5 h-5 text-emerald-600 dark:text-emerald-400"
                    aria-hidden="true"
                  />
                </motion.div>
              ) : (
                <div className="w-9 h-9 shrink-0 rounded-full bg-rose-50 dark:bg-rose-950/70 border border-rose-200 dark:border-rose-800 flex items-center justify-center">
                  <AlertTriangle
                    className="w-4 h-4 text-rose-600 dark:text-rose-400"
                    aria-hidden="true"
                  />
                </div>
              )}

              <div className="flex-1 min-w-0">
                <div className="text-xs font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                  {toast.title}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400 mt-0.5 leading-relaxed">
                  {toast.detail}
                </div>
                {toast.fileName && (
                  <div className="text-[10px] font-mono text-sky-700 dark:text-sky-400 mt-1 truncate">
                    {toast.fileName}
                  </div>
                )}
              </div>

              {toast.state !== 'compiling' && (
                <button
                  type="button"
                  onClick={onDismiss}
                  aria-label="Dismiss notification"
                  className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer shrink-0"
                >
                  <X className="w-3.5 h-3.5" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Auto-dismiss countdown rail on success/error, or animated indeterminate bar while compiling */}
            {toast.state === 'compiling' ? (
              <div className="h-1 w-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <motion.div
                  initial={{ x: '-100%' }}
                  animate={{ x: '260%' }}
                  transition={{ repeat: Infinity, duration: 1.25, ease: 'easeInOut' }}
                  className="h-full w-2/5 bg-gradient-to-r from-sky-500 via-sky-400 to-emerald-400 rounded-full"
                />
              </div>
            ) : (
              <div className="h-1 w-full bg-slate-100 dark:bg-slate-800 overflow-hidden">
                <motion.div
                  initial={{ scaleX: 1 }}
                  animate={{ scaleX: 0 }}
                  transition={{ duration: AUTO_DISMISS_MS / 1000, ease: 'linear' }}
                  style={{ transformOrigin: 'left center' }}
                  className={`h-full w-full ${
                    toast.state === 'success'
                      ? 'bg-emerald-500 dark:bg-emerald-400'
                      : 'bg-rose-500 dark:bg-rose-400'
                  }`}
                />
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
