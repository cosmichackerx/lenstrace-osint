import type { EvidenceItem, ExtractedOsintEntity, OcrExtractionResult } from '../types/osint';

export interface EntityQuickPivot {
  platform: string;
  url: string;
}

function addUnique(
  list: ExtractedOsintEntity[],
  seen: Set<string>,
  entry: ExtractedOsintEntity,
) {
  const cleanVal = entry.value.trim();
  if (!cleanVal || cleanVal.length < 2) return;
  const key = `${entry.type}:${cleanVal.toLowerCase()}`;
  if (seen.has(key)) return;
  seen.add(key);
  list.push({ ...entry, value: cleanVal });
}

/**
 * Deterministic client-side OSINT entity parser that mines visible OCR text,
 * manual analyst transcripts, or embedded metadata strings for actionable leads:
 * IDs/CNICs/serials, emails, URLs, handles, hashtags, phones, dates, addresses, and organizations.
 */
export function extractDeterministicEntities(rawText: string): ExtractedOsintEntity[] {
  const entities: ExtractedOsintEntity[] = [];
  const seen = new Set<string>();
  const text = rawText.trim();
  if (!text) return entities;

  // 1. URLs
  for (const m of text.matchAll(/https?:\/\/[^\s"'<>()]+/gi)) {
    addUnique(entities, seen, {
      type: 'url',
      value: m[0].replace(/[.,;]+$/, ''),
      context: 'Direct URL detected in text',
    });
  }

  // 2. Emails
  for (const m of text.matchAll(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g)) {
    addUnique(entities, seen, {
      type: 'contact',
      value: m[0],
      context: 'Email address',
    });
  }

  // 3. National IDs / CNICs / Serial / MIS IDs (e.g. 15101-4223390-3, MIS ID # 43528, ID: ABC-1234)
  for (const m of text.matchAll(/\b\d{5}-\d{7}-\d\b/g)) {
    addUnique(entities, seen, {
      type: 'identifier',
      value: m[0],
      context: 'National ID / CNIC pattern',
    });
  }
  for (const m of text.matchAll(/\b(?:MIS\s*ID|ID|CNIC|REG|ROLL|NO|SERIAL|PASSPORT|LICENSE)\s*[#:\-]*\s*([A-Z0-9-]{4,20})\b/gi)) {
    const val = m[1]?.trim();
    if (val && /\d/.test(val) && !seen.has(`identifier:${val.toLowerCase()}`)) {
      addUnique(entities, seen, {
        type: 'identifier',
        value: m[0].replace(/\s+/g, ' ').trim(),
        context: 'Document / registration identifier',
      });
    }
  }

  // 4. Phone numbers (international or regional formatted)
  for (const m of text.matchAll(/(?:\+\d{1,3}[\s-]?)?(?:\(\d{2,4}\)[\s-]?)?\b\d{3,4}[\s-]\d{3,4}(?:[\s-]\d{2,4})?\b/g)) {
    const digits = m[0].replace(/\D/g, '');
    if (digits.length >= 9 && digits.length <= 15 && !/^\d{5}-\d{7}-\d$/.test(m[0])) {
      addUnique(entities, seen, {
        type: 'contact',
        value: m[0].trim(),
        context: 'Telephone / contact number',
      });
    }
  }

  // 5. Explicit Dates (DD-MM-YYYY, YYYY-MM-DD, YYYY/MM/DD, Spring-2025/2029)
  for (const m of text.matchAll(/\b(?:\d{4}[-/]\d{2}[-/]\d{2}|\d{2}[-/]\d{2}[-/]\d{4}|(?:Spring|Fall|Autumn|Winter|Summer)[-\s]\d{4}(?:\/\d{4})?)\b/gi)) {
    addUnique(entities, seen, {
      type: 'date',
      value: m[0],
      context: 'Printed date or validity term',
    });
  }

  // 6. Social handles & hashtags
  for (const m of text.matchAll(/(?:^|[\s(])(@[a-zA-Z0-9_.]{3,30})\b/g)) {
    addUnique(entities, seen, {
      type: 'contact',
      value: m[1],
      context: 'Social media handle',
    });
  }
  for (const m of text.matchAll(/(?:^|[\s(])(#[a-zA-Z0-9_]{2,32})\b/g)) {
    addUnique(entities, seen, {
      type: 'signage',
      value: m[1],
      context: 'Hashtag',
    });
  }

  // 7. Labeled fields commonly found on IDs, badges, shipping labels, and documents
  const fieldPatterns: Array<{ re: RegExp; type: ExtractedOsintEntity['type']; ctx: string }> = [
    {
      re: /(?:Father'?s?[ \t]*Name|Full[ \t]*Name|Name|Holder)[ \t]*[:\-]?[ \t]*([A-Z][a-zA-Z.'-]+(?:[ \t]+[A-Z][a-zA-Z.'-]+){0,3})/g,
      type: 'person',
      ctx: 'Named person field',
    },
    {
      re: /(?:Postal\s*Address|Address|Location|Residence)\s*[:\-]?\s*([^\n]{8,95})/gi,
      type: 'address',
      ctx: 'Printed postal address',
    },
    {
      re: /\b([A-Z][A-Za-z&.,\s]{2,60}(?:University|Institute|College|Corporation|Authority|Ministry|Hospital|Station|HBF|Port|Terminal|Bank|Ltd|Inc|Agency))\b/g,
      type: 'organization',
      ctx: 'Institution / organization name',
    },
    {
      re: /\b(MAERSK\s+[A-Z0-9]+|MSC\s+[A-Z0-9]+|CMA\s+CGM\s+[A-Z0-9]+|EVER\s+[A-Z0-9]+)\b/g,
      type: 'vehicle_or_vessel',
      ctx: 'Maritime vessel / carrier marking',
    },
  ];

  for (const pat of fieldPatterns) {
    for (const m of text.matchAll(pat.re)) {
      const captured = (m[1] ?? m[0]).replace(/\s+/g, ' ').trim();
      if (captured.length >= 3) {
        addUnique(entities, seen, {
          type: pat.type,
          value: captured,
          context: pat.ctx,
        });
      }
    }
  }

  // 8. Standalone high-signal capitalized phrases / signage lines (if short & non-noisy)
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 4 && l.length <= 64);

  for (const line of lines) {
    if (
      /^[A-Z0-9][A-Z0-9\s.&'/-]{3,42}$/.test(line) &&
      /[A-Z]{2,}/.test(line) &&
      !/^(EXPIRY|DATE|NAME|ADDRESS|ISSUING|AUTHORITY)$/.test(line)
    ) {
      addUnique(entities, seen, {
        type: 'signage',
        value: line,
        context: 'Prominent header / signage text',
      });
    }
  }

  return entities;
}

/**
 * Merges Vision OCR structured output with deterministic regex entities so nothing is missed.
 */
export function mergeOcrWithDeterministic(
  ocr: Partial<OcrExtractionResult>,
  rawTextOverride?: string,
): OcrExtractionResult {
  const fullText = (rawTextOverride ?? ocr.fullText ?? '').trim();
  const mergedEntities: ExtractedOsintEntity[] = [];
  const seen = new Set<string>();

  for (const e of ocr.entities ?? []) {
    addUnique(mergedEntities, seen, e);
  }
  for (const e of extractDeterministicEntities(fullText)) {
    addUnique(mergedEntities, seen, e);
  }

  const exactPhrases = new Set<string>(
    (ocr.suggestedExactPhrases ?? []).map((p) => p.trim()).filter(Boolean),
  );
  for (const e of mergedEntities) {
    if (
      ['organization', 'identifier', 'person', 'address', 'vehicle_or_vessel', 'signage'].includes(
        e.type,
      ) &&
      exactPhrases.size < 6
    ) {
      exactPhrases.add(e.value);
    }
  }

  const inferredPlace =
    ocr.suggestedPlace?.trim() ||
    mergedEntities.find((e) => e.type === 'address' || e.type === 'location')?.value ||
    '';

  const inferredKeywords =
    ocr.suggestedKeywords?.trim() ||
    Array.from(exactPhrases)
      .slice(0, 3)
      .join(' ') ||
    fullText
      .split(/\s+/)
      .filter((w) => w.length > 3)
      .slice(0, 8)
      .join(' ');

  return {
    fullText,
    languages: ocr.languages?.length ? ocr.languages : ['Detected from text'],
    entities: mergedEntities,
    suggestedKeywords: inferredKeywords,
    suggestedExactPhrases: Array.from(exactPhrases),
    suggestedPlace: inferredPlace,
    visualClues: ocr.visualClues ?? [],
    source: ocr.source ?? 'manual',
    extractedAt: ocr.extractedAt ?? new Date().toISOString(),
  };
}

/**
 * Generates direct OSINT pivot links tailored to a specific extracted text entity.
 */
export function buildEntityQuickPivots(entity: ExtractedOsintEntity): EntityQuickPivot[] {
  const q = `"${entity.value}"`;
  const encQ = encodeURIComponent(q);
  const encRaw = encodeURIComponent(entity.value);

  const pivots: EntityQuickPivot[] = [
    { platform: 'Google', url: `https://www.google.com/search?q=${encQ}` },
    { platform: 'Bing', url: `https://www.bing.com/search?q=${encQ}` },
    { platform: 'Yandex', url: `https://yandex.com/search/?text=${encQ}` },
    { platform: 'DuckDuckGo', url: `https://duckduckgo.com/?q=${encQ}` },
  ];

  if (entity.type === 'address' || entity.type === 'location' || entity.type === 'organization') {
    pivots.push({
      platform: 'Google Maps',
      url: `https://www.google.com/maps/search/?api=1&query=${encRaw}`,
    });
    pivots.push({
      platform: 'OSM',
      url: `https://www.openstreetmap.org/search?query=${encRaw}`,
    });
  }

  if (entity.type === 'person' || entity.type === 'organization') {
    pivots.push({
      platform: 'LinkedIn',
      url: `https://www.google.com/search?q=${encodeURIComponent(`site:linkedin.com ${q}`)}`,
    });
    pivots.push({
      platform: 'Facebook',
      url: `https://www.google.com/search?q=${encodeURIComponent(`site:facebook.com ${q}`)}`,
    });
    pivots.push({
      platform: 'X',
      url: `https://x.com/search?q=${encQ}&f=live`,
    });
  }

  if (entity.type === 'vehicle_or_vessel') {
    pivots.push({
      platform: 'MarineTraffic',
      url: `https://www.google.com/search?q=${encodeURIComponent(`site:marinetraffic.com OR site:vesselfinder.com ${q}`)}`,
    });
  }

  if (entity.type === 'identifier' || entity.type === 'contact') {
    pivots.push({
      platform: 'Social Dork',
      url: `https://www.google.com/search?q=${encodeURIComponent(`(site:facebook.com OR site:instagram.com OR site:x.com OR site:t.me OR site:linkedin.com) ${q}`)}`,
    });
  }

  return pivots;
}

/**
 * Extracts a quick searchable bag of normalized tokens from an evidence item's OCR & metadata text
 * for cross-photo text correlation in Batch Mode.
 */
export function getEvidenceTextTokens(item: EvidenceItem): string[] {
  const sources = [
    item.ocr?.fullText ?? '',
    ...(item.ocr?.entities.map((e) => e.value) ?? []),
    item.metadata.headline ?? '',
    item.metadata.city ?? '',
    item.metadata.country ?? '',
    item.metadata.artist ?? '',
    ...item.metadata.keywords,
    ...item.metadata.structure.comments,
  ];
  const stop = new Set([
    'the', 'and', 'for', 'with', 'from', 'this', 'that', 'date', 'name',
    'file', 'image', 'jpeg', 'http', 'https', 'none', 'into', 'near', 'event',
  ]);
  const tokens = new Set<string>();
  for (const s of sources) {
    const words = s
      .toLowerCase()
      .split(/[^a-z0-9-]+/)
      .filter((w) => w.length >= 4 && !stop.has(w));
    for (const w of words) tokens.add(w);
  }
  return Array.from(tokens);
}
