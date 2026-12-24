import type { EvidenceItem } from '../types/osint';

export type AiDetectorVerdict =
  | 'Likely AI-Generated'
  | 'AI-Edited / Inpainted'
  | 'Inconclusive'
  | 'Likely Authentic Camera';

export interface LocalDetectorSignal {
  id: string;
  label: string;
  category: 'provenance' | 'metadata' | 'noise' | 'spectral' | 'compression' | 'geometry';
  score: number; // 0 (authentic) .. 100 (synthetic)
  weight: number;
  status: 'synthetic' | 'suspicious' | 'neutral' | 'authentic';
  finding: string;
}

export interface LocalPixelMetrics {
  noiseMean: number;
  noiseBlockStdDev: number;
  noiseUniformityRatio: number; // lower = unusually flat/uniform noise floor
  rgbMicroCorrelation: number; // 0..1
  saturationClipPct: number;
  elaMeanDiff: number;
  elaBlockVariance: number;
  sampleWidth: number;
  sampleHeight: number;
}

export interface LocalAiDetectionReport {
  syntheticProbabilityPct: number;
  verdict: AiDetectorVerdict;
  confidence: 'High' | 'Medium' | 'Low';
  signals: LocalDetectorSignal[];
  pixelMetrics?: LocalPixelMetrics;
  summary: string;
  analyzedAt: string;
}

export interface DeepAiDetectorArtifact {
  category:
    | 'Typography & Clocks'
    | 'Anatomy & Faces'
    | 'Lighting & Shadows'
    | 'Geometry & Physics'
    | 'Textures & Noise'
    | 'Metadata & Provenance';
  region: string;
  finding: string;
  severity: 'high' | 'medium' | 'low';
}

export interface DeepAiDetectorResult {
  aiProbabilityPct: number;
  verdict: AiDetectorVerdict;
  suspectedGeneratorFamily: string;
  confidence: 'High' | 'Medium' | 'Low';
  summary: string;
  visualArtifacts: DeepAiDetectorArtifact[];
  authenticityIndicators: string[];
  recommendedVerificationSteps: string[];
  modelUsed: string;
  provider?: 'gemini' | 'groq-fallback';
  analyzedAt: string;
}

const KNOWN_AI_GENERATOR_RE =
  /midjourney|stable\s*diffusion|dall[\s-]*e|adobe\s*firefly|comfyui|automatic1111|invokeai|leonardo\.ai|flux[\s.-]?1|ideogram|imagen|synthid|bing\s*image\s*creator|playground\s*ai|novelai|runwayml|c2pa|trainedalgorithmicmedia|compositewithTrainedAlgorithmicMedia/i;

const CAMERA_NATIVE_3_2_RE =
  /nikon\s*z|nikon\s*d\d|canon\s*eos|sony\s*(ilce|a7|a9|a1)|fujifilm\s*x-|leica\s*(m|q|sl)/i;

/**
 * Pure pixel-level forensic analyzer extracting sensor noise uniformity,
 * cross-channel micro-correlation, and saturation clipping statistics.
 */
export function computeLocalPixelMetrics(
  rgba: Uint8ClampedArray,
  width: number,
  height: number,
  recompressedRgba?: Uint8ClampedArray,
): LocalPixelMetrics {
  const safeW = Math.max(4, width);
  const safeH = Math.max(4, height);
  const n = Math.min(safeW * safeH, Math.floor(rgba.length / 4));

  // 1. High-pass 3x3 Laplacian noise residual across a 4x4 block grid
  const gridCols = 4;
  const gridRows = 4;
  const blockSum = new Float64Array(gridCols * gridRows);
  const blockCnt = new Uint32Array(gridCols * gridRows);
  let totalNoise = 0;
  let totalNoiseCnt = 0;

  for (let y = 1; y < safeH - 1; y++) {
    const by = Math.min(gridRows - 1, Math.floor((y / safeH) * gridRows));
    for (let x = 1; x < safeW - 1; x++) {
      const bx = Math.min(gridCols - 1, Math.floor((x / safeW) * gridCols));
      const idx = (y * safeW + x) * 4;
      const gCenter = rgba[idx + 1] * 4;
      const gNeigh =
        rgba[((y - 1) * safeW + x) * 4 + 1] +
        rgba[((y + 1) * safeW + x) * 4 + 1] +
        rgba[(y * safeW + (x - 1)) * 4 + 1] +
        rgba[(y * safeW + (x + 1)) * 4 + 1];
      const residual = Math.abs(gCenter - gNeigh);
      totalNoise += residual;
      totalNoiseCnt++;
      const bIdx = by * gridCols + bx;
      blockSum[bIdx] += residual;
      blockCnt[bIdx]++;
    }
  }

  const noiseMean = totalNoiseCnt > 0 ? totalNoise / totalNoiseCnt : 0;
  const blockMeans: number[] = [];
  for (let b = 0; b < blockSum.length; b++) {
    if (blockCnt[b] > 0) blockMeans.push(blockSum[b] / blockCnt[b]);
  }
  const avgBlock =
    blockMeans.length > 0
      ? blockMeans.reduce((a, b) => a + b, 0) / blockMeans.length
      : 0;
  const blockVar =
    blockMeans.length > 0
      ? blockMeans.reduce((a, v) => a + (v - avgBlock) * (v - avgBlock), 0) /
        blockMeans.length
      : 0;
  const noiseBlockStdDev = Math.sqrt(blockVar);
  const noiseUniformityRatio = avgBlock > 0.05 ? noiseBlockStdDev / avgBlock : 0;

  // 2. Adjacent pixel R-G channel delta correlation & saturation extremes
  let sumRgProd = 0;
  let sumR2 = 0;
  let sumG2 = 0;
  let satClipped = 0;
  const step = Math.max(1, Math.floor(n / 12000));

  for (let i = 1; i < n; i += step) {
    const idx = i * 4;
    const prev = (i - 1) * 4;
    const dr = rgba[idx] - rgba[prev];
    const dg = rgba[idx + 1] - rgba[prev + 1];
    sumRgProd += dr * dg;
    sumR2 += dr * dr;
    sumG2 += dg * dg;

    const r = rgba[idx];
    const g = rgba[idx + 1];
    const b = rgba[idx + 2];
    const maxC = Math.max(r, g, b);
    const minC = Math.min(r, g, b);
    if (maxC >= 250 && maxC - minC >= 120) satClipped++;
  }

  const sampledPixels = Math.max(1, Math.ceil((n - 1) / step));
  const denom = Math.sqrt(sumR2 * sumG2);
  const rgbMicroCorrelation = denom > 1e-6 ? Math.max(-1, Math.min(1, sumRgProd / denom)) : 0;
  const saturationClipPct = (satClipped / sampledPixels) * 100;

  // 3. Optional ELA spatial block variance
  let elaMeanDiff = 0;
  let elaBlockVariance = 0;
  if (recompressedRgba && recompressedRgba.length === rgba.length) {
    const elaBlockSum = new Float64Array(gridCols * gridRows);
    const elaBlockCnt = new Uint32Array(gridCols * gridRows);
    let sumEla = 0;
    let cntEla = 0;

    for (let y = 0; y < safeH; y++) {
      const by = Math.min(gridRows - 1, Math.floor((y / safeH) * gridRows));
      for (let x = 0; x < safeW; x++) {
        const bx = Math.min(gridCols - 1, Math.floor((x / safeW) * gridCols));
        const idx = (y * safeW + x) * 4;
        const d =
          (Math.abs(rgba[idx] - recompressedRgba[idx]) +
            Math.abs(rgba[idx + 1] - recompressedRgba[idx + 1]) +
            Math.abs(rgba[idx + 2] - recompressedRgba[idx + 2])) /
          3;
        sumEla += d;
        cntEla++;
        const bIdx = by * gridCols + bx;
        elaBlockSum[bIdx] += d;
        elaBlockCnt[bIdx]++;
      }
    }

    elaMeanDiff = cntEla > 0 ? sumEla / cntEla : 0;
    const eMeans: number[] = [];
    for (let b = 0; b < elaBlockSum.length; b++) {
      if (elaBlockCnt[b] > 0) eMeans.push(elaBlockSum[b] / elaBlockCnt[b]);
    }
    const avgE = eMeans.length > 0 ? eMeans.reduce((a, b) => a + b, 0) / eMeans.length : 0;
    elaBlockVariance =
      eMeans.length > 0
        ? eMeans.reduce((a, v) => a + (v - avgE) * (v - avgE), 0) / eMeans.length
        : 0;
  }

  return {
    noiseMean: Number(noiseMean.toFixed(2)),
    noiseBlockStdDev: Number(noiseBlockStdDev.toFixed(2)),
    noiseUniformityRatio: Number(noiseUniformityRatio.toFixed(3)),
    rgbMicroCorrelation: Number(rgbMicroCorrelation.toFixed(3)),
    saturationClipPct: Number(saturationClipPct.toFixed(2)),
    elaMeanDiff: Number(elaMeanDiff.toFixed(2)),
    elaBlockVariance: Number(elaBlockVariance.toFixed(2)),
    sampleWidth: safeW,
    sampleHeight: safeH,
  };
}

/**
 * Pure deterministic forensic AI-image scoring engine combining binary provenance,
 * EXIF/camera geometry coherence, C2PA signatures, and optional pixel noise/ELA metrics.
 */
export function evaluateLocalAiDetection(
  evidence: EvidenceItem,
  pixelMetrics?: LocalPixelMetrics,
): LocalAiDetectionReport {
  const signals: LocalDetectorSignal[] = [];
  const meta = evidence.metadata;
  const combinedText = [
    meta.software ?? '',
    meta.rawXmp ?? '',
    meta.cameraMake ?? '',
    meta.cameraModel ?? '',
    ...meta.entries.map((e) => `${e.tag}:${e.value}`),
    ...(meta.printableStrings ?? []).slice(0, 40),
  ].join(' ');

  // 1. C2PA & Generative AI Binary Signatures
  const aiSigMatch = combinedText.match(KNOWN_AI_GENERATOR_RE);
  if (meta.structure.hasC2pa || aiSigMatch) {
    signals.push({
      id: 'sig-c2pa-ai',
      label: 'C2PA / Generative AI Provenance Signature',
      category: 'provenance',
      score: 92,
      weight: 3.2,
      status: 'synthetic',
      finding: meta.structure.hasC2pa
        ? `C2PA / JUMBF provenance manifest detected${aiSigMatch ? ` alongside "${aiSigMatch[0]}"` : ''}. Inspect cryptographic provenance assertions for generative AI disclosure.`
        : `Metadata or binary strings reference generative AI tooling ("${aiSigMatch?.[0]}").`,
    });
  } else {
    signals.push({
      id: 'sig-c2pa-ai',
      label: 'C2PA / Generative AI Provenance Signature',
      category: 'provenance',
      score: 18,
      weight: 1.0,
      status: 'authentic',
      finding: 'No explicit C2PA generative manifest or AI generator watermark strings detected in file headers.',
    });
  }

  // 2. Aspect Ratio & Claimed Camera Sensor Coherence
  const w = evidence.width || meta.structure.width || 0;
  const h = evidence.height || meta.structure.height || 0;
  const cameraStr = `${meta.cameraMake ?? ''} ${meta.cameraModel ?? ''}`.trim();
  const isPowerOf2Square =
    w > 0 && h > 0 && w === h && [512, 768, 1024, 1536, 2048].includes(w);
  const isTypicalDiffusionDims =
    (w === 1024 && h === 1024) ||
    (w === 1024 && h === 1792) ||
    (w === 1792 && h === 1024) ||
    (w === 1200 && h === 896) ||
    (w === 896 && h === 1152) ||
    (w === 1152 && h === 896) ||
    (w === 1344 && h === 768) ||
    (w === 768 && h === 1344);

  if (w > 0 && h > 0) {
    const ratio = Math.max(w, h) / Math.min(w, h);
    if (CAMERA_NATIVE_3_2_RE.test(cameraStr) && Math.abs(ratio - 1.5) > 0.1) {
      signals.push({
        id: 'sig-aspect-camera',
        label: 'Sensor Aspect Ratio vs Claimed Camera',
        category: 'geometry',
        score: 78,
        weight: 2.0,
        status: 'synthetic',
        finding: `Image dimensions (${w}×${h}, ratio ${ratio.toFixed(2)}:1) deviate from the native 3:2 (1.50:1) sensor geometry of claimed "${cameraStr}"${isTypicalDiffusionDims ? ' and match common diffusion model latent dimensions' : ''}.`,
      });
    } else if (isPowerOf2Square || (isTypicalDiffusionDims && !meta.structure.hasExif)) {
      signals.push({
        id: 'sig-aspect-camera',
        label: 'Diffusion Latent Dimension Heuristic',
        category: 'geometry',
        score: 74,
        weight: 1.6,
        status: 'suspicious',
        finding: `Exact pixel dimensions (${w}×${h}) align with standard latent diffusion generation grids (64-pixel multiples).`,
      });
    } else {
      signals.push({
        id: 'sig-aspect-camera',
        label: 'Image Geometry & Aspect Coherence',
        category: 'geometry',
        score: 22,
        weight: 0.9,
        status: 'authentic',
        finding: `Dimensions (${w}×${h}, ratio ${ratio.toFixed(2)}:1) are consistent with standard photographic crops or camera sensors.`,
      });
    }
  }

  // 3. Camera EXIF Optical Telemetry Completeness
  const hasOpticalTags = meta.entries.some((entry) =>
    /^(ExposureTime|FNumber|ISOSpeedRatings|FocalLength)$/i.test(entry.tag),
  );
  if (meta.structure.hasExif && meta.cameraModel && hasOpticalTags) {
    const edited = /photoshop|lightroom|gimp|canva|snapseed/i.test(meta.software ?? '');
    signals.push({
      id: 'sig-exif-optical',
      label: 'Camera Optical & EXIF Completeness',
      category: 'metadata',
      score: edited ? 42 : 16,
      weight: 1.2,
      status: edited ? 'neutral' : 'authentic',
      finding: edited
        ? `Full optical EXIF present (${cameraStr}) alongside post-processing software (${meta.software}). Note: EXIF headers can be transplanted onto synthetic images.`
        : `Consistent camera hardware and optical exposure telemetry (${cameraStr}) without post-processing editors.`,
    });
  } else if (!meta.structure.hasExif) {
    signals.push({
      id: 'sig-exif-optical',
      label: 'Camera Optical & EXIF Completeness',
      category: 'metadata',
      score: 56,
      weight: 1.1,
      status: 'suspicious',
      finding:
        'EXIF camera metadata is absent. Both AI image generators and social messaging platforms (WhatsApp/X/Discord) output EXIF-free files.',
    });
  } else {
    signals.push({
      id: 'sig-exif-optical',
      label: 'Camera Optical & EXIF Completeness',
      category: 'metadata',
      score: 48,
      weight: 1.0,
      status: 'neutral',
      finding: 'Partial EXIF segment found, missing complete optical shutter/aperture/ISO telemetry.',
    });
  }

  // 4. Embedded EXIF Thumbnail Cross-Check
  if (meta.embeddedThumbnail && w > 0 && h > 0 && meta.embeddedThumbnail.width && meta.embeddedThumbnail.height) {
    const mainRatio = w / h;
    const thumbRatio = meta.embeddedThumbnail.width / meta.embeddedThumbnail.height;
    const mismatch = Math.abs(mainRatio - thumbRatio) / Math.max(mainRatio, 0.01);
    if (mismatch > 0.08) {
      signals.push({
        id: 'sig-thumb-check',
        label: 'EXIF IFD1 Thumbnail Consistency',
        category: 'metadata',
        score: 72,
        weight: 1.4,
        status: 'suspicious',
        finding: `Embedded IFD1 thumbnail (${meta.embeddedThumbnail.width}×${meta.embeddedThumbnail.height}) differs in aspect ratio from the main image (${w}×${h}), suggesting post-capture cropping or compositing.`,
      });
    } else {
      signals.push({
        id: 'sig-thumb-check',
        label: 'EXIF IFD1 Thumbnail Consistency',
        category: 'metadata',
        score: 26,
        weight: 0.7,
        status: 'authentic',
        finding: `Embedded IFD1 camera thumbnail (${meta.embeddedThumbnail.width}×${meta.embeddedThumbnail.height}) matches main image framing.`,
      });
    }
  }

  // 5. Pixel-Level Noise Floor & Spectral Analysis (when decoded pixels are available)
  if (pixelMetrics) {
    // High-frequency sensor noise analysis
    let noiseScore = 34;
    let noiseStatus: LocalDetectorSignal['status'] = 'neutral';
    let noiseFinding = `Mean Laplacian noise residual is ${pixelMetrics.noiseMean} (spatial variance ratio ${pixelMetrics.noiseUniformityRatio}).`;

    if (pixelMetrics.noiseMean < 8.5 || pixelMetrics.noiseUniformityRatio < 0.22) {
      noiseScore = 76;
      noiseStatus = 'suspicious';
      noiseFinding = `Unusually smooth or spatially uniform noise residual (mean ${pixelMetrics.noiseMean}, uniformity ${pixelMetrics.noiseUniformityRatio}) — characteristic of diffusion denoising or heavy AI upscaling.`;
    } else if (pixelMetrics.noiseMean > 24 && pixelMetrics.noiseUniformityRatio > 0.35) {
      noiseScore = 24;
      noiseStatus = 'authentic';
      noiseFinding = `Natural spatially varying high-frequency sensor grain detected (mean ${pixelMetrics.noiseMean}, variance ratio ${pixelMetrics.noiseUniformityRatio}).`;
    }

    signals.push({
      id: 'sig-noise-floor',
      label: 'Sensor Noise Floor & Spatial Variance',
      category: 'noise',
      score: noiseScore,
      weight: 1.5,
      status: noiseStatus,
      finding: noiseFinding,
    });

    // Cross-channel micro-correlation & saturation profile
    let spectralScore = 32;
    let spectralStatus: LocalDetectorSignal['status'] = 'neutral';
    let spectralFinding = `Adjacent RGB micro-correlation is ${pixelMetrics.rgbMicroCorrelation}; vivid highlight clipping ${pixelMetrics.saturationClipPct}%.`;
    if (pixelMetrics.rgbMicroCorrelation > 0.965 || pixelMetrics.saturationClipPct > 3.5) {
      spectralScore = 68;
      spectralStatus = 'suspicious';
      spectralFinding = `High inter-channel smoothness (r=${pixelMetrics.rgbMicroCorrelation}) or synthetic vivid highlight clipping (${pixelMetrics.saturationClipPct}%) often observed in generative diffusion decoders.`;
    } else if (pixelMetrics.rgbMicroCorrelation < 0.88) {
      spectralScore = 22;
      spectralStatus = 'authentic';
      spectralFinding = `Independent Bayer chroma micro-variance (r=${pixelMetrics.rgbMicroCorrelation}) aligns with optical digital camera demosaicing.`;
    }

    signals.push({
      id: 'sig-spectral-chroma',
      label: 'Chroma Micro-Correlation & Saturation',
      category: 'spectral',
      score: spectralScore,
      weight: 1.1,
      status: spectralStatus,
      finding: spectralFinding,
    });

    // ELA spatial block consistency (inpainting vs full-frame consistency)
    if (pixelMetrics.elaMeanDiff > 0) {
      let elaScore = 30;
      let elaStatus: LocalDetectorSignal['status'] = 'neutral';
      let elaFinding = `Mean ELA differential is ${pixelMetrics.elaMeanDiff} with spatial block variance ${pixelMetrics.elaBlockVariance}.`;

      if (pixelMetrics.elaBlockVariance > 18) {
        elaScore = 75;
        elaStatus = 'suspicious';
        elaFinding = `High localized ELA block variance (${pixelMetrics.elaBlockVariance}) indicates mismatched compression zones — strong indicator of localized AI inpainting or splicing.`;
      } else if (pixelMetrics.elaMeanDiff < 2.2 && pixelMetrics.elaBlockVariance < 1.5) {
        elaScore = 54;
        elaStatus = 'neutral';
        elaFinding = `Very uniform low-variance JPEG compression profile (mean ${pixelMetrics.elaMeanDiff}, var ${pixelMetrics.elaBlockVariance}) — consistent with either single-pass synthetic output or clean camera JPEG.`;
      }

      signals.push({
        id: 'sig-ela-variance',
        label: 'ELA Spatial Block Consistency',
        category: 'compression',
        score: elaScore,
        weight: 1.2,
        status: elaStatus,
        finding: elaFinding,
      });
    }
  }

  // Weighted composite probability
  let weightedSum = 0;
  let weightTotal = 0;
  for (const s of signals) {
    weightedSum += s.score * s.weight;
    weightTotal += s.weight;
  }
  const syntheticProbabilityPct = Math.max(
    1,
    Math.min(99, Math.round(weightTotal > 0 ? weightedSum / weightTotal : 50)),
  );

  // Determine verdict
  const hasHighElaVariance = Boolean(pixelMetrics && pixelMetrics.elaBlockVariance > 18);
  let verdict: AiDetectorVerdict = 'Inconclusive';
  if (syntheticProbabilityPct >= 66) {
    verdict = hasHighElaVariance && !meta.structure.hasC2pa
      ? 'AI-Edited / Inpainted'
      : 'Likely AI-Generated';
  } else if (syntheticProbabilityPct <= 36) {
    verdict = 'Likely Authentic Camera';
  } else if (hasHighElaVariance) {
    verdict = 'AI-Edited / Inpainted';
  }

  const confidence: 'High' | 'Medium' | 'Low' =
    meta.structure.hasC2pa || Boolean(aiSigMatch) || syntheticProbabilityPct >= 78 || syntheticProbabilityPct <= 24
      ? 'High'
      : pixelMetrics
        ? 'Medium'
        : 'Low';

  const topSynthetic = [...signals]
    .filter((s) => s.score >= 60)
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map((s) => s.label);

  const summary =
    verdict === 'Likely AI-Generated'
      ? `Local forensic signals indicate elevated synthetic probability (${syntheticProbabilityPct}%)${topSynthetic.length > 0 ? ` driven by ${topSynthetic.join(' and ')}` : ''}. Run Deep Vision AI Audit below to inspect semantic anomalies (text, clocks, reflections, anatomy).`
      : verdict === 'AI-Edited / Inpainted'
        ? `Localized compression or framing anomalies (${syntheticProbabilityPct}% risk) suggest partial retouching, splicing, or generative inpainting. Cross-check with the ELA Color Tamper Mask.`
        : verdict === 'Likely Authentic Camera'
          ? `Local provenance, optical EXIF, and pixel statistics align with an authentic camera photograph (${syntheticProbabilityPct}% synthetic risk). Run Deep Vision AI Audit for visual physics verification.`
          : `Local metadata and pixel signals are mixed (${syntheticProbabilityPct}% synthetic risk), often caused by social-media recompression. Run Deep Vision AI Audit for semantic visual verification.`;

  return {
    syntheticProbabilityPct,
    verdict,
    confidence,
    signals,
    pixelMetrics,
    summary,
    analyzedAt: new Date().toISOString(),
  };
}

/**
 * Sanitizes and normalizes server-side Deep Vision AI Image Detector JSON responses.
 */
export function normalizeDeepAiDetectorResult(
  raw: Record<string, unknown>,
  modelUsed: string,
  provider?: 'gemini' | 'groq-fallback',
): DeepAiDetectorResult {
  const clampPct = (val: unknown, fallback = 50): number => {
    const n = typeof val === 'number' ? val : Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(0, Math.min(100, Math.round(n)));
  };

  const pct = clampPct(raw.aiProbabilityPct, 50);
  const rawVerdict = typeof raw.verdict === 'string' ? raw.verdict.trim() : '';
  const verdict: AiDetectorVerdict =
    rawVerdict === 'Likely AI-Generated' ||
    rawVerdict === 'AI-Edited / Inpainted' ||
    rawVerdict === 'Likely Authentic Camera' ||
    rawVerdict === 'Inconclusive'
      ? rawVerdict
      : pct >= 66
        ? 'Likely AI-Generated'
        : pct <= 35
          ? 'Likely Authentic Camera'
          : 'Inconclusive';

  const rawConf = typeof raw.confidence === 'string' ? raw.confidence.trim() : '';
  const confidence: 'High' | 'Medium' | 'Low' =
    rawConf === 'High' || rawConf === 'Medium' || rawConf === 'Low' ? rawConf : 'Medium';

  const validCats = new Set<DeepAiDetectorArtifact['category']>([
    'Typography & Clocks',
    'Anatomy & Faces',
    'Lighting & Shadows',
    'Geometry & Physics',
    'Textures & Noise',
    'Metadata & Provenance',
  ]);

  const visualArtifacts: DeepAiDetectorArtifact[] = Array.isArray(raw.visualArtifacts)
    ? raw.visualArtifacts
        .filter((a): a is Record<string, unknown> => Boolean(a && typeof a === 'object'))
        .map((a) => {
          const catStr = String(a.category ?? '').trim() as DeepAiDetectorArtifact['category'];
          const sevStr = String(a.severity ?? 'medium').toLowerCase();
          return {
            category: validCats.has(catStr) ? catStr : 'Geometry & Physics',
            region: String(a.region ?? 'Global scene').trim() || 'Global scene',
            finding: String(a.finding ?? '').trim(),
            severity: (sevStr === 'high' || sevStr === 'low' ? sevStr : 'medium') as
              | 'high'
              | 'medium'
              | 'low',
          };
        })
        .filter((a) => a.finding.length > 0)
        .slice(0, 12)
    : [];

  const toStringList = (v: unknown): string[] =>
    Array.isArray(v)
      ? v
          .map((x) => String(x ?? '').trim())
          .filter(Boolean)
          .slice(0, 8)
      : [];

  return {
    aiProbabilityPct: pct,
    verdict,
    suspectedGeneratorFamily:
      typeof raw.suspectedGeneratorFamily === 'string' && raw.suspectedGeneratorFamily.trim()
        ? raw.suspectedGeneratorFamily.trim()
        : verdict === 'Likely Authentic Camera'
          ? 'Optical Digital Camera'
          : 'Unattributed / Mixed',
    confidence,
    summary:
      typeof raw.summary === 'string' && raw.summary.trim()
        ? raw.summary.trim()
        : 'Vision AI authenticity inspection completed.',
    visualArtifacts,
    authenticityIndicators: toStringList(raw.authenticityIndicators),
    recommendedVerificationSteps: toStringList(raw.recommendedVerificationSteps),
    modelUsed,
    provider,
    analyzedAt: new Date().toISOString(),
  };
}
