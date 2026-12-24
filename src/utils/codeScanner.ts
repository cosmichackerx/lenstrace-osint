import type {
  CodePayloadType,
  CodeScanResult,
  DetectedCodeItem,
  EvidenceItem,
  RoiRect,
} from '../types/osint';

export interface CodeOsintPivot {
  label: string;
  url: string;
  category: 'url-intel' | 'archive' | 'product' | 'search' | 'geo';
}

const URL_REGEX = /^https?:\/\/[^\s]+$/i;
const EMAIL_REGEX = /^(?:mailto:)?[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/i;
const PHONE_REGEX = /^(?:tel:)?\+?[0-9][0-9\s().-]{6,18}[0-9]$/;
const GEO_REGEX = /^geo:(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/i;
const GTIN_REGEX = /^\d{8}$|^\d{12,14}$/;
const SERIAL_REGEX = /^[A-Z0-9]{2,6}[-_/][A-Z0-9-]{4,24}$/i;

/**
 * Classifies a decoded QR, barcode, or microtext payload and produces a concise human summary.
 */
export function classifyDecodedPayload(rawValue: string): {
  payloadType: CodePayloadType;
  summary: string;
  normalizedUrl?: string;
} {
  const trimmed = rawValue.trim();
  if (!trimmed) {
    return { payloadType: 'text', summary: 'Empty payload' };
  }

  if (URL_REGEX.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      return {
        payloadType: 'url',
        summary: `Web URL (${parsed.hostname}${parsed.pathname !== '/' ? parsed.pathname.slice(0, 32) : ''})`,
        normalizedUrl: parsed.toString(),
      };
    } catch {
      return { payloadType: 'url', summary: 'Web URL' };
    }
  }

  if (/^WIFI:/i.test(trimmed)) {
    const ssidMatch = trimmed.match(/S:([^;]*)/i);
    const secMatch = trimmed.match(/T:([^;]*)/i);
    const ssid = ssidMatch?.[1] || 'Unknown SSID';
    const sec = secMatch?.[1] || 'Open';
    return {
      payloadType: 'wifi',
      summary: `Wi-Fi network credentials (SSID: ${ssid}, Security: ${sec})`,
    };
  }

  if (/^BEGIN:VCARD/i.test(trimmed)) {
    const fnMatch = trimmed.match(/FN:([^\r\n]+)/i);
    return {
      payloadType: 'vcard',
      summary: `vCard contact${fnMatch?.[1] ? `: ${fnMatch[1].trim()}` : ''}`,
    };
  }

  const geoMatch = trimmed.match(GEO_REGEX);
  if (geoMatch) {
    return {
      payloadType: 'geo',
      summary: `Geographic URI (${geoMatch[1]}, ${geoMatch[2]})`,
    };
  }

  if (EMAIL_REGEX.test(trimmed)) {
    return {
      payloadType: 'email',
      summary: `Email address (${trimmed.replace(/^mailto:/i, '')})`,
    };
  }

  if (PHONE_REGEX.test(trimmed) && !GTIN_REGEX.test(trimmed)) {
    return {
      payloadType: 'phone',
      summary: `Telephone number (${trimmed.replace(/^tel:/i, '')})`,
    };
  }

  if (GTIN_REGEX.test(trimmed)) {
    const label =
      trimmed.length === 8
        ? 'EAN-8'
        : trimmed.length === 12
          ? 'UPC-A'
          : trimmed.length === 13
            ? 'EAN-13'
            : 'GTIN-14';
    return {
      payloadType: 'gs1_gtin',
      summary: `GS1 / Retail ${label} product code`,
    };
  }

  if (SERIAL_REGEX.test(trimmed)) {
    return {
      payloadType: 'serial',
      summary: 'Alphanumeric serial, asset tag, or tracking identifier',
    };
  }

  return {
    payloadType: 'text',
    summary: trimmed.length > 72 ? `${trimmed.slice(0, 72)}...` : trimmed,
  };
}

/**
 * Extracts hidden/embedded microtext artifacts from binary metadata strings, comments,
 * XMP packets, and low-visibility stamps without requiring an API call.
 */
export function extractHiddenMicrotextCandidates(evidence: EvidenceItem): DetectedCodeItem[] {
  const results: DetectedCodeItem[] = [];
  const seen = new Set<string>();

  const pushCandidate = (
    rawValue: string,
    format: string,
    regionHint: string,
    confidence: 'High' | 'Medium' | 'Low',
    note: string,
  ) => {
    const clean = rawValue.replace(/\s+/g, ' ').trim();
    if (!clean || clean.length < 4) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);

    const classified = classifyDecodedPayload(clean);
    results.push({
      id: `micro-${results.length + 1}-${key.slice(0, 12).replace(/[^a-z0-9]/g, '')}`,
      kind: 'microtext',
      format,
      rawValue: clean,
      payloadType: classified.payloadType,
      payloadSummary: note || classified.summary,
      regionHint,
      confidence,
      source: 'local-microtext',
    });
  };

  // 1. JPEG/PNG comments (often carry hidden watermarks, tool versions, or provenance strings)
  for (const comment of evidence.metadata.structure.comments) {
    pushCandidate(
      comment,
      'Binary Comment Marker',
      'Container COM/tEXt segment',
      'High',
      'Embedded binary comment string inside image container',
    );
  }

  // 2. High-signal printable binary strings (URLs, emails, handles, serials, watermarks, generator markers)
  const interestingStringPatterns: Array<{
    regex: RegExp;
    format: string;
    note: string;
    confidence: 'High' | 'Medium';
  }> = [
    {
      regex: /https?:\/\/[^\s"'<>]{6,140}/gi,
      format: 'Embedded Binary URL',
      note: 'URL carved from raw binary/XMP header bytes',
      confidence: 'High',
    },
    {
      regex: /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g,
      format: 'Embedded Email Stamp',
      note: 'Email identifier carved from metadata/binary payload',
      confidence: 'High',
    },
    {
      regex: /(?:c2pa|jumbf|photoshop|lightroom|midjourney|stable diffusion|dall-e|imagen|firefly|copyright|editorial archive|serial|uid)[^\n\r]{0,90}/gi,
      format: 'Provenance / Watermark Microtext',
      note: 'Hidden software, archive, or provenance marker in raw bytes',
      confidence: 'Medium',
    },
  ];

  const searchableStrings = [
    ...evidence.metadata.printableStrings.slice(0, 80),
    ...(evidence.metadata.rawXmp ? [evidence.metadata.rawXmp.slice(0, 2000)] : []),
  ];

  for (const chunk of searchableStrings) {
    for (const pattern of interestingStringPatterns) {
      const matches = chunk.match(pattern.regex);
      if (!matches) continue;
      for (const rawMatch of matches) {
        const m = rawMatch.replace(/[&"'\\).,;:\]]+$/, '').trim();
        // Ignore generic XML namespace boilerplate
        if (
          !m ||
          /w3\.org\/|ns\.adobe\.com\/|purl\.org\/|iptc\.org\/std\/|schemas\.microsoft\.com/i.test(m)
        ) {
          continue;
        }
        pushCandidate(m, pattern.format, 'Binary header / XMP stream', pattern.confidence, pattern.note);
        if (results.length >= 12) break;
      }
      if (results.length >= 12) break;
    }
    if (results.length >= 12) break;
  }

  // 3. Copyright / Artist / Serial metadata entries that act as hidden micro-stamps
  for (const entry of evidence.metadata.entries) {
    if (
      /serial|artist|copyright|owner|uniqueid|documentid|instanceid|watermark/i.test(entry.tag) &&
      entry.value.trim().length >= 4
    ) {
      pushCandidate(
        entry.value,
        `${entry.group}:${entry.tag}`,
        'EXIF / XMP / IPTC tag',
        'High',
        `Embedded ${entry.tag} identifier (${entry.group})`,
      );
    }
  }

  // 4. OCR micro-identifiers if already extracted
  if (evidence.ocr) {
    for (const ent of evidence.ocr.entities) {
      if (ent.type === 'identifier' || ent.type === 'url' || ent.type === 'contact') {
        pushCandidate(
          ent.value,
          `OCR ${ent.type.toUpperCase()}`,
          ent.context || 'Visual text layer',
          'Medium',
          `Extracted from visual text (${ent.context || ent.type})`,
        );
      }
    }
  }

  return results.slice(0, 14);
}

/**
 * Generates one-click OSINT investigation pivots for any decoded QR code, barcode, or microtext item.
 */
export function buildCodeOsintPivots(item: DetectedCodeItem): CodeOsintPivot[] {
  const val = item.rawValue.trim();
  const encoded = encodeURIComponent(val);
  const quoted = encodeURIComponent(`"${val}"`);
  const pivots: CodeOsintPivot[] = [];

  if (item.payloadType === 'url') {
    let host = val;
    try {
      host = new URL(val).hostname;
    } catch {
      // Keep raw value
    }
    pivots.push(
      {
        label: 'URLScan.io',
        url: `https://urlscan.io/search/#${encodeURIComponent(host)}`,
        category: 'url-intel',
      },
      {
        label: 'VirusTotal',
        url: `https://www.virustotal.com/gui/search/${encodeURIComponent(val)}`,
        category: 'url-intel',
      },
      {
        label: 'Wayback Archive',
        url: `https://web.archive.org/web/*/${val}`,
        category: 'archive',
      },
      {
        label: 'Archive.today',
        url: `https://archive.today/${val}`,
        category: 'archive',
      },
    );
  } else if (item.payloadType === 'gs1_gtin') {
    pivots.push(
      {
        label: 'BarcodeLookup',
        url: `https://www.barcodelookup.com/${encoded}`,
        category: 'product',
      },
      {
        label: 'OpenFoodFacts',
        url: `https://world.openfoodfacts.org/product/${encoded}`,
        category: 'product',
      },
      {
        label: 'GS1 Verified',
        url: `https://www.gs1.org/services/verified-by-gs1/results?gtin=${encoded}`,
        category: 'product',
      },
      {
        label: 'Google Exact',
        url: `https://www.google.com/search?q=${quoted}`,
        category: 'search',
      },
    );
  } else if (item.payloadType === 'geo') {
    const geoMatch = val.match(GEO_REGEX);
    if (geoMatch) {
      pivots.push(
        {
          label: 'Google Maps',
          url: `https://www.google.com/maps/search/?api=1&query=${geoMatch[1]},${geoMatch[2]}`,
          category: 'geo',
        },
        {
          label: 'OpenStreetMap',
          url: `https://www.openstreetmap.org/?mlat=${geoMatch[1]}&mlon=${geoMatch[2]}#map=17/${geoMatch[1]}/${geoMatch[2]}`,
          category: 'geo',
        },
      );
    }
  } else {
    pivots.push(
      {
        label: 'Google Exact',
        url: `https://www.google.com/search?q=${quoted}`,
        category: 'search',
      },
      {
        label: 'DuckDuckGo',
        url: `https://duckduckgo.com/?q=${quoted}`,
        category: 'search',
      },
      {
        label: 'GitHub Code',
        url: `https://github.com/search?q=${quoted}&type=code`,
        category: 'search',
      },
    );
  }

  return pivots;
}

/**
 * Merges client-side decoded codes/microtext with optional Vision AI deep-scan findings,
 * deduplicating identical payloads while preserving bounding boxes and highest confidence.
 */
export function mergeCodeScanItems(
  localItems: DetectedCodeItem[],
  aiItems: DetectedCodeItem[],
): DetectedCodeItem[] {
  const map = new Map<string, DetectedCodeItem>();

  const scoreConfidence = (c: 'High' | 'Medium' | 'Low') =>
    c === 'High' ? 3 : c === 'Medium' ? 2 : 1;

  for (const item of [...localItems, ...aiItems]) {
    const key = `${item.kind}::${item.rawValue.trim().toLowerCase()}`;
    const existing = map.get(key);
    if (!existing) {
      map.set(key, item);
    } else {
      const winner =
        scoreConfidence(item.confidence) > scoreConfidence(existing.confidence) ? item : existing;
      map.set(key, {
        ...winner,
        box: winner.box || existing.box || item.box,
      });
    }
  }

  const orderWeight = (k: DetectedCodeItem['kind']) =>
    k === 'qr' ? 0 : k === 'barcode' ? 1 : 2;

  return Array.from(map.values()).sort((a, b) => {
    const w = orderWeight(a.kind) - orderWeight(b.kind);
    if (w !== 0) return w;
    return scoreConfidence(b.confidence) - scoreConfidence(a.confidence);
  });
}

function clampBox(raw: unknown): RoiRect | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const r = raw as Record<string, unknown>;
  const x = Number(r.x);
  const y = Number(r.y);
  const width = Number(r.width);
  const height = Number(r.height);
  if (
    !Number.isFinite(x) ||
    !Number.isFinite(y) ||
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    return undefined;
  }
  return {
    x: Math.max(0, Math.min(0.98, x)),
    y: Math.max(0, Math.min(0.98, y)),
    width: Math.max(0.02, Math.min(1, width)),
    height: Math.max(0.02, Math.min(1, height)),
  };
}

/**
 * Normalizes a server-side Vision AI QR/Barcode/Microtext response into a clean CodeScanResult.
 */
export function normalizeDeepCodeScanResult(
  raw: Record<string, unknown>,
  providerUsed?: 'gemini' | 'groq-fallback',
  fallbackModel?: string,
): CodeScanResult {
  const rawItems = Array.isArray(raw.items) ? raw.items : [];
  const items: DetectedCodeItem[] = [];

  for (let idx = 0; idx < rawItems.length; idx++) {
    const entry = rawItems[idx] as Record<string, unknown>;
    if (!entry || typeof entry !== 'object') continue;
    const rawValue = typeof entry.rawValue === 'string' ? entry.rawValue.trim() : '';
    if (!rawValue) continue;

    const kindRaw = typeof entry.kind === 'string' ? entry.kind.toLowerCase() : 'microtext';
    const kind: DetectedCodeItem['kind'] =
      kindRaw === 'qr' ? 'qr' : kindRaw === 'barcode' ? 'barcode' : 'microtext';

    const confRaw = typeof entry.confidence === 'string' ? entry.confidence : 'Medium';
    const confidence: DetectedCodeItem['confidence'] =
      confRaw === 'High' || confRaw === 'Medium' || confRaw === 'Low' ? confRaw : 'Medium';

    const classified = classifyDecodedPayload(rawValue);

    items.push({
      id: `ai-code-${idx + 1}`,
      kind,
      format: typeof entry.format === 'string' && entry.format.trim() ? entry.format.trim() : kind.toUpperCase(),
      rawValue,
      payloadType: classified.payloadType,
      payloadSummary:
        typeof entry.note === 'string' && entry.note.trim() ? entry.note.trim() : classified.summary,
      regionHint:
        typeof entry.regionHint === 'string' && entry.regionHint.trim()
          ? entry.regionHint.trim()
          : 'Visual frame',
      box: clampBox(entry.box),
      confidence,
      source: 'vision-ai',
    });
  }

  return {
    items,
    summary:
      typeof raw.summary === 'string' && raw.summary.trim()
        ? raw.summary.trim()
        : items.length > 0
          ? `Vision AI detected ${items.length} code/microtext artifact(s).`
          : 'No visual QR codes, barcodes, or legible microtext detected.',
    usedVisionAi: true,
    providerUsed,
    fallbackModel,
    scannedAt: new Date().toISOString(),
  };
}
