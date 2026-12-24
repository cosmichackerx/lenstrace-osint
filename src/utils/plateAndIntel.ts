import type { RoiRect } from '../types/osint';

export interface PlateCountryMatch {
  countryCode: string;
  countryName: string;
  regionHint: string;
  formatPattern: string;
  confidence: 'High' | 'Medium';
  notes: string;
}

export interface PlateLookupPivot {
  platform: string;
  url: string;
  description: string;
}

export interface PlateValidationResult {
  rawInput: string;
  normalized: string;
  compact: string;
  matches: PlateCountryMatch[];
  pivots: PlateLookupPivot[];
}

interface CountryPlateRule {
  countryCode: string;
  countryName: string;
  formatPattern: string;
  regex: RegExp;
  confidence: 'High' | 'Medium';
  notes: string;
  regionResolver?: (normalized: string) => string;
}

const AUSTRIAN_DISTRICTS: Record<string, string> = {
  I: 'Innsbruck-Stadt (Tyrol)',
  IL: 'Innsbruck-Land (Tyrol)',
  W: 'Vienna (Wien)',
  G: 'Graz (Styria)',
  L: 'Linz (Upper Austria)',
  S: 'Salzburg',
  K: 'Klagenfurt (Carinthia)',
  B: 'Bregenz (Vorarlberg)',
  E: 'Eisenstadt (Burgenland)',
  P: 'St. Pölten (Lower Austria)',
  KB: 'Kitzbühel (Tyrol)',
  KU: 'Kufstein (Tyrol)',
  SZ: 'Schwaz (Tyrol)',
};

const GERMAN_CITIES: Record<string, string> = {
  B: 'Berlin',
  M: 'Munich (München)',
  HH: 'Hamburg',
  F: 'Frankfurt am Main',
  K: 'Cologne (Köln)',
  S: 'Stuttgart',
  D: 'Düsseldorf',
  N: 'Nuremberg (Nürnberg)',
  L: 'Leipzig',
  DD: 'Dresden',
  BN: 'Bonn',
  RO: 'Rosenheim (Bavaria)',
};

const PLATE_RULES: CountryPlateRule[] = [
  {
    countryCode: 'AT',
    countryName: 'Austria',
    formatPattern: '1–2 letter district + 3–5 digits + 1–2 letters (e.g. IL-482-KT)',
    regex: /^([A-Z]{1,2})[-\s]?(\d{3,5})[-\s]?([A-Z]{1,2})$/,
    confidence: 'High',
    notes: 'EU blue strip "A" with state coat-of-arms divider between district and serial.',
    regionResolver: (norm) => {
      const m = norm.match(/^([A-Z]{1,2})/);
      const code = m?.[1] ?? '';
      return AUSTRIAN_DISTRICTS[code] ?? `District code "${code}" (Austria)`;
    },
  },
  {
    countryCode: 'DE',
    countryName: 'Germany',
    formatPattern: '1–3 letter city + 1–2 letters + 1–4 digits (e.g. M-AB 1234)',
    regex: /^([A-ZÄÖÜ]{1,3})[-\s]+([A-Z]{1,2})[-\s]?(\d{1,4})([EH])?$/,
    confidence: 'High',
    notes: 'EU blue strip "D"; FE-Schrift tamper-resistant font. Trailing E = electric, H = historic.',
    regionResolver: (norm) => {
      const m = norm.match(/^([A-ZÄÖÜ]{1,3})/);
      const code = m?.[1] ?? '';
      return GERMAN_CITIES[code] ?? `District code "${code}" (Germany)`;
    },
  },
  {
    countryCode: 'UK',
    countryName: 'United Kingdom',
    formatPattern: '2 letters + 2 digits + 3 letters (e.g. AB12 CDE)',
    regex: /^([A-Z]{2})(\d{2})[-\s]?([A-Z]{3})$/,
    confidence: 'High',
    notes: 'White front / yellow rear plate; first 2 letters encode DVLA memory tag, digits encode registration half-year.',
    regionResolver: (norm) => `DVLA area tag "${norm.slice(0, 2)}" · Reg year code "${norm.slice(2, 4)}"`,
  },
  {
    countryCode: 'FR',
    countryName: 'France (SIV)',
    formatPattern: '2 letters - 3 digits - 2 letters (e.g. AA-123-BB)',
    regex: /^([A-Z]{2})[-\s]?(\d{3})[-\s]?([A-Z]{2})$/,
    confidence: 'High',
    notes: 'Post-2009 SIV national format; right blue band displays regional logo + 2-digit département code.',
  },
  {
    countryCode: 'IT',
    countryName: 'Italy',
    formatPattern: '2 letters + 3 digits + 2 letters (e.g. AB 123 CD)',
    regex: /^([A-Z]{2})[-\s]?(\d{3})[-\s]?([A-Z]{2})$/,
    confidence: 'Medium',
    notes: 'Double blue strips (left "I", right year + optional 2-letter province code).',
  },
  {
    countryCode: 'ES',
    countryName: 'Spain',
    formatPattern: '4 digits + 3 consonants (e.g. 1234 BCD)',
    regex: /^(\d{4})[-\s]?([BCDFGHJKLMNPRSTVWXYZ]{3})$/,
    confidence: 'High',
    notes: 'Post-2000 Spanish format omits vowels and Ñ/Q to avoid unintended words.',
  },
  {
    countryCode: 'PL',
    countryName: 'Poland',
    formatPattern: '2–3 letter powiat + 4–5 alphanumeric (e.g. WA 12345 / KR 4A892)',
    regex: /^([A-Z]{2,3})[-\s]+([A-Z0-9]{4,5})$/,
    confidence: 'Medium',
    notes: 'First letter denotes Voivodeship (W=Masovia, K=Lesser Poland, G=Pomerania, D=Lower Silesia).',
  },
  {
    countryCode: 'UA',
    countryName: 'Ukraine',
    formatPattern: '2 region letters + 4 digits + 2 series letters (e.g. AA 1234 BK)',
    regex: /^(AA|AB|AC|AE|AH|AI|AK|AM|AO|AP|AT|AX|BA|BB|BC|BE|BH|BI|BK|BM|BO|BT|BX|CA|CB|CE|CH|KA|KB|KC|KE|KH|KI|KK|KM|KO|KP|KT|KX)[-\s]?(\d{4})[-\s]?([A-Z]{2})$/,
    confidence: 'High',
    notes: 'Blue/yellow strip "UA"; first two letters map directly to Oblast (AA/KA = Kyiv).',
  },
  {
    countryCode: 'RU',
    countryName: 'Russia',
    formatPattern: '1 Cyrillic-shared letter + 3 digits + 2 letters + 2–3 digit region (e.g. A123BC 77)',
    regex: /^([ABEKMHOPCTYX])(\d{3})([ABEKMHOPCTYX]{2})[-\s]?(\d{2,3})$/,
    confidence: 'High',
    notes: 'Uses only the 12 Cyrillic letters visually shared with Latin; trailing 2–3 digits denote federal subject.',
  },
  {
    countryCode: 'TR',
    countryName: 'Turkey',
    formatPattern: '2-digit province (01–81) + 1–3 letters + 2–4 digits (e.g. 34 ABC 123)',
    regex: /^(0[1-9]|[1-7]\d|8[01])[-\s]+([A-Z]{1,3})[-\s]+(\d{2,4})$/,
    confidence: 'High',
    notes: 'First two digits encode Turkish province (34=Istanbul, 06=Ankara, 35=Izmir).',
  },
  {
    countryCode: 'US',
    countryName: 'United States',
    formatPattern: '1 digit + 3 letters + 3 digits (CA) or 3 letters + 3–4 digits (e.g. 7TRJ241 / ABC-1234)',
    regex: /^(\d[A-Z]{3}\d{3}|[A-Z]{3}[-\s]?\d{3,4}|[A-Z]{2}[-\s]?\d{4,5})$/,
    confidence: 'Medium',
    notes: 'State-specific colors/slogans; 1-digit + 3-letter + 3-digit is classic California passenger series.',
  },
  {
    countryCode: 'CA',
    countryName: 'Canada',
    formatPattern: '4 letters + 3 digits (ON) or 3 letters + 3 digits (e.g. ABCD 123)',
    regex: /^([A-Z]{4}[-\s]?\d{3}|[A-Z]{3}[-\s]?\d{3})$/,
    confidence: 'Medium',
    notes: 'Provincial format (e.g. 4L-3D Ontario, 3L-3D Alberta/Quebec).',
  },
  {
    countryCode: 'PK',
    countryName: 'Pakistan',
    formatPattern: '2–3 letters + 3–4 digits (e.g. LEA-4821 / ICT-902)',
    regex: /^([A-Z]{2,3})[-\s]?(\d{3,4})$/,
    confidence: 'Medium',
    notes: 'Provincial excise codes (LE/LEA=Lahore, RI/ICT=Islamabad, K=Karachi, PE=Peshawar).',
  },
  {
    countryCode: 'IN',
    countryName: 'India',
    formatPattern: '2-letter state + 2-digit RTO + 1–2 letters + 4 digits (e.g. MH 12 DE 1433)',
    regex: /^(AN|AP|AR|AS|BR|CG|CH|DD|DL|DN|GA|GJ|HP|HR|JH|JK|KA|KL|LA|LD|MH|ML|MN|MP|MZ|NL|OD|PB|PY|RJ|SK|TN|TR|TS|UK|UP|WB)[-\s]?(\d{2})[-\s]?([A-Z]{1,2})[-\s]?(\d{4})$/,
    confidence: 'High',
    notes: '2-letter state code + 2-digit Regional Transport Office (RTO) code.',
  },
  {
    countryCode: 'AE',
    countryName: 'United Arab Emirates',
    formatPattern: 'Emirate/series letter + 1–5 digits (e.g. A 48291 / DXB-K-12345)',
    regex: /^(?:(DXB|AUH|SHJ|AJM|RAK|FUJ|UAQ)[-\s]?)?([A-Z]{1,2})[-\s]?(\d{1,5})$/,
    confidence: 'Medium',
    notes: 'Single/double series letter plus 1–5 digits; check Emirate badge & color band.',
  },
  {
    countryCode: 'AU',
    countryName: 'Australia',
    formatPattern: '3 letters + 3 digits or 2L-2D-2L (e.g. ABC 123 / AB 12 CD)',
    regex: /^([A-Z]{3}[-\s]?\d{3}|[A-Z]{2}[-\s]?\d{2}[-\s]?[A-Z]{2})$/,
    confidence: 'Medium',
    notes: 'State slogan along top/bottom edge narrows exact Australian state/territory.',
  },
  {
    countryCode: 'JP',
    countryName: 'Japan',
    formatPattern: '3-digit class + kana + 2-2 digits (e.g. 300 12-34)',
    regex: /^(\d{3})[-\s]?(\d{2})-(\d{2})$/,
    confidence: 'High',
    notes: 'Top line carries transport office kanji + 3-digit vehicle class; bottom line has hyphenated 4-digit serial.',
  },
];

export function validateLicensePlateFormat(rawInput: string): PlateValidationResult {
  const trimmed = rawInput.trim().toUpperCase();
  const normalized = trimmed.replace(/\s+/g, ' ');
  const compact = normalized.replace(/[^A-Z0-9]/g, '');

  const matches: PlateCountryMatch[] = [];
  if (compact.length >= 4) {
    for (const rule of PLATE_RULES) {
      if (rule.regex.test(normalized)) {
        matches.push({
          countryCode: rule.countryCode,
          countryName: rule.countryName,
          regionHint: rule.regionResolver ? rule.regionResolver(normalized) : rule.countryName,
          formatPattern: rule.formatPattern,
          confidence: rule.confidence,
          notes: rule.notes,
        });
      }
    }
  }

  // Prefer High confidence matches first
  matches.sort((a, b) => (a.confidence === b.confidence ? 0 : a.confidence === 'High' ? -1 : 1));

  const queryTerm = encodeURIComponent(normalized || compact);
  const compactEncoded = encodeURIComponent(compact);

  const pivots: PlateLookupPivot[] = compact.length >= 3
    ? [
        {
          platform: 'PlatesMania',
          url: `https://platesmania.com/search?nomer=${compactEncoded}`,
          description: 'Global crowdsourced vehicle & license plate sighting photo archive',
        },
        {
          platform: 'Google Exact Plate',
          url: `https://www.google.com/search?q=${encodeURIComponent(`"${normalized}" OR "${compact}"`)}`,
          description: 'Search web listings, news reports, forums, and auction archives',
        },
        {
          platform: 'CarCheck / AutoDNA Search',
          url: `https://www.google.com/search?q=${encodeURIComponent(`"${compact}" (site:platesmania.com OR site:autogespot.com OR site:flickr.com OR site:reddit.com)`)}`,
          description: 'Targeted vehicle spotter and social media sightings index',
        },
        {
          platform: 'X / Twitter Sightings',
          url: `https://x.com/search?q=${queryTerm}&f=live`,
          description: 'Recent live mentions, dashcam posts, and traffic reports',
        },
      ]
    : [];

  return {
    rawInput,
    normalized,
    compact,
    matches,
    pivots,
  };
}

export interface DetectedFacePersonItem {
  id: string;
  label: string;
  approximateAgeRange: string;
  clothingAndAccessories: string;
  distinguishingClues: string;
  clusterHint: string;
  box?: RoiRect;
}

export interface DetectedVehicleItem {
  makeModel: string;
  color: string;
  bodyType: string;
  plateText: string;
  regionHint: string;
  confidence: 'High' | 'Medium' | 'Low';
}

export interface DetectedBrandLogoItem {
  name: string;
  category: 'Storefront' | 'Corporate Logo' | 'Clothing / Gear' | 'Product / Packaging' | 'Transit / Fleet';
  context: string;
  confidence: 'High' | 'Medium' | 'Low';
}

export interface ArchitectureStyleIntel {
  styleName: string;
  likelyRegions: string[];
  periodEstimate: string;
  keyFeatures: string[];
}

export interface FaceObjectIntelResult {
  summary: string;
  facesAndPeople: DetectedFacePersonItem[];
  vehicles: DetectedVehicleItem[];
  brandsAndLogos: DetectedBrandLogoItem[];
  architectureStyle: ArchitectureStyleIntel;
  scannedAt: string;
  providerUsed?: 'gemini' | 'groq-fallback';
  fallbackModel?: string;
}

function clampConfidence(val: unknown): 'High' | 'Medium' | 'Low' {
  const s = String(val ?? '').toLowerCase();
  if (s === 'high') return 'High';
  if (s === 'low') return 'Low';
  return 'Medium';
}

function clampBox(raw: unknown): RoiRect | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  const x = Number(obj.x);
  const y = Number(obj.y);
  const w = Number(obj.width);
  const h = Number(obj.height);
  if (![x, y, w, h].every(Number.isFinite)) return undefined;
  const cx = Math.max(0, Math.min(0.95, x));
  const cy = Math.max(0, Math.min(0.95, y));
  const cw = Math.max(0.03, Math.min(1 - cx, w));
  const ch = Math.max(0.03, Math.min(1 - cy, h));
  return { x: Number(cx.toFixed(3)), y: Number(cy.toFixed(3)), width: Number(cw.toFixed(3)), height: Number(ch.toFixed(3)) };
}

export function normalizeFaceObjectIntelResult(
  raw: Record<string, unknown> | null | undefined,
  providerUsed?: 'gemini' | 'groq-fallback',
  fallbackModel?: string,
): FaceObjectIntelResult {
  const src = raw && typeof raw === 'object' ? raw : {};

  const rawFaces = Array.isArray(src.facesAndPeople) ? src.facesAndPeople : [];
  const facesAndPeople: DetectedFacePersonItem[] = rawFaces
    .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
    .slice(0, 12)
    .map((f, idx) => ({
      id: `person-${idx + 1}`,
      label: String(f.label || `Subject #${idx + 1}`).trim(),
      approximateAgeRange: String(f.approximateAgeRange || 'Not determinable').trim(),
      clothingAndAccessories: String(f.clothingAndAccessories || 'No distinct apparel noted').trim(),
      distinguishingClues: String(f.distinguishingClues || 'Standard visibility').trim(),
      clusterHint: String(f.clusterHint || `Cluster-${idx + 1}`).trim(),
      box: clampBox(f.box),
    }));

  const rawVehicles = Array.isArray(src.vehicles) ? src.vehicles : [];
  const vehicles: DetectedVehicleItem[] = rawVehicles
    .filter((v): v is Record<string, unknown> => Boolean(v && typeof v === 'object'))
    .slice(0, 12)
    .map((v) => ({
      makeModel: String(v.makeModel || 'Unidentified vehicle / transit unit').trim(),
      color: String(v.color || 'Unknown').trim(),
      bodyType: String(v.bodyType || 'Vehicle').trim(),
      plateText: String(v.plateText || '').trim(),
      regionHint: String(v.regionHint || 'Region unverified').trim(),
      confidence: clampConfidence(v.confidence),
    }));

  const rawBrands = Array.isArray(src.brandsAndLogos) ? src.brandsAndLogos : [];
  const allowedCats = new Set([
    'Storefront',
    'Corporate Logo',
    'Clothing / Gear',
    'Product / Packaging',
    'Transit / Fleet',
  ]);
  const brandsAndLogos: DetectedBrandLogoItem[] = rawBrands
    .filter((b): b is Record<string, unknown> => Boolean(b && typeof b === 'object'))
    .slice(0, 16)
    .map((b) => {
      const rawCat = String(b.category || 'Corporate Logo');
      const category = (allowedCats.has(rawCat)
        ? rawCat
        : 'Corporate Logo') as DetectedBrandLogoItem['category'];
      return {
        name: String(b.name || 'Unnamed mark').trim(),
        category,
        context: String(b.context || '').trim(),
        confidence: clampConfidence(b.confidence),
      };
    });

  const archObj =
    src.architectureStyle && typeof src.architectureStyle === 'object'
      ? (src.architectureStyle as Record<string, unknown>)
      : {};
  const architectureStyle: ArchitectureStyleIntel = {
    styleName: String(archObj.styleName || 'Unclassified / Not clearly visible').trim(),
    likelyRegions: Array.isArray(archObj.likelyRegions)
      ? archObj.likelyRegions.map((x) => String(x).trim()).filter(Boolean).slice(0, 6)
      : [],
    periodEstimate: String(archObj.periodEstimate || 'Unknown era').trim(),
    keyFeatures: Array.isArray(archObj.keyFeatures)
      ? archObj.keyFeatures.map((x) => String(x).trim()).filter(Boolean).slice(0, 8)
      : [],
  };

  return {
    summary: String(
      src.summary ||
        'Vision intelligence scan completed. Review extracted subjects, vehicles, brands, and architectural indicators below.',
    ).trim(),
    facesAndPeople,
    vehicles,
    brandsAndLogos,
    architectureStyle,
    scannedAt: new Date().toISOString(),
    providerUsed,
    fallbackModel,
  };
}

export interface FaceOsintPivot {
  name: string;
  role: string;
  url: string;
}

export function buildFaceOsintPivots(queryHint?: string): FaceOsintPivot[] {
  const q = encodeURIComponent((queryHint || '').trim());
  return [
    {
      name: 'PimEyes Face Search',
      role: 'Upload cropped face ROI to check public web appearance clusters',
      url: 'https://pimeyes.com/en',
    },
    {
      name: 'FaceCheck.id',
      role: 'Reverse face lookup across public profiles, videos, and news',
      url: 'https://facecheck.id/',
    },
    {
      name: 'Yandex Images (Face & Clothing)',
      role: 'Strongest free visual matcher for faces, jackets, uniforms & landmarks',
      url: 'https://yandex.com/images/',
    },
    {
      name: 'Google Lens',
      role: 'Identify clothing brands, bags, footwear, eyewear, and accessories',
      url: 'https://lens.google.com/',
    },
    {
      name: 'TinEye Exact Match',
      role: 'Find original uncropped source press photos or stock attributions',
      url: 'https://tineye.com/',
    },
    ...(q
      ? [
          {
            name: 'Google Apparel / Subject Query',
            role: 'Pivot on extracted clothing/accessory description',
            url: `https://www.google.com/search?q=${q}`,
          },
        ]
      : []),
  ];
}
