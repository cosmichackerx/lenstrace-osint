import type { EvidenceItem } from '../types/osint';

export interface SocialReversePlatformLink {
  id: string;
  platform: string;
  category: 'Microblog & News' | 'Communities & Forums' | 'Visual & Messaging' | 'Specialized Media';
  role: string;
  queryPreview: string;
  url: string;
}

export interface PossibleSourceAccount {
  id: string;
  handleOrName: string;
  sourceEvidence: string;
  signalType: 'EXIF Artist' | 'Copyright / Agency' | 'OCR @Handle' | 'Domain Owner' | 'Filename Origin';
  confidence: 'High' | 'Medium' | 'Low';
  verificationUrl: string;
}

export interface WeatherCrossCheckLink {
  id: string;
  name: string;
  role: string;
  url: string;
}

function buildCoreSocialQuery(evidence: EvidenceItem, customQuery?: string): string {
  const parts: string[] = [];
  if (customQuery?.trim()) {
    parts.push(customQuery.trim());
  }
  const topSpecialized = evidence.specializedOcr?.items?.[0]?.text?.trim();
  if (topSpecialized && !parts.some((p) => p.toLowerCase().includes(topSpecialized.toLowerCase()))) {
    parts.push(`"${topSpecialized}"`);
  }
  if (evidence.metadata.city) {
    parts.push(evidence.metadata.city);
  } else if (evidence.ocr?.suggestedPlace) {
    parts.push(evidence.ocr.suggestedPlace);
  }
  if (evidence.metadata.artist) {
    parts.push(`"${evidence.metadata.artist}"`);
  }
  if (parts.length === 0) {
    const stem = evidence.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim();
    parts.push(stem || 'evidence photo');
  }
  return parts.join(' ').slice(0, 140);
}

/**
 * Builds multi-platform social reverse & first-appearance hunt links across
 * X, Reddit, Telegram, VK, Instagram, Facebook, TikTok, 4chan, Discord, SauceNAO, and trace.moe.
 */
export function buildSocialReversePlatforms(
  evidence: EvidenceItem,
  customQuery?: string,
): SocialReversePlatformLink[] {
  const q = buildCoreSocialQuery(evidence, customQuery);
  const enc = encodeURIComponent(q);
  const remoteEnc = evidence.remoteUrl ? encodeURIComponent(evidence.remoteUrl) : '';
  const gps = evidence.metadata.gps;
  const xGeoQuery = gps
    ? `${q} geocode:${gps.latitude.toFixed(4)},${gps.longitude.toFixed(4)},10km`
    : q;

  return [
    {
      id: 'social-x',
      platform: 'X / Twitter',
      category: 'Microblog & News',
      role: 'Live posts, breaking news uploads, and geo-filtered eyewitness photos',
      queryPreview: xGeoQuery,
      url: `https://x.com/search?q=${encodeURIComponent(xGeoQuery)}&f=live`,
    },
    {
      id: 'social-reddit',
      platform: 'Reddit',
      category: 'Communities & Forums',
      role: 'Original uploader threads, OSINT subreddits, and repost chains',
      queryPreview: `site:reddit.com ${q}`,
      url: `https://www.reddit.com/search/?q=${enc}&sort=new`,
    },
    {
      id: 'social-telegram',
      platform: 'Telegram (TGStat)',
      category: 'Visual & Messaging',
      role: 'Public Telegram channels, conflict feeds, and forwarded photo origins',
      queryPreview: `site:t.me ${q}`,
      url: `https://www.google.com/search?q=${encodeURIComponent(`site:t.me OR site:tgstat.com ${q}`)}`,
    },
    {
      id: 'social-vk',
      platform: 'VK (VKontakte)',
      category: 'Visual & Messaging',
      role: 'Eastern European & CIS public walls, regional photo albums, and reposts',
      queryPreview: `site:vk.com ${q}`,
      url: `https://www.google.com/search?q=${encodeURIComponent(`site:vk.com ${q}`)}`,
    },
    {
      id: 'social-instagram',
      platform: 'Instagram',
      category: 'Visual & Messaging',
      role: 'Location-tagged posts, hashtags, and photographer handles',
      queryPreview: `site:instagram.com ${q}`,
      url: `https://www.google.com/search?q=${encodeURIComponent(`site:instagram.com ${q}`)}`,
    },
    {
      id: 'social-facebook',
      platform: 'Facebook',
      category: 'Visual & Messaging',
      role: 'Public local community groups, pages, and event uploads',
      queryPreview: `site:facebook.com ${q}`,
      url: `https://www.google.com/search?q=${encodeURIComponent(`site:facebook.com ${q}`)}`,
    },
    {
      id: 'social-tiktok',
      platform: 'TikTok',
      category: 'Visual & Messaging',
      role: 'Short-form video frames, street clips, and viral reposts',
      queryPreview: `site:tiktok.com ${q}`,
      url: `https://www.google.com/search?q=${encodeURIComponent(`site:tiktok.com ${q}`)}`,
    },
    {
      id: 'social-4chan',
      platform: '4chan / 4plebs Archive',
      category: 'Communities & Forums',
      role: 'Anonymous imageboard archives (/pol/, /k/, /b/) for earliest leak tracing',
      queryPreview: q,
      url: `https://archive.4plebs.org/_/search/text/${enc}/`,
    },
    {
      id: 'social-discord',
      platform: 'Discord (Public Index)',
      category: 'Communities & Forums',
      role: 'Public Discord servers, invite mirrors, and CDN media references',
      queryPreview: `site:discord.com OR site:disboard.org ${q}`,
      url: `https://www.google.com/search?q=${encodeURIComponent(`(site:discord.com OR site:disboard.org OR "cdn.discordapp.com") ${q}`)}`,
    },
    {
      id: 'social-saucenao',
      platform: 'SauceNAO',
      category: 'Specialized Media',
      role: 'Exact illustration, art, Pixiv, Twitter media & artist attribution lookup',
      queryPreview: evidence.remoteUrl || 'Upload image on SauceNAO',
      url: remoteEnc ? `https://saucenao.com/search.php?url=${remoteEnc}` : 'https://saucenao.com/',
    },
    {
      id: 'social-tracemoe',
      platform: 'trace.moe / Video Frame',
      category: 'Specialized Media',
      role: 'Reverse-search screenshots from anime, animation, or broadcast frames',
      queryPreview: evidence.remoteUrl || 'Upload frame on trace.moe',
      url: remoteEnc ? `https://trace.moe/?url=${remoteEnc}` : 'https://trace.moe/',
    },
  ];
}

/**
 * Extracts ranked Possible Source Accounts / original poster leads from EXIF, OCR, URLs, and filename heuristics.
 */
export function extractPossibleSourceAccounts(
  evidence: EvidenceItem,
  queue: EvidenceItem[],
): PossibleSourceAccount[] {
  const results: PossibleSourceAccount[] = [];
  const seen = new Set<string>();

  const pushUnique = (item: Omit<PossibleSourceAccount, 'id'>) => {
    const key = `${item.signalType}:${item.handleOrName.toLowerCase()}`;
    if (seen.has(key) || !item.handleOrName.trim()) return;
    seen.add(key);
    results.push({ ...item, id: `src-acct-${results.length + 1}` });
  };

  const scanItem = (ev: EvidenceItem) => {
    if (ev.metadata.artist) {
      pushUnique({
        handleOrName: ev.metadata.artist,
        sourceEvidence: ev.name,
        signalType: 'EXIF Artist',
        confidence: 'High',
        verificationUrl: `https://www.google.com/search?q=${encodeURIComponent(`"${ev.metadata.artist}" photographer OR photo`)}`,
      });
    }
    if (ev.metadata.copyright) {
      pushUnique({
        handleOrName: ev.metadata.copyright,
        sourceEvidence: ev.name,
        signalType: 'Copyright / Agency',
        confidence: 'High',
        verificationUrl: `https://www.google.com/search?q=${encodeURIComponent(`"${ev.metadata.copyright}"`)}`,
      });
    }
    const textBlob = [
      ev.ocr?.fullText ?? '',
      ...(ev.metadata.printableStrings ?? []).slice(0, 30),
    ].join('\n');
    const handleMatches = textBlob.match(/@[A-Za-z0-9_.-]{3,30}/g) ?? [];
    for (const h of handleMatches.slice(0, 6)) {
      pushUnique({
        handleOrName: h,
        sourceEvidence: ev.name,
        signalType: 'OCR @Handle',
        confidence: 'High',
        verificationUrl: `https://whatsmyname.app/?q=${encodeURIComponent(h.slice(1))}`,
      });
    }
    if (ev.remoteUrl) {
      try {
        const u = new URL(ev.remoteUrl);
        pushUnique({
          handleOrName: u.hostname,
          sourceEvidence: ev.name,
          signalType: 'Domain Owner',
          confidence: 'Medium',
          verificationUrl: `https://who.is/whois/${encodeURIComponent(u.hostname)}`,
        });
      } catch {
        // ignore invalid url
      }
    }
    if (ev.filenameHeuristic.likelyOrigin && !ev.filenameHeuristic.likelyOrigin.includes('Generic')) {
      pushUnique({
        handleOrName: ev.filenameHeuristic.likelyOrigin,
        sourceEvidence: ev.name,
        signalType: 'Filename Origin',
        confidence: ev.filenameHeuristic.confidence,
        verificationUrl: `https://www.google.com/search?q=${encodeURIComponent(`"${ev.name}"`)}`,
      });
    }
  };

  scanItem(evidence);
  for (const q of queue) {
    if (q.id !== evidence.id) scanItem(q);
  }
  return results;
}

/**
 * Builds a SunCalc.org URL synced directly to coordinates, date, local time, and pole height.
 */
export function buildSyncedSunCalcUrl(options: {
  lat: number;
  lon: number;
  utcDateStr: string;
  timeHHMM: string;
  poleHeightM: number;
}): string {
  const dateDot = options.utcDateStr.replace(/-/g, '.');
  const safeTime = /^\d{2}:\d{2}$/.test(options.timeHHMM) ? options.timeHHMM : '12:00';
  const safeHeight = Math.max(0.5, Number.isFinite(options.poleHeightM) ? options.poleHeightM : 10);
  return `https://www.suncalc.org/#/${options.lat.toFixed(5)},${options.lon.toFixed(5)},17/${dateDot}/${safeTime}/${safeHeight.toFixed(1)}/3`;
}

/**
 * Builds 1-click historical weather verification links for a specific coordinate and date
 * so analysts can confirm clear skies (sharp shadows) vs. overcast / snow / rain conditions.
 */
export function buildWeatherCrossCheckLinks(
  lat: number,
  lon: number,
  utcDateStr: string,
): WeatherCrossCheckLink[] {
  const safeDate = /^\d{4}-\d{2}-\d{2}$/.test(utcDateStr) ? utcDateStr : '2025-11-14';
  const yearMonth = safeDate.slice(0, 7);
  return [
    {
      id: 'weather-open-meteo',
      name: 'Open-Meteo Historical API',
      role: 'Hourly cloud cover %, direct solar radiation, temperature & precipitation JSON',
      url: `https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(4)}&longitude=${lon.toFixed(4)}&start_date=${safeDate}&end_date=${safeDate}&hourly=temperature_2m,cloud_cover,precipitation,direct_radiation`,
    },
    {
      id: 'weather-meteostat',
      name: 'Meteostat Station History',
      role: 'Nearest meteorological station observations for exact date',
      url: `https://meteostat.net/en/place/at/innsbruck?s=11120&t=${safeDate}/${safeDate}`,
    },
    {
      id: 'weather-timeanddate',
      name: 'TimeAndDate Solar & Weather',
      role: 'Historical sun altitude, twilight & sky condition lookup',
      url: `https://www.timeanddate.com/weather/@${lat.toFixed(4)},${lon.toFixed(4)}/historic?month=${Number(safeDate.slice(5, 7))}&year=${safeDate.slice(0, 4)}`,
    },
    {
      id: 'weather-ventusky',
      name: 'Ventusky Historical Cloud Map',
      role: `Visual satellite cloud & wind layer archive (${yearMonth})`,
      url: `https://www.ventusky.com/?p=${lat.toFixed(2)};${lon.toFixed(2)};7&l=clouds-total&t=${safeDate.replace(/-/g, '')}/1200`,
    },
  ];
}
