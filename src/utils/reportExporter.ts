import type {
  EvidenceItem,
  GeneratedPivotQuery,
  PivotStatus,
  QueryBuilderParams,
  ReverseEngineEntry,
} from '../types/osint';

export interface MarkdownReportOptions {
  previewRelativePath?: string;
}

export function buildMarkdownReport(
  evidence: EvidenceItem,
  params: QueryBuilderParams,
  reverseEngines: ReverseEngineEntry[],
  pivots: GeneratedPivotQuery[],
  statuses: Record<string, PivotStatus>,
  notes: string,
  options?: MarkdownReportOptions,
): string {
  const lines: string[] = [];
  lines.push(`# OSINT Image Investigation Dossier: ${evidence.name}`);
  lines.push(`Generated: ${new Date().toISOString()}`);
  lines.push('');

  if (options?.previewRelativePath) {
    lines.push('## Source Evidence Preview');
    lines.push(`![Source Evidence Preview: ${evidence.name}](${options.previewRelativePath})`);
    lines.push(
      `_${evidence.name} · ${evidence.metadata.structure.format} · ${evidence.width} × ${evidence.height} px · SHA-256 \`${evidence.hashes.sha256.slice(0, 16)}...\`_`,
    );
    lines.push('');
  }

  lines.push('## 1. Evidence Overview & Hashes');
  lines.push(`- **Source**: ${evidence.sourceType}${evidence.remoteUrl ? ` (${evidence.remoteUrl})` : ''}`);
  lines.push(`- **Format / Dimensions**: ${evidence.metadata.structure.format} · ${evidence.width} × ${evidence.height} px · ${evidence.byteLength.toLocaleString()} bytes`);
  lines.push(`- **SHA-256**: \`${evidence.hashes.sha256}\``);
  lines.push(`- **SHA-1**: \`${evidence.hashes.sha1}\``);
  lines.push(`- **MD5**: \`${evidence.hashes.md5}\``);
  if (evidence.hashes.aHash) lines.push(`- **Perceptual aHash (64-bit)**: \`${evidence.hashes.aHash}\``);
  if (evidence.hashes.dHash) lines.push(`- **Perceptual dHash (64-bit)**: \`${evidence.hashes.dHash}\``);
  lines.push(`- **Filename Origin Heuristic**: ${evidence.filenameHeuristic.likelyOrigin} (${evidence.filenameHeuristic.confidence})`);
  lines.push('');

  lines.push('## 2. Key Forensic Findings');
  for (const f of evidence.findings) {
    lines.push(`- **[${f.severity.toUpperCase()} / ${f.category}] ${f.title}**: ${f.detail}`);
  }
  lines.push('');

  if (evidence.ocr && (evidence.ocr.fullText || evidence.ocr.entities.length > 0)) {
    lines.push('## 2B. Visible Text (OCR) & Extracted OSINT Entities');
    if (evidence.ocr.fullText) {
      lines.push('```text');
      lines.push(evidence.ocr.fullText);
      lines.push('```');
    }
    if (evidence.ocr.entities.length > 0) {
      lines.push('| Type | Value | Context |');
      lines.push('| --- | --- | --- |');
      for (const ent of evidence.ocr.entities) {
        lines.push(`| ${ent.type} | ${ent.value.replace(/\|/g, '\\|')} | ${ent.context.replace(/\|/g, '\\|')} |`);
      }
    }
    lines.push('');
  }

  lines.push('## 3. Extracted Metadata');
  if (evidence.metadata.entries.length === 0) {
    lines.push('_No metadata tags extracted._');
  } else {
    lines.push('| Group | Tag | Value |');
    lines.push('| --- | --- | --- |');
    for (const entry of evidence.metadata.entries) {
      lines.push(`| ${entry.group} | ${entry.tag} | ${entry.value.replace(/\|/g, '\\|')} |`);
    }
  }
  lines.push('');

  lines.push('## 4. Analyst Notes');
  lines.push(notes.trim() ? notes.trim() : '_No notes recorded._');
  lines.push('');

  lines.push('## 5. Reverse Image Search Links & Fallbacks');
  for (const eng of reverseEngines) {
    const status = statuses[`rev-${eng.id}`] ?? 'pending';
    const target = eng.directUrl ?? eng.uploadFallbackUrl;
    lines.push(`- [${status.toUpperCase()}] **${eng.name}**: ${target} _(${eng.directUrl ? 'Direct URL' : 'Upload Fallback'})_`);
  }
  lines.push('');

  lines.push('## 6. Generated Search Engine, Map & Social Media Pivots');
  for (const p of pivots) {
    const status = statuses[p.id] ?? 'pending';
    lines.push(`- [${status.toUpperCase()}] **${p.platform} — ${p.label}**`);
    lines.push(`  - Query: \`${p.queryText.replace(/\n/g, ' ')}\``);
    lines.push(`  - Link: ${p.url}`);
    if (p.fallbackUrl) lines.push(`  - Fallback: ${p.fallbackUrl}`);
  }
  lines.push('');

  lines.push('## 7. Active Investigation Parameters');
  lines.push('```json');
  lines.push(JSON.stringify(params, null, 2));
  lines.push('```');

  return lines.join('\n');
}

export function buildHtmlLaunchpad(
  evidence: EvidenceItem,
  reverseEngines: ReverseEngineEntry[],
  pivots: GeneratedPivotQuery[],
  previewDataUrl?: string,
): string {
  const esc = (s: string) =>
    s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

  const safePreviewSrc =
    previewDataUrl && /^data:image\/(jpeg|jpg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(previewDataUrl)
      ? previewDataUrl
      : null;

  const revList = reverseEngines
    .map((e) => {
      const href = e.directUrl ?? e.uploadFallbackUrl;
      const mode = e.directUrl ? 'Direct URL' : 'Upload Fallback';
      return `<li><a href="${esc(href)}" target="_blank" rel="noopener noreferrer">${esc(e.name)}</a> <span>(${mode}) — ${esc(e.strengths)}</span></li>`;
    })
    .join('\n');

  const pivotList = pivots
    .map(
      (p) =>
        `<li><strong>${esc(p.platform)}</strong>: <a href="${esc(p.url)}" target="_blank" rel="noopener noreferrer">${esc(p.label)}</a>${
          p.fallbackUrl
            ? ` · <a href="${esc(p.fallbackUrl)}" target="_blank" rel="noopener noreferrer">Fallback</a>`
            : ''
        }<code>${esc(p.queryText)}</code></li>`,
    )
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>LensTrace Launchpad — ${esc(evidence.name)}</title>
<style>
  body { font-family: system-ui, -apple-system, sans-serif; max-width: 960px; margin: 32px auto; padding: 0 20px; color: #0f172a; line-height: 1.5; }
  h1 { font-size: 1.5rem; margin-bottom: 4px; }
  h2 { font-size: 1.1rem; margin-top: 28px; border-bottom: 1px solid #cbd5e1; padding-bottom: 6px; }
  .meta { color: #475569; font-size: 0.875rem; font-family: ui-monospace, monospace; }
  .preview-card { margin: 18px 0; padding: 12px; border: 1px solid #cbd5e1; border-radius: 8px; background: #f8fafc; display: inline-block; max-width: 100%; }
  .preview-card img { display: block; max-width: 480px; max-height: 320px; width: auto; height: auto; border-radius: 4px; border: 1px solid #e2e8f0; }
  .preview-card figcaption { margin-top: 8px; font-size: 0.78rem; color: #475569; font-family: ui-monospace, monospace; }
  ul { padding-left: 18px; }
  li { margin: 8px 0; }
  a { color: #0369a1; font-weight: 600; text-decoration: none; }
  a:hover { text-decoration: underline; }
  code { display: block; margin-top: 4px; padding: 6px 10px; background: #f1f5f9; border-radius: 4px; font-size: 0.8rem; word-break: break-all; }
</style>
</head>
<body>
  <h1>OSINT Launchpad: ${esc(evidence.name)}</h1>
  <div class="meta">SHA-256: ${esc(evidence.hashes.sha256)} · MD5: ${esc(evidence.hashes.md5)}</div>
  ${
    safePreviewSrc
      ? `<figure class="preview-card"><img src="${safePreviewSrc}" alt="Source Evidence Preview: ${esc(evidence.name)}" /><figcaption>Source Evidence Preview · ${esc(evidence.name)} (${evidence.width}×${evidence.height} px)</figcaption></figure>`
      : ''
  }
  <h2>Reverse Image Search Engines</h2>
  <ul>${revList}</ul>
  <h2>Search Engine, Map &amp; Social Media Pivots</h2>
  <ul>${pivotList}</ul>
</body>
</html>`;
}

function escapeCsvField(value: string): string {
  const normalized = value.replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (/[",\n]/.test(normalized)) {
    return `"${normalized.replace(/"/g, '""')}"`;
  }
  return normalized;
}

export function buildExifDictionaryFilename(
  fileName: string,
  suffix: 'raw' | 'filtered' = 'raw',
): string {
  const stem =
    fileName
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64) || 'evidence';
  return suffix === 'filtered'
    ? `${stem}_filtered_exif_metadata.csv`
    : `${stem}_raw_exif_metadata.csv`;
}

export interface RawExifCsvExportResult {
  csv: string;
  fileName: string;
  rowCount: number;
}

/**
 * Serializes the parsed raw EXIF / XMP / IPTC / File metadata dictionary
 * into an RFC 4180 compliant CSV string ready for direct download.
 */
export function buildRawExifMetadataCsv(
  evidence: EvidenceItem,
  options?: {
    entries?: EvidenceItem['metadata']['entries'];
    suffix?: 'raw' | 'filtered';
  },
): RawExifCsvExportResult {
  const sourceEntries = options?.entries ?? evidence.metadata.entries;
  const header = [
    'FileName',
    'SHA256',
    'Format',
    'Dimensions',
    'Group',
    'Tag',
    'Value',
    'OSINTRelevance',
  ];

  const dimensions = `${evidence.width}x${evidence.height}`;
  const format = evidence.metadata.structure.format;
  const rows: string[] = [header.join(',')];

  for (const entry of sourceEntries) {
    rows.push(
      [
        evidence.name,
        evidence.hashes.sha256,
        format,
        dimensions,
        entry.group,
        entry.tag,
        entry.value,
        entry.osintRelevance ?? '',
      ]
        .map((cell) => escapeCsvField(String(cell)))
        .join(','),
    );
  }

  return {
    csv: `\uFEFF${rows.join('\r\n')}\r\n`,
    fileName: buildExifDictionaryFilename(evidence.name, options?.suffix ?? 'raw'),
    rowCount: sourceEntries.length,
  };
}

/**
 * Serializes the raw EXIF metadata dictionary across one or more queued evidence photos
 * into a single RFC 4180 CSV file.
 */
export function buildBatchRawExifMetadataCsv(items: EvidenceItem[]): RawExifCsvExportResult {
  if (items.length === 1) {
    return buildRawExifMetadataCsv(items[0]);
  }

  const header = [
    'FileName',
    'SHA256',
    'Format',
    'Dimensions',
    'Group',
    'Tag',
    'Value',
    'OSINTRelevance',
  ];
  const rows: string[] = [header.join(',')];
  let rowCount = 0;

  for (const ev of items) {
    const dimensions = `${ev.width}x${ev.height}`;
    const format = ev.metadata.structure.format;
    for (const entry of ev.metadata.entries) {
      rows.push(
        [
          ev.name,
          ev.hashes.sha256,
          format,
          dimensions,
          entry.group,
          entry.tag,
          entry.value,
          entry.osintRelevance ?? '',
        ]
          .map((cell) => escapeCsvField(String(cell)))
          .join(','),
      );
      rowCount++;
    }
  }

  return {
    csv: `\uFEFF${rows.join('\r\n')}\r\n`,
    fileName: `lenstrace_batch_${items.length}_raw_exif_metadata.csv`,
    rowCount,
  };
}

export function triggerFileDownload(content: string, fileName: string, mimeType: string): void {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
