import type { ReverseEngineEntry, ReverseSearchOptions } from '../types/osint';

export const DEFAULT_REVERSE_OPTIONS: ReverseSearchOptions = {
  tinEyeSort: 'crawl_date',
  tinEyeOrder: 'asc',
  googleLang: 'en',
  googleRegion: 'us',
  yandexMirror: 'yandex.com',
  includeCropHint: false,
};

function normalizePublicUrl(rawUrl: string): string | null {
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    return null;
  }
  return null;
}

/**
 * Generates the full reverse image search matrix with Direct-URL links,
 * explicit local-file Upload Fallback URLs, and engine-specific option parameters.
 */
export function buildReverseSearchMatrix(
  rawRemoteUrl: string,
  sha256: string,
  options: ReverseSearchOptions = DEFAULT_REVERSE_OPTIONS,
): ReverseEngineEntry[] {
  const validUrl = normalizePublicUrl(rawRemoteUrl);
  const enc = validUrl ? encodeURIComponent(validUrl) : null;

  return [
    // GENERAL VISUAL SEARCH ENGINES
    {
      id: 'google-lens',
      name: 'Google Lens',
      category: 'general',
      strengths: 'Landmarks, signage OCR, products, exact matches, and global web coverage',
      supportsDirectUrl: true,
      directUrl: enc
        ? `https://lens.google.com/uploadbyurl?url=${enc}&hl=${encodeURIComponent(options.googleLang)}&gl=${encodeURIComponent(options.googleRegion)}`
        : null,
      uploadFallbackUrl: `https://lens.google.com/?hl=${encodeURIComponent(options.googleLang)}`,
      fallbackSteps: 'Open Google Lens → click "Upload a file" or press Ctrl+V after copying the image or ROI crop.',
      optionSummary: `Locale: hl=${options.googleLang} · gl=${options.googleRegion}`,
      queryNotes: 'Switch to the "Exact matches" tab in Google Lens for earliest publication dates, or "Text" for foreign signage translation.',
    },
    {
      id: 'google-images-classic',
      name: 'Google Images (Classic Fallback)',
      category: 'general',
      strengths: 'Legacy image index fallback when Lens throttles or groups visually similar noise',
      supportsDirectUrl: true,
      directUrl: enc
        ? `https://www.google.com/searchbyimage?image_url=${enc}&sbisrc=cr_1_5_2&hl=${encodeURIComponent(options.googleLang)}`
        : null,
      uploadFallbackUrl: 'https://images.google.com/',
      fallbackSteps: 'Open Google Images → click the camera icon ("Search by image") → upload file or drag crop.',
      queryNotes: 'Often surfaces older web pages and forum embeds missed by product-biased Lens ranking.',
    },
    {
      id: 'yandex-images',
      name: `Yandex Images (${options.yandexMirror})`,
      category: 'general',
      strengths: 'Industry leader for architecture, geolocation, streetscapes, vehicles, and Eastern Europe/CIS',
      supportsDirectUrl: true,
      directUrl: enc
        ? `https://${options.yandexMirror}/images/search?rpt=imageview&url=${enc}`
        : null,
      uploadFallbackUrl: `https://${options.yandexMirror}/images/`,
      fallbackSteps: `Open ${options.yandexMirror}/images → click the camera icon → upload image or ROI crop.`,
      optionSummary: `Mirror: ${options.yandexMirror}`,
      queryNotes: 'Use Yandex built-in crop handles on architectural details, signage, or skyline silhouettes; toggle yandex.ru mirror if .com rate-limits.',
    },
    {
      id: 'bing-visual',
      name: 'Bing Visual Search',
      category: 'general',
      strengths: 'Strong region-crop detection, commercial objects, and independent non-Google web index',
      supportsDirectUrl: true,
      directUrl: enc
        ? `https://www.bing.com/images/search?view=detailv2&iss=sbi&form=SBIVSP&q=imgurl:${enc}`
        : null,
      uploadFallbackUrl: 'https://www.bing.com/visualsearch',
      fallbackSteps: 'Open Bing Visual Search → paste image (Ctrl+V) or upload file/crop.',
      queryNotes: 'Check the "Pages with this image" tab and drag Bing crop corners around distinct foreground objects.',
    },
    {
      id: 'tineye',
      name: 'TinEye',
      category: 'general',
      strengths: 'Exact-match chronological origin tracking, oldest crawl date, and largest uncropped resolution',
      supportsDirectUrl: true,
      directUrl: enc
        ? `https://tineye.com/search?url=${enc}&sort=${encodeURIComponent(options.tinEyeSort)}&order=${encodeURIComponent(options.tinEyeOrder)}`
        : null,
      uploadFallbackUrl: 'https://tineye.com/',
      fallbackSteps: 'Open TinEye → click Upload arrow or paste image URL → sort results by Oldest or Biggest Image.',
      optionSummary: `Sort: ${options.tinEyeSort} (${options.tinEyeOrder})`,
      queryNotes: 'Best tool to disprove "breaking news" recycled photos by sorting crawl_date ascending (oldest first).',
    },
    {
      id: 'baidu-shitu',
      name: 'Baidu ShiTu',
      category: 'general',
      strengths: 'Mainland China, East Asian e-commerce, Weibo/Bilibili/Zhihu, and industrial equipment',
      supportsDirectUrl: true,
      directUrl: enc
        ? `https://graph.baidu.com/details?isfromtusoupc=1&tn=pc&carousel=0&image=${enc}`
        : null,
      uploadFallbackUrl: 'https://image.baidu.com/',
      fallbackSteps: 'Open Baidu Image → click the camera icon inside the search bar → upload local file.',
      queryNotes: 'Essential fallback when Google/Bing return zero hits on East Asian streetscapes or hardware.',
    },
    {
      id: 'sogou-pic',
      name: 'Sogou Image Search (CN Fallback)',
      category: 'general',
      strengths: 'WeChat public articles & Chinese web indexing missed by Baidu',
      supportsDirectUrl: true,
      directUrl: enc
        ? `https://pic.sogou.com/ris?query=${enc}&flag=1`
        : null,
      uploadFallbackUrl: 'https://pic.sogou.com/',
      fallbackSteps: 'Open pic.sogou.com → click camera icon → upload image.',
      queryNotes: 'Secondary East Asian fallback for product catalogs and WeChat-embedded photography.',
    },
    {
      id: '360-shitu',
      name: '360 Shitu (CN Fallback)',
      category: 'general',
      strengths: 'Tertiary Chinese search engine visual index',
      supportsDirectUrl: false,
      directUrl: null,
      uploadFallbackUrl: 'https://st.so.com/',
      fallbackSteps: 'Upload-only portal: open st.so.com → click upload button to submit local file or crop.',
      queryNotes: 'Useful when Baidu or Sogou blocks automated URL parameters.',
    },
    {
      id: 'lenso-ai',
      name: 'Lenso.ai',
      category: 'general',
      strengths: 'Categorized visual search split by Places, Duplicates, People, Similar, and Related',
      supportsDirectUrl: false,
      directUrl: null,
      uploadFallbackUrl: 'https://lenso.ai/',
      fallbackSteps: 'Upload-only portal: open lenso.ai → drop image or cropped landmark → inspect "Places" and "Duplicates".',
      queryNotes: 'Dedicated "Places" category excels on skylines, bridges, and architectural landmarks.',
    },

    // SPECIALIZED: FACES, ARTWORK, REDDIT, ARCHIVES
    {
      id: 'pimeyes',
      name: 'PimEyes',
      category: 'specialized',
      strengths: 'Facial recognition across public web pages, news, and blogs (requires subject face crop)',
      supportsDirectUrl: false,
      directUrl: null,
      uploadFallbackUrl: 'https://pimeyes.com/en',
      fallbackSteps: 'Use the ROI Crop tool to isolate the face first → download crop → upload at pimeyes.com.',
      queryNotes: 'Does not index major walled-garden social networks directly; pair with FaceCheck.ID and Yandex.',
    },
    {
      id: 'facecheck-id',
      name: 'FaceCheck.ID',
      category: 'specialized',
      strengths: 'Face-to-social-profile matching across public social media, YouTube, and news clips',
      supportsDirectUrl: false,
      directUrl: null,
      uploadFallbackUrl: 'https://facecheck.id/',
      fallbackSteps: 'Crop tight around the face using ROI Crop → upload at facecheck.id.',
      queryNotes: 'Upload-only; verify ethical/legal scope before conducting facial searches.',
    },
    {
      id: 'saucenao',
      name: 'SauceNAO',
      category: 'specialized',
      strengths: 'Illustrations, Pixiv, DeviantArt, Twitter art, film frames, and cropped media sources',
      supportsDirectUrl: true,
      directUrl: enc
        ? `https://saucenao.com/search.php?url=${enc}`
        : null,
      uploadFallbackUrl: 'https://saucenao.com/',
      fallbackSteps: 'Open saucenao.com → choose file → click Search.',
      queryNotes: 'Returns similarity percentage and direct artist/post IDs even on heavily cropped frames.',
    },
    {
      id: 'iqdb',
      name: 'IQDB Multi-Service',
      category: 'specialized',
      strengths: 'Artwork, digital media, and imageboard provenance',
      supportsDirectUrl: true,
      directUrl: enc ? `https://iqdb.org/?url=${enc}` : null,
      uploadFallbackUrl: 'https://iqdb.org/',
      fallbackSteps: 'Open iqdb.org → upload local file (max 8 MB).',
      queryNotes: 'Cross-queries multiple visual booru and media archives simultaneously.',
    },
    {
      id: 'karmadecay',
      name: 'KarmaDecay (Reddit History)',
      category: 'specialized',
      strengths: 'Historical Reddit submissions and repost timelines',
      supportsDirectUrl: true,
      directUrl: enc ? `https://karmadecay.com/search?q=${enc}` : null,
      uploadFallbackUrl: 'https://karmadecay.com/',
      fallbackSteps: 'Open karmadecay.com → upload image or paste Imgur/Reddit image URL.',
      queryNotes: 'Fallback if KarmaDecay misses recent posts: use TinEye or Google `site:reddit.com` dork.',
    },

    // META ROUTERS & HASH / PROVENANCE CHECKS
    {
      id: 'imgops',
      name: 'ImgOps Meta-Router',
      category: 'meta',
      strengths: 'One-stop meta-router chaining reverse search, EXIF, ELA, and crop tools',
      supportsDirectUrl: true,
      directUrl: validUrl ? `https://imgops.com/${validUrl}` : null,
      uploadFallbackUrl: 'https://imgops.com/',
      fallbackSteps: 'Open imgops.com → upload image (creates temporary hosted link) → fan out to 10+ engines.',
      queryNotes: 'Helpful fallback when you have a local file and want a single temporary URL for URL-only engines (avoid for sensitive/private evidence!).',
    },
    {
      id: 'virustotal-hash',
      name: 'VirusTotal File Hash Lookup',
      category: 'meta',
      strengths: 'Checks exact SHA-256 hash against malware, steganography, and threat intelligence reports',
      supportsDirectUrl: Boolean(sha256 && sha256 !== 'unavailable'),
      directUrl:
        sha256 && sha256 !== 'unavailable'
          ? `https://www.virustotal.com/gui/search/${encodeURIComponent(sha256)}`
          : null,
      uploadFallbackUrl: 'https://www.virustotal.com/gui/home/search',
      fallbackSteps: 'Copy SHA-256 from the Metadata tab and search on VirusTotal without uploading the raw file.',
      queryNotes: 'Safe passive lookup using file hash only — never uploads sensitive evidence.',
    },
  ];
}
