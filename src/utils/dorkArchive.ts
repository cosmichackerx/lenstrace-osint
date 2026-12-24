import type { EvidenceItem } from '../types/osint';

export interface GeneratedDorkItem {
  id: string;
  category: 'Signage & OCR' | 'Plates & Logos' | 'Metadata & Camera' | 'File & Hash' | 'QR & URLs';
  title: string;
  query: string;
  operators: string[];
  googleUrl: string;
  bingUrl: string;
  duckDuckGoUrl: string;
  yandexUrl: string;
}

export interface DiscoverableUrlEntry {
  url: string;
  domain: string;
  source: string;
  waybackCalendarUrl: string;
  waybackLatestUrl: string;
  archiveTodayUrl: string;
  ghostArchiveUrl: string;
  urlScanUrl: string;
  googleSiteDorkUrl: string;
}

export interface FirstSeenEngineRow {
  id: string;
  engine: string;
  role: string;
  lookupUrl: string;
  observedDate: string; // YYYY-MM-DD or empty
  note: string;
}

export interface DorkModifiers {
  siteFilter: string;
  fileType: string;
  intitle: string;
  excludeTerms: string;
}

function buildSearchUrls(query: string) {
  const enc = encodeURIComponent(query);
  return {
    googleUrl: `https://www.google.com/search?q=${enc}`,
    bingUrl: `https://www.bing.com/search?q=${enc}`,
    duckDuckGoUrl: `https://duckduckgo.com/?q=${enc}`,
    yandexUrl: `https://yandex.com/search/?text=${enc}`,
  };
}

function applyDorkModifiers(baseQuery: string, modifiers?: DorkModifiers): {
  query: string;
  extraOperators: string[];
} {
  if (!modifiers) return { query: baseQuery, extraOperators: [] };
  const parts = [baseQuery.trim()];
  const ops: string[] = [];

  const site = modifiers.siteFilter.trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '');
  if (site) {
    parts.push(`site:${site}`);
    ops.push('site:');
  }
  const ft = modifiers.fileType.trim().replace(/^\./, '');
  if (ft) {
    parts.push(`filetype:${ft}`);
    ops.push('filetype:');
  }
  const intitle = modifiers.intitle.trim();
  if (intitle) {
    parts.push(intitle.includes(' ') ? `intitle:"${intitle}"` : `intitle:${intitle}`);
    ops.push('intitle:');
  }
  const excludes = modifiers.excludeTerms
    .split(/[,\s]+/)
    .map((t) => t.trim().replace(/^-+/, ''))
    .filter(Boolean);
  for (const ex of excludes.slice(0, 4)) {
    parts.push(`-${ex}`);
    if (!ops.includes('-exclude')) ops.push('-exclude');
  }

  return {
    query: parts.filter(Boolean).join(' '),
    extraOperators: ops,
  };
}

/**
 * Auto-generates targeted Google/Bing/Yandex OSINT dorks from extracted OCR text,
 * plates/signs/billboards/logos, QR payloads, camera metadata, and filenames.
 */
export function generateAutoDorksFromEvidence(
  evidence: EvidenceItem,
  modifiers?: DorkModifiers,
  customKeyword?: string,
): GeneratedDorkItem[] {
  const dorks: GeneratedDorkItem[] = [];
  const seen = new Set<string>();

  const pushDork = (
    category: GeneratedDorkItem['category'],
    title: string,
    rawQuery: string,
    baseOperators: string[],
  ) => {
    const applied = applyDorkModifiers(rawQuery, modifiers);
    const key = applied.query.toLowerCase();
    if (!applied.query || seen.has(key)) return;
    seen.add(key);

    dorks.push({
      id: `dork-${dorks.length + 1}`,
      category,
      title,
      query: applied.query,
      operators: Array.from(new Set([...baseOperators, ...applied.extraOperators])),
      ...buildSearchUrls(applied.query),
    });
  };

  const cityCountry = [evidence.metadata.city, evidence.metadata.country]
    .filter(Boolean)
    .join(' ');

  // 1. Custom analyst keyword dork if supplied
  if (customKeyword && customKeyword.trim()) {
    const kw = customKeyword.trim();
    pushDork(
      'Signage & OCR',
      'Custom Exact-Phrase Intelligence Dork',
      `"${kw}"${cityCountry ? ` "${cityCountry}"` : ''}`,
      ['"exact"'],
    );
  }

  // 2. Specialized OCR targets (license plates, storefronts, billboards, corporate logos)
  if (evidence.specializedOcr) {
    for (const item of evidence.specializedOcr.items.slice(0, 5)) {
      const clean = item.text.trim();
      if (!clean) continue;
      if (item.category === 'license_plate') {
        pushDork(
          'Plates & Logos',
          `License Plate Lookup: ${clean}`,
          `"${clean}" ("license plate" OR "registration" OR "VIN" OR "spotted")`,
          ['"exact"', 'OR'],
        );
      } else if (item.category === 'storefront_sign' || item.category === 'billboard') {
        pushDork(
          'Plates & Logos',
          `${item.category === 'billboard' ? 'Billboard' : 'Storefront'} Exact Match: ${clean}`,
          `"${clean}"${cityCountry ? ` "${cityCountry}"` : ''}`,
          ['"exact"'],
        );
      } else {
        pushDork(
          'Plates & Logos',
          `Corporate Logo / Brand Pivot: ${clean}`,
          `"${clean}" (site:linkedin.com OR site:instagram.com OR site:facebook.com)`,
          ['"exact"', 'site:', 'OR'],
        );
      }
    }
  }

  // 3. OCR suggested exact phrases & signage
  if (evidence.ocr) {
    for (const phrase of evidence.ocr.suggestedExactPhrases.slice(0, 3)) {
      if (phrase.trim().length >= 3) {
        pushDork(
          'Signage & OCR',
          `OCR Exact Signage Phrase`,
          `"${phrase.trim()}"${evidence.ocr.suggestedPlace ? ` "${evidence.ocr.suggestedPlace}"` : ''}`,
          ['"exact"'],
        );
      }
    }
  }

  // 4. QR / Barcode / Microtext URL or serial dorks
  if (evidence.codeScan) {
    for (const code of evidence.codeScan.items.slice(0, 4)) {
      if (code.payloadType === 'url') {
        try {
          const u = new URL(code.rawValue);
          pushDork(
            'QR & URLs',
            `QR Domain Subdomain & Document Sweep (${u.hostname})`,
            `site:${u.hostname} (filetype:pdf OR filetype:xlsx OR inurl:admin OR inurl:api)`,
            ['site:', 'filetype:', 'inurl:'],
          );
        } catch {
          pushDork('QR & URLs', 'Decoded URL Mention Sweep', `"${code.rawValue}"`, ['"exact"']);
        }
      } else {
        pushDork(
          'QR & URLs',
          `Decoded ${code.kind.toUpperCase()} Payload Sweep`,
          `"${code.rawValue}"`,
          ['"exact"'],
        );
      }
    }
  }

  // 5. Metadata / Camera / Author / Headline dorks
  if (evidence.metadata.headline || evidence.metadata.keywords.length > 0) {
    const lead = evidence.metadata.headline || evidence.metadata.keywords.slice(0, 3).join(' ');
    pushDork(
      'Metadata & Camera',
      'IPTC Headline & Location News Archive',
      `"${lead}"${cityCountry ? ` "${cityCountry}"` : ''}`,
      ['"exact"'],
    );
  }

  if (evidence.metadata.artist || evidence.metadata.copyright) {
    const credit = evidence.metadata.artist || evidence.metadata.copyright || '';
    pushDork(
      'Metadata & Camera',
      'Photographer / Copyright Attribution Sweep',
      `"${credit}" ("photo" OR "credit" OR "flickr" OR "getty" OR "alamy")`,
      ['"exact"', 'OR'],
    );
  }

  if (evidence.metadata.cameraModel) {
    pushDork(
      'Metadata & Camera',
      'Camera Model + Location Photo Corroboration',
      `"${evidence.metadata.cameraModel}"${cityCountry ? ` "${cityCountry}"` : ''} (site:flickr.com OR site:commons.wikimedia.org)`,
      ['"exact"', 'site:', 'OR'],
    );
  }

  // 6. Original filename & SHA-256 hash sweep
  const stem = evidence.name.replace(/\.[^.]+$/, '');
  if (stem.length >= 4) {
    pushDork(
      'File & Hash',
      'Exact Filename & Index Sweep',
      `"${evidence.name}" OR "${stem}"`,
      ['"exact"', 'OR'],
    );
  }

  pushDork(
    'File & Hash',
    'Cryptographic SHA-256 / MD5 Threat & Leak Check',
    `"${evidence.hashes.sha256}" OR "${evidence.hashes.md5}"`,
    ['"exact"', 'OR'],
  );

  return dorks;
}

/**
 * Builds Wayback Machine, Archive.today, Ghostarchive, and URLScan snapshot links for any URL.
 */
export function buildArchiveSnapshotLinks(rawUrl: string, source: string): DiscoverableUrlEntry | null {
  let trimmed = rawUrl.trim();
  if (!trimmed) return null;
  if (!/^https?:\/\//i.test(trimmed)) {
    if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)) {
      trimmed = `https://${trimmed}`;
    } else {
      return null;
    }
  }
  try {
    const parsed = new URL(trimmed);
    const full = parsed.toString();
    return {
      url: full,
      domain: parsed.hostname,
      source,
      waybackCalendarUrl: `https://web.archive.org/web/*/${full}`,
      waybackLatestUrl: `https://web.archive.org/web/2/${full}`,
      archiveTodayUrl: `https://archive.today/${full}`,
      ghostArchiveUrl: `https://ghostarchive.org/search?term=${encodeURIComponent(full)}`,
      urlScanUrl: `https://urlscan.io/search/#${encodeURIComponent(parsed.hostname)}`,
      googleSiteDorkUrl: `https://www.google.com/search?q=${encodeURIComponent(`site:${parsed.hostname}`)}`,
    };
  } catch {
    return null;
  }
}

/**
 * Harvests all discoverable URLs from remote source, QR codes, OCR text, and binary/XMP strings.
 */
export function extractDiscoverableUrls(evidence: EvidenceItem, queue: EvidenceItem[]): DiscoverableUrlEntry[] {
  const entries: DiscoverableUrlEntry[] = [];
  const seen = new Set<string>();

  const add = (raw: string, source: string) => {
    const built = buildArchiveSnapshotLinks(raw, source);
    if (!built) return;
    const key = built.url.toLowerCase();
    if (seen.has(key)) return;
    // Skip XML schema namespace boilerplate
    if (/w3\.org|ns\.adobe\.com|purl\.org|iptc\.org|schemas\.microsoft\.com/i.test(built.domain)) {
      return;
    }
    seen.add(key);
    entries.push(built);
  };

  const urlRegex = /https?:\/\/[^\s"'<>)]{6,160}/gi;

  for (const item of [evidence, ...queue.filter((q) => q.id !== evidence.id)]) {
    if (item.remoteUrl) {
      add(item.remoteUrl, `Source URL (${item.name})`);
    }
    if (item.codeScan) {
      for (const c of item.codeScan.items) {
        if (c.payloadType === 'url') {
          add(c.rawValue, `Decoded ${c.kind.toUpperCase()} (${item.name})`);
        }
      }
    }
    if (item.ocr?.fullText) {
      for (const match of item.ocr.fullText.match(urlRegex) || []) {
        add(match.replace(/[&"'\\).,;:\]]+$/, ''), `OCR Transcript (${item.name})`);
      }
    }
    for (const s of item.metadata.printableStrings.slice(0, 60)) {
      for (const match of s.match(urlRegex) || []) {
        add(match.replace(/[&"'\\).,;:\]]+$/, ''), `Binary/XMP Header (${item.name})`);
      }
    }
  }

  return entries.slice(0, 12);
}

/**
 * Builds an analyst First-Seen Timeline template across major reverse-image and web archive engines
 * and flags potential backdating/recycling when any indexed date predates the claimed EXIF capture date.
 */
export function buildFirstSeenTimelineTemplate(evidence: EvidenceItem): FirstSeenEngineRow[] {
  const encodedUrl = evidence.remoteUrl ? encodeURIComponent(evidence.remoteUrl) : '';
  return [
    {
      id: 'tineye',
      engine: 'TinEye (Oldest Crawl Sort)',
      role: 'Earliest exact/modified web crawl timestamp',
      lookupUrl: encodedUrl
        ? `https://tineye.com/search?url=${encodedUrl}&sort=crawl_date&order=asc`
        : 'https://tineye.com/',
      observedDate: '',
      note: 'Sort by Oldest to detect recycled media predating claimed capture.',
    },
    {
      id: 'google-lens',
      engine: 'Google Lens / Exact Matches',
      role: 'News articles, blogs & social repost dates',
      lookupUrl: encodedUrl
        ? `https://lens.google.com/uploadbyurl?url=${encodedUrl}`
        : 'https://lens.google.com/',
      observedDate: '',
      note: 'Inspect "Exact matches" tab and sort publication dates.',
    },
    {
      id: 'yandex',
      engine: 'Yandex Visual Search',
      role: 'Cross-border & Eastern European/Eurasian reposts',
      lookupUrl: encodedUrl
        ? `https://yandex.com/images/search?rpt=imageview&url=${encodedUrl}`
        : 'https://yandex.com/images/',
      observedDate: '',
      note: 'Often catches cropped or filtered copies missed by Western indices.',
    },
    {
      id: 'wayback',
      engine: 'Wayback Machine CDX',
      role: 'First archived HTTP capture of source URL',
      lookupUrl: evidence.remoteUrl
        ? `https://web.archive.org/web/*/${evidence.remoteUrl}`
        : 'https://web.archive.org/',
      observedDate: '',
      note: 'Verify earliest snapshot date and HTTP Last-Modified header.',
    },
  ];
}

/**
 * Evaluates whether any logged First-Seen web index date predates the EXIF capture timestamp.
 */
export function evaluateFirstSeenContradiction(
  exifDateTimeOriginal: string | undefined,
  rows: FirstSeenEngineRow[],
): {
  exifDateIso: string | null;
  earliestWebDate: string | null;
  earliestEngine: string | null;
  status: 'unlogged' | 'consistent' | 'predates-exif-anomaly';
  summary: string;
} {
  let exifDateIso: string | null = null;
  if (exifDateTimeOriginal) {
    const m = exifDateTimeOriginal.match(/(\d{4})[:-](\d{2})[:-](\d{2})/);
    if (m) exifDateIso = `${m[1]}-${m[2]}-${m[3]}`;
  }

  const logged = rows
    .filter((r) => /^\d{4}-\d{2}-\d{2}$/.test(r.observedDate.trim()))
    .sort((a, b) => a.observedDate.localeCompare(b.observedDate));

  if (logged.length === 0) {
    return {
      exifDateIso,
      earliestWebDate: null,
      earliestEngine: null,
      status: 'unlogged',
      summary: exifDateIso
        ? `EXIF claims capture on ${exifDateIso}. Log earliest crawl dates from TinEye/Wayback below to check for recycled or backdated media.`
        : 'No EXIF capture date present. Log earliest crawl dates across reverse engines to establish first-seen provenance.',
    };
  }

  const earliest = logged[0];
  if (exifDateIso && earliest.observedDate < exifDateIso) {
    return {
      exifDateIso,
      earliestWebDate: earliest.observedDate,
      earliestEngine: earliest.engine,
      status: 'predates-exif-anomaly',
      summary: `CONTRADICTION: ${earliest.engine} indexed this image on ${earliest.observedDate}, which PREDATES the claimed EXIF timestamp (${exifDateIso}). Metadata is likely altered or recycled.`,
    };
  }

  return {
    exifDateIso,
    earliestWebDate: earliest.observedDate,
    earliestEngine: earliest.engine,
    status: 'consistent',
    summary: exifDateIso
      ? `Consistent chronology: earliest logged web appearance (${earliest.observedDate} via ${earliest.engine}) is on or after EXIF capture (${exifDateIso}).`
      : `Earliest confirmed web appearance logged on ${earliest.observedDate} via ${earliest.engine}.`,
  };
}
