import type {
  SpecializedOcrCategory,
  SpecializedOcrItem,
  SpecializedOcrResult,
} from '../types/osint';

export interface SpecializedLookupPivot {
  platform: string;
  url: string;
  purpose: string;
}

export const SPECIALIZED_CATEGORY_META: Record<
  SpecializedOcrCategory,
  { label: string; shortLabel: string; description: string }
> = {
  license_plate: {
    label: 'Vehicle License Plates',
    shortLabel: 'License Plates',
    description: 'Registration numbers, country/state bands, fleet decals, and partial blurred plate reads',
  },
  storefront_sign: {
    label: 'Storefront & Street Signs',
    shortLabel: 'Storefront Signs',
    description: 'Shop fascias, station names, municipal signs, restaurants, hotels, and street plaques',
  },
  billboard: {
    label: 'Billboards & Ad Banners',
    shortLabel: 'Billboards',
    description: 'Outdoor advertising copy, campaign slogans, sponsor numbers, and transit posters',
  },
  corporate_logo: {
    label: 'Corporate & Brand Logos',
    shortLabel: 'Corporate Logos',
    description: 'Company emblems, shipping carriers, transit operators, banks, and manufacturer marks',
  },
};

function addUniqueItem(
  list: SpecializedOcrItem[],
  seen: Set<string>,
  item: SpecializedOcrItem,
) {
  const cleanText = item.text.trim();
  if (cleanText.length < 2) return;
  const key = `${item.category}:${cleanText.toLowerCase()}`;
  if (seen.has(key)) return;
  seen.add(key);
  list.push({ ...item, text: cleanText });
}

const KNOWN_CORPORATE_BRANDS: Array<{ re: RegExp; name: string; regionHint: string }> = [
  { re: /\bMAERSK(?:\s+LINE)?\b/i, name: 'Maersk', regionHint: 'Global Maritime / Denmark' },
  { re: /\bMSC\b/, name: 'MSC (Mediterranean Shipping Company)', regionHint: 'Global Maritime / Switzerland' },
  { re: /\bCMA\s+CGM\b/i, name: 'CMA CGM', regionHint: 'Global Maritime / France' },
  { re: /\bHAPAG[-\s]?LLOYD\b/i, name: 'Hapag-Lloyd', regionHint: 'Germany / Global Maritime' },
  { re: /\bÖBB|OEBB\b/i, name: 'ÖBB (Austrian Federal Railways)', regionHint: 'Austria' },
  { re: /\bIVB\b/, name: 'IVB (Innsbrucker Verkehrsbetriebe)', regionHint: 'Innsbruck, Austria' },
  { re: /\bDB\s+BAHN|DEUTSCHE\s+BAHN\b/i, name: 'Deutsche Bahn', regionHint: 'Germany' },
  { re: /\bSBB|CFF|FFS\b/, name: 'SBB CFF FFS (Swiss Federal Railways)', regionHint: 'Switzerland' },
  { re: /\bDHL\b/, name: 'DHL Group', regionHint: 'Global Logistics' },
  { re: /\bFEDEX\b/i, name: 'FedEx', regionHint: 'Global Logistics' },
  { re: /\bSIEMENS\b/i, name: 'Siemens', regionHint: 'Germany / Global Industrial' },
  { re: /\bLIEBHERR\b/i, name: 'Liebherr', regionHint: 'Cranes / Heavy Machinery' },
  { re: /\bZPMC\b/i, name: 'ZPMC (Shanghai Zhenhua Heavy Industries)', regionHint: 'Port Gantry Cranes' },
  { re: /\bSHELL\b/i, name: 'Shell', regionHint: 'Energy / Retail Fuel' },
  { re: /\bVODAFONE\b/i, name: 'Vodafone', regionHint: 'Telecom' },
  { re: /\bSTARBUCKS\b/i, name: 'Starbucks', regionHint: 'Retail Coffee Chain' },
  { re: /\bMCDONALD'?S\b/i, name: "McDonald's", regionHint: 'Retail Fast Food' },
  { re: /\bRAIFFEISEN\b/i, name: 'Raiffeisen Bank', regionHint: 'DACH / Central Europe' },
  { re: /\bSPAR\b/, name: 'SPAR Supermarket', regionHint: 'Europe / International Retail' },
  { re: /\bBILLA\b/i, name: 'BILLA', regionHint: 'Austria / Central Europe' },
];

/**
 * Deterministic client-side scanner tuned specifically for license plates,
 * storefront signs, billboards, and corporate logos from OCR transcripts or analyst input.
 */
export function extractSpecializedTargetsDeterministic(rawText: string): SpecializedOcrItem[] {
  const items: SpecializedOcrItem[] = [];
  const seen = new Set<string>();
  const text = rawText.trim();
  if (!text) return items;

  // 1. Vehicle License Plates (EU / DACH / UK / US / Asian alphanumeric plate patterns & labeled plates)
  const platePatterns: Array<{ re: RegExp; hint: string; conf: 'High' | 'Medium' }> = [
    // Explicit labeled plate strings ("Plate: TI-482-KL", "Reg: AB12 CDE")
    {
      re: /\b(?:PLATE|REG|REGISTRATION|LICEN[CS]E(?:\s+PLATE)?)\s*[:#-]?\s*([A-Z0-9][A-Z0-9\s-]{3,11}[A-Z0-9])\b/gi,
      hint: 'Explicitly labeled vehicle registration plate',
      conf: 'High',
    },
    // EU / Austrian / German / Swiss style: I-4821A, TI-482-KL, B-XY 1234, HH AB 492
    {
      re: /\b([A-Z]{1,3}[-\s]\d{2,4}[-\s]?[A-Z]{1,3}|[A-Z]{1,3}[-\s][A-Z]{1,2}[-\s]\d{2,4}[A-Z]?)\b/g,
      hint: 'European / DACH regional license plate format',
      conf: 'Medium',
    },
    // UK style: AB12 CDE or AB12CDE
    {
      re: /\b([A-Z]{2}\d{2}\s?[A-Z]{3})\b/g,
      hint: 'UK DVLA license plate format',
      conf: 'High',
    },
    // North American / generic 3-letter + 3-4 digits (ABC-1234 or 7TRJ492)
    {
      re: /\b([A-Z]{3}[-\s]\d{3,4}|\d[A-Z]{3}\d{3})\b/g,
      hint: 'North American / alphanumeric plate format',
      conf: 'Medium',
    },
  ];

  for (const pat of platePatterns) {
    for (const m of text.matchAll(pat.re)) {
      const val = (m[1] ?? m[0]).replace(/\s+/g, ' ').trim();
      // Exclude ISO date fragments or pure words without digits
      if (!/\d/.test(val) || !/[A-Z]/i.test(val)) continue;
      if (/^(19|20)\d{2}[-/]\d{2}/.test(val)) continue;
      if (/^(IMG|DSC|PXL|WA)\d/i.test(val)) continue;
      addUniqueItem(items, seen, {
        id: `det-plate-${items.length + 1}`,
        category: 'license_plate',
        text: val.toUpperCase(),
        regionOrBrandHint: pat.hint,
        confidence: pat.conf,
        legibility: val.includes('?') ? 'partially_blurred' : 'clear',
        notes: 'Matched license plate syntax pattern from visual transcript.',
      });
    }
  }

  // 2. Corporate & Brand Logos (explicit brands + corporate suffixes)
  for (const brand of KNOWN_CORPORATE_BRANDS) {
    if (brand.re.test(text)) {
      addUniqueItem(items, seen, {
        id: `det-logo-${items.length + 1}`,
        category: 'corporate_logo',
        text: brand.name,
        regionOrBrandHint: brand.regionHint,
        confidence: 'High',
        legibility: 'clear',
        notes: 'Recognized corporate / transit / carrier brand mark.',
      });
    }
  }

  const corpSuffixRe =
    /\b([A-Z][A-Za-z0-9&.'-]{1,30}(?:\s+[A-Z][A-Za-z0-9&.'-]{1,24}){0,3}\s+(?:GmbH|AG|Ltd|LLC|Inc|Corp|Group|Bank|Airlines|Railways|Logistics|Shipping|Motors|Telecom))\b/g;
  for (const m of text.matchAll(corpSuffixRe)) {
    addUniqueItem(items, seen, {
      id: `det-corp-${items.length + 1}`,
      category: 'corporate_logo',
      text: m[1],
      regionOrBrandHint: 'Corporate legal entity / brand mark',
      confidence: 'High',
      legibility: 'clear',
      notes: 'Corporate entity identifier detected in visual text.',
    });
  }

  // 3. Storefront & Municipal / Station Signs
  const storefrontRe =
    /\b([A-Z][A-Za-z0-9ÄÖÜäöüß&.'-]{1,28}(?:\s+[A-Za-z0-9ÄÖÜäöüß&.'-]{1,24}){0,4}\s+(?:HBF|Hauptbahnhof|Bahnhof|Station|Cafe|Café|Coffee|Bakery|Bäckerei|Hotel|Hostel|Pharmacy|Apotheke|Market|Supermarket|Restaurant|Bistro|Bar|Shop|Store|Center|Centre|Plaza|Terminal|Port|University|Institute|Hospital|Clinic|Garage))\b/gi;
  for (const m of text.matchAll(storefrontRe)) {
    addUniqueItem(items, seen, {
      id: `det-store-${items.length + 1}`,
      category: 'storefront_sign',
      text: m[1].replace(/\s+/g, ' ').trim(),
      regionOrBrandHint: 'Commercial storefront or public facility signage',
      confidence: 'High',
      legibility: 'clear',
      notes: 'Matched facility / storefront naming pattern.',
    });
  }

  // 4. Billboards & Ad Banners (promotional phrases, tel/url promos, or explicit billboard lines)
  const lines = text
    .split(/\r?\n|·|\|/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 6 && l.length <= 120);

  const billboardSignalRe =
    /(?:billboard|ad:|sale|discount|off\b|call\s+now|visit\s+|www\.|open\s+24|grand\s+opening|sponsor|concert|festival|now\s+open|free\s+|book\s+now|\+\d{1,3}[\s-]?\d{2,4})/i;
  for (const line of lines) {
    if (billboardSignalRe.test(line)) {
      addUniqueItem(items, seen, {
        id: `det-bb-${items.length + 1}`,
        category: 'billboard',
        text: line.replace(/^billboard\s*[:\-]\s*/i, ''),
        regionOrBrandHint: 'Outdoor ad copy / campaign billboard',
        confidence: 'Medium',
        legibility: 'clear',
        notes: 'Detected promotional or campaign phrasing typical of outdoor billboards.',
      });
    }
  }

  return items;
}

/**
 * Generates automated, category-specific OSINT lookup pivots for a detected
 * vehicle license plate, storefront sign, billboard, or corporate logo.
 */
export function buildSpecializedLookupPivots(
  item: Pick<SpecializedOcrItem, 'category' | 'text' | 'regionOrBrandHint'>,
  placeContext = '',
): SpecializedLookupPivot[] {
  const clean = item.text.replace(/\?/g, '').trim() || item.text.trim();
  const quoted = `"${clean}"`;
  const placeSuffix = placeContext.trim() ? ` ${placeContext.trim()}` : '';
  const encQuoted = encodeURIComponent(quoted);
  const encRaw = encodeURIComponent(clean);
  const encWithPlace = encodeURIComponent(`${quoted}${placeSuffix}`);

  if (item.category === 'license_plate') {
    const compactPlate = clean.replace(/[\s-]+/g, '');
    return [
      {
        platform: 'PlatesMania',
        url: `https://www.google.com/search?q=${encodeURIComponent(`site:platesmania.com "${clean}" OR "${compactPlate}"`)}`,
        purpose: 'Search global vehicle spotter license plate archive',
      },
      {
        platform: 'WorldLicensePlates',
        url: `https://www.google.com/search?q=${encodeURIComponent(`site:worldlicenseplates.com ${item.regionOrBrandHint || clean}`)}`,
        purpose: 'Verify regional plate format, color band, and prefix code',
      },
      {
        platform: 'Google Plate Dork',
        url: `https://www.google.com/search?q=${encodeURIComponent(`("${clean}" OR "${compactPlate}") ("license plate" OR "registration" OR "car" OR "spotted")${placeSuffix}`)}`,
        purpose: 'Cross-reference plate across classifieds, forums, and crash reports',
      },
      {
        platform: 'Social Sightings',
        url: `https://www.google.com/search?q=${encodeURIComponent(`(site:x.com OR site:reddit.com OR site:facebook.com OR site:instagram.com) ("${clean}" OR "${compactPlate}")`)}`,
        purpose: 'Search social media posts mentioning this registration',
      },
      {
        platform: 'Yandex Exact',
        url: `https://yandex.com/search/?text=${encQuoted}`,
        purpose: 'Alternative index strong on European & CIS vehicle records',
      },
    ];
  }

  if (item.category === 'storefront_sign') {
    return [
      {
        platform: 'Google Maps',
        url: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${clean}${placeSuffix}`)}`,
        purpose: 'Locate exact storefront or building entrance on Maps & Street View',
      },
      {
        platform: 'OpenStreetMap',
        url: `https://www.openstreetmap.org/search?query=${encodeURIComponent(`${clean}${placeSuffix}`)}`,
        purpose: 'Query OSM POI and building name database',
      },
      {
        platform: 'Google Local Dork',
        url: `https://www.google.com/search?q=${encWithPlace}`,
        purpose: 'Exact storefront text + inferred region web lookup',
      },
      {
        platform: 'Street View Photos',
        url: `https://www.google.com/search?tbm=isch&q=${encWithPlace}`,
        purpose: 'Compare storefront facade photos on Google Images',
      },
      {
        platform: 'Reviews / Yelp',
        url: `https://www.google.com/search?q=${encodeURIComponent(`(site:yelp.com OR site:tripadvisor.com OR site:foursquare.com) ${quoted}${placeSuffix}`)}`,
        purpose: 'Find user-uploaded exterior/interior storefront photos',
      },
    ];
  }

  if (item.category === 'billboard') {
    return [
      {
        platform: 'Google Campaign',
        url: `https://www.google.com/search?q=${encodeURIComponent(`${quoted}${placeSuffix}`)}`,
        purpose: 'Identify ad campaign dates (chronolocation) and sponsoring brand',
      },
      {
        platform: 'Google Images',
        url: `https://www.google.com/search?tbm=isch&q=${encQuoted}`,
        purpose: 'Match billboard artwork to press releases or ad-agency portfolios',
      },
      {
        platform: 'News & Dates',
        url: `https://www.google.com/search?tbm=nws&q=${encWithPlace}`,
        purpose: 'Pinpoint exact month/year when billboard campaign ran',
      },
      {
        platform: 'Social Ads / X',
        url: `https://x.com/search?q=${encQuoted}&f=live`,
        purpose: 'Search live social mentions of the slogan or event banner',
      },
      {
        platform: 'Yandex Text',
        url: `https://yandex.com/search/?text=${encQuoted}`,
        purpose: 'Search regional/non-English billboard copy',
      },
    ];
  }

  // corporate_logo
  return [
    {
      platform: 'OpenCorporates',
      url: `https://opencorporates.com/companies?q=${encRaw}`,
      purpose: 'Lookup legal entity registration, jurisdiction, and officers',
    },
    {
      platform: 'Trademark Search',
      url: `https://www.google.com/search?q=${encodeURIComponent(`(site:trademarks.justia.com OR site:wipo.int OR site:euipo.europa.eu) ${quoted}`)}`,
      purpose: 'Cross-check corporate logo and trademark filings',
    },
    {
      platform: 'LinkedIn Org',
      url: `https://www.google.com/search?q=${encodeURIComponent(`site:linkedin.com/company ${quoted}`)}`,
      purpose: 'Verify company headquarters, fleet regions, and branding',
    },
    {
      platform: 'Wikimedia Logos',
      url: `https://commons.wikimedia.org/w/index.php?search=${encRaw}&title=Special:MediaSearch&type=image`,
      purpose: 'Compare historical vs current corporate logo variants for dating',
    },
    {
      platform: 'Google Exact',
      url: `https://www.google.com/search?q=${encWithPlace}`,
      purpose: 'Find regional branches, depots, or operating territories',
    },
  ];
}

/**
 * Merges server Vision Specialized OCR output with deterministic client detections
 * and normalizes all fields safely.
 */
export function normalizeSpecializedOcrResult(
  raw: Partial<SpecializedOcrResult> & { items?: unknown[] },
  fallbackText = '',
  source: 'vision-ai' | 'deterministic' = 'vision-ai',
): SpecializedOcrResult {
  const validCategories: SpecializedOcrCategory[] = [
    'license_plate',
    'storefront_sign',
    'billboard',
    'corporate_logo',
  ];

  const merged: SpecializedOcrItem[] = [];
  const seen = new Set<string>();

  if (Array.isArray(raw.items)) {
    for (let i = 0; i < raw.items.length; i++) {
      const obj = (raw.items[i] && typeof raw.items[i] === 'object'
        ? raw.items[i]
        : {}) as Record<string, unknown>;
      const catRaw = String(obj.category ?? '').toLowerCase();
      const category: SpecializedOcrCategory = validCategories.includes(
        catRaw as SpecializedOcrCategory,
      )
        ? (catRaw as SpecializedOcrCategory)
        : 'storefront_sign';
      const confRaw = String(obj.confidence ?? 'Medium').toLowerCase();
      const confidence: 'High' | 'Medium' | 'Low' =
        confRaw === 'high' ? 'High' : confRaw === 'low' ? 'Low' : 'Medium';
      const legRaw = String(obj.legibility ?? 'clear').toLowerCase();
      const legibility: 'clear' | 'partially_blurred' | 'severely_blurred' =
        legRaw === 'severely_blurred'
          ? 'severely_blurred'
          : legRaw === 'partially_blurred'
            ? 'partially_blurred'
            : 'clear';

      addUniqueItem(merged, seen, {
        id: String(obj.id ?? `spec-${i + 1}`),
        category,
        text: String(obj.text ?? ''),
        translatedText:
          typeof obj.translatedText === 'string' && obj.translatedText.trim()
            ? obj.translatedText.trim()
            : undefined,
        regionOrBrandHint: String(obj.regionOrBrandHint ?? ''),
        confidence,
        legibility,
        notes: String(obj.notes ?? ''),
      });
    }
  }

  if (fallbackText.trim()) {
    for (const det of extractSpecializedTargetsDeterministic(fallbackText)) {
      addUniqueItem(merged, seen, det);
    }
  }

  return {
    items: merged,
    summary:
      typeof raw.summary === 'string' && raw.summary.trim()
        ? raw.summary.trim()
        : merged.length > 0
          ? `Detected ${merged.length} specialized plate, signage, billboard, and corporate logo targets with automated lookup pivots.`
          : 'No specialized license plates, storefront signs, billboards, or corporate logos detected yet.',
    source,
    scannedAt: raw.scannedAt ?? new Date().toISOString(),
  };
}
