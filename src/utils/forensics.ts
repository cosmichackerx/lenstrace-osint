import type {
  FilenameHeuristic,
  ForensicFinding,
  ParsedImageMetadata,
} from '../types/osint';

/**
 * Infers likely source device or social platform from filename conventions.
 */
export function analyzeFilenameOrigin(fileName: string): FilenameHeuristic {
  const base = fileName.split('/').pop() ?? fileName;

  const waMatch = base.match(/^IMG[-_](\d{4})(\d{2})(\d{2})[-_]WA(\d+)/i);
  if (waMatch) {
    return {
      likelyOrigin: 'WhatsApp Messenger',
      confidence: 'High',
      extractedDate: `${waMatch[1]}-${waMatch[2]}-${waMatch[3]}`,
      notes: 'WhatsApp strips EXIF/GPS metadata and recompresses JPEGs; filename preserves transfer date and daily sequence number.',
    };
  }

  const pixelMatch = base.match(/^PXL_(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/i);
  if (pixelMatch) {
    return {
      likelyOrigin: 'Google Pixel Camera',
      confidence: 'High',
      extractedDate: `${pixelMatch[1]}-${pixelMatch[2]}-${pixelMatch[3]} ${pixelMatch[4]}:${pixelMatch[5]}:${pixelMatch[6]} UTC`,
      notes: 'Pixel camera filenames encode exact UTC capture timestamp down to milliseconds.',
    };
  }

  const samsungMatch = base.match(/^(\d{4})(\d{2})(\d{2})_(\d{2})(\d{2})(\d{2})/);
  if (samsungMatch) {
    return {
      likelyOrigin: 'Samsung / Android Stock Camera',
      confidence: 'Medium',
      extractedDate: `${samsungMatch[1]}-${samsungMatch[2]}-${samsungMatch[3]} ${samsungMatch[4]}:${samsungMatch[5]}:${samsungMatch[6]}`,
      notes: 'Local device timestamp embedded in filename; verify timezone against shadows or EXIF OffsetTime.',
    };
  }

  if (/^\d{6,}_\d{10,}_\d+_n\.(jpg|jpeg)$/i.test(base)) {
    return {
      likelyOrigin: 'Facebook / Meta CDN',
      confidence: 'High',
      notes: 'Meta CDN naming scheme (`_n.jpg`). Original EXIF stripped; numeric segments may correspond to internal media IDs.',
    };
  }

  if (/^IMG_\d{4}\.(jpg|jpeg|heic|png)$/i.test(base)) {
    return {
      likelyOrigin: 'Apple iOS / Canon DSLR',
      confidence: 'Medium',
      notes: 'Standard DCF 4-digit sequence naming used by iPhones and Canon cameras.',
    };
  }

  if (/^(DSC_?|DSCF|DSCN|_DSC|_MG_)\d{4}/i.test(base)) {
    return {
      likelyOrigin: 'Dedicated DSLR / Mirrorless Camera (Sony, Nikon, Fujifilm, Canon)',
      confidence: 'High',
      notes: 'DCF camera prefix suggests original or lightly exported camera file rather than social-media download.',
    };
  }

  if (/^Screenshot[_ -](\d{4})[-_](\d{2})[-_](\d{2})/i.test(base)) {
    const m = base.match(/(\d{4})[-_](\d{2})[-_](\d{2})/);
    return {
      likelyOrigin: 'OS Screen Capture',
      confidence: 'High',
      extractedDate: m ? `${m[1]}-${m[2]}-${m[3]}` : undefined,
      notes: 'Screen capture replaces original camera EXIF; inspect window chrome, status bar icons, and display aspect ratio.',
    };
  }

  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\./i.test(base)) {
    return {
      likelyOrigin: 'UUID Cloud / Messaging Upload (Discord, Slack, S3)',
      confidence: 'Medium',
      notes: 'Randomized UUID filename assigned on upload; pivot via visual search rather than filename dorks.',
    };
  }

  return {
    likelyOrigin: 'Custom / Renamed File',
    confidence: 'Low',
    notes: 'Filename does not match a standard camera or messaging-app pattern; still worth querying as an exact quoted string.',
  };
}

/**
 * Generates concrete, factual forensic findings from parsed metadata and filename analysis.
 */
export function buildForensicFindings(
  metadata: ParsedImageMetadata,
  heuristic: FilenameHeuristic,
  corsRestricted?: boolean,
): ForensicFinding[] {
  const findings: ForensicFinding[] = [];

  if (corsRestricted) {
    findings.push({
      id: 'cors-restricted',
      severity: 'medium',
      category: 'Metadata',
      title: 'Remote Host Blocked Direct Binary Fetch (CORS)',
      detail:
        'The remote server does not allow cross-origin binary downloads in browser. All direct-URL reverse image searches, dork queries, and archive pivots remain fully active; save the image locally and drop it here to inspect binary EXIF and ELA.',
    });
    return findings;
  }

  if (metadata.gps) {
    findings.push({
      id: 'gps-present',
      severity: 'high',
      category: 'Geolocation',
      title: 'Exact GPS Coordinates Embedded in EXIF',
      detail: `Coordinates ${metadata.gps.latitude.toFixed(5)}, ${metadata.gps.longitude.toFixed(5)} detected${
        metadata.gps.imgDirection !== undefined
          ? ` with compass heading ${metadata.gps.imgDirection}°`
          : ''
      }. Pivot immediately to Maps, Street View, Overpass Turbo, and SunCalc.`,
    });
  } else {
    findings.push({
      id: 'gps-absent',
      severity: 'info',
      category: 'Geolocation',
      title: 'No Embedded GPS Coordinates',
      detail:
        'Location tags are absent or stripped. Use visual landmarks, signage text, shadow azimuth (SunCalc), and Yandex/Google Lens crops to geolocate.',
    });
  }

  if (!metadata.structure.hasExif && metadata.structure.format === 'JPEG') {
    findings.push({
      id: 'exif-stripped',
      severity: 'medium',
      category: 'Platform',
      title: 'JPEG Contains No EXIF Segment (Likely Re-Encoded)',
      detail:
        'Most social platforms and messengers (WhatsApp, X/Twitter, Instagram, Facebook, Telegram) strip EXIF on upload. Check filename heuristics, ELA, and reverse search for the uncropped original.',
    });
  }

  const editorRe = /photoshop|lightroom|gimp|affinity|snapseed|canva|pixlr|premiere|paint\.net/i;
  const softwareStr = [
    metadata.software ?? '',
    metadata.rawXmp ?? '',
    ...metadata.entries.map((e) => e.value),
  ].join(' ');

  if (editorRe.test(softwareStr)) {
    findings.push({
      id: 'editor-trace',
      severity: 'high',
      category: 'Tampering',
      title: 'Image Editing Software Footprint Detected',
      detail: `Metadata references post-processing software (${metadata.software ?? 'detected in XMP/history'}). Run Error Level Analysis (ELA) and inspect noise residuals for local splices or cloning.`,
    });
  }

  if (metadata.embeddedThumbnail) {
    const thumb = metadata.embeddedThumbnail;
    const mainW = metadata.structure.width;
    const mainH = metadata.structure.height;
    let aspectMismatch = false;
    let aspectNote = '';
    if (mainW && mainH && thumb.width && thumb.height) {
      const mainRatio = mainW / mainH;
      const thumbRatio = thumb.width / thumb.height;
      const delta = Math.abs(mainRatio - thumbRatio) / Math.max(mainRatio, 0.01);
      if (delta > 0.08) {
        aspectMismatch = true;
        aspectNote = ` Aspect ratio differs (${thumb.width}×${thumb.height} vs ${mainW}×${mainH}), indicating likely cropping or framing changes after original capture.`;
      }
    }
    findings.push({
      id: 'embedded-thumbnail',
      severity: aspectMismatch ? 'high' : 'info',
      category: 'Tampering',
      title: aspectMismatch
        ? 'Embedded EXIF Thumbnail Aspect-Ratio Mismatch Detected'
        : `Embedded Camera Thumbnail Extracted (${thumb.source})`,
      detail: `Recovered ${thumb.byteLength.toLocaleString()}-byte preview at offset 0x${thumb.byteOffset.toString(16).toUpperCase()}${
        thumb.width && thumb.height ? ` (${thumb.width} × ${thumb.height} px)` : ''
      }.${aspectNote || ' Compare the original low-resolution preview against the main image below to check for edits, crops, or removed details.'}`,
    });
  }

  if (metadata.structure.hasC2pa || /midjourney|stable diffusion|dall-e|firefly|comfyui|automatic1111/i.test(softwareStr)) {
    findings.push({
      id: 'ai-c2pa-marker',
      severity: 'high',
      category: 'AI / C2PA',
      title: 'Content Credentials (C2PA) or Generative AI Trace Found',
      detail:
        'Binary segments or text chunks contain C2PA/JUMBF or AI generator signatures. Verify provenance at contentcredentials.org/verify.',
    });
  }

  if (metadata.structure.trailingBytes > 16) {
    findings.push({
      id: 'trailing-bytes',
      severity: 'high',
      category: 'Steganography',
      title: `Trailing Data Detected After End-of-File (${metadata.structure.trailingBytes} bytes)`,
      detail:
        'Bytes exist beyond the JPEG EOI (FF D9) or PNG IEND marker. Inspect Printable Strings and Hex Inspector for appended archives, text payloads, or polyglot files.',
    });
  }

  if (heuristic.confidence === 'High') {
    findings.push({
      id: 'filename-origin',
      severity: 'info',
      category: 'Platform',
      title: `Filename Matches ${heuristic.likelyOrigin}`,
      detail: `${heuristic.notes}${heuristic.extractedDate ? ` Extracted date: ${heuristic.extractedDate}.` : ''}`,
    });
  }

  if (metadata.offsetTimeOriginal && !metadata.gps) {
    findings.push({
      id: 'timezone-clue',
      severity: 'medium',
      category: 'Geolocation',
      title: `Timezone Offset Present Without GPS (${metadata.offsetTimeOriginal})`,
      detail:
        'Even without GPS, EXIF OffsetTimeOriginal narrows longitudinal timezone bands and anchors solar shadow calculations.',
    });
  }

  return findings;
}

export type ForensicViewMode =
  | 'original'
  | 'ela'
  | 'noise'
  | 'lsb'
  | 'red'
  | 'green'
  | 'blue'
  | 'luminance';

export interface HistogramData {
  r: number[];
  g: number[];
  b: number[];
  luma: number[];
  maxVal: number;
}

/**
 * Computes a 64-bin RGB + Luminance histogram from an ImageData buffer.
 */
export function computeHistogramFromImageData(data: Uint8ClampedArray): HistogramData {
  const bins = 64;
  const r = new Array<number>(bins).fill(0);
  const g = new Array<number>(bins).fill(0);
  const b = new Array<number>(bins).fill(0);
  const luma = new Array<number>(bins).fill(0);

  for (let i = 0; i < data.length; i += 4) {
    const rv = data[i];
    const gv = data[i + 1];
    const bv = data[i + 2];
    const lv = Math.round(0.299 * rv + 0.587 * gv + 0.114 * bv);
    r[rv >> 2]++;
    g[gv >> 2]++;
    b[bv >> 2]++;
    luma[lv >> 2]++;
  }

  let maxVal = 1;
  for (let i = 0; i < bins; i++) {
    if (r[i] > maxVal) maxVal = r[i];
    if (g[i] > maxVal) maxVal = g[i];
    if (b[i] > maxVal) maxVal = b[i];
    if (luma[i] > maxVal) maxVal = luma[i];
  }

  return { r, g, b, luma, maxVal };
}

/**
 * Pure pixel-buffer Error Level Analysis (ELA) diff kernel.
 */
export function computeElaPixels(
  orig: Uint8ClampedArray,
  recompressed: Uint8ClampedArray,
  scale = 18,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(orig.length);
  for (let i = 0; i < orig.length; i += 4) {
    out[i] = Math.min(255, Math.abs(orig[i] - recompressed[i]) * scale);
    out[i + 1] = Math.min(255, Math.abs(orig[i + 1] - recompressed[i + 1]) * scale);
    out[i + 2] = Math.min(255, Math.abs(orig[i + 2] - recompressed[i + 2]) * scale);
    out[i + 3] = 255;
  }
  return out;
}

/**
 * Pure quantitative Error Level Analysis summary metrics for automated pipeline reporting.
 */
export function computeElaQuantitativeStats(
  orig: Uint8ClampedArray,
  recompressed: Uint8ClampedArray,
): {
  meanDiff: number;
  peakDiff: number;
  hotspotRatio: number;
  assessment: string;
} {
  const pixelCount = Math.max(1, Math.floor(orig.length / 4));
  let sumDiff = 0;
  let peakDiff = 0;
  let hotspots = 0;

  for (let i = 0; i < orig.length; i += 4) {
    const d =
      (Math.abs(orig[i] - recompressed[i]) +
        Math.abs(orig[i + 1] - recompressed[i + 1]) +
        Math.abs(orig[i + 2] - recompressed[i + 2])) /
      3;
    sumDiff += d;
    if (d > peakDiff) peakDiff = d;
    if (d > 14) hotspots++;
  }

  const meanDiff = Number((sumDiff / pixelCount).toFixed(2));
  const peak = Number(peakDiff.toFixed(1));
  const hotspotRatio = Number(((hotspots / pixelCount) * 100).toFixed(2));

  let assessment = 'Uniform compression error profile — no obvious localized splice spikes.';
  if (hotspotRatio >= 4 || peak >= 48) {
    assessment =
      'Elevated localized ELA error hotspots detected — inspect high-contrast edges or spliced regions in the Forensics tab.';
  } else if (hotspotRatio >= 1.2 || meanDiff >= 5) {
    assessment =
      'Moderate ELA variance across regions — verify camera sharpening vs post-processing edits.';
  }

  return {
    meanDiff,
    peakDiff: peak,
    hotspotRatio,
    assessment,
  };
}

export type ElaMaskMode = 'overlay' | 'probability-mask' | 'standard';

export interface ElaTamperMaskOptions {
  scale: number;
  thresholdLow: number; // Below this mean RGB diff -> clean baseline (Low probability)
  thresholdHigh: number; // Above this mean RGB diff -> critical crimson mask
  maskMode: ElaMaskMode;
  overlayOpacity: number; // 0.2 .. 1.0 when maskMode === 'overlay'
}

export interface ElaTamperAnalysis {
  meanDiff: number;
  peakDiff: number;
  lowPct: number;
  moderatePct: number;
  elevatedPct: number;
  criticalPct: number;
  overallTamperScore: number; // 0 .. 100
  verdict: 'Low Tamper Risk' | 'Moderate Variance' | 'Elevated Splice Risk' | 'High Tamper Probability';
  thresholdLow: number;
  thresholdHigh: number;
}

/**
 * Pure ELA color-coded tamper probability mask generator.
 * Classifies every pixel's recompression error against adjustable low/high quality thresholds:
 * - Low (< thresholdLow): clean baseline (cool slate / dimmed original)
 * - Moderate (thresholdLow .. mid): cyan -> emerald
 * - Elevated (mid .. thresholdHigh): amber -> orange
 * - Critical (>= thresholdHigh): crimson / magenta hotspot
 */
export function computeElaTamperMaskPixels(
  orig: Uint8ClampedArray,
  recompressed: Uint8ClampedArray,
  options: ElaTamperMaskOptions,
): {
  pixels: Uint8ClampedArray;
  analysis: ElaTamperAnalysis;
} {
  const out = new Uint8ClampedArray(orig.length);
  const pixelCount = Math.max(1, Math.floor(orig.length / 4));
  const lowT = Math.max(1, Math.min(45, options.thresholdLow));
  const highT = Math.max(lowT + 4, Math.min(80, options.thresholdHigh));
  const midT = lowT + (highT - lowT) * 0.5;
  const opacity = Math.max(0.15, Math.min(1, options.overlayOpacity));

  let sumDiff = 0;
  let peakDiff = 0;
  let lowCnt = 0;
  let modCnt = 0;
  let elevCnt = 0;
  let critCnt = 0;

  for (let i = 0; i < orig.length; i += 4) {
    const dr = Math.abs(orig[i] - recompressed[i]);
    const dg = Math.abs(orig[i + 1] - recompressed[i + 1]);
    const db = Math.abs(orig[i + 2] - recompressed[i + 2]);
    const diff = (dr + dg + db) / 3;

    sumDiff += diff;
    if (diff > peakDiff) peakDiff = diff;

    // Color-coded tamper band classification
    let mr = 15;
    let mg = 23;
    let mb = 42;
    let localAlpha = 0;

    if (diff < lowT) {
      lowCnt++;
      mr = 30;
      mg = 58;
      mb = 138;
      localAlpha = 0.08;
    } else if (diff < midT) {
      modCnt++;
      const t = (diff - lowT) / Math.max(0.01, midT - lowT);
      // Cyan (14,165,233) -> Emerald/Yellow-Green (34,197,94)
      mr = Math.round(14 + t * 20);
      mg = Math.round(165 + t * 32);
      mb = Math.round(233 - t * 139);
      localAlpha = 0.42 + t * 0.2;
    } else if (diff < highT) {
      elevCnt++;
      const t = (diff - midT) / Math.max(0.01, highT - midT);
      // Amber (245,158,11) -> Orange-Red (249,115,22)
      mr = Math.round(245 + t * 4);
      mg = Math.round(158 - t * 68);
      mb = Math.round(11 + t * 11);
      localAlpha = 0.68 + t * 0.16;
    } else {
      critCnt++;
      const boost = Math.min(1, (diff - highT) / Math.max(4, highT * 0.6));
      // Crimson (220,38,38) -> Hot Magenta-Red (244,63,94)
      mr = Math.round(220 + boost * 35);
      mg = Math.round(38 - boost * 16);
      mb = Math.round(38 + boost * 64);
      localAlpha = 0.92;
    }

    if (options.maskMode === 'standard') {
      out[i] = Math.min(255, dr * options.scale);
      out[i + 1] = Math.min(255, dg * options.scale);
      out[i + 2] = Math.min(255, db * options.scale);
      out[i + 3] = 255;
    } else if (options.maskMode === 'probability-mask') {
      if (diff < lowT) {
        const faint = Math.min(48, Math.round((diff / lowT) * 42));
        out[i] = 10 + Math.round(faint * 0.35);
        out[i + 1] = 18 + Math.round(faint * 0.65);
        out[i + 2] = 36 + faint;
      } else {
        out[i] = mr;
        out[i + 1] = mg;
        out[i + 2] = mb;
      }
      out[i + 3] = 255;
    } else {
      // 'overlay': blend tamper color mask onto softly desaturated/dimmed source image
      const luma = 0.299 * orig[i] + 0.587 * orig[i + 1] + 0.114 * orig[i + 2];
      const baseR = orig[i] * 0.45 + luma * 0.35;
      const baseG = orig[i + 1] * 0.45 + luma * 0.35;
      const baseB = orig[i + 2] * 0.45 + luma * 0.35;
      const a = Math.min(0.95, localAlpha * opacity);
      out[i] = Math.min(255, Math.round(baseR * (1 - a) + mr * a));
      out[i + 1] = Math.min(255, Math.round(baseG * (1 - a) + mg * a));
      out[i + 2] = Math.min(255, Math.round(baseB * (1 - a) + mb * a));
      out[i + 3] = 255;
    }
  }

  const lowPct = Number(((lowCnt / pixelCount) * 100).toFixed(1));
  const moderatePct = Number(((modCnt / pixelCount) * 100).toFixed(1));
  const elevatedPct = Number(((elevCnt / pixelCount) * 100).toFixed(1));
  const criticalPct = Number(((critCnt / pixelCount) * 100).toFixed(1));

  // Weighted tamper probability score (0..100) emphasizing localized elevated & critical bands
  const rawScore =
    criticalPct * 5.2 +
    elevatedPct * 1.9 +
    moderatePct * 0.35 +
    (peakDiff > highT * 1.5 ? 12 : 0);
  const overallTamperScore = Math.max(0, Math.min(100, Math.round(rawScore)));

  let verdict: ElaTamperAnalysis['verdict'] = 'Low Tamper Risk';
  if (overallTamperScore >= 65 || criticalPct >= 6) {
    verdict = 'High Tamper Probability';
  } else if (overallTamperScore >= 36 || criticalPct >= 2.2) {
    verdict = 'Elevated Splice Risk';
  } else if (overallTamperScore >= 16 || elevatedPct >= 4) {
    verdict = 'Moderate Variance';
  }

  return {
    pixels: out,
    analysis: {
      meanDiff: Number((sumDiff / pixelCount).toFixed(2)),
      peakDiff: Number(peakDiff.toFixed(1)),
      lowPct,
      moderatePct,
      elevatedPct,
      criticalPct,
      overallTamperScore,
      verdict,
      thresholdLow: lowT,
      thresholdHigh: highT,
    },
  };
}

/**
 * Renders any forensic visual mode (ELA with tamper probability masks, High-Pass Noise Residual,
 * LSB Bit-Plane, Color Channels) onto the target HTMLCanvasElement and returns histogram + ELA analysis.
 */
export async function renderForensicCanvas(
  img: HTMLImageElement,
  canvas: HTMLCanvasElement,
  mode: ForensicViewMode,
  options: {
    elaQuality: number;
    elaScale: number;
    elaThresholdLow?: number;
    elaThresholdHigh?: number;
    elaMaskMode?: ElaMaskMode;
    elaOverlayOpacity?: number;
  },
): Promise<{ histogram: HistogramData; elaAnalysis?: ElaTamperAnalysis } | null> {
  const maxDim = 960;
  const ratio = Math.min(1, maxDim / Math.max(img.naturalWidth || 1, img.naturalHeight || 1));
  const w = Math.max(1, Math.round((img.naturalWidth || 640) * ratio));
  const h = Math.max(1, Math.round((img.naturalHeight || 480) * ratio));

  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.drawImage(img, 0, 0, w, h);
  let srcData: ImageData;
  try {
    srcData = ctx.getImageData(0, 0, w, h);
  } catch {
    return null;
  }

  const histogram = computeHistogramFromImageData(srcData.data);

  if (mode === 'original') {
    return { histogram };
  }

  if (mode === 'ela') {
    const tempCanvas = document.createElement('canvas');
    tempCanvas.width = w;
    tempCanvas.height = h;
    const tCtx = tempCanvas.getContext('2d');
    if (!tCtx) return { histogram };
    tCtx.drawImage(img, 0, 0, w, h);
    const dataUrl = tempCanvas.toDataURL('image/jpeg', Math.max(0.3, Math.min(0.98, options.elaQuality / 100)));

    const reImg = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = reject;
      el.src = dataUrl;
    });

    tCtx.clearRect(0, 0, w, h);
    tCtx.drawImage(reImg, 0, 0, w, h);
    const reData = tCtx.getImageData(0, 0, w, h);
    const { pixels, analysis } = computeElaTamperMaskPixels(srcData.data, reData.data, {
      scale: options.elaScale,
      thresholdLow: options.elaThresholdLow ?? 8,
      thresholdHigh: options.elaThresholdHigh ?? 24,
      maskMode: options.elaMaskMode ?? 'overlay',
      overlayOpacity: options.elaOverlayOpacity ?? 0.78,
    });
    ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels), w, h), 0, 0);
    return { histogram, elaAnalysis: analysis };
  }

  const out = new Uint8ClampedArray(srcData.data.length);
  const src = srcData.data;

  if (mode === 'noise') {
    // 3x3 Laplacian high-pass noise residual filter
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = (y * w + x) * 4;
        for (let c = 0; c < 3; c++) {
          const center = src[idx + c] * 4;
          const neighbors =
            src[((y - 1) * w + x) * 4 + c] +
            src[((y + 1) * w + x) * 4 + c] +
            src[(y * w + (x - 1)) * 4 + c] +
            src[(y * w + (x + 1)) * 4 + c];
          out[idx + c] = Math.min(255, Math.abs(center - neighbors) * 4);
        }
        out[idx + 3] = 255;
      }
    }
  } else if (mode === 'lsb') {
    // Extract Least Significant Bit (bit 0) of RGB channels to inspect LSB steganography
    for (let i = 0; i < src.length; i += 4) {
      out[i] = (src[i] & 1) * 255;
      out[i + 1] = (src[i + 1] & 1) * 255;
      out[i + 2] = (src[i + 2] & 1) * 255;
      out[i + 3] = 255;
    }
  } else if (mode === 'red' || mode === 'green' || mode === 'blue') {
    const ch = mode === 'red' ? 0 : mode === 'green' ? 1 : 2;
    for (let i = 0; i < src.length; i += 4) {
      const v = src[i + ch];
      out[i] = ch === 0 ? v : Math.round(v * 0.15);
      out[i + 1] = ch === 1 ? v : Math.round(v * 0.15);
      out[i + 2] = ch === 2 ? v : Math.round(v * 0.15);
      out[i + 3] = 255;
    }
  } else if (mode === 'luminance') {
    for (let i = 0; i < src.length; i += 4) {
      const l = Math.round(0.299 * src[i] + 0.587 * src[i + 1] + 0.114 * src[i + 2]);
      out[i] = l;
      out[i + 1] = l;
      out[i + 2] = l;
      out[i + 3] = 255;
    }
  }

  ctx.putImageData(new ImageData(out, w, h), 0, 0);
  return { histogram };
}

export const DEBLUR_PRESETS: Record<
  Exclude<import('../types/osint').DeblurPresetId, 'custom'>,
  { label: string; description: string; params: import('../types/osint').DeblurParams }
> = {
  plate: {
    label: 'License Plate Deblur',
    description: 'High-iteration Richardson-Lucy deconvolution + crisp micro-contrast for small alphanumeric plates & ISO codes',
    params: {
      preset: 'plate',
      rlIterations: 7,
      psfRadius: 1.4,
      motionLength: 0,
      motionAngleDeg: 0,
      unsharpAmount: 1.35,
      localContrast: 0.55,
      gamma: 1.05,
      denoiseBlend: 0.15,
      zoomScale: 2,
    },
  },
  signage: {
    label: 'Billboard & Sign Sharpen',
    description: 'Balanced optical deconvolution + local gain for distant storefronts, street signs, and transit route LEDs',
    params: {
      preset: 'signage',
      rlIterations: 5,
      psfRadius: 1.2,
      motionLength: 0,
      motionAngleDeg: 0,
      unsharpAmount: 1.15,
      localContrast: 0.45,
      gamma: 1.0,
      denoiseBlend: 0.12,
      zoomScale: 2,
    },
  },
  motion: {
    label: 'Motion Blur Recovery',
    description: 'Directional inverse-gradient deblurring for moving cars, trams, and handheld camera shake',
    params: {
      preset: 'motion',
      rlIterations: 4,
      psfRadius: 1.1,
      motionLength: 5,
      motionAngleDeg: 0,
      unsharpAmount: 1.1,
      localContrast: 0.4,
      gamma: 1.0,
      denoiseBlend: 0.18,
      zoomScale: 2,
    },
  },
  shadow: {
    label: 'Shadow & Night Lift',
    description: 'Gamma exposure recovery + adaptive local contrast for dark interiors, CCTV domes, and backlit faces/plates',
    params: {
      preset: 'shadow',
      rlIterations: 3,
      psfRadius: 1.0,
      motionLength: 0,
      motionAngleDeg: 0,
      unsharpAmount: 0.8,
      localContrast: 0.72,
      gamma: 1.48,
      denoiseBlend: 0.22,
      zoomScale: 2,
    },
  },
};

function clampByte(v: number): number {
  return v <= 0 ? 0 : v >= 255 ? 255 : Math.round(v);
}

/**
 * Builds a normalized 1D Gaussian PSF kernel for separable convolution.
 */
export function buildGaussianKernel1D(sigma: number): Float32Array {
  const s = Math.max(0.4, Math.min(4.0, sigma));
  const half = Math.max(1, Math.ceil(s * 2.2));
  const size = half * 2 + 1;
  const kernel = new Float32Array(size);
  let sum = 0;
  for (let i = -half; i <= half; i++) {
    const val = Math.exp(-(i * i) / (2 * s * s));
    kernel[i + half] = val;
    sum += val;
  }
  for (let i = 0; i < size; i++) {
    kernel[i] /= sum;
  }
  return kernel;
}

/**
 * Separable 2D convolution on a single-channel Float32Array with edge clamping.
 */
export function convolveSeparableChannel(
  src: Float32Array,
  width: number,
  height: number,
  kernel: Float32Array,
): Float32Array {
  const half = (kernel.length - 1) >> 1;
  const temp = new Float32Array(width * height);
  const dst = new Float32Array(width * height);

  // Horizontal pass
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -half; k <= half; k++) {
        const sx = x + k < 0 ? 0 : x + k >= width ? width - 1 : x + k;
        acc += src[rowOff + sx] * kernel[k + half];
      }
      temp[rowOff + x] = acc;
    }
  }

  // Vertical pass
  for (let y = 0; y < height; y++) {
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      let acc = 0;
      for (let k = -half; k <= half; k++) {
        const sy = y + k < 0 ? 0 : y + k >= height ? height - 1 : y + k;
        acc += temp[sy * width + x] * kernel[k + half];
      }
      dst[rowOff + x] = acc;
    }
  }

  return dst;
}

/**
 * Classic iterative Richardson-Lucy Deconvolution for optical / Gaussian out-of-focus blur.
 * Pure mathematical restoration — never fabricates or hallucinates synthetic text.
 */
export function applyRichardsonLucyDeblur(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  iterations = 5,
  psfRadius = 1.2,
): Uint8ClampedArray {
  const iters = Math.max(0, Math.min(12, Math.round(iterations)));
  const out = new Uint8ClampedArray(rgba);
  if (iters === 0 || width < 3 || height < 3) return out;

  const kernel = buildGaussianKernel1D(psfRadius);
  const n = width * height;
  const eps = 1e-4;

  for (let ch = 0; ch < 3; ch++) {
    const obs = new Float32Array(n);
    const est = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = Math.max(eps, rgba[i * 4 + ch] / 255);
      obs[i] = v;
      est[i] = v;
    }

    const ratio = new Float32Array(n);
    for (let it = 0; it < iters; it++) {
      const blurred = convolveSeparableChannel(est, width, height, kernel);
      for (let i = 0; i < n; i++) {
        // Dampen extreme noise amplification ratios to prevent ringing halos
        const r = obs[i] / Math.max(eps, blurred[i]);
        ratio[i] = r > 2.4 ? 2.4 : r < 0.35 ? 0.35 : r;
      }
      const correction = convolveSeparableChannel(ratio, width, height, kernel);
      for (let i = 0; i < n; i++) {
        const updated = est[i] * correction[i];
        est[i] = updated < 0 ? 0 : updated > 1 ? 1 : updated;
      }
    }

    for (let i = 0; i < n; i++) {
      out[i * 4 + ch] = clampByte(est[i] * 255);
    }
  }

  return out;
}

/**
 * Directional motion-blur deconvolution approximation via Richardson-Lucy with a 1D line PSF
 * oriented along `angleDeg` and length `lengthPx`.
 */
export function applyMotionDeblurPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  lengthPx: number,
  angleDeg: number,
  iterations = 4,
): Uint8ClampedArray {
  const len = Math.max(0, Math.min(15, Math.round(lengthPx)));
  const out = new Uint8ClampedArray(rgba);
  if (len < 2 || width < 4 || height < 4) return out;

  const rad = (angleDeg * Math.PI) / 180;
  const dx = Math.cos(rad);
  const dy = Math.sin(rad);
  const half = Math.floor(len / 2);
  const taps: Array<{ ox: number; oy: number; w: number }> = [];
  let weightSum = 0;
  for (let k = -half; k <= half; k++) {
    const w = 1 - Math.abs(k) / (half + 1.5);
    taps.push({ ox: Math.round(k * dx), oy: Math.round(k * dy), w });
    weightSum += w;
  }
  for (const t of taps) t.w /= weightSum;

  const convolveLine = (src: Float32Array, flip: boolean): Float32Array => {
    const dst = new Float32Array(width * height);
    const sign = flip ? -1 : 1;
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        let acc = 0;
        for (let ti = 0; ti < taps.length; ti++) {
          const sx = Math.max(0, Math.min(width - 1, x + sign * taps[ti].ox));
          const sy = Math.max(0, Math.min(height - 1, y + sign * taps[ti].oy));
          acc += src[sy * width + sx] * taps[ti].w;
        }
        dst[y * width + x] = acc;
      }
    }
    return dst;
  };

  const n = width * height;
  const eps = 1e-4;
  for (let ch = 0; ch < 3; ch++) {
    const obs = new Float32Array(n);
    const est = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const v = Math.max(eps, rgba[i * 4 + ch] / 255);
      obs[i] = v;
      est[i] = v;
    }
    const ratio = new Float32Array(n);
    for (let it = 0; it < iterations; it++) {
      const blurred = convolveLine(est, false);
      for (let i = 0; i < n; i++) {
        const r = obs[i] / Math.max(eps, blurred[i]);
        ratio[i] = r > 2.2 ? 2.2 : r < 0.4 ? 0.4 : r;
      }
      const corr = convolveLine(ratio, true);
      for (let i = 0; i < n; i++) {
        const u = est[i] * corr[i];
        est[i] = u < 0 ? 0 : u > 1 ? 1 : u;
      }
    }
    for (let i = 0; i < n; i++) {
      out[i * 4 + ch] = clampByte(est[i] * 255);
    }
  }
  return out;
}

/**
 * Multi-scale Unsharp Masking (edge-preserving crispness boost).
 */
export function applyUnsharpMaskPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  amount = 1.0,
  radius = 1.1,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  if (amount <= 0.01 || width < 3 || height < 3) return out;

  const kernel = buildGaussianKernel1D(radius);
  const n = width * height;

  for (let ch = 0; ch < 3; ch++) {
    const channel = new Float32Array(n);
    for (let i = 0; i < n; i++) channel[i] = rgba[i * 4 + ch];
    const blurred = convolveSeparableChannel(channel, width, height, kernel);
    for (let i = 0; i < n; i++) {
      const detail = channel[i] - blurred[i];
      out[i * 4 + ch] = clampByte(channel[i] + detail * amount);
    }
  }
  return out;
}

/**
 * Adaptive local contrast enhancement (CLAHE-style local gain) + gamma lift
 * to make shadowed license plates, signage, and low-contrast text legible.
 */
export function applyLocalContrastAndGamma(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  localContrast = 0.4,
  gamma = 1.0,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  const n = width * height;
  const invGamma = 1 / Math.max(0.35, Math.min(2.5, gamma));
  const useGamma = Math.abs(gamma - 1.0) > 0.02;

  // Gamma LUT for fast exposure recovery
  const lut = new Uint8Array(256);
  for (let i = 0; i < 256; i++) {
    lut[i] = clampByte(Math.pow(i / 255, invGamma) * 255);
  }

  if (useGamma) {
    for (let i = 0; i < n; i++) {
      out[i * 4] = lut[out[i * 4]];
      out[i * 4 + 1] = lut[out[i * 4 + 1]];
      out[i * 4 + 2] = lut[out[i * 4 + 2]];
    }
  }

  if (localContrast <= 0.02 || width < 5 || height < 5) return out;

  const luma = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    luma[i] = 0.299 * out[i * 4] + 0.587 * out[i * 4 + 1] + 0.114 * out[i * 4 + 2];
  }

  const localMean = convolveSeparableChannel(luma, width, height, buildGaussianKernel1D(3.2));
  const gain = Math.min(1.8, localContrast * 1.45);

  for (let i = 0; i < n; i++) {
    const l = luma[i];
    const targetL = Math.max(0, Math.min(255, l + (l - localMean[i]) * gain));
    const scale = l > 1 ? targetL / l : 1;
    const clampedScale = Math.max(0.45, Math.min(2.2, scale));
    out[i * 4] = clampByte(out[i * 4] * clampedScale);
    out[i * 4 + 1] = clampByte(out[i * 4 + 1] * clampedScale);
    out[i * 4 + 2] = clampByte(out[i * 4 + 2] * clampedScale);
  }

  return out;
}

/**
 * Quantitative edge acuity / sharpness score (mean Sobel gradient magnitude).
 */
export function computeEdgeSharpnessMetric(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
): number {
  if (width < 3 || height < 3) return 0;
  let sum = 0;
  let count = 0;
  const lum = (x: number, y: number) => {
    const idx = (y * width + x) * 4;
    return 0.299 * rgba[idx] + 0.587 * rgba[idx + 1] + 0.114 * rgba[idx + 2];
  };

  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const gx =
        -lum(x - 1, y - 1) +
        lum(x + 1, y - 1) -
        2 * lum(x - 1, y) +
        2 * lum(x + 1, y) -
        lum(x - 1, y + 1) +
        lum(x + 1, y + 1);
      const gy =
        -lum(x - 1, y - 1) -
        2 * lum(x, y - 1) -
        lum(x + 1, y - 1) +
        lum(x - 1, y + 1) +
        2 * lum(x, y + 1) +
        lum(x + 1, y + 1);
      sum += Math.hypot(gx, gy);
      count++;
    }
  }
  return count > 0 ? Number((sum / count).toFixed(2)) : 0;
}

/**
 * Orchestrates the complete mathematical forensic blur-reduction and clarity pipeline.
 */
export function enhanceImagePixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  params: import('../types/osint').DeblurParams,
): Uint8ClampedArray {
  let buf: Uint8ClampedArray = new Uint8ClampedArray(rgba);

  // Optional mild pre-denoise blend to stabilize high-ISO compression noise before deconvolution
  if (params.denoiseBlend > 0.02 && width >= 3 && height >= 3) {
    const smoothK = buildGaussianKernel1D(0.7);
    const n = width * height;
    const blend = Math.min(0.45, params.denoiseBlend);
    for (let ch = 0; ch < 3; ch++) {
      const cArr = new Float32Array(n);
      for (let i = 0; i < n; i++) cArr[i] = buf[i * 4 + ch];
      const sm = convolveSeparableChannel(cArr, width, height, smoothK);
      for (let i = 0; i < n; i++) {
        buf[i * 4 + ch] = clampByte(cArr[i] * (1 - blend) + sm[i] * blend);
      }
    }
  }

  // 1. Directional motion deconvolution if motionLength >= 2
  if (params.motionLength >= 2) {
    buf = applyMotionDeblurPixels(
      buf,
      width,
      height,
      params.motionLength,
      params.motionAngleDeg,
      4,
    );
  }

  // 2. Optical Richardson-Lucy iterative deconvolution
  if (params.rlIterations > 0) {
    buf = applyRichardsonLucyDeblur(buf, width, height, params.rlIterations, params.psfRadius);
  }

  // 3. Adaptive local contrast & shadow/gamma lift
  if (params.localContrast > 0.02 || Math.abs(params.gamma - 1.0) > 0.02) {
    buf = applyLocalContrastAndGamma(buf, width, height, params.localContrast, params.gamma);
  }

  // 4. Final micro-edge unsharp mask
  if (params.unsharpAmount > 0.02) {
    buf = applyUnsharpMaskPixels(buf, width, height, params.unsharpAmount, 0.9);
  }

  return buf;
}

/**
 * Edge-preserving Bilateral Noise Reduction filter.
 * Smooths high-ISO sensor grain & JPEG block noise in flat regions while preserving
 * crisp character strokes, facial edges, and license plate boundaries.
 */
export function applyBilateralDenoisePixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  strength = 0.45,
  rangeSigma = 24,
  radius = 2,
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(rgba);
  if (strength <= 0.01 || width < 3 || height < 3) return out;

  const r = Math.max(1, Math.min(3, Math.round(radius)));
  const blend = Math.max(0, Math.min(1, strength));
  const spatialSigma = Math.max(0.8, r * 0.9);
  const twoSpatialSq = 2 * spatialSigma * spatialSigma;
  const twoRangeSq = 2 * Math.max(8, rangeSigma) * Math.max(8, rangeSigma);

  // Precompute spatial weights
  const size = r * 2 + 1;
  const spatialW = new Float32Array(size * size);
  for (let dy = -r; dy <= r; dy++) {
    for (let dx = -r; dx <= r; dx++) {
      spatialW[(dy + r) * size + (dx + r)] = Math.exp(-(dx * dx + dy * dy) / twoSpatialSq);
    }
  }

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const cIdx = (y * width + x) * 4;
      const cr = rgba[cIdx];
      const cg = rgba[cIdx + 1];
      const cb = rgba[cIdx + 2];

      let wr = 0;
      let wg = 0;
      let wb = 0;
      let wSum = 0;

      for (let dy = -r; dy <= r; dy++) {
        const sy = y + dy < 0 ? 0 : y + dy >= height ? height - 1 : y + dy;
        for (let dx = -r; dx <= r; dx++) {
          const sx = x + dx < 0 ? 0 : x + dx >= width ? width - 1 : x + dx;
          const nIdx = (sy * width + sx) * 4;
          const nr = rgba[nIdx];
          const ng = rgba[nIdx + 1];
          const nb = rgba[nIdx + 2];
          const distSq =
            (nr - cr) * (nr - cr) * 0.3 +
            (ng - cg) * (ng - cg) * 0.59 +
            (nb - cb) * (nb - cb) * 0.11;
          const w =
            spatialW[(dy + r) * size + (dx + r)] * Math.exp(-distSq / twoRangeSq);
          wr += nr * w;
          wg += ng * w;
          wb += nb * w;
          wSum += w;
        }
      }

      if (wSum > 0) {
        out[cIdx] = clampByte(cr * (1 - blend) + (wr / wSum) * blend);
        out[cIdx + 1] = clampByte(cg * (1 - blend) + (wg / wSum) * blend);
        out[cIdx + 2] = clampByte(cb * (1 - blend) + (wb / wSum) * blend);
      }
      out[cIdx + 3] = rgba[cIdx + 3];
    }
  }

  return out;
}

export type ForensicEnhancementPresetId =
  | 'license_plate'
  | 'blurry_text'
  | 'distant_faces'
  | 'custom';

export interface ForensicEnhancementParams {
  preset: ForensicEnhancementPresetId;
  denoiseStrength: number; // 0..1 bilateral edge-preserving noise reduction
  denoiseRangeSigma: number; // 10..50
  deconvIterations: number; // 0..10 Richardson-Lucy sharpening passes
  deconvPsfRadius: number; // 0.6..2.4
  unsharpAmount: number; // 0..2.5
  unsharpRadius: number; // 0.5..2.5
  localContrast: number; // 0..1.0
}

export const FORENSIC_ENHANCEMENT_PRESETS: Record<
  Exclude<ForensicEnhancementPresetId, 'custom'>,
  { label: string; targetNote: string; params: ForensicEnhancementParams }
> = {
  license_plate: {
    label: 'License Plates',
    targetNote: 'Strong Richardson-Lucy deconvolution + crisp unsharp masking + moderate bilateral denoise to isolate plate digits',
    params: {
      preset: 'license_plate',
      denoiseStrength: 0.35,
      denoiseRangeSigma: 20,
      deconvIterations: 6,
      deconvPsfRadius: 1.35,
      unsharpAmount: 1.45,
      unsharpRadius: 0.9,
      localContrast: 0.5,
    },
  },
  blurry_text: {
    label: 'Blurry Text & Signage',
    targetNote: 'Balanced deconvolution sharpening and micro-contrast recovery for storefront fascias, road signs, and billboards',
    params: {
      preset: 'blurry_text',
      denoiseStrength: 0.28,
      denoiseRangeSigma: 18,
      deconvIterations: 5,
      deconvPsfRadius: 1.15,
      unsharpAmount: 1.25,
      unsharpRadius: 1.0,
      localContrast: 0.42,
    },
  },
  distant_faces: {
    label: 'Distant Faces & People',
    targetNote: 'Stronger edge-preserving bilateral noise reduction with gentle deconvolution to prevent ringing halos on skin tones',
    params: {
      preset: 'distant_faces',
      denoiseStrength: 0.62,
      denoiseRangeSigma: 28,
      deconvIterations: 3,
      deconvPsfRadius: 1.0,
      unsharpAmount: 0.85,
      unsharpRadius: 1.2,
      localContrast: 0.3,
    },
  },
};

/**
 * Pure client-side forensic enhancement pipeline combining:
 * 1. Edge-preserving Bilateral Noise Reduction
 * 2. Iterative Richardson-Lucy Deconvolution Sharpening
 * 3. Adaptive Local Contrast
 * 4. Multi-scale Unsharp Masking
 */
export function applyForensicEnhancementPixels(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  params: ForensicEnhancementParams,
): Uint8ClampedArray {
  let buf: Uint8ClampedArray = new Uint8ClampedArray(rgba);

  if (params.denoiseStrength > 0.02) {
    buf = applyBilateralDenoisePixels(
      buf,
      width,
      height,
      params.denoiseStrength,
      params.denoiseRangeSigma,
      2,
    );
  }

  if (params.deconvIterations > 0) {
    buf = applyRichardsonLucyDeblur(
      buf,
      width,
      height,
      params.deconvIterations,
      params.deconvPsfRadius,
    );
  }

  if (params.localContrast > 0.02) {
    buf = applyLocalContrastAndGamma(buf, width, height, params.localContrast, 1.0);
  }

  if (params.unsharpAmount > 0.02) {
    buf = applyUnsharpMaskPixels(
      buf,
      width,
      height,
      params.unsharpAmount,
      params.unsharpRadius,
    );
  }

  return buf;
}


