import { useEffect, useMemo, useState } from 'react';
import { Binary, X } from 'lucide-react';
import type { BinarySegment } from '../types/osint';
import { HexDumpViewer } from './HexDumpViewer';

interface HexInspectorModalProps {
  isOpen: boolean;
  onClose: () => void;
  bytes?: Uint8Array;
  segments: BinarySegment[];
  fileName: string;
  initialOffset?: number | null;
}

interface App1AnatomySummary {
  markerOffset: number;
  segmentLength: number;
  signatureHex: string;
  byteOrder: string;
  tiffHeaderOffset: number;
  ifd0Offset: number | null;
}

function inspectApp1ExifAnatomy(
  bytes: Uint8Array | undefined,
  segments: BinarySegment[],
): App1AnatomySummary | null {
  if (!bytes || bytes.length < 16) return null;

  // Locate APP1 EXIF segment either from parsed segments or directly via FF E1 + "Exif\0\0"
  let app1Off = -1;
  const parsedApp1 = segments.find(
    (s) =>
      s.category === 'exif' &&
      (s.marker.toUpperCase().includes('E1') || s.name.toUpperCase().includes('APP1')),
  );
  if (parsedApp1 && parsedApp1.offset >= 0 && parsedApp1.offset + 12 < bytes.length) {
    app1Off = parsedApp1.offset;
  } else {
    for (let i = 0; i < Math.min(bytes.length - 12, 65536); i++) {
      if (
        bytes[i] === 0xff &&
        bytes[i + 1] === 0xe1 &&
        bytes[i + 4] === 0x45 &&
        bytes[i + 5] === 0x78 &&
        bytes[i + 6] === 0x69 &&
        bytes[i + 7] === 0x66
      ) {
        app1Off = i;
        break;
      }
    }
  }

  if (app1Off < 0 || app1Off + 14 >= bytes.length) return null;

  const segLen = (bytes[app1Off + 2] << 8) | bytes[app1Off + 3];
  const sigBytes = Array.from(bytes.subarray(app1Off + 4, app1Off + 10))
    .map((b) => b.toString(16).toUpperCase().padStart(2, '0'))
    .join(' ');
  const tiffHeaderOffset = app1Off + 10;
  const b0 = bytes[tiffHeaderOffset];
  const b1 = bytes[tiffHeaderOffset + 1];
  const isBigEndian = b0 === 0x4d && b1 === 0x4d;
  const isLittleEndian = b0 === 0x49 && b1 === 0x49;
  const byteOrder = isBigEndian
    ? 'MM (0x4D4D · Big-Endian Motorola)'
    : isLittleEndian
      ? 'II (0x4949 · Little-Endian Intel)'
      : `0x${b0.toString(16).toUpperCase().padStart(2, '0')}${b1.toString(16).toUpperCase().padStart(2, '0')} (Non-standard)`;

  let ifd0Offset: number | null = null;
  if ((isBigEndian || isLittleEndian) && tiffHeaderOffset + 8 <= bytes.length) {
    const view = new DataView(bytes.buffer, bytes.byteOffset + tiffHeaderOffset + 4, 4);
    const rel = view.getUint32(0, isLittleEndian);
    if (tiffHeaderOffset + rel < bytes.length) {
      ifd0Offset = tiffHeaderOffset + rel;
    }
  }

  return {
    markerOffset: app1Off,
    segmentLength: segLen,
    signatureHex: sigBytes,
    byteOrder,
    tiffHeaderOffset,
    ifd0Offset,
  };
}

function fmtHex(n: number): string {
  return `0x${n.toString(16).toUpperCase().padStart(4, '0')}`;
}

export function HexInspectorModal({
  isOpen,
  onClose,
  bytes,
  segments,
  fileName,
  initialOffset,
}: HexInspectorModalProps) {
  const [jumpRequest, setJumpRequest] = useState<{ offset: number; seq: number } | null>(null);

  const app1 = useMemo(
    () => inspectApp1ExifAnatomy(bytes, segments),
    [bytes, segments],
  );

  // Sync initial jump when modal opens
  useEffect(() => {
    if (!isOpen) return;
    const targetOffset =
      typeof initialOffset === 'number' && initialOffset >= 0
        ? initialOffset
        : app1
          ? app1.markerOffset
          : 0;
    setJumpRequest({ offset: targetOffset, seq: Date.now() });
  }, [isOpen, initialOffset, app1]);

  // Close on Escape key & lock body scroll while open
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const quickJumps: Array<{ label: string; offset: number; meta: string }> = [];
  if (app1) {
    quickJumps.push({
      label: 'APP1 Marker (FF E1)',
      offset: app1.markerOffset,
      meta: fmtHex(app1.markerOffset),
    });
    quickJumps.push({
      label: 'TIFF Header',
      offset: app1.tiffHeaderOffset,
      meta: fmtHex(app1.tiffHeaderOffset),
    });
    if (app1.ifd0Offset !== null) {
      quickJumps.push({
        label: 'IFD0 Directory',
        offset: app1.ifd0Offset,
        meta: fmtHex(app1.ifd0Offset),
      });
    }
  }

  for (const seg of segments) {
    if (
      seg.category === 'xmp' ||
      seg.category === 'iptc' ||
      seg.category === 'thumbnail' ||
      seg.category === 'warning'
    ) {
      if (!quickJumps.some((q) => q.offset === seg.offset)) {
        quickJumps.push({
          label: seg.name,
          offset: seg.offset,
          meta: fmtHex(seg.offset),
        });
      }
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-[2px] p-3 sm:p-6"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="hex-modal-title"
        className="w-full max-w-6xl max-h-[90vh] flex flex-col bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg shadow-2xl overflow-hidden"
      >
        {/* Modal Header */}
        <header className="flex items-start justify-between gap-3 px-5 py-4 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 shrink-0">
          <div className="min-w-0 space-y-0.5">
            <h2
              id="hex-modal-title"
              className="text-base font-semibold text-slate-900 dark:text-slate-100 flex items-center gap-2"
            >
              <Binary className="w-4 h-4 text-sky-600 dark:text-sky-400 shrink-0" aria-hidden="true" />
              Raw Hexadecimal Byte &amp; APP1 EXIF Inspector
            </h2>
            <p className="text-xs font-mono text-slate-500 dark:text-slate-400 truncate">
              {fileName} · {bytes ? `${bytes.length.toLocaleString()} bytes` : 'No binary payload'} ·{' '}
              {segments.length} structural markers mapped
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close raw hexadecimal byte inspector modal"
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-md cursor-pointer shrink-0"
          >
            <X className="w-3.5 h-3.5" aria-hidden="true" />
            Close
          </button>
        </header>

        {/* Scrollable Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* APP1 EXIF Marker Anatomy Strip */}
          <div className="p-3.5 bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 rounded-md space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="text-xs font-semibold text-slate-900 dark:text-slate-100">
                APP1 EXIF Marker &amp; Byte-Offset Anatomy
              </div>
              {app1 ? (
                <span className="text-[11px] font-mono text-emerald-700 dark:text-emerald-400 font-medium">
                  ● APP1 EXIF Detected at {fmtHex(app1.markerOffset)} ({app1.segmentLength.toLocaleString()} bytes)
                </span>
              ) : (
                <span className="text-[11px] font-mono text-amber-700 dark:text-amber-400">
                  ▲ No JPEG APP1 EXIF (FF E1) segment found — inspecting raw container bytes
                </span>
              )}
            </div>

            {app1 && (
              <dl className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs pt-1 border-t border-slate-200 dark:border-slate-800">
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">APP1 Marker Offset</dt>
                  <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                    {fmtHex(app1.markerOffset)} (FF E1)
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">EXIF Header Signature</dt>
                  <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {app1.signatureHex}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">TIFF Byte Order</dt>
                  <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5">
                    {app1.byteOrder}
                  </dd>
                </div>
                <div>
                  <dt className="text-slate-500 dark:text-slate-400">TIFF Base / IFD0 Offset</dt>
                  <dd className="font-mono font-semibold text-slate-900 dark:text-slate-100 mt-0.5 tabular-nums">
                    {fmtHex(app1.tiffHeaderOffset)}
                    {app1.ifd0Offset !== null ? ` → IFD0 @ ${fmtHex(app1.ifd0Offset)}` : ''}
                  </dd>
                </div>
              </dl>
            )}

            {quickJumps.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-slate-200 dark:border-slate-800">
                <span className="text-[11px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                  Quick Offset Jump:
                </span>
                {quickJumps.map((qj) => (
                  <button
                    key={`${qj.label}-${qj.offset}`}
                    type="button"
                    onClick={() => setJumpRequest({ offset: qj.offset, seq: Date.now() })}
                    className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-mono font-medium text-sky-800 dark:text-sky-300 bg-sky-50 dark:bg-sky-950/60 hover:bg-sky-100 dark:hover:bg-sky-900/60 border border-sky-200 dark:border-sky-800 rounded cursor-pointer whitespace-nowrap"
                  >
                    <span>{qj.label}</span>
                    <span className="opacity-75">@{qj.meta}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Embedded Full Interactive Hex Dump & Multi-Format Byte Decoder */}
          <HexDumpViewer
            bytes={bytes}
            segments={segments}
            fileName={fileName}
            jumpRequest={jumpRequest}
          />
        </div>
      </div>
    </div>
  );
}
