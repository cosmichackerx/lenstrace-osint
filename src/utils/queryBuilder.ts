import type { GeneratedPivotQuery, QueryBuilderParams } from '../types/osint';

export function buildDefaultQueryParams(overrides: Partial<QueryBuilderParams> = {}): QueryBuilderParams {
  return {
    keywords: '',
    exactPhrase: '',
    fileName: '',
    cameraOrSoftware: '',
    authorOrCredit: '',
    targetDomain: '',
    excludeDomains: 'shutterstock.com, istockphoto.com, gettyimages.com, pinterest.com',
    dateAfter: '',
    dateBefore: '',
    fileType: '',
    username: '',
    hashtag: '',
    placeName: '',
    latitude: '',
    longitude: '',
    radiusKm: 5,
    remoteImageUrl: '',
    sha256: '',
    md5: '',
    overpassFeature: 'all',
    ...overrides,
  };
}

/**
 * Parses EXIF timestamp (`YYYY:MM:DD HH:MM:SS`) and optional timezone offset (`+01:00`)
 * into ISO date window (`±windowDays`) and true UTC date/time for SunCalc & solar chronolocation.
 */
export function exifDateToWindow(
  exifDate?: string,
  windowDays = 7,
  offsetTime?: string,
): {
  exactDate: string;
  utcDate: string;
  utcTime: string;
  after: string;
  before: string;
  sunCalcDate: string;
  sunCalcTime: string;
} {
  if (!exifDate) {
    return {
      exactDate: '',
      utcDate: '',
      utcTime: '12:00',
      after: '',
      before: '',
      sunCalcDate: '',
      sunCalcTime: '12:00',
    };
  }
  const m = exifDate.match(/(\d{4})[:\-](\d{2})[:\-](\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m) {
    return {
      exactDate: '',
      utcDate: '',
      utcTime: '12:00',
      after: '',
      before: '',
      sunCalcDate: '',
      sunCalcTime: '12:00',
    };
  }
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const hh = Number(m[4] ?? '12');
  const mm = Number(m[5] ?? '00');
  const base = new Date(Date.UTC(year, month - 1, day, hh, mm));
  if (Number.isNaN(base.getTime())) {
    return {
      exactDate: '',
      utcDate: '',
      utcTime: '12:00',
      after: '',
      before: '',
      sunCalcDate: '',
      sunCalcTime: '12:00',
    };
  }

  let offsetMinutes = 0;
  if (offsetTime) {
    const om = offsetTime.trim().match(/^([+-])(\d{2}):?(\d{2})$/);
    if (om) {
      const sign = om[1] === '-' ? -1 : 1;
      offsetMinutes = sign * (Number(om[2]) * 60 + Number(om[3]));
    }
  }
  const utcDt = new Date(base.getTime() - offsetMinutes * 60_000);

  const fmtDate = (d: Date) =>
    `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  const fmtTime = (d: Date) =>
    `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;

  const afterDate = new Date(base.getTime() - windowDays * 86400000);
  const beforeDate = new Date(base.getTime() + windowDays * 86400000);

  return {
    exactDate: fmtDate(base),
    utcDate: fmtDate(utcDt),
    utcTime: fmtTime(utcDt),
    after: fmtDate(afterDate),
    before: fmtDate(beforeDate),
    sunCalcDate: `${m[1]}.${m[2]}.${m[3]}`,
    sunCalcTime: `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`,
  };
}

function parseExclusions(raw: string): string[] {
  return raw
    .split(/[,\s]+/)
    .map((s) => s.trim().replace(/^-?site:/i, ''))
    .filter(Boolean);
}

function safeDomainFromUrl(urlStr: string): string {
  try {
    return new URL(urlStr).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

export function buildOverpassQuery(
  lat: number,
  lon: number,
  radiusMeters: number,
  feature: QueryBuilderParams['overpassFeature'],
): string {
  const r = Math.max(100, Math.min(25000, Math.round(radiusMeters)));
  const coord = `${lat.toFixed(5)},${lon.toFixed(5)}`;
  const filters: Record<QueryBuilderParams['overpassFeature'], string> = {
    railway: `  nwr["railway"~"station|halt|tram_stop"](around:${r},${coord});`,
    church: `  nwr["amenity"="place_of_worship"](around:${r},${coord});\n  nwr["man_made"="tower"]["tower:type"="bell_tower"](around:${r},${coord});`,
    bridge: `  nwr["bridge"="yes"](around:${r},${coord});\n  nwr["highway"="footway"]["bridge"](around:${r},${coord});`,
    tower: `  nwr["man_made"~"tower|mast|crane|chimney"](around:${r},${coord});`,
    harbour: `  nwr["industrial"="port"](around:${r},${coord});\n  nwr["man_made"~"crane|pier|quay"](around:${r},${coord});`,
    signage: `  nwr["advertising"](around:${r},${coord});\n  nwr["highway"="street_lamp"](around:${r},${coord});`,
    all: `  nwr["railway"~"station|tram_stop"](around:${r},${coord});\n  nwr["man_made"~"tower|crane|pier|clock"](around:${r},${coord});\n  nwr["tourism"~"attraction|viewpoint"](around:${r},${coord});`,
  };
  return `[out:json][timeout:25];\n(\n${filters[feature]}\n);\nout center;`;
}

/**
 * Builds exhaustive OSINT queries & direct URLs across Search Engines, Maps/Geo, and Social Media.
 */
export function generateAllPivotQueries(params: QueryBuilderParams): GeneratedPivotQuery[] {
  const queries: GeneratedPivotQuery[] = [];

  const kw = params.keywords.trim();
  const exact = params.exactPhrase.trim();
  const place = params.placeName.trim();
  const fileStem = params.fileName.trim().replace(/\.[^.]+$/, '');
  const fullFileName = params.fileName.trim();
  const domain = params.targetDomain.trim() || safeDomainFromUrl(params.remoteImageUrl);
  const excludes = parseExclusions(params.excludeDomains);
  const exclStr = excludes.map((d) => `-site:${d}`).join(' ');
  const user = params.username.trim().replace(/^@/, '');
  const tag = params.hashtag.trim().replace(/^#/, '');

  const coreTerms = [
    exact ? `"${exact}"` : '',
    kw,
    place && !kw.toLowerCase().includes(place.toLowerCase()) ? `"${place}"` : '',
  ]
    .filter(Boolean)
    .join(' ')
    .trim();

  const fallbackTerm = coreTerms || (fileStem ? `"${fileStem}"` : '"OSINT evidence"');

  const latNum = parseFloat(params.latitude);
  const lonNum = parseFloat(params.longitude);
  const hasCoords =
    !Number.isNaN(latNum) &&
    !Number.isNaN(lonNum) &&
    Math.abs(latNum) <= 90 &&
    Math.abs(lonNum) <= 180;

  // =========================================================================
  // 1. SEARCH ENGINE DORKS & INFRASTRUCTURE PIVOTS
  // =========================================================================
  const googleMainParts = [
    coreTerms || (fileStem ? `"${fileStem}"` : ''),
    domain ? `site:${domain}` : '',
    params.fileType ? `filetype:${params.fileType}` : '',
    params.dateAfter ? `after:${params.dateAfter}` : '',
    params.dateBefore ? `before:${params.dateBefore}` : '',
    exclStr,
  ].filter(Boolean);
  const googleMainQuery = googleMainParts.join(' ');

  queries.push({
    id: 'se-google-web',
    group: 'search',
    platform: 'Google Search',
    label: 'Primary Web Dork (Keywords + Date Window + Stock Exclusions)',
    queryText: googleMainQuery || fallbackTerm,
    url: `https://www.google.com/search?q=${encodeURIComponent(googleMainQuery || fallbackTerm)}`,
    fallbackUrl: `https://duckduckgo.com/?q=${encodeURIComponent(googleMainQuery || fallbackTerm)}`,
    fallbackNote: 'Fallback to DuckDuckGo if Google triggers CAPTCHA on complex operators.',
    operatorsUsed: ['"exact"', 'site:', 'after:', 'before:', '-site:'],
  });

  queries.push({
    id: 'se-google-images',
    group: 'search',
    platform: 'Google Images',
    label: 'Visual Keyword & Signage Dork (Clean Stock-Excluded)',
    queryText: [coreTerms || fallbackTerm, exclStr].filter(Boolean).join(' '),
    url: `https://www.google.com/search?tbm=isch&q=${encodeURIComponent([coreTerms || fallbackTerm, exclStr].filter(Boolean).join(' '))}`,
    operatorsUsed: ['tbm=isch', '-site:'],
  });

  if (fullFileName) {
    const fileQuery = `"${fullFileName}" OR "${fileStem}" OR inurl:"${fileStem}"`;
    queries.push({
      id: 'se-google-filename',
      group: 'search',
      platform: 'Google Search',
      label: 'Exact Filename & URL Stem Lookup',
      queryText: fileQuery,
      url: `https://www.google.com/search?q=${encodeURIComponent(fileQuery)}`,
      fallbackUrl: `https://www.bing.com/search?q=${encodeURIComponent(fileQuery)}`,
      fallbackNote: 'Bing frequently indexes raw directory listings and CDN filenames Google drops.',
      operatorsUsed: ['inurl:', 'OR'],
    });
  }

  if (params.cameraOrSoftware || params.authorOrCredit) {
    const metaTerm = [
      params.authorOrCredit ? `"${params.authorOrCredit}"` : '',
      params.cameraOrSoftware ? `"${params.cameraOrSoftware}"` : '',
      place ? `"${place}"` : '',
    ]
      .filter(Boolean)
      .join(' ');
    queries.push({
      id: 'se-google-metadata',
      group: 'search',
      platform: 'Google Search',
      label: 'EXIF Author / Camera / Credit Attribution Dork',
      queryText: metaTerm,
      url: `https://www.google.com/search?q=${encodeURIComponent(metaTerm)}`,
      operatorsUsed: ['"author"', '"camera"'],
    });
  }

  const bingQuery = [
    coreTerms || fallbackTerm,
    domain ? `site:${domain}` : '',
    params.fileType ? `filetype:${params.fileType}` : '',
    excludes.slice(0, 3).map((d) => `-site:${d}`).join(' '),
  ]
    .filter(Boolean)
    .join(' ');
  queries.push({
    id: 'se-bing',
    group: 'search',
    platform: 'Bing Search',
    label: 'Independent Index & Directory Fallback',
    queryText: bingQuery,
    url: `https://www.bing.com/search?q=${encodeURIComponent(bingQuery)}`,
    operatorsUsed: ['site:', '-site:', 'filetype:'],
  });

  const yandexDate =
    params.dateAfter && params.dateBefore
      ? `date:${params.dateAfter.replace(/-/g, '')}..${params.dateBefore.replace(/-/g, '')}`
      : '';
  const yandexQuery = [
    coreTerms || fallbackTerm,
    domain ? `site:${domain}` : '',
    yandexDate,
    params.fileType ? `mime:${params.fileType}` : '',
  ]
    .filter(Boolean)
    .join(' ');
  queries.push({
    id: 'se-yandex',
    group: 'search',
    platform: 'Yandex Web',
    label: 'Yandex Text & Non-Western Index Pivot',
    queryText: yandexQuery,
    url: `https://yandex.com/search/?text=${encodeURIComponent(yandexQuery)}`,
    fallbackUrl: `https://yandex.ru/search/?text=${encodeURIComponent(yandexQuery)}`,
    fallbackNote: 'Switch to yandex.ru for Russian/CIS-heavy results.',
    operatorsUsed: ['date:', 'mime:', 'site:'],
  });

  queries.push({
    id: 'se-ddg',
    group: 'search',
    platform: 'DuckDuckGo',
    label: 'Privacy-Preserving Search Fallback',
    queryText: [coreTerms || fallbackTerm, domain ? `site:${domain}` : '', exclStr].filter(Boolean).join(' '),
    url: `https://duckduckgo.com/?q=${encodeURIComponent([coreTerms || fallbackTerm, domain ? `site:${domain}` : '', exclStr].filter(Boolean).join(' '))}`,
    operatorsUsed: ['site:', '-site:'],
  });

  queries.push({
    id: 'se-brave',
    group: 'search',
    platform: 'Brave Search',
    label: 'Independent Crawler Index (No Google/Bing Dependency)',
    queryText: [coreTerms || fallbackTerm, domain ? `site:${domain}` : ''].filter(Boolean).join(' '),
    url: `https://search.brave.com/search?q=${encodeURIComponent([coreTerms || fallbackTerm, domain ? `site:${domain}` : ''].filter(Boolean).join(' '))}`,
    operatorsUsed: ['site:'],
  });

  const archiveTarget = params.remoteImageUrl.trim() || domain;
  queries.push({
    id: 'se-wayback',
    group: 'search',
    platform: 'Wayback Machine',
    label: archiveTarget ? 'Historical Snapshots of Image URL / Host' : 'Archive.org Domain & Image History',
    queryText: archiveTarget || '(enter Image URL or Target Domain)',
    url: archiveTarget
      ? `https://web.archive.org/web/*/${encodeURIComponent(archiveTarget)}`
      : 'https://web.archive.org/',
    fallbackUrl: archiveTarget
      ? `https://archive.ph/${encodeURIComponent(archiveTarget)}`
      : 'https://archive.ph/',
    fallbackNote: 'Use Archive.today (archive.ph) fallback when Wayback honors robots.txt exclusions.',
    operatorsUsed: ['web/*'],
    requiresValue: archiveTarget ? undefined : 'Image URL or Domain',
  });

  if (domain) {
    queries.push({
      id: 'se-urlscan',
      group: 'search',
      platform: 'URLScan.io',
      label: 'Hosting Infrastructure & Related Scans',
      queryText: `domain:${domain}`,
      url: `https://urlscan.io/search/#domain:${encodeURIComponent(domain)}`,
      fallbackUrl: `https://www.shodan.io/search?query=hostname:${encodeURIComponent(domain)}`,
      fallbackNote: 'Pivot to Shodan for server IP, TLS certificates, and open ports.',
      operatorsUsed: ['domain:'],
    });
  }

  if (params.sha256 && params.sha256 !== 'unavailable') {
    queries.push({
      id: 'se-hash-search',
      group: 'search',
      platform: 'Google + VirusTotal',
      label: 'Exact File Hash (SHA-256 / MD5) Web & Threat Lookup',
      queryText: `"${params.sha256}" OR "${params.md5}"`,
      url: `https://www.google.com/search?q=${encodeURIComponent(`"${params.sha256}" OR "${params.md5}"`)}`,
      fallbackUrl: `https://www.virustotal.com/gui/search/${encodeURIComponent(params.sha256)}`,
      fallbackNote: 'Direct passive lookup on VirusTotal without uploading file.',
      operatorsUsed: ['SHA-256', 'MD5'],
    });
  }

  // =========================================================================
  // 2. MAPS, SATELLITE, STREET-LEVEL & CHRONOLOCATION PIVOTS
  // =========================================================================
  const mapQueryStr = hasCoords
    ? `${latNum.toFixed(6)},${lonNum.toFixed(6)}`
    : place || kw || 'Enter coordinates or place name';

  queries.push({
    id: 'map-google',
    group: 'maps',
    platform: 'Google Maps',
    label: hasCoords ? 'Pin Coordinates + Satellite Layer' : 'Place / Landmark Search',
    queryText: mapQueryStr,
    url: hasCoords
      ? `https://www.google.com/maps/search/?api=1&query=${latNum.toFixed(6)},${lonNum.toFixed(6)}`
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place || kw)}`,
    fallbackUrl: hasCoords
      ? `https://www.google.com/maps/@${latNum.toFixed(6)},${lonNum.toFixed(6)},18z/data=!3m1!1e3`
      : undefined,
    fallbackNote: 'Satellite high-zoom fallback (`!3m1!1e3`).',
    operatorsUsed: hasCoords ? ['lat,lon', 'satellite'] : ['place'],
  });

  queries.push({
    id: 'map-streetview',
    group: 'maps',
    platform: 'Google Street View',
    label: 'Direct Ground-Level Panorama Check',
    queryText: hasCoords ? `pano @ ${latNum.toFixed(5)}, ${lonNum.toFixed(5)}` : 'Requires latitude & longitude',
    url: hasCoords
      ? `https://www.google.com/maps/@?api=1&map_action=pano&viewpoint=${latNum.toFixed(6)},${lonNum.toFixed(6)}`
      : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place || kw)}`,
    fallbackUrl: hasCoords
      ? `https://www.mapillary.com/app/?lat=${latNum.toFixed(6)}&lng=${lonNum.toFixed(6)}&z=17`
      : 'https://www.mapillary.com/app/',
    fallbackNote: 'Fallback to Mapillary or KartaView where Google Street View coverage is absent.',
    operatorsUsed: ['map_action=pano'],
    requiresValue: hasCoords ? undefined : 'Coordinates',
  });

  queries.push({
    id: 'map-google-earth',
    group: 'maps',
    platform: 'Google Earth Web',
    label: '3D Terrain, Building Heights & Skyline Check',
    queryText: hasCoords ? `@${latNum.toFixed(5)},${lonNum.toFixed(5)},450a,35y,0h,45t` : place || 'Earth Web',
    url: hasCoords
      ? `https://earth.google.com/web/@${latNum.toFixed(6)},${lonNum.toFixed(6)},450a,500d,35y,0h,45t,0r`
      : `https://earth.google.com/web/search/${encodeURIComponent(place || kw)}`,
    operatorsUsed: ['3D-tilt'],
  });

  queries.push({
    id: 'map-osm',
    group: 'maps',
    platform: 'OpenStreetMap',
    label: 'Vector Street, Rail & Building Footprint Map',
    queryText: hasCoords ? `mlat=${latNum.toFixed(6)}&mlon=${lonNum.toFixed(6)}` : place || kw,
    url: hasCoords
      ? `https://www.openstreetmap.org/?mlat=${latNum.toFixed(6)}&mlon=${lonNum.toFixed(6)}#map=17/${latNum.toFixed(6)}/${lonNum.toFixed(6)}`
      : `https://www.openstreetmap.org/search?query=${encodeURIComponent(place || kw)}`,
    operatorsUsed: ['mlat', 'mlon'],
  });

  const overpassQl = hasCoords
    ? buildOverpassQuery(latNum, lonNum, params.radiusKm * 1000, params.overpassFeature)
    : '// Enter coordinates to generate Overpass QL';
  queries.push({
    id: 'map-overpass',
    group: 'maps',
    platform: 'Overpass Turbo',
    label: `OSM Feature Query (${params.overpassFeature}, ${params.radiusKm} km radius)`,
    queryText: overpassQl,
    url: hasCoords
      ? `https://overpass-turbo.eu/?Q=${encodeURIComponent(overpassQl)}&R`
      : 'https://overpass-turbo.eu/',
    operatorsUsed: ['Overpass QL', `around:${params.radiusKm}km`],
    requiresValue: hasCoords ? undefined : 'Coordinates',
  });

  queries.push({
    id: 'map-bing-birdseye',
    group: 'maps',
    platform: 'Bing Maps (Aerial / Bird’s Eye)',
    label: '45° Oblique Aerial Facade Inspection',
    queryText: hasCoords ? `cp=${latNum.toFixed(6)}~${lonNum.toFixed(6)}&style=h` : place || kw,
    url: hasCoords
      ? `https://www.bing.com/maps?cp=${latNum.toFixed(6)}~${lonNum.toFixed(6)}&lvl=17&style=h`
      : `https://www.bing.com/maps?q=${encodeURIComponent(place || kw)}`,
    operatorsUsed: ['style=h (Hybrid/Birdseye)'],
  });

  queries.push({
    id: 'map-yandex',
    group: 'maps',
    platform: 'Yandex Maps & Panoramas',
    label: 'High-Res Satellite & CIS/European Street Panoramas',
    queryText: hasCoords ? `ll=${lonNum.toFixed(6)},${latNum.toFixed(6)} (lon,lat)` : place || kw,
    url: hasCoords
      ? `https://yandex.com/maps/?ll=${lonNum.toFixed(6)}%2C${latNum.toFixed(6)}&z=17&l=sat%2Cskl`
      : `https://yandex.com/maps/?text=${encodeURIComponent(place || kw)}`,
    operatorsUsed: ['l=sat,skl'],
  });

  queries.push({
    id: 'map-mapillary',
    group: 'maps',
    platform: 'Mapillary & KartaView',
    label: 'Crowdsourced Dashcam & Street-Level Photos',
    queryText: hasCoords ? `lat=${latNum.toFixed(5)} lng=${lonNum.toFixed(5)}` : 'Open Mapillary coverage',
    url: hasCoords
      ? `https://www.mapillary.com/app/?lat=${latNum.toFixed(6)}&lng=${lonNum.toFixed(6)}&z=17`
      : 'https://www.mapillary.com/app/',
    fallbackUrl: hasCoords
      ? `https://kartaview.org/map/@${latNum.toFixed(6)},${lonNum.toFixed(6)},17z`
      : 'https://kartaview.org/map/',
    fallbackNote: 'Use KartaView (formerly OpenStreetCam) when Mapillary has sparse street tracks.',
    operatorsUsed: ['street-level'],
  });

  const sunDate = params.dateAfter
    ? params.dateAfter.replace(/-/g, '.')
    : new Date().toISOString().slice(0, 10).replace(/-/g, '.');
  queries.push({
    id: 'map-suncalc',
    group: 'maps',
    platform: 'SunCalc',
    label: 'Shadow Azimuth & Chronolocation Verification',
    queryText: hasCoords ? `${latNum.toFixed(5)},${lonNum.toFixed(5)} @ ${sunDate}` : 'Requires coordinates',
    url: hasCoords
      ? `https://www.suncalc.org/#/${latNum.toFixed(5)},${lonNum.toFixed(5)},16/${sunDate}/14:00/1/3`
      : 'https://www.suncalc.org/',
    fallbackUrl: hasCoords
      ? `https://www.peakfinder.com/?lat=${latNum.toFixed(5)}&lng=${lonNum.toFixed(5)}`
      : 'https://www.peakfinder.com/',
    fallbackNote: 'Use PeakFinder fallback to verify distant mountain ridgelines and alpine silhouettes.',
    operatorsUsed: ['solar-azimuth', 'shadow-length'],
  });

  queries.push({
    id: 'map-sentinel',
    group: 'maps',
    platform: 'Sentinel Hub / Zoom Earth',
    label: 'Historical Satellite Imagery by Capture Date',
    queryText: hasCoords ? `${latNum.toFixed(5)}, ${lonNum.toFixed(5)} (${params.dateAfter || 'latest'})` : 'Satellite archive',
    url: hasCoords
      ? `https://zoom.earth/maps/satellite/#view=${latNum.toFixed(5)},${lonNum.toFixed(5)},16z`
      : 'https://zoom.earth/',
    fallbackUrl: hasCoords
      ? `https://apps.sentinel-hub.com/eo-browser/?zoom=15&lat=${latNum.toFixed(5)}&lng=${lonNum.toFixed(5)}`
      : 'https://apps.sentinel-hub.com/eo-browser/',
    fallbackNote: 'Sentinel Hub EO Browser provides free multi-date Sentinel-2 imagery for verifying seasonal snow/construction.',
    operatorsUsed: ['historical-sat'],
  });

  // =========================================================================
  // 3. SOCIAL MEDIA & COMMUNITY PLATFORM PIVOTS
  // =========================================================================
  const xParts = [
    coreTerms || fallbackTerm,
    user ? `(from:${user} OR @${user})` : '',
    tag ? `#${tag}` : '',
    params.dateAfter ? `since:${params.dateAfter}` : '',
    params.dateBefore ? `until:${params.dateBefore}` : '',
    hasCoords ? `geocode:${latNum.toFixed(5)},${lonNum.toFixed(5)},${params.radiusKm}km` : '',
    'filter:images',
  ].filter(Boolean);
  const xQuery = xParts.join(' ');
  queries.push({
    id: 'soc-x-advanced',
    group: 'social',
    platform: 'X (Twitter)',
    label: hasCoords ? 'Geotagged + Date-Window Media Search' : 'Advanced Media & Keyword Search',
    queryText: xQuery,
    url: `https://x.com/search?q=${encodeURIComponent(xQuery)}&src=typed_query&f=live`,
    fallbackUrl: `https://www.google.com/search?q=${encodeURIComponent(`site:x.com ${coreTerms || user || fallbackTerm}`)}`,
    fallbackNote: 'Use Google `site:x.com` fallback when not logged into X.',
    operatorsUsed: ['since:', 'until:', hasCoords ? 'geocode:' : 'filter:images'],
  });

  const igDork = `site:instagram.com ${[coreTerms || fallbackTerm, user ? `"${user}"` : '', tag ? `"#${tag}"` : ''].filter(Boolean).join(' ')}`;
  queries.push({
    id: 'soc-instagram',
    group: 'social',
    platform: 'Instagram',
    label: 'Public Post / Location / Tag Search (Google Dork Primary)',
    queryText: igDork,
    url: `https://www.google.com/search?q=${encodeURIComponent(igDork)}`,
    fallbackUrl: tag
      ? `https://www.instagram.com/explore/tags/${encodeURIComponent(tag)}/`
      : 'https://www.instagram.com/explore/',
    fallbackNote: 'Instagram restricts unauthenticated search; Google `site:instagram.com` reliably surfaces indexed captions and locations.',
    operatorsUsed: ['site:instagram.com'],
  });

  const tiktokTerm = coreTerms || tag || user || fallbackTerm;
  queries.push({
    id: 'soc-tiktok',
    group: 'social',
    platform: 'TikTok',
    label: 'Video / Location / Signage Cross-Reference',
    queryText: `site:tiktok.com ${tiktokTerm}`,
    url: `https://www.tiktok.com/search?q=${encodeURIComponent(tiktokTerm)}`,
    fallbackUrl: `https://www.google.com/search?q=${encodeURIComponent(`site:tiktok.com ${tiktokTerm}`)}`,
    fallbackNote: 'Fallback to Google `site:tiktok.com` if TikTok prompts login.',
    operatorsUsed: ['site:tiktok.com'],
  });

  const redditTerm = coreTerms || fallbackTerm;
  queries.push({
    id: 'soc-reddit',
    group: 'social',
    platform: 'Reddit',
    label: 'Community Submissions, Geolocation Threads & Archives',
    queryText: `site:reddit.com ${redditTerm}`,
    url: `https://www.reddit.com/search/?q=${encodeURIComponent(redditTerm)}&sort=new`,
    fallbackUrl: `https://www.google.com/search?q=${encodeURIComponent(`site:reddit.com ${redditTerm} ${params.dateAfter ? `after:${params.dateAfter}` : ''}`.trim())}`,
    fallbackNote: 'Use Google `site:reddit.com` or Arctic Shift / PullPush for deleted threads.',
    operatorsUsed: ['site:reddit.com', 'sort=new'],
  });

  const fbDork = `(site:facebook.com OR site:mbasic.facebook.com) ${[coreTerms || fallbackTerm, user ? `"${user}"` : ''].filter(Boolean).join(' ')}`;
  queries.push({
    id: 'soc-facebook',
    group: 'social',
    platform: 'Facebook',
    label: 'Public Pages, Groups & Posts Dork',
    queryText: fbDork,
    url: `https://www.google.com/search?q=${encodeURIComponent(fbDork)}`,
    fallbackUrl: `https://www.bing.com/search?q=${encodeURIComponent(`site:facebook.com ${coreTerms || fallbackTerm}`)}`,
    fallbackNote: 'Bing often indexes Facebook public pages differently than Google.',
    operatorsUsed: ['site:facebook.com', 'OR'],
  });

  const tgDork = `(site:t.me OR site:tgstat.com) ${[coreTerms || fallbackTerm, user ? `"${user}"` : ''].filter(Boolean).join(' ')}`;
  queries.push({
    id: 'soc-telegram',
    group: 'social',
    platform: 'Telegram (Public Channels)',
    label: 'Public t.me Channel Posts & Forwarded Media',
    queryText: tgDork,
    url: `https://www.google.com/search?q=${encodeURIComponent(tgDork)}`,
    fallbackUrl: `https://tgstat.com/en/search?q=${encodeURIComponent(coreTerms || fallbackTerm)}`,
    fallbackNote: 'TGStat indexes Telegram channel messages, forwards, and timestamps.',
    operatorsUsed: ['site:t.me', 'site:tgstat.com'],
  });

  const vkTerm = coreTerms || fallbackTerm;
  queries.push({
    id: 'soc-vk',
    group: 'social',
    platform: 'VK (VKontakte)',
    label: 'Eastern Europe / CIS Social Posts & Photo Albums',
    queryText: `site:vk.com ${vkTerm}`,
    url: `https://yandex.com/search/?text=${encodeURIComponent(`site:vk.com ${vkTerm}`)}`,
    fallbackUrl: `https://www.google.com/search?q=${encodeURIComponent(`site:vk.com ${vkTerm}`)}`,
    fallbackNote: 'Yandex indexes VK profiles and wall posts more thoroughly than Google.',
    operatorsUsed: ['site:vk.com', 'Yandex'],
  });

  const liDork = `(site:linkedin.com/posts OR site:linkedin.com/in) ${[params.authorOrCredit ? `"${params.authorOrCredit}"` : '', coreTerms || fallbackTerm].filter(Boolean).join(' ')}`;
  queries.push({
    id: 'soc-linkedin',
    group: 'social',
    platform: 'LinkedIn',
    label: 'Corporate Facilities, Events & Attribution Profiles',
    queryText: liDork,
    url: `https://www.google.com/search?q=${encodeURIComponent(liDork)}`,
    operatorsUsed: ['site:linkedin.com/posts'],
  });

  const ytTerm = coreTerms || fallbackTerm;
  queries.push({
    id: 'soc-youtube',
    group: 'social',
    platform: 'YouTube + Filmot',
    label: 'Video Footage & Auto-Caption Subtitle Search',
    queryText: ytTerm,
    url: `https://www.youtube.com/results?search_query=${encodeURIComponent(ytTerm)}`,
    fallbackUrl: `https://filmot.com/search/${encodeURIComponent(ytTerm)}/1`,
    fallbackNote: 'Filmot searches inside spoken YouTube subtitles to find location mentions.',
    operatorsUsed: ['YouTube', 'Filmot captions'],
  });

  queries.push({
    id: 'soc-flickr',
    group: 'social',
    platform: 'Flickr',
    label: hasCoords ? 'Geotagged Photography Map & Camera EXIF Archive' : 'High-Res Unstripped EXIF Photo Search',
    queryText: hasCoords
      ? `fLat=${latNum.toFixed(5)} fLon=${lonNum.toFixed(5)}`
      : [coreTerms || fallbackTerm, params.cameraOrSoftware].filter(Boolean).join(' '),
    url: hasCoords
      ? `https://www.flickr.com/map/?fLat=${latNum.toFixed(5)}&fLon=${lonNum.toFixed(5)}&zl=16`
      : `https://www.flickr.com/search/?text=${encodeURIComponent(coreTerms || fallbackTerm)}`,
    fallbackUrl: `https://www.flickr.com/search/?text=${encodeURIComponent(coreTerms || fallbackTerm)}`,
    fallbackNote: 'Flickr preserves full original camera EXIF and geotags — ideal for finding exact vantage-point reference photos.',
    operatorsUsed: hasCoords ? ['fLat', 'fLon'] : ['EXIF-rich'],
  });

  queries.push({
    id: 'soc-pinterest-bluesky',
    group: 'social',
    platform: 'Pinterest & Bluesky',
    label: 'Visual Boards & Open Social Feed Fallback',
    queryText: coreTerms || fallbackTerm,
    url: `https://bsky.app/search?q=${encodeURIComponent(coreTerms || fallbackTerm)}`,
    fallbackUrl: `https://www.pinterest.com/search/pins/?q=${encodeURIComponent(coreTerms || fallbackTerm)}`,
    fallbackNote: 'Bluesky requires no login for public keyword feeds; Pinterest surfaces re-pinned photography.',
    operatorsUsed: ['Bluesky', 'Pinterest'],
  });

  return queries;
}
