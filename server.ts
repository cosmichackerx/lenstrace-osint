import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocket, WebSocketServer } from 'ws';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import {
  extractGroundingSources,
  normalizeAiAnalysisResult,
  normalizeDeepOsintResult,
} from './src/utils/aiOsint.ts';
import { normalizeSpecializedOcrResult } from './src/utils/specializedOcr.ts';
import { normalizeAutopilotHandoffResult } from './src/utils/autopilotHandoff.ts';
import { normalizeDeepAiDetectorResult } from './src/utils/aiImageDetector.ts';
import { normalizeDeepCodeScanResult } from './src/utils/codeScanner.ts';
import { normalizeFaceObjectIntelResult } from './src/utils/plateAndIntel.ts';
import {
  callGroqFallback,
  callGroqFallbackStream,
  extractJsonFromModelText,
  isApiKeyConfigured,
  shouldTriggerGroqFallback,
  type AiProviderUsed,
  type ChatHistoryTurn,
  type InlineImageInput,
} from './src/utils/aiProvider.ts';
import {
  pushRingBuffer,
  type ClientToServerWsMessage,
  type PipelineTelemetryEvent,
  type ServerLogEntry,
  type ServerLogLevel,
  type ServerToClientWsMessage,
} from './src/utils/wsTelemetry.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT) || 3000;
const isProd = process.env.NODE_ENV === 'production';

const GEMINI_MODEL = 'gemini-4-hydrogen';

function createGeminiClient(): GoogleGenAI | null {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  if (!isApiKeyConfigured(apiKey, 'MY_GEMINI_API_KEY')) {
    return null;
  }
  return new GoogleGenAI({
    apiKey: apiKey!,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function getGroqApiKey(): string | null {
  const key = process.env.GROQ_API_KEY?.trim();
  return isApiKeyConfigured(key, 'MY_GROQ_API_KEY') ? key! : null;
}

function formatGeminiError(
  err: unknown,
  contextLabel: string,
  options?: { isGrounding?: boolean; groqConfigured?: boolean },
): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : `${contextLabel} failed.`;
  if (/API_KEY_INVALID|PERMISSION_DENIED|403/i.test(raw)) {
    return {
      status: 403,
      message: `${contextLabel}: API key was rejected. Verify your GEMINI_API_KEY (or optional GROQ_API_KEY fallback) in Settings > Secrets.`,
    };
  }
  if (/RESOURCE_EXHAUSTED|429/i.test(raw)) {
    return {
      status: 429,
      message: options?.isGrounding
        ? `${contextLabel}: Live Google Search / Google Maps grounding quota is unavailable on the current Gemini API key tier. Attach a billing-enabled GEMINI_API_KEY (or set GROQ_API_KEY for non-grounded fallback) in Settings > Secrets.`
        : `${contextLabel}: Gemini API rate limit or quota reached.${
            options?.groqConfigured
              ? ' Groq fallback was also attempted and returned an error.'
              : ' Configure GROQ_API_KEY in Settings > Secrets to enable automatic Groq fallback, or check your Gemini quota.'
          }`,
    };
  }
  return {
    status: 502,
    message: `${contextLabel}: ${raw}`,
  };
}

async function withRetry<T>(fn: () => Promise<T>, maxRetries = 1): Promise<T> {
  let lastErr: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      return await fn();
    } catch (err) {
      lastErr = err;
      const msg = err instanceof Error ? err.message : '';
      const retryable = /503|500|UNAVAILABLE|DEADLINE_EXCEEDED/i.test(msg);
      if (!retryable || attempt === maxRetries) throw err;
      await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
    }
  }
  throw lastErr;
}

/**
 * Primary Gemini call with automatic server-side Groq fallback when Gemini
 * is unconfigured, rate-limited (429 / RESOURCE_EXHAUSTED), or unavailable.
 */
async function executeAiWithGroqFallback<TGemini>(opts: {
  ai: GoogleGenAI | null;
  geminiCall: (client: GoogleGenAI) => Promise<TGemini>;
  groqRequest: {
    systemInstruction?: string;
    prompt: string;
    images?: InlineImageInput[];
    history?: ChatHistoryTurn[];
    requireJson?: boolean;
    maxTokens?: number;
  };
}): Promise<
  | { provider: 'gemini'; geminiResponse: TGemini }
  | { provider: 'groq-fallback'; groqText: string; fallbackModel: string }
> {
  const groqKey = getGroqApiKey();
  let primaryError: unknown = null;

  if (opts.ai) {
    try {
      const geminiResponse = await withRetry(() => opts.geminiCall(opts.ai!));
      return { provider: 'gemini', geminiResponse };
    } catch (err) {
      primaryError = err;
      if (!groqKey || !shouldTriggerGroqFallback(err)) {
        throw err;
      }
    }
  }

  if (groqKey) {
    try {
      const groqRes = await callGroqFallback({
        apiKey: groqKey,
        ...opts.groqRequest,
      });
      return {
        provider: 'groq-fallback',
        groqText: groqRes.text,
        fallbackModel: groqRes.model,
      };
    } catch (groqErr) {
      if (primaryError) {
        const gMsg = primaryError instanceof Error ? primaryError.message : String(primaryError);
        const qMsg = groqErr instanceof Error ? groqErr.message : String(groqErr);
        throw new Error(`${gMsg} | Groq fallback also failed: ${qMsg}`);
      }
      throw groqErr;
    }
  }

  throw (
    primaryError ??
    new Error('No AI provider key configured. Add GEMINI_API_KEY or GROQ_API_KEY in Settings > Secrets.')
  );
}

function sanitizeImagePayload(body: Record<string, unknown>): {
  imageBase64: string;
  mimeType: string;
} | null {
  const imageBase64 = body.imageBase64;
  if (!imageBase64 || typeof imageBase64 !== 'string') return null;
  const mimeType =
    typeof body.mimeType === 'string' && body.mimeType.startsWith('image/')
      ? body.mimeType
      : 'image/jpeg';
  return { imageBase64, mimeType };
}

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '16mb' }));

  // Real-time WebSocket Diagnostics Telemetry Hub (Server as Source of Truth)
  const serverStartedAt = Date.now();
  const wss = new WebSocketServer({ noServer: true });
  const clientThreadCounts = new Map<WebSocket, number>();
  let activeServerThreads = 0;
  let heartbeatSeq = 1;
  let logSeq = 1;
  let telemetrySeq = 1;
  let recentLogs: ServerLogEntry[] = [];
  let recentTelemetry: PipelineTelemetryEvent[] = [];

  const getMemoryMb = () => Math.round((process.memoryUsage().rss / (1024 * 1024)) * 10) / 10;
  const getUptimeSec = () => Math.floor((Date.now() - serverStartedAt) / 1000);
  const getClientThreadsTotal = () => {
    let total = 0;
    for (const v of clientThreadCounts.values()) total += v;
    return total;
  };
  const getTotalActiveThreads = () => activeServerThreads + getClientThreadsTotal();

  const broadcastWs = (payload: ServerToClientWsMessage) => {
    const serialized = JSON.stringify(payload);
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(serialized);
      }
    }
  };

  const emitServerLog = (
    level: ServerLogLevel,
    source: ServerLogEntry['source'],
    message: string,
    extra?: { route?: string; statusCode?: number; durationMs?: number },
  ) => {
    const entry: ServerLogEntry = {
      id: `log-${Date.now()}-${logSeq++}`,
      ts: new Date().toISOString(),
      level,
      source,
      message,
      ...extra,
    };
    recentLogs = pushRingBuffer(recentLogs, entry, 150);
    broadcastWs({
      type: 'server_log',
      entry,
      activeThreads: getTotalActiveThreads(),
      activeSockets: wss.clients.size,
    });
  };

  const emitServerPipelineEvent = (
    evt: Omit<PipelineTelemetryEvent, 'id' | 'ts'>,
  ) => {
    const event: PipelineTelemetryEvent = {
      id: `tel-${Date.now()}-${telemetrySeq++}`,
      ts: new Date().toISOString(),
      ...evt,
    };
    recentTelemetry = pushRingBuffer(recentTelemetry, event, 120);
    broadcastWs({
      type: 'pipeline_telemetry',
      event,
      activeThreads: getTotalActiveThreads(),
      serverThreads: activeServerThreads,
      clientThreads: getClientThreadsTotal(),
      activeSockets: wss.clients.size,
    });
  };

  emitServerLog(
    'info',
    'system',
    `LensTrace forensic API & WebSocket diagnostics hub initialized on port ${PORT}.`,
  );

  // Express middleware: track real in-flight server API threads & stream live HTTP logs
  app.use('/api', (req, res, next) => {
    const started = Date.now();
    const routePath = `/api${req.path}`;
    const isHealth = req.path === '/health';
    if (!isHealth) {
      activeServerThreads += 1;
      emitServerLog('info', routePath.includes('extract-text') ? 'ocr' : routePath.includes('stream') ? 'ai-stream' : 'http', `${req.method} ${routePath} dispatched`, {
        route: routePath,
      });
    }
    let finalized = false;
    const finalize = () => {
      if (finalized) return;
      finalized = true;
      const durationMs = Date.now() - started;
      if (!isHealth) {
        activeServerThreads = Math.max(0, activeServerThreads - 1);
        const status = res.statusCode;
        const level: ServerLogLevel = status >= 500 ? 'error' : status >= 400 ? 'warn' : 'info';
        emitServerLog(
          level,
          routePath.includes('extract-text') ? 'ocr' : routePath.includes('stream') ? 'ai-stream' : 'http',
          `${req.method} ${routePath} → HTTP ${status} (${durationMs}ms)`,
          { route: routePath, statusCode: status, durationMs },
        );
      }
    };
    res.on('finish', finalize);
    res.on('close', finalize);
    next();
  });

  // Health & capability endpoint
  app.get('/api/health', (_req, res) => {
    const geminiAvailable = isApiKeyConfigured(process.env.GEMINI_API_KEY, 'MY_GEMINI_API_KEY');
    const groqFallbackAvailable = isApiKeyConfigured(process.env.GROQ_API_KEY, 'MY_GROQ_API_KEY');
    const anyAi = geminiAvailable || groqFallbackAvailable;
    res.json({
      ok: true,
      ocrAvailable: anyAi,
      aiOsintAvailable: anyAi,
      geminiAvailable,
      groqFallbackAvailable,
      wsDiagnostics: true,
      activeSockets: wss.clients.size,
      activeThreads: getTotalActiveThreads(),
    });
  });

  // 1. Server-side visual text (OCR) + structured OSINT entity extraction
  app.post('/api/extract-text', async (req, res) => {
    const ai = createGeminiClient();
    const groqKey = getGroqApiKey();
    if (!ai && !groqKey) {
      res.status(503).json({
        error:
          'Vision OCR requires a configured GEMINI_API_KEY (or GROQ_API_KEY fallback) in Settings > Secrets. You can still type or paste visible text into the OSINT Text Analyzer below to generate entity pivots.',
      });
      return;
    }

    const img = sanitizeImagePayload(req.body as Record<string, unknown>);
    if (!img) {
      res.status(400).json({ error: 'Missing imageBase64 payload.' });
      return;
    }
    const fileName =
      typeof (req.body as Record<string, unknown>).fileName === 'string'
        ? String((req.body as Record<string, unknown>).fileName)
        : '';

    try {
      const prompt = [
        'Perform an exhaustive, literal forensic OCR and OSINT visual text extraction on this image.',
        'Transcribe EVERY visible string verbatim: signs, banners, ID/document fields, headers, footers, addresses, registration or serial numbers, dates, institution/company names, person names, stamps, watermarks, vehicle markings, vessel names, handles, URLs, and microprint.',
        'Do NOT invent text that is unreadable; if partially obscured, note only the legible characters.',
        'Categorize every extracted text element into structured OSINT entities and suggest concise search keywords, exact quoted phrases, and best inferred geographic place name for OSINT pivoting.',
        'Return JSON with keys: fullText (string), languages (string[]), entities (array of {type, value, context}), suggestedKeywords (string), suggestedExactPhrases (string[]), suggestedPlace (string), visualClues (string[]).',
        fileName ? `Source filename context: ${fileName}` : '',
      ]
        .filter(Boolean)
        .join('\n');

      const out = await executeAiWithGroqFallback({
        ai,
        geminiCall: (client) =>
          client.models.generateContent({
            model: GEMINI_MODEL,
            contents: {
              parts: [
                { inlineData: { mimeType: img.mimeType, data: img.imageBase64 } },
                { text: prompt },
              ],
            },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  fullText: {
                    type: Type.STRING,
                    description:
                      'Complete verbatim line-by-line transcription of all legible text in the image.',
                  },
                  languages: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: 'Detected languages or scripts visible in the text.',
                  },
                  entities: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        type: {
                          type: Type.STRING,
                          description:
                            'One of: person, organization, location, address, identifier, date, contact, signage, url, vehicle_or_vessel, other',
                        },
                        value: { type: Type.STRING, description: 'Exact extracted text value.' },
                        context: {
                          type: Type.STRING,
                          description: 'Short label explaining where/how this text appears.',
                        },
                      },
                      required: ['type', 'value', 'context'],
                    },
                  },
                  suggestedKeywords: {
                    type: Type.STRING,
                    description: 'High-signal OSINT search keywords derived from visible text.',
                  },
                  suggestedExactPhrases: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description: 'Best 2-6 exact quoted phrases for search engine and social dorks.',
                  },
                  suggestedPlace: {
                    type: Type.STRING,
                    description:
                      'Best inferred city, institution, street address, or landmark name (or empty string if none).',
                  },
                  visualClues: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                    description:
                      'Non-text visual OSINT cues such as architecture, emblems, uniforms, lighting, or card layout.',
                  },
                },
                required: [
                  'fullText',
                  'languages',
                  'entities',
                  'suggestedKeywords',
                  'suggestedExactPhrases',
                  'suggestedPlace',
                  'visualClues',
                ],
              },
            },
          }),
        groqRequest: {
          systemInstruction:
            'You are a forensic visual OCR and OSINT entity extraction specialist. Never hallucinate unreadable text.',
          prompt,
          images: [{ mimeType: img.mimeType, data: img.imageBase64 }],
          requireJson: true,
        },
      });

      const raw =
        out.provider === 'gemini' ? (out.geminiResponse.text ?? '{}').trim() : out.groqText;
      const parsed = extractJsonFromModelText(raw);
      res.json({
        ok: true,
        provider: out.provider as AiProviderUsed,
        ...(out.provider === 'groq-fallback' ? { fallbackModel: out.fallbackModel } : {}),
        result: parsed,
      });
    } catch (err) {
      const formatted = formatGeminiError(err, 'Vision OCR error', {
        groqConfigured: Boolean(groqKey),
      });
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 2. Deep Visual Geolocation, Clue Extraction, Chronolocation & Tampering Analysis
  app.post('/api/ai-osint/analyze', async (req, res) => {
    const ai = createGeminiClient();
    const groqKey = getGroqApiKey();
    if (!ai && !groqKey) {
      res.status(503).json({
        error:
          'AI Visual OSINT requires a configured GEMINI_API_KEY (or GROQ_API_KEY fallback) in Settings > Secrets.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const img = sanitizeImagePayload(body);
    if (!img) {
      res.status(400).json({ error: 'Missing imageBase64 payload.' });
      return;
    }
    const evidenceSummary =
      typeof body.evidenceSummary === 'string' ? body.evidenceSummary.slice(0, 2000) : '';
    const usedRoiCrop = Boolean(body.usedRoiCrop);

    try {
      const systemInstruction = [
        'You are a senior visual OSINT investigator specializing in geolocation (GeoGuessr/Bellingcat methodology), chronolocation, infrastructure forensics, and manipulation screening.',
        'Base every claim strictly on observable pixels in the image and the provided binary metadata summary. Never fabricate coordinates or facts; if exact coordinates are uncertain, return null for latitude/longitude and state the confidence honestly.',
        'Focus on actionable investigative indicators: architectural styles, bollards, road markings, utility poles, rail/tram liveries, license plates, vegetation/mountains, signage scripts, shadow azimuth/season cues, and optical/manipulation anomalies.',
      ].join(' ');

      const prompt = [
        usedRoiCrop
          ? 'Analyze this CROPPED Region of Interest (ROI) from the evidence image for fine-grained OSINT intelligence.'
          : 'Perform a comprehensive visual OSINT investigation of this image.',
        evidenceSummary ? `\nVerified binary metadata & OCR context:\n${evidenceSummary}` : '',
        '\nReturn structured JSON with:',
        '1. executiveSummary: 2-3 sentence investigative assessment.',
        '2. geolocationHypotheses: 1 to 3 ranked location candidates ({rank, placeName, country, regionOrCity, confidence: High|Medium|Low, latitude: number|null, longitude: number|null, evidence}).',
        '3. visualClues: 4 to 8 concrete clues ({category, observation, osintSignificance}) categorized under Architecture & Infrastructure, Signage & Language, Transit & Vehicles, Flora, Climate & Terrain, Chronolocation & Shadows, Logos, Uniforms & Objects, or Other.',
        '4. chronolocationEstimate: Season, approximate time-of-day/sun angle, and era cues.',
        '5. tamperingAssessment: {riskLevel: Low|Moderate|Elevated, summary, anomalies: string[], syntheticLikelihoodNote}.',
        '6. recommendedPivots: 3 to 5 specific search engine, map, or social media pivot queries ({label, query, target: search|maps|social}).',
      ].join('\n');

      const out = await executeAiWithGroqFallback({
        ai,
        geminiCall: (client) =>
          client.models.generateContent({
            model: GEMINI_MODEL,
            contents: {
              parts: [
                { inlineData: { mimeType: img.mimeType, data: img.imageBase64 } },
                { text: prompt },
              ],
            },
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  executiveSummary: { type: Type.STRING },
                  geolocationHypotheses: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        rank: { type: Type.INTEGER },
                        placeName: { type: Type.STRING },
                        country: { type: Type.STRING },
                        regionOrCity: { type: Type.STRING },
                        confidence: { type: Type.STRING },
                        latitude: { type: Type.NUMBER, nullable: true },
                        longitude: { type: Type.NUMBER, nullable: true },
                        evidence: { type: Type.STRING },
                      },
                      required: [
                        'rank',
                        'placeName',
                        'country',
                        'regionOrCity',
                        'confidence',
                        'evidence',
                      ],
                    },
                  },
                  visualClues: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        category: { type: Type.STRING },
                        observation: { type: Type.STRING },
                        osintSignificance: { type: Type.STRING },
                      },
                      required: ['category', 'observation', 'osintSignificance'],
                    },
                  },
                  chronolocationEstimate: { type: Type.STRING },
                  tamperingAssessment: {
                    type: Type.OBJECT,
                    properties: {
                      riskLevel: { type: Type.STRING },
                      summary: { type: Type.STRING },
                      anomalies: { type: Type.ARRAY, items: { type: Type.STRING } },
                      syntheticLikelihoodNote: { type: Type.STRING },
                    },
                    required: ['riskLevel', 'summary', 'anomalies', 'syntheticLikelihoodNote'],
                  },
                  recommendedPivots: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        label: { type: Type.STRING },
                        query: { type: Type.STRING },
                        target: { type: Type.STRING },
                      },
                      required: ['label', 'query', 'target'],
                    },
                  },
                },
                required: [
                  'executiveSummary',
                  'geolocationHypotheses',
                  'visualClues',
                  'chronolocationEstimate',
                  'tamperingAssessment',
                  'recommendedPivots',
                ],
              },
            },
          }),
        groqRequest: {
          systemInstruction,
          prompt,
          images: [{ mimeType: img.mimeType, data: img.imageBase64 }],
          requireJson: true,
        },
      });

      const raw =
        out.provider === 'gemini' ? (out.geminiResponse.text ?? '{}').trim() : out.groqText;
      const parsed = extractJsonFromModelText(raw);
      const normalized = normalizeAiAnalysisResult(parsed, usedRoiCrop);
      res.json({
        ok: true,
        provider: out.provider as AiProviderUsed,
        ...(out.provider === 'groq-fallback' ? { fallbackModel: out.fallbackModel } : {}),
        result: normalized,
      });
    } catch (err) {
      const formatted = formatGeminiError(err, 'AI Visual OSINT error', {
        groqConfigured: Boolean(groqKey),
      });
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 3. Live Google Search Grounded OSINT Verification (with Groq visual fallback on quota exhaustion)
  app.post('/api/ai-osint/web-verify', async (req, res) => {
    const ai = createGeminiClient();
    const groqKey = getGroqApiKey();
    if (!ai && !groqKey) {
      res.status(503).json({
        error:
          'Web-Grounded OSINT requires a configured GEMINI_API_KEY (or GROQ_API_KEY fallback) in Settings > Secrets.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const img = sanitizeImagePayload(body);
    if (!img) {
      res.status(400).json({ error: 'Missing imageBase64 payload.' });
      return;
    }

    const question =
      typeof body.question === 'string' && body.question.trim()
        ? body.question.trim().slice(0, 600)
        : 'Identify the exact location, landmarks, transit liveries, organizations, or signage visible in this image and verify them against open web sources.';
    const evidenceSummary =
      typeof body.evidenceSummary === 'string' ? body.evidenceSummary.slice(0, 1500) : '';

    try {
      const prompt = [
        'You are an OSINT verification analyst with live Google Search access.',
        `Investigation question: ${question}`,
        evidenceSummary ? `\nKnown binary metadata & OCR context:\n${evidenceSummary}` : '',
        '\nUse Google Search to cross-check landmarks, institutions, signage, transit vehicles, or organizations seen in the photo. Present clear, concise verified findings with concrete details (addresses, official names, transit operators, dates) and distinguish confirmed facts from hypotheses.',
      ].join('\n');

      const out = await executeAiWithGroqFallback({
        ai,
        geminiCall: (client) =>
          client.models.generateContent({
            model: GEMINI_MODEL,
            contents: {
              parts: [
                { inlineData: { mimeType: img.mimeType, data: img.imageBase64 } },
                { text: prompt },
              ],
            },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              tools: [{ googleSearch: {} }],
            },
          }),
        groqRequest: {
          systemInstruction:
            'You are a visual OSINT verification analyst running as Groq fallback because Gemini live web-grounding quota was reached. Clearly analyze the image and metadata, distinguish directly observed evidence from world-knowledge leads, and never fabricate live URLs.',
          prompt,
          images: [{ mimeType: img.mimeType, data: img.imageBase64 }],
          requireJson: false,
        },
      });

      if (out.provider === 'gemini') {
        const groundingMeta = out.geminiResponse.candidates?.[0]?.groundingMetadata;
        const sources = extractGroundingSources(groundingMeta?.groundingChunks);
        const searchQueries = Array.isArray(groundingMeta?.webSearchQueries)
          ? groundingMeta.webSearchQueries.map(String)
          : [];

        res.json({
          ok: true,
          provider: 'gemini' as AiProviderUsed,
          result: {
            mode: 'web',
            question,
            answer: (out.geminiResponse.text ?? 'No verification output returned.').trim(),
            sources,
            searchQueries,
            verifiedAt: new Date().toISOString(),
          },
        });
      } else {
        res.json({
          ok: true,
          provider: 'groq-fallback' as AiProviderUsed,
          fallbackModel: out.fallbackModel,
          result: {
            mode: 'web',
            question,
            answer: `[Groq Fallback · ${out.fallbackModel} — Gemini live Google Search quota reached; visual + metadata verification returned without live web citations]\n\n${out.groqText}`,
            sources: [],
            searchQueries: [],
            verifiedAt: new Date().toISOString(),
          },
        });
      }
    } catch (err) {
      const formatted = formatGeminiError(err, 'Web-grounded verification error', {
        isGrounding: true,
        groqConfigured: Boolean(groqKey),
      });
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 4. Live Google Maps Grounded Place & Landmark Verification (with Groq visual fallback)
  app.post('/api/ai-osint/maps-verify', async (req, res) => {
    const ai = createGeminiClient();
    const groqKey = getGroqApiKey();
    if (!ai && !groqKey) {
      res.status(503).json({
        error:
          'Google Maps Grounding requires a configured GEMINI_API_KEY (or GROQ_API_KEY fallback) in Settings > Secrets.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const img = sanitizeImagePayload(body);
    if (!img) {
      res.status(400).json({ error: 'Missing imageBase64 payload.' });
      return;
    }

    const question =
      typeof body.question === 'string' && body.question.trim()
        ? body.question.trim().slice(0, 600)
        : 'Identify the exact real-world places, stations, buildings, streets, and nearby landmarks visible in this photo using Google Maps.';
    const evidenceSummary =
      typeof body.evidenceSummary === 'string' ? body.evidenceSummary.slice(0, 1500) : '';
    const lat = typeof body.latitude === 'number' && Number.isFinite(body.latitude) ? body.latitude : null;
    const lng = typeof body.longitude === 'number' && Number.isFinite(body.longitude) ? body.longitude : null;

    try {
      const prompt = [
        'You are a geolocation OSINT analyst using Google Maps grounding.',
        `Geolocation query: ${question}`,
        lat !== null && lng !== null ? `Reference coordinates: ${lat}, ${lng}` : '',
        evidenceSummary ? `\nKnown binary metadata & OCR context:\n${evidenceSummary}` : '',
        '\nIdentify the exact buildings, plazas, transit stops, or landmarks visible and describe the likely camera vantage point and nearby reference points.',
      ]
        .filter(Boolean)
        .join('\n');

      const out = await executeAiWithGroqFallback({
        ai,
        geminiCall: (client) =>
          client.models.generateContent({
            model: GEMINI_MODEL,
            contents: {
              parts: [
                { inlineData: { mimeType: img.mimeType, data: img.imageBase64 } },
                { text: prompt },
              ],
            },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              tools: [{ googleMaps: {} }],
              ...(lat !== null && lng !== null
                ? {
                    toolConfig: {
                      retrievalConfig: {
                        latLng: { latitude: lat, longitude: lng },
                      },
                    },
                  }
                : {}),
            },
          }),
        groqRequest: {
          systemInstruction:
            'You are a geolocation OSINT analyst running via Groq fallback because Gemini live Google Maps grounding quota was reached. Provide exact observable landmark/vantage-point reasoning without fabricating live Maps URLs.',
          prompt,
          images: [{ mimeType: img.mimeType, data: img.imageBase64 }],
          requireJson: false,
        },
      });

      if (out.provider === 'gemini') {
        const groundingMeta = out.geminiResponse.candidates?.[0]?.groundingMetadata;
        const sources = extractGroundingSources(groundingMeta?.groundingChunks);

        res.json({
          ok: true,
          provider: 'gemini' as AiProviderUsed,
          result: {
            mode: 'maps',
            question,
            answer: (out.geminiResponse.text ?? 'No Maps grounding output returned.').trim(),
            sources,
            searchQueries: [],
            verifiedAt: new Date().toISOString(),
          },
        });
      } else {
        res.json({
          ok: true,
          provider: 'groq-fallback' as AiProviderUsed,
          fallbackModel: out.fallbackModel,
          result: {
            mode: 'maps',
            question,
            answer: `[Groq Fallback · ${out.fallbackModel} — Gemini live Google Maps grounding quota reached; visual + coordinate geolocation assessment returned]\n\n${out.groqText}`,
            sources: [],
            searchQueries: [],
            verifiedAt: new Date().toISOString(),
          },
        });
      }
    } catch (err) {
      const formatted = formatGeminiError(err, 'Google Maps grounding error', {
        isGrounding: true,
        groqConfigured: Boolean(groqKey),
      });
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 5. Multi-Turn Visual OSINT Investigator Chat (with Groq fallback)
  app.post('/api/ai-osint/chat', async (req, res) => {
    const ai = createGeminiClient();
    const groqKey = getGroqApiKey();
    if (!ai && !groqKey) {
      res.status(503).json({
        error:
          'AI Investigator Chat requires a configured GEMINI_API_KEY (or GROQ_API_KEY fallback) in Settings > Secrets.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const img = sanitizeImagePayload(body);
    const message = typeof body.message === 'string' ? body.message.trim() : '';
    if (!img || !message) {
      res.status(400).json({ error: 'Both imageBase64 and message are required.' });
      return;
    }

    const evidenceSummary =
      typeof body.evidenceSummary === 'string' ? body.evidenceSummary.slice(0, 1500) : '';
    const useWebSearch = Boolean(body.useWebSearch);
    const historyRaw = Array.isArray(body.history)
      ? (body.history as Array<{ role?: string; text?: string }>).slice(-8)
      : [];
    const normalizedHistory: ChatHistoryTurn[] = historyRaw
      .filter((t) => Boolean(t?.text))
      .map((t) => ({
        role: t.role === 'assistant' ? 'assistant' : 'user',
        text: String(t.text).slice(0, 2000),
      }));

    try {
      const contents: Array<{
        role: 'user' | 'model';
        parts: Array<{ text: string } | { inlineData: { mimeType: string; data: string } }>;
      }> = [];

      const contextIntro = [
        'Evidence image attached for OSINT investigation.',
        evidenceSummary ? `Verified binary metadata & OCR context:\n${evidenceSummary}` : '',
      ]
        .filter(Boolean)
        .join('\n\n');

      if (normalizedHistory.length === 0) {
        contents.push({
          role: 'user',
          parts: [
            { inlineData: { mimeType: img.mimeType, data: img.imageBase64 } },
            { text: `${contextIntro}\n\nAnalyst question: ${message}` },
          ],
        });
      } else {
        contents.push({
          role: 'user',
          parts: [
            { inlineData: { mimeType: img.mimeType, data: img.imageBase64 } },
            { text: contextIntro },
          ],
        });
        contents.push({
          role: 'model',
          parts: [
            {
              text: 'Evidence image and binary metadata context received. Ready for OSINT follow-up questions.',
            },
          ],
        });
        for (const turn of normalizedHistory) {
          contents.push({
            role: turn.role === 'assistant' ? 'model' : 'user',
            parts: [{ text: turn.text }],
          });
        }
        contents.push({
          role: 'user',
          parts: [{ text: message.slice(0, 2000) }],
        });
      }

      const systemInstruction =
        'You are a precise, evidence-driven OSINT photo investigator inside LensTrace. Cite specific observable visual cues from the photo and metadata. Keep answers structured, concise, and transparent about confidence levels.';

      const out = await executeAiWithGroqFallback({
        ai,
        geminiCall: (client) =>
          client.models.generateContent({
            model: GEMINI_MODEL,
            contents,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              systemInstruction,
              ...(useWebSearch ? { tools: [{ googleSearch: {} }] } : {}),
            },
          }),
        groqRequest: {
          systemInstruction,
          prompt:
            normalizedHistory.length === 0
              ? `${contextIntro}\n\nAnalyst question: ${message}`
              : `${evidenceSummary ? `Metadata reminder:\n${evidenceSummary}\n\n` : ''}Analyst question: ${message}`,
          images: [{ mimeType: img.mimeType, data: img.imageBase64 }],
          history: normalizedHistory,
          requireJson: false,
        },
      });

      if (out.provider === 'gemini') {
        const sources = useWebSearch
          ? extractGroundingSources(
              out.geminiResponse.candidates?.[0]?.groundingMetadata?.groundingChunks,
            )
          : [];

        res.json({
          ok: true,
          provider: 'gemini' as AiProviderUsed,
          reply: (out.geminiResponse.text ?? '').trim(),
          sources,
        });
      } else {
        res.json({
          ok: true,
          provider: 'groq-fallback' as AiProviderUsed,
          fallbackModel: out.fallbackModel,
          reply: out.groqText,
          sources: [],
        });
      }
    } catch (err) {
      const formatted = formatGeminiError(err, 'AI Investigator Chat error', {
        isGrounding: useWebSearch,
        groqConfigured: Boolean(groqKey),
      });
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 6. Auto Pipeline Final Step: Cross-Image Batch OSINT Intelligence Synthesis (with Groq fallback)
  app.post('/api/ai-osint/batch-synthesize', async (req, res) => {
    const ai = createGeminiClient();
    const groqKey = getGroqApiKey();
    if (!ai && !groqKey) {
      res.status(503).json({
        error:
          'Batch AI Synthesis requires a configured GEMINI_API_KEY (or GROQ_API_KEY fallback) in Settings > Secrets.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const itemsSummary = Array.isArray(body.items) ? body.items.slice(0, 12) : [];
    const correlationSummary =
      typeof body.correlationSummary === 'string'
        ? body.correlationSummary.slice(0, 3000)
        : '';

    if (itemsSummary.length === 0) {
      res.status(400).json({ error: 'At least one pipeline item summary is required.' });
      return;
    }

    try {
      const prompt = [
        'You are the lead OSINT intelligence director synthesizing the final cross-image forensic report for an automated multi-photo investigation pipeline.',
        'Correlate all evidence below (binary EXIF/GPS/timestamps, ELA compression forensics, Vision OCR extracted entities, batch correlation clusters/links, and individual AI visual geolocation analyses).',
        'Do NOT invent facts not supported by the supplied pipeline outputs. Highlight contradictions (e.g., mismatched timezones, stripped EXIF vs intact DSLR metadata, AI-generation anomalies vs camera tags).',
        `\nPipeline Image Evidence Summaries (${itemsSummary.length} photos):\n${JSON.stringify(itemsSummary, null, 2).slice(0, 14000)}`,
        correlationSummary ? `\nCross-Image Correlation & Timeline Context:\n${correlationSummary}` : '',
        '\nReturn JSON with keys: executiveBrief, consolidatedGeolocation, timelineNarrative, authenticityConsensus, crossImageFindings (array of {title, severity: high|medium|info, evidence}), priorityNextActions (string[]).',
      ]
        .filter(Boolean)
        .join('\n');

      const out = await executeAiWithGroqFallback({
        ai,
        geminiCall: (client) =>
          client.models.generateContent({
            model: GEMINI_MODEL,
            contents: prompt,
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.MEDIUM },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  executiveBrief: { type: Type.STRING },
                  consolidatedGeolocation: { type: Type.STRING },
                  timelineNarrative: { type: Type.STRING },
                  authenticityConsensus: { type: Type.STRING },
                  crossImageFindings: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        title: { type: Type.STRING },
                        severity: { type: Type.STRING },
                        evidence: { type: Type.STRING },
                      },
                      required: ['title', 'severity', 'evidence'],
                    },
                  },
                  priorityNextActions: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: [
                  'executiveBrief',
                  'consolidatedGeolocation',
                  'timelineNarrative',
                  'authenticityConsensus',
                  'crossImageFindings',
                  'priorityNextActions',
                ],
              },
            },
          }),
        groqRequest: {
          systemInstruction:
            'You are a lead OSINT intelligence director synthesizing multi-photo forensic reports. Output valid JSON only.',
          prompt,
          requireJson: true,
        },
      });

      const raw =
        out.provider === 'gemini' ? (out.geminiResponse.text ?? '{}').trim() : out.groqText;
      const parsed = extractJsonFromModelText(raw);
      const findingsRaw = Array.isArray(parsed.crossImageFindings)
        ? parsed.crossImageFindings
        : [];
      const crossImageFindings = findingsRaw.map((f) => {
        const obj = (f && typeof f === 'object' ? f : {}) as Record<string, unknown>;
        const sevRaw = String(obj.severity ?? 'info').toLowerCase();
        const severity =
          sevRaw === 'high' ? 'high' : sevRaw === 'medium' ? 'medium' : 'info';
        return {
          title: String(obj.title ?? 'Cross-Image Observation'),
          severity,
          evidence: String(obj.evidence ?? ''),
        };
      });

      res.json({
        ok: true,
        provider: out.provider as AiProviderUsed,
        ...(out.provider === 'groq-fallback' ? { fallbackModel: out.fallbackModel } : {}),
        result: {
          executiveBrief: String(parsed.executiveBrief ?? ''),
          consolidatedGeolocation: String(parsed.consolidatedGeolocation ?? ''),
          timelineNarrative: String(parsed.timelineNarrative ?? ''),
          authenticityConsensus: String(parsed.authenticityConsensus ?? ''),
          crossImageFindings,
          priorityNextActions: Array.isArray(parsed.priorityNextActions)
            ? parsed.priorityNextActions.map(String).slice(0, 6)
            : [],
          synthesizedAt: new Date().toISOString(),
        },
      });
    } catch (err) {
      const formatted = formatGeminiError(err, 'Batch AI Synthesis error', {
        groqConfigured: Boolean(groqKey),
      });
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 7. Ultra-Deep Micro-Clue Forensic OSINT Scan & Enhanced-Crop Optical Recovery Reader (with Groq fallback)
  app.post('/api/ai-osint/deep-scan', async (req, res) => {
    const ai = createGeminiClient();
    const groqKey = getGroqApiKey();
    if (!ai && !groqKey) {
      res.status(503).json({
        error:
          'Ultra-Deep AI OSINT requires a configured GEMINI_API_KEY (or GROQ_API_KEY fallback) in Settings > Secrets.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const img = sanitizeImagePayload(body);
    if (!img) {
      res.status(400).json({ error: 'Missing imageBase64 payload.' });
      return;
    }

    const mode: 'full' | 'enhanced-crop' =
      body.mode === 'enhanced-crop' ? 'enhanced-crop' : 'full';
    const evidenceSummary =
      typeof body.evidenceSummary === 'string' ? body.evidenceSummary.slice(0, 2000) : '';
    const focusLabel =
      typeof body.focusLabel === 'string' ? body.focusLabel.trim().slice(0, 200) : '';
    const enhancementNote =
      typeof body.enhancementNote === 'string' ? body.enhancementNote.trim().slice(0, 300) : '';

    try {
      const systemInstruction = [
        'You are an elite Bellingcat-grade visual OSINT and forensic micro-detail analyst.',
        'Perform an exhaustive quadrant-by-quadrant micro-clue audit covering EVERY observable object, text, infrastructure detail, vehicle, camera, road marking, and environmental indicator in the image.',
        'STRICT FORENSIC INTEGRITY RULES:',
        '1. NEVER invent or hallucinate unreadable characters on license plates, distant signs, or serial codes. Represent any uncertain/blurred glyphs with "?" and explicitly set legibility to "partially_blurred" or "severely_blurred".',
        '2. For people and faces, provide ONLY objective, non-identifying analytical descriptors (count, clothing seasonality, uniforms/hi-vis gear, helmets/masks, posture, activity) — NEVER speculate personal identities or PII.',
        '3. Whenever a high-value OSINT target (license plate, distant billboard, transit LED route board, crane plaque, container BIC code, clock display, CCTV camera) is blurred, small, or dark, include it in blurryRegionsToEnhance with accurate normalized bounding box coordinates (x, y, width, height in 0..1) and the best mathematical deblur preset (plate, signage, motion, or shadow).',
      ].join(' ');

      const prompt =
        mode === 'enhanced-crop'
          ? [
              'This image is a ZOOMED & MATHEMATICALLY DEBLURRED / CONTRAST-ENHANCED CROP from an OSINT investigation.',
              focusLabel ? `Target focus region: ${focusLabel}` : '',
              enhancementNote ? `Applied optical restoration: ${enhancementNote}` : '',
              evidenceSummary ? `\nEvidence metadata context:\n${evidenceSummary}` : '',
              '\nRead EVERY newly legible character, partial glyph (use "?" for unreadable characters), logo, plate country band, brand mark, serial prefix, or structural clue in this enhanced crop. Return JSON with summary, categories (billboardsAndSignage, vehiclesAndPlates, towersAndInfrastructure, camerasAndSurveillance, roadsAndMarkings, peopleAndFaces, areaAndEnvironment, microTextsAndIdentifiers), blurryRegionsToEnhance, and priorityPivots.',
            ]
              .filter(Boolean)
              .join('\n')
          : [
              'Conduct an EXHAUSTIVE ultra-deep micro-clue OSINT sweep across the ENTIRE image (foreground, midground, background, skyline, signage, vehicles, roads, infrastructure).',
              evidenceSummary ? `\nVerified binary metadata & OCR context:\n${evidenceSummary}` : '',
              '\nExtract structured clues into ALL 8 categories under `categories`:',
              '1. billboardsAndSignage, 2. vehiclesAndPlates, 3. towersAndInfrastructure, 4. camerasAndSurveillance, 5. roadsAndMarkings, 6. peopleAndFaces (non-identifying only), 7. areaAndEnvironment, 8. microTextsAndIdentifiers.',
              'Each clue item must have {label, detail, extractedText?, regionHint?, confidence: High|Medium|Low, legibility: clear|partially_blurred|severely_blurred, pivotQuery?}.',
              'Also return summary, blurryRegionsToEnhance (up to 6 items with {label, category, reason, recommendedPreset: plate|signage|motion|shadow, box: {x, y, width, height}}), and priorityPivots (3-6 items with {label, query, target: search|maps|social}).',
            ]
              .filter(Boolean)
              .join('\n');

      const clueItemSchema = {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          detail: { type: Type.STRING },
          extractedText: { type: Type.STRING },
          regionHint: { type: Type.STRING },
          confidence: { type: Type.STRING, description: 'High, Medium, or Low' },
          legibility: {
            type: Type.STRING,
            description: 'clear, partially_blurred, or severely_blurred',
          },
          pivotQuery: { type: Type.STRING },
        },
        required: ['label', 'detail', 'confidence', 'legibility'],
      };

      const out = await executeAiWithGroqFallback({
        ai,
        geminiCall: (client) =>
          client.models.generateContent({
            model: GEMINI_MODEL,
            contents: {
              parts: [
                { inlineData: { mimeType: img.mimeType, data: img.imageBase64 } },
                { text: prompt },
              ],
            },
            config: {
              systemInstruction,
              thinkingConfig: {
                thinkingLevel:
                  mode === 'enhanced-crop' ? ThinkingLevel.MEDIUM : ThinkingLevel.HIGH,
              },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  summary: { type: Type.STRING },
                  categories: {
                    type: Type.OBJECT,
                    properties: {
                      billboardsAndSignage: { type: Type.ARRAY, items: clueItemSchema },
                      vehiclesAndPlates: { type: Type.ARRAY, items: clueItemSchema },
                      towersAndInfrastructure: { type: Type.ARRAY, items: clueItemSchema },
                      camerasAndSurveillance: { type: Type.ARRAY, items: clueItemSchema },
                      roadsAndMarkings: { type: Type.ARRAY, items: clueItemSchema },
                      peopleAndFaces: { type: Type.ARRAY, items: clueItemSchema },
                      areaAndEnvironment: { type: Type.ARRAY, items: clueItemSchema },
                      microTextsAndIdentifiers: { type: Type.ARRAY, items: clueItemSchema },
                    },
                    required: [
                      'billboardsAndSignage',
                      'vehiclesAndPlates',
                      'towersAndInfrastructure',
                      'camerasAndSurveillance',
                      'roadsAndMarkings',
                      'peopleAndFaces',
                      'areaAndEnvironment',
                      'microTextsAndIdentifiers',
                    ],
                  },
                  blurryRegionsToEnhance: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        label: { type: Type.STRING },
                        category: { type: Type.STRING },
                        reason: { type: Type.STRING },
                        recommendedPreset: { type: Type.STRING },
                        box: {
                          type: Type.OBJECT,
                          properties: {
                            x: { type: Type.NUMBER },
                            y: { type: Type.NUMBER },
                            width: { type: Type.NUMBER },
                            height: { type: Type.NUMBER },
                          },
                          required: ['x', 'y', 'width', 'height'],
                        },
                      },
                      required: ['label', 'category', 'reason', 'recommendedPreset', 'box'],
                    },
                  },
                  priorityPivots: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        label: { type: Type.STRING },
                        query: { type: Type.STRING },
                        target: { type: Type.STRING },
                      },
                      required: ['label', 'query', 'target'],
                    },
                  },
                },
                required: [
                  'summary',
                  'categories',
                  'blurryRegionsToEnhance',
                  'priorityPivots',
                ],
              },
            },
          }),
        groqRequest: {
          systemInstruction,
          prompt,
          images: [{ mimeType: img.mimeType, data: img.imageBase64 }],
          requireJson: true,
        },
      });

      const raw =
        out.provider === 'gemini' ? (out.geminiResponse.text ?? '{}').trim() : out.groqText;
      const parsed = extractJsonFromModelText(raw);
      const normalized = normalizeDeepOsintResult(parsed, mode);
      res.json({
        ok: true,
        provider: out.provider as AiProviderUsed,
        ...(out.provider === 'groq-fallback' ? { fallbackModel: out.fallbackModel } : {}),
        result: normalized,
      });
    } catch (err) {
      const formatted = formatGeminiError(err, 'Ultra-Deep OSINT Scan error', {
        groqConfigured: Boolean(groqKey),
      });
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 8. Dedicated Specialized OCR for Vehicle License Plates, Storefront Signs, Billboards & Corporate Logos (with Groq fallback)
  app.post('/api/ocr/specialized', async (req, res) => {
    const ai = createGeminiClient();
    const groqKey = getGroqApiKey();
    if (!ai && !groqKey) {
      res.status(503).json({
        error:
          'Specialized Vision OCR requires a configured GEMINI_API_KEY (or GROQ_API_KEY fallback) in Settings > Secrets.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const img = sanitizeImagePayload(body);
    if (!img) {
      res.status(400).json({ error: 'Missing imageBase64 payload.' });
      return;
    }

    const focusCategory =
      typeof body.focusCategory === 'string' ? body.focusCategory : 'all';
    const fileName = typeof body.fileName === 'string' ? body.fileName : '';

    try {
      const prompt = [
        'You are a specialized forensic optical reader tuned exclusively for four OSINT target classes:',
        '1. license_plate — Vehicle registration plates (include country/state color band, region prefix, and exact legible glyphs; replace unreadable blurred characters with "?" — NEVER guess hidden digits).',
        '2. storefront_sign — Shop fascias, station headers, cafes, banks, street name plaques, transit stops, and institutional signs.',
        '3. billboard — Outdoor advertising billboards, event banners, promotional posters, slogans, sponsor phone numbers, and campaign URLs.',
        '4. corporate_logo — Company marks, maritime shipping carriers, transit operator liveries, crane manufacturers, retail chains, and vehicle badges.',
        focusCategory !== 'all'
          ? `PRIMARY FOCUS TARGET: Prioritize ${focusCategory} while still capturing any clear secondary targets.`
          : 'Sweep ALL 4 target classes across foreground, midground, and distant background.',
        fileName ? `Source filename: ${fileName}` : '',
        'Return structured JSON with keys: summary (string) and items (array of {category: license_plate|storefront_sign|billboard|corporate_logo, text, translatedText?, regionOrBrandHint, confidence: High|Medium|Low, legibility: clear|partially_blurred|severely_blurred, notes}). Never fabricate unreadable text.',
      ]
        .filter(Boolean)
        .join('\n');

      const out = await executeAiWithGroqFallback({
        ai,
        geminiCall: (client) =>
          client.models.generateContent({
            model: GEMINI_MODEL,
            contents: {
              parts: [
                { inlineData: { mimeType: img.mimeType, data: img.imageBase64 } },
                { text: prompt },
              ],
            },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  summary: { type: Type.STRING },
                  items: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        category: { type: Type.STRING },
                        text: { type: Type.STRING },
                        translatedText: { type: Type.STRING },
                        regionOrBrandHint: { type: Type.STRING },
                        confidence: { type: Type.STRING },
                        legibility: { type: Type.STRING },
                        notes: { type: Type.STRING },
                      },
                      required: [
                        'category',
                        'text',
                        'regionOrBrandHint',
                        'confidence',
                        'legibility',
                        'notes',
                      ],
                    },
                  },
                },
                required: ['summary', 'items'],
              },
            },
          }),
        groqRequest: {
          systemInstruction:
            'You are a specialized forensic optical reader for vehicle license plates, storefront signs, billboards, and corporate logos. Output valid JSON only and use "?" for blurred glyphs.',
          prompt,
          images: [{ mimeType: img.mimeType, data: img.imageBase64 }],
          requireJson: true,
        },
      });

      const raw =
        out.provider === 'gemini' ? (out.geminiResponse.text ?? '{}').trim() : out.groqText;
      const parsed = extractJsonFromModelText(raw);
      const normalized = normalizeSpecializedOcrResult(parsed, '', 'vision-ai');
      res.json({
        ok: true,
        provider: out.provider as AiProviderUsed,
        ...(out.provider === 'groq-fallback' ? { fallbackModel: out.fallbackModel } : {}),
        result: normalized,
      });
    } catch (err) {
      const formatted = formatGeminiError(err, 'Specialized OCR error', {
        groqConfigured: Boolean(groqKey),
      });
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 9. AutoPilot Reverse Image — Final AI Intelligence Handoff (ingests ALL outputs from Stages 1-5 + visual frames, with automatic Groq fallback)
  app.post('/api/ai-osint/autopilot-handoff', async (req, res) => {
    const ai = createGeminiClient();
    const groqKey = getGroqApiKey();
    if (!ai && !groqKey) {
      res.status(503).json({
        error:
          'AutoPilot Final AI Handoff requires a configured GEMINI_API_KEY (or GROQ_API_KEY fallback) in Settings > Secrets.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const handoffPayload = body.handoffPayload;
    if (!handoffPayload || typeof handoffPayload !== 'object') {
      res.status(400).json({ error: 'Missing handoffPayload from pipeline stages.' });
      return;
    }

    const imagesRaw = Array.isArray(body.images) ? body.images.slice(0, 4) : [];
    const inlineImages: InlineImageInput[] = [];
    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    for (const entry of imagesRaw) {
      if (entry && typeof entry === 'object') {
        const sanitized = sanitizeImagePayload(entry as Record<string, unknown>);
        if (sanitized) {
          inlineImages.push({ mimeType: sanitized.mimeType, data: sanitized.imageBase64 });
          imageParts.push({
            inlineData: { mimeType: sanitized.mimeType, data: sanitized.imageBase64 },
          });
        }
      }
    }

    const stageCountFed =
      typeof body.stageCountFed === 'number' && Number.isFinite(body.stageCountFed)
        ? body.stageCountFed
        : 5;
    const imageCount =
      typeof (handoffPayload as Record<string, unknown>).imageCount === 'number'
        ? Number((handoffPayload as Record<string, unknown>).imageCount)
        : Math.max(1, imageParts.length);

    try {
      const systemInstruction = [
        'You are the Chief OSINT Intelligence Analyst receiving the complete, verified handoff dossier from all upstream stages of AutoPilot Reverse Image:',
        'Stage 1 (Binary EXIF/XMP/IPTC, Raw Hex, Embedded Thumbnail, Full OCR, Dedicated License Plate / Storefront / Billboard / Corporate Logo Scanner),',
        'Stage 2 (Batch Queue Correlation, Normalized UTC Timeline, Duplicate/Crop Hash Detector, GPS Spatial Analysis),',
        'Stage 3 (Pixel Forensics: Error Level Analysis, Noise Residual, Client-Side Optical Enhancement),',
        'Stage 4 (Reverse Image Search Matrix & Hash Fingerprints), and',
        'Stage 5 (Search/Social Queries, Overpass Turbo & Solar Shadow Chronolocation).',
        'Cross-verify EVERY stage against the attached image(s) and highlight both corroborations and contradictions (e.g. EXIF GPS vs visual signage, ELA hotspots vs claimed camera, stripped EXIF vs filename origin). Never fabricate coordinates or unreadable plate digits.',
      ].join(' ');

      const prompt = [
        'Synthesize the final AutoPilot Reverse Image AI Intelligence Verdict from ALL pipeline outputs handed over below:',
        `\nCOMPLETE PIPELINE HANDOFF JSON:\n${JSON.stringify(handoffPayload, null, 2).slice(0, 18000)}`,
        '\nReturn structured JSON covering:',
        '1. executiveVerdict: 3-4 sentence definitive intelligence brief integrating all stages.',
        '2. geolocationHypotheses: 1-3 ranked geolocation candidates ({rank, placeName, country, regionOrCity, confidence: High|Medium|Low, latitude: number|null, longitude: number|null, evidence}).',
        '3. plateSignLogoLeads: string[] of highest-value license plates, storefront signs, billboards, corporate logos, and micro-text clues.',
        '4. forensicAndAuthenticityVerdict (string) + authenticityRisk (Low|Moderate|Elevated).',
        '5. chronolocationAndBatchVerdict (string): Synthesizing EXIF timestamps, timezone offsets, solar shadow azimuth/elevation, and cross-photo timeline/duplicate links.',
        '6. stageCrossVerification: Array of 5 entries ({stageName, alignment: corroborated|contradiction|inconclusive, takeaway}) — one per upstream stage (Stage 1 Inspect & OCR, Stage 2 Batch & Timeline, Stage 3 Forensics & Enhancement, Stage 4 Reverse Search, Stage 5 Queries & Solar Geo).',
        '7. nextActionPivots: 3-6 highest-leverage pivot queries ({label, query, target: search|maps|social}).',
      ].join('\n');

      const out = await executeAiWithGroqFallback({
        ai,
        geminiCall: (client) =>
          client.models.generateContent({
            model: GEMINI_MODEL,
            contents: {
              parts: [...imageParts, { text: prompt }],
            },
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.HIGH },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  executiveVerdict: { type: Type.STRING },
                  geolocationHypotheses: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        rank: { type: Type.INTEGER },
                        placeName: { type: Type.STRING },
                        country: { type: Type.STRING },
                        regionOrCity: { type: Type.STRING },
                        confidence: { type: Type.STRING },
                        latitude: { type: Type.NUMBER, nullable: true },
                        longitude: { type: Type.NUMBER, nullable: true },
                        evidence: { type: Type.STRING },
                      },
                      required: [
                        'rank',
                        'placeName',
                        'country',
                        'regionOrCity',
                        'confidence',
                        'evidence',
                      ],
                    },
                  },
                  plateSignLogoLeads: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  forensicAndAuthenticityVerdict: { type: Type.STRING },
                  authenticityRisk: { type: Type.STRING },
                  chronolocationAndBatchVerdict: { type: Type.STRING },
                  stageCrossVerification: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        stageName: { type: Type.STRING },
                        alignment: { type: Type.STRING },
                        takeaway: { type: Type.STRING },
                      },
                      required: ['stageName', 'alignment', 'takeaway'],
                    },
                  },
                  nextActionPivots: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        label: { type: Type.STRING },
                        query: { type: Type.STRING },
                        target: { type: Type.STRING },
                      },
                      required: ['label', 'query', 'target'],
                    },
                  },
                },
                required: [
                  'executiveVerdict',
                  'geolocationHypotheses',
                  'plateSignLogoLeads',
                  'forensicAndAuthenticityVerdict',
                  'authenticityRisk',
                  'chronolocationAndBatchVerdict',
                  'stageCrossVerification',
                  'nextActionPivots',
                ],
              },
            },
          }),
        groqRequest: {
          systemInstruction,
          prompt,
          images: inlineImages,
          requireJson: true,
          maxTokens: 3200,
        },
      });

      const raw =
        out.provider === 'gemini' ? (out.geminiResponse.text ?? '{}').trim() : out.groqText;
      const parsed = extractJsonFromModelText(raw);
      const normalized = normalizeAutopilotHandoffResult(parsed, stageCountFed, imageCount);
      res.json({
        ok: true,
        provider: out.provider as AiProviderUsed,
        ...(out.provider === 'groq-fallback' ? { fallbackModel: out.fallbackModel } : {}),
        result: normalized,
      });
    } catch (err) {
      const formatted = formatGeminiError(err, 'AutoPilot Final AI Handoff error', {
        groqConfigured: Boolean(groqKey),
      });
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 10. AutoPilot Reverse Image — Live SSE Streaming Final AI Intelligence Handoff (Gemini generateContentStream + automatic Groq live stream fallback)
  app.post('/api/ai-osint/autopilot-handoff-stream', async (req, res) => {
    const ai = createGeminiClient();
    const groqKey = getGroqApiKey();
    if (!ai && !groqKey) {
      res.status(503).json({
        error:
          'AutoPilot Live Stream requires a configured GEMINI_API_KEY (or GROQ_API_KEY fallback) in Settings > Secrets.',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const handoffPayload = body.handoffPayload;
    if (!handoffPayload || typeof handoffPayload !== 'object') {
      res.status(400).json({ error: 'Missing handoffPayload from pipeline stages.' });
      return;
    }

    const imagesRaw = Array.isArray(body.images) ? body.images.slice(0, 4) : [];
    const inlineImages: InlineImageInput[] = [];
    const imageParts: Array<{ inlineData: { mimeType: string; data: string } }> = [];
    for (const entry of imagesRaw) {
      if (entry && typeof entry === 'object') {
        const sanitized = sanitizeImagePayload(entry as Record<string, unknown>);
        if (sanitized) {
          inlineImages.push({ mimeType: sanitized.mimeType, data: sanitized.imageBase64 });
          imageParts.push({
            inlineData: { mimeType: sanitized.mimeType, data: sanitized.imageBase64 },
          });
        }
      }
    }

    const stageCountFed =
      typeof body.stageCountFed === 'number' && Number.isFinite(body.stageCountFed)
        ? body.stageCountFed
        : 5;
    const imageCount =
      typeof (handoffPayload as Record<string, unknown>).imageCount === 'number'
        ? Number((handoffPayload as Record<string, unknown>).imageCount)
        : Math.max(1, imageParts.length);

    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    let closed = false;
    const streamAbort = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        closed = true;
        streamAbort.abort();
      }
    });

    const sendEvent = (eventName: string, data: Record<string, unknown>) => {
      if (closed || res.writableEnded) return;
      res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
      if (eventName === 'status' && typeof data.message === 'string') {
        emitServerPipelineEvent({
          stage: 'Stage 6 · AI Stream',
          action: 'progress',
          message: data.message,
          provider: typeof data.provider === 'string' ? data.provider : undefined,
        });
      } else if (eventName === 'result') {
        emitServerPipelineEvent({
          stage: 'Stage 6 · AI Stream',
          action: 'done',
          message: `Final AI Intelligence Verdict committed via ${String(data.provider ?? 'gemini')}.`,
          provider: typeof data.provider === 'string' ? data.provider : undefined,
          progressPct: 100,
        });
      } else if (eventName === 'error' && typeof data.error === 'string') {
        emitServerLog('error', 'ai-stream', data.error, {
          route: '/api/ai-osint/autopilot-handoff-stream',
          statusCode: typeof data.status === 'number' ? data.status : 502,
        });
      }
    };

    const systemInstruction = [
      'You are the Chief OSINT Intelligence Analyst receiving the complete, verified handoff dossier from all upstream stages of AutoPilot Reverse Image:',
      'Stage 1 (Binary EXIF/XMP/IPTC, Raw Hex, Embedded Thumbnail, Full OCR, Dedicated License Plate / Storefront / Billboard / Corporate Logo Scanner),',
      'Stage 2 (Batch Queue Correlation, Normalized UTC Timeline, Duplicate/Crop Hash Detector, GPS Spatial Analysis),',
      'Stage 3 (Pixel Forensics: Error Level Analysis, Noise Residual, Client-Side Optical Enhancement),',
      'Stage 4 (Reverse Image Search Matrix & Hash Fingerprints), and',
      'Stage 5 (Search/Social Queries, Overpass Turbo & Solar Shadow Chronolocation).',
      'Cross-verify EVERY stage against the attached image(s) and highlight both corroborations and contradictions. Never fabricate coordinates or unreadable plate digits.',
    ].join(' ');

    const prompt = [
      'Synthesize the final AutoPilot Reverse Image AI Intelligence Verdict from ALL pipeline outputs handed over below:',
      `\nCOMPLETE PIPELINE HANDOFF JSON:\n${JSON.stringify(handoffPayload, null, 2).slice(0, 18000)}`,
      '\nReturn structured JSON covering:',
      '1. executiveVerdict: 3-4 sentence definitive intelligence brief integrating all stages.',
      '2. geolocationHypotheses: 1-3 ranked geolocation candidates ({rank, placeName, country, regionOrCity, confidence: High|Medium|Low, latitude: number|null, longitude: number|null, evidence}).',
      '3. plateSignLogoLeads: string[] of highest-value license plates, storefront signs, billboards, corporate logos, and micro-text clues.',
      '4. forensicAndAuthenticityVerdict (string) + authenticityRisk (Low|Moderate|Elevated).',
      '5. chronolocationAndBatchVerdict (string): Synthesizing EXIF timestamps, timezone offsets, solar shadow azimuth/elevation, and cross-photo timeline/duplicate links.',
      '6. stageCrossVerification: Array of 5 entries ({stageName, alignment: corroborated|contradiction|inconclusive, takeaway}) — one per upstream stage (Stage 1 Inspect & OCR, Stage 2 Batch & Timeline, Stage 3 Forensics & Enhancement, Stage 4 Reverse Search, Stage 5 Queries & Solar Geo).',
      '7. nextActionPivots: 3-6 highest-leverage pivot queries ({label, query, target: search|maps|social}).',
    ].join('\n');

    const responseSchema = {
      type: Type.OBJECT,
      properties: {
        executiveVerdict: { type: Type.STRING },
        geolocationHypotheses: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              rank: { type: Type.INTEGER },
              placeName: { type: Type.STRING },
              country: { type: Type.STRING },
              regionOrCity: { type: Type.STRING },
              confidence: { type: Type.STRING },
              latitude: { type: Type.NUMBER, nullable: true },
              longitude: { type: Type.NUMBER, nullable: true },
              evidence: { type: Type.STRING },
            },
            required: ['rank', 'placeName', 'country', 'regionOrCity', 'confidence', 'evidence'],
          },
        },
        plateSignLogoLeads: { type: Type.ARRAY, items: { type: Type.STRING } },
        forensicAndAuthenticityVerdict: { type: Type.STRING },
        authenticityRisk: { type: Type.STRING },
        chronolocationAndBatchVerdict: { type: Type.STRING },
        stageCrossVerification: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              stageName: { type: Type.STRING },
              alignment: { type: Type.STRING },
              takeaway: { type: Type.STRING },
            },
            required: ['stageName', 'alignment', 'takeaway'],
          },
        },
        nextActionPivots: {
          type: Type.ARRAY,
          items: {
            type: Type.OBJECT,
            properties: {
              label: { type: Type.STRING },
              query: { type: Type.STRING },
              target: { type: Type.STRING },
            },
            required: ['label', 'query', 'target'],
          },
        },
      },
      required: [
        'executiveVerdict',
        'geolocationHypotheses',
        'plateSignLogoLeads',
        'forensicAndAuthenticityVerdict',
        'authenticityRisk',
        'chronolocationAndBatchVerdict',
        'stageCrossVerification',
        'nextActionPivots',
      ],
    };

    try {
      let fullText = '';
      let providerUsed: AiProviderUsed = 'gemini';
      let fallbackModel: string | undefined;

      const runGroqStream = async (reason?: string) => {
        if (!groqKey) {
          throw new Error(reason || 'Groq fallback is not configured.');
        }
        providerUsed = 'groq-fallback';
        fullText = '';
        sendEvent('status', {
          phase: 'groq-fallback',
          provider: 'groq-fallback',
          message: reason
            ? `${reason} Switching seamlessly to Groq Vision live stream...`
            : 'Opening Groq Vision live stream...',
        });
        const groqRes = await callGroqFallbackStream(
          {
            apiKey: groqKey,
            systemInstruction,
            prompt,
            images: inlineImages,
            requireJson: true,
            maxTokens: 3200,
          },
          (chunk) => {
            fullText += chunk;
            sendEvent('token', {
              chunk,
              text: chunk,
              totalChars: fullText.length,
              provider: 'groq-fallback',
            });
          },
          streamAbort.signal,
        );
        fallbackModel = groqRes.model;
        fullText = groqRes.text;
      };

      if (ai) {
        sendEvent('status', {
          phase: 'connecting',
          provider: 'gemini',
          model: GEMINI_MODEL,
          message: `Connected to ${GEMINI_MODEL} — streaming cross-stage OSINT synthesis for ${imageCount} ${
            imageCount === 1 ? 'photo' : 'photos'
          }...`,
        });

        try {
          const stream = await withRetry(() =>
            ai.models.generateContentStream({
              model: GEMINI_MODEL,
              contents: {
                parts: [...imageParts, { text: prompt }],
              },
              config: {
                systemInstruction,
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
                responseMimeType: 'application/json',
                responseSchema,
              },
            }),
          );

          for await (const chunk of stream) {
            if (closed) break;
            const piece = chunk.text ?? '';
            if (piece) {
              fullText += piece;
              sendEvent('token', {
                chunk: piece,
                text: piece,
                totalChars: fullText.length,
                provider: 'gemini',
              });
            }
          }
        } catch (geminiErr) {
          if (closed) return;
          if (groqKey && shouldTriggerGroqFallback(geminiErr)) {
            const errRaw = geminiErr instanceof Error ? geminiErr.message : '';
            const shortCause = /429|RESOURCE_EXHAUSTED|quota|rate/i.test(errRaw)
              ? 'Gemini quota/rate limit reached.'
              : 'Gemini primary stream temporarily unavailable.';
            await runGroqStream(shortCause);
          } else {
            throw geminiErr;
          }
        }
      } else {
        await runGroqStream();
      }

      if (closed) return;

      sendEvent('status', {
        phase: 'parsing',
        provider: providerUsed,
        message: 'Validating structured intelligence verdict and geolocation hypotheses...',
      });

      const parsed = extractJsonFromModelText(fullText);
      const normalized = normalizeAutopilotHandoffResult(parsed, stageCountFed, imageCount);

      sendEvent('result', {
        ok: true,
        provider: providerUsed,
        ...(fallbackModel ? { fallbackModel } : {}),
        result: normalized,
      });
    } catch (err) {
      if (!closed) {
        const formatted = formatGeminiError(err, 'AutoPilot Live Stream error', {
          groqConfigured: Boolean(groqKey),
        });
        sendEvent('error', { error: formatted.message, status: formatted.status });
      }
    } finally {
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  // Server-side Multimodal AI Image Detector (Gemini + automatic Groq fallback)
  app.post('/api/ai-detector/analyze', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const imgPayload = sanitizeImagePayload(body);
    if (!imgPayload) {
      return res.status(400).json({ error: 'Missing imageBase64 payload.' });
    }

    const fileName =
      typeof body.fileName === 'string' && body.fileName.trim()
        ? body.fileName.trim().slice(0, 140)
        : 'evidence.jpg';
    const localSummary =
      typeof body.localForensicSummary === 'string'
        ? body.localForensicSummary.slice(0, 2800)
        : '';

    const ai = createGeminiClient();
    const groqKey = getGroqApiKey();
    if (!ai && !groqKey) {
      return res.status(503).json({
        error:
          'No AI provider key configured on server. Add GEMINI_API_KEY or GROQ_API_KEY in Settings > Secrets.',
      });
    }

    const t0 = Date.now();
    emitServerPipelineEvent({
      stage: 'AI Image Detector',
      action: 'start',
      message: `Starting multimodal AI-generation audit on ${fileName}...`,
      progressPct: 15,
    });

    const systemInstruction =
      'You are a senior digital image forensics & synthetic media detection analyst. ' +
      'Carefully inspect the image pixels AND the provided binary EXIF/C2PA/noise/ELA metadata summary to determine whether the image is AI-generated (diffusion/GAN/text-to-image), AI-edited/inpainted, or an authentic camera photograph. ' +
      'Examine: (1) text, signage, license plates, clocks, and numbers for garbled glyphs or contradictory readings; ' +
      '(2) hands, faces, eyes, ears, and repeating crowd artifacts; ' +
      '(3) shadows, specular reflections, and optical perspective consistency; ' +
      '(4) architectural, overhead wire, and background geometry coherence; ' +
      '(5) overly smooth/plastic textures vs natural optical lens aberration and grain; ' +
      '(6) mismatches between claimed camera EXIF metadata and actual visual/aspect-ratio properties. ' +
      'Be strictly objective and evidence-backed. Return strictly valid JSON matching the requested schema.';

    const promptText = [
      `Target file: ${fileName}`,
      localSummary ? `Local forensic pre-scan signals:\n${localSummary}` : '',
      'Analyze this image for AI generation, generative fill/inpainting, or authentic optical camera capture. Return strict JSON with keys: aiProbabilityPct (0-100 integer), verdict ("Likely AI-Generated" | "AI-Edited / Inpainted" | "Inconclusive" | "Likely Authentic Camera"), suspectedGeneratorFamily, confidence ("High" | "Medium" | "Low"), summary, visualArtifacts (array of {category, region, finding, severity}), authenticityIndicators (string[]), recommendedVerificationSteps (string[]).',
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const exec = await executeAiWithGroqFallback({
        ai,
        geminiCall: (client) =>
          client.models.generateContent({
            model: GEMINI_MODEL,
            contents: {
              parts: [
                {
                  inlineData: {
                    mimeType: imgPayload.mimeType,
                    data: imgPayload.imageBase64,
                  },
                },
                { text: promptText },
              ],
            },
            config: {
              systemInstruction,
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  aiProbabilityPct: { type: Type.INTEGER },
                  verdict: { type: Type.STRING },
                  suspectedGeneratorFamily: { type: Type.STRING },
                  confidence: { type: Type.STRING },
                  summary: { type: Type.STRING },
                  visualArtifacts: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        category: { type: Type.STRING },
                        region: { type: Type.STRING },
                        finding: { type: Type.STRING },
                        severity: { type: Type.STRING },
                      },
                      required: ['category', 'region', 'finding', 'severity'],
                    },
                  },
                  authenticityIndicators: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                  recommendedVerificationSteps: {
                    type: Type.ARRAY,
                    items: { type: Type.STRING },
                  },
                },
                required: [
                  'aiProbabilityPct',
                  'verdict',
                  'suspectedGeneratorFamily',
                  'confidence',
                  'summary',
                  'visualArtifacts',
                  'authenticityIndicators',
                  'recommendedVerificationSteps',
                ],
              },
            },
          }),
        groqRequest: {
          systemInstruction,
          prompt: promptText,
          images: [{ data: imgPayload.imageBase64, mimeType: imgPayload.mimeType }],
          requireJson: true,
          maxTokens: 1800,
        },
      });

      const rawText =
        exec.provider === 'gemini'
          ? (exec.geminiResponse.text ?? '{}').trim()
          : exec.groqText;
      const modelUsed =
        exec.provider === 'gemini' ? GEMINI_MODEL : exec.fallbackModel;
      const parsed = extractJsonFromModelText(rawText);
      const normalized = normalizeDeepAiDetectorResult(
        parsed,
        modelUsed,
        exec.provider,
      );

      emitServerPipelineEvent({
        stage: 'AI Image Detector',
        action: 'done',
        message: `${fileName}: ${normalized.verdict} (${normalized.aiProbabilityPct}% AI risk via ${modelUsed}).`,
        provider: exec.provider,
        progressPct: 100,
        durationMs: Date.now() - t0,
      });

      return res.json({
        ok: true,
        provider: exec.provider,
        result: normalized,
      });
    } catch (err) {
      const formatted = formatGeminiError(err, 'AI Image Detector error', {
        groqConfigured: Boolean(groqKey),
      });
      emitServerPipelineEvent({
        stage: 'AI Image Detector',
        action: 'error',
        message: formatted.message,
        durationMs: Date.now() - t0,
      });
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 10. Vision AI QR Code, Barcode & Hidden Microtext Decoder (with automatic Groq fallback)
  app.post('/api/codes/scan', async (req, res) => {
    const t0 = Date.now();
    const ai = createGeminiClient();
    const groqKey = getGroqApiKey();
    if (!ai && !groqKey) {
      return res.status(503).json({
        error:
          'Deep QR & Microtext Vision Scan requires GEMINI_API_KEY (or GROQ_API_KEY fallback) in Settings > Secrets.',
      });
    }

    const body = req.body as Record<string, unknown>;
    const imgPayload = sanitizeImagePayload(body);
    if (!imgPayload) {
      return res.status(400).json({ error: 'Valid imageBase64 payload is required.' });
    }

    const fileName =
      typeof body.fileName === 'string' && body.fileName.trim()
        ? body.fileName.trim().slice(0, 120)
        : 'evidence.jpg';
    const metadataHint =
      typeof body.metadataHint === 'string' ? body.metadataHint.slice(0, 1000) : '';

    emitServerPipelineEvent({
      stage: 'QR & Microtext Scan',
      action: 'start',
      message: `Scanning ${fileName} for blurred QR codes, 1D/2D barcodes, watermarks & microtext...`,
      progressPct: 18,
    });

    const systemInstruction =
      'You are a forensic OSINT document & micro-artifact optical analyst. Carefully inspect every square centimeter of the image for QR codes, Aztec/DataMatrix/PDF417 codes, 1D retail/shipping barcodes (EAN/UPC/Code128), and tiny/hidden microtext (corner watermarks, serial numbers, transit route codes, fine-print URLs, timestamps, or stamped identifiers). Never fabricate payloads that are not visibly supported; mark partially blurred readings with Low or Medium confidence. Respond strictly with valid JSON.';

    const promptText = [
      `Target evidence file: ${fileName}`,
      metadataHint ? `Binary context:\n${metadataHint}` : '',
      'Extract all visible QR codes, barcodes, and tiny/hidden microtext.',
      'Return JSON: { summary: string, items: [{ kind: "qr"|"barcode"|"microtext", format: string, rawValue: string, regionHint: string, confidence: "High"|"Medium"|"Low", note: string, box?: { x: number, y: number, width: number, height: number } }] } where box values are normalized 0..1.',
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const exec = await executeAiWithGroqFallback({
        ai,
        geminiCall: (client) =>
          client.models.generateContent({
            model: GEMINI_MODEL,
            contents: {
              parts: [
                { inlineData: { mimeType: imgPayload.mimeType, data: imgPayload.imageBase64 } },
                { text: promptText },
              ],
            },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  summary: { type: Type.STRING },
                  items: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        kind: { type: Type.STRING },
                        format: { type: Type.STRING },
                        rawValue: { type: Type.STRING },
                        regionHint: { type: Type.STRING },
                        confidence: { type: Type.STRING },
                        note: { type: Type.STRING },
                        box: {
                          type: Type.OBJECT,
                          properties: {
                            x: { type: Type.NUMBER },
                            y: { type: Type.NUMBER },
                            width: { type: Type.NUMBER },
                            height: { type: Type.NUMBER },
                          },
                        },
                      },
                      required: ['kind', 'format', 'rawValue', 'regionHint', 'confidence'],
                    },
                  },
                },
                required: ['summary', 'items'],
              },
            },
          }),
        groqRequest: {
          systemInstruction,
          prompt: promptText,
          images: [{ data: imgPayload.imageBase64, mimeType: imgPayload.mimeType }],
          requireJson: true,
          maxTokens: 1400,
        },
      });

      const rawText =
        exec.provider === 'gemini'
          ? (exec.geminiResponse.text ?? '{}').trim()
          : exec.groqText;
      const parsed = extractJsonFromModelText(rawText);
      const normalized = normalizeDeepCodeScanResult(
        parsed,
        exec.provider,
        exec.provider === 'groq-fallback' ? exec.fallbackModel : undefined,
      );

      emitServerPipelineEvent({
        stage: 'QR & Microtext Scan',
        action: 'done',
        message: `${fileName}: decoded ${normalized.items.length} visual code/microtext item(s).`,
        provider: exec.provider,
        progressPct: 100,
        durationMs: Date.now() - t0,
      });

      return res.json({
        ok: true,
        provider: exec.provider,
        result: normalized,
      });
    } catch (err) {
      const formatted = formatGeminiError(err, 'QR & Microtext Scan error', {
        groqConfigured: Boolean(groqKey),
      });
      emitServerPipelineEvent({
        stage: 'QR & Microtext Scan',
        action: 'error',
        message: formatted.message,
        durationMs: Date.now() - t0,
      });
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  // 11. Vision AI Face & Person OSINT + Object, Vehicle, Brand & Architecture Intelligence (with automatic Groq fallback)
  app.post('/api/osint/intel-scan', async (req, res) => {
    const t0 = Date.now();
    const ai = createGeminiClient();
    const groqKey = getGroqApiKey();
    if (!ai && !groqKey) {
      return res.status(503).json({
        error:
          'Face & Object Vision Intel requires GEMINI_API_KEY (or GROQ_API_KEY fallback) in Settings > Secrets.',
      });
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const imgPayload = sanitizeImagePayload(body);
    if (!imgPayload) {
      return res.status(400).json({ error: 'Valid imageBase64 payload is required.' });
    }

    const fileName =
      typeof body.fileName === 'string' && body.fileName.trim()
        ? body.fileName.trim().slice(0, 120)
        : 'evidence.jpg';
    const contextHint =
      typeof body.contextHint === 'string' ? body.contextHint.slice(0, 1200) : '';

    emitServerPipelineEvent({
      stage: 'Face & Object Intel',
      action: 'start',
      message: `Analyzing subjects, clothing, vehicles, plates, brands, and architectural style in ${fileName}...`,
      progressPct: 18,
    });

    const systemInstruction =
      'You are a senior OSINT visual intelligence analyst specializing in non-biometric person/apparel descriptions, vehicle make/model/plate recognition, storefront/corporate logo identification, and regional architectural style classification. ' +
      'Never identify private individuals by name. Describe visible subjects objectively (clothing, gear, approximate age range, normalized 0..1 bounding box if clearly visible). ' +
      'Identify vehicles (make, model, color, body type, visible plate characters without fabricating unreadable digits, region hint), storefronts/logos/clothing brands, and architectural style with likely geographic regions. Respond strictly with valid JSON.';

    const promptText = [
      `Target evidence file: ${fileName}`,
      contextHint ? `Metadata / OCR context:\n${contextHint}` : '',
      'Extract structured JSON with keys: summary (string), facesAndPeople (array of {label, approximateAgeRange, clothingAndAccessories, distinguishingClues, clusterHint, box?: {x, y, width, height}}), vehicles (array of {makeModel, color, bodyType, plateText, regionHint, confidence: "High"|"Medium"|"Low"}), brandsAndLogos (array of {name, category: "Storefront"|"Corporate Logo"|"Clothing / Gear"|"Product / Packaging"|"Transit / Fleet", context, confidence}), architectureStyle ({styleName, likelyRegions: string[], periodEstimate, keyFeatures: string[]}).',
    ]
      .filter(Boolean)
      .join('\n\n');

    try {
      const exec = await executeAiWithGroqFallback({
        ai,
        geminiCall: (client) =>
          client.models.generateContent({
            model: GEMINI_MODEL,
            contents: {
              parts: [
                { inlineData: { mimeType: imgPayload.mimeType, data: imgPayload.imageBase64 } },
                { text: promptText },
              ],
            },
            config: {
              thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              systemInstruction,
              responseMimeType: 'application/json',
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  summary: { type: Type.STRING },
                  facesAndPeople: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        label: { type: Type.STRING },
                        approximateAgeRange: { type: Type.STRING },
                        clothingAndAccessories: { type: Type.STRING },
                        distinguishingClues: { type: Type.STRING },
                        clusterHint: { type: Type.STRING },
                        box: {
                          type: Type.OBJECT,
                          properties: {
                            x: { type: Type.NUMBER },
                            y: { type: Type.NUMBER },
                            width: { type: Type.NUMBER },
                            height: { type: Type.NUMBER },
                          },
                        },
                      },
                      required: [
                        'label',
                        'approximateAgeRange',
                        'clothingAndAccessories',
                        'distinguishingClues',
                        'clusterHint',
                      ],
                    },
                  },
                  vehicles: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        makeModel: { type: Type.STRING },
                        color: { type: Type.STRING },
                        bodyType: { type: Type.STRING },
                        plateText: { type: Type.STRING },
                        regionHint: { type: Type.STRING },
                        confidence: { type: Type.STRING },
                      },
                      required: ['makeModel', 'color', 'bodyType', 'plateText', 'regionHint', 'confidence'],
                    },
                  },
                  brandsAndLogos: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        name: { type: Type.STRING },
                        category: { type: Type.STRING },
                        context: { type: Type.STRING },
                        confidence: { type: Type.STRING },
                      },
                      required: ['name', 'category', 'context', 'confidence'],
                    },
                  },
                  architectureStyle: {
                    type: Type.OBJECT,
                    properties: {
                      styleName: { type: Type.STRING },
                      likelyRegions: { type: Type.ARRAY, items: { type: Type.STRING } },
                      periodEstimate: { type: Type.STRING },
                      keyFeatures: { type: Type.ARRAY, items: { type: Type.STRING } },
                    },
                    required: ['styleName', 'likelyRegions', 'periodEstimate', 'keyFeatures'],
                  },
                },
                required: [
                  'summary',
                  'facesAndPeople',
                  'vehicles',
                  'brandsAndLogos',
                  'architectureStyle',
                ],
              },
            },
          }),
        groqRequest: {
          systemInstruction,
          prompt: promptText,
          images: [{ data: imgPayload.imageBase64, mimeType: imgPayload.mimeType }],
          requireJson: true,
          maxTokens: 1800,
        },
      });

      const rawText =
        exec.provider === 'gemini'
          ? (exec.geminiResponse.text ?? '{}').trim()
          : exec.groqText;
      const parsed = extractJsonFromModelText(rawText);
      const normalized = normalizeFaceObjectIntelResult(
        parsed,
        exec.provider,
        exec.provider === 'groq-fallback' ? exec.fallbackModel : undefined,
      );

      emitServerPipelineEvent({
        stage: 'Face & Object Intel',
        action: 'done',
        message: `${fileName}: ${normalized.facesAndPeople.length} subject(s), ${normalized.vehicles.length} vehicle(s), ${normalized.brandsAndLogos.length} brand/logo lead(s).`,
        provider: exec.provider,
        progressPct: 100,
        durationMs: Date.now() - t0,
      });

      return res.json({
        ok: true,
        provider: exec.provider,
        result: normalized,
      });
    } catch (err) {
      const formatted = formatGeminiError(err, 'Face & Object Vision Intel error', {
        groqConfigured: Boolean(groqKey),
      });
      emitServerPipelineEvent({
        stage: 'Face & Object Intel',
        action: 'error',
        message: formatted.message,
        durationMs: Date.now() - t0,
      });
      return res.status(formatted.status).json({ error: formatted.message });
    }
  });

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output not found. Run npm run build.');
      }
    });
  }

  const httpServer = http.createServer(app);

  // WebSocket Upgrade Router — strictly scoped to /ws/diagnostics
  httpServer.on('upgrade', (request, socket, head) => {
    const reqUrl = request.url ?? '';
    const pathname = reqUrl.split('?')[0];
    if (pathname === '/ws/diagnostics') {
      wss.handleUpgrade(request, socket, head, (ws) => {
        wss.emit('connection', ws, request);
      });
    } else {
      socket.destroy();
    }
  });

  wss.on('connection', (ws) => {
    clientThreadCounts.set(ws, 0);
    emitServerLog(
      'info',
      'ws',
      `Diagnostics WebSocket client connected (${wss.clients.size} active socket${wss.clients.size === 1 ? '' : 's'}).`,
    );

    const initMsg: ServerToClientWsMessage = {
      type: 'init',
      serverTs: Date.now(),
      uptimeSec: getUptimeSec(),
      memoryMb: getMemoryMb(),
      activeSockets: wss.clients.size,
      activeThreads: getTotalActiveThreads(),
      serverThreads: activeServerThreads,
      clientThreads: getClientThreadsTotal(),
      logs: recentLogs,
      telemetry: recentTelemetry,
    };
    ws.send(JSON.stringify(initMsg));

    ws.on('message', (rawBuf) => {
      let msg: ClientToServerWsMessage | null = null;
      try {
        msg = JSON.parse(rawBuf.toString()) as ClientToServerWsMessage;
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ping') {
        const pong: ServerToClientWsMessage = {
          type: 'pong',
          seq: typeof msg.seq === 'number' ? msg.seq : 0,
          clientTs: typeof msg.clientTs === 'number' ? msg.clientTs : Date.now(),
          serverTs: Date.now(),
          uptimeSec: getUptimeSec(),
          memoryMb: getMemoryMb(),
          activeSockets: wss.clients.size,
          activeThreads: getTotalActiveThreads(),
          serverThreads: activeServerThreads,
          clientThreads: getClientThreadsTotal(),
        };
        if (ws.readyState === WebSocket.OPEN) {
          ws.send(JSON.stringify(pong));
        }
      } else if (msg.type === 'pipeline_telemetry') {
        if (
          typeof msg.activeClientThreads === 'number' &&
          Number.isFinite(msg.activeClientThreads)
        ) {
          clientThreadCounts.set(
            ws,
            Math.max(0, Math.min(32, Math.floor(msg.activeClientThreads))),
          );
        }
        emitServerPipelineEvent({
          stage: String(msg.stage ?? 'Pipeline').slice(0, 64),
          action:
            msg.action === 'start' ||
            msg.action === 'progress' ||
            msg.action === 'done' ||
            msg.action === 'error' ||
            msg.action === 'metric'
              ? msg.action
              : 'progress',
          message: String(msg.message ?? '').slice(0, 320),
          threadId: typeof msg.threadId === 'string' ? msg.threadId.slice(0, 48) : undefined,
          provider: typeof msg.provider === 'string' ? msg.provider.slice(0, 48) : undefined,
          progressPct:
            typeof msg.progressPct === 'number' && Number.isFinite(msg.progressPct)
              ? Math.max(0, Math.min(100, Math.round(msg.progressPct)))
              : undefined,
          charsStreamed:
            typeof msg.charsStreamed === 'number' && Number.isFinite(msg.charsStreamed)
              ? msg.charsStreamed
              : undefined,
          durationMs:
            typeof msg.durationMs === 'number' && Number.isFinite(msg.durationMs)
              ? Math.round(msg.durationMs)
              : undefined,
        });
      }
    });

    ws.on('close', () => {
      clientThreadCounts.delete(ws);
      emitServerLog(
        'info',
        'ws',
        `Diagnostics WebSocket client disconnected (${wss.clients.size} remaining).`,
      );
    });
  });

  // Authoritative real-time server heartbeat broadcast every 4s while clients are connected
  const heartbeatTimer = setInterval(() => {
    if (wss.clients.size === 0) return;
    broadcastWs({
      type: 'heartbeat',
      seq: heartbeatSeq++,
      serverTs: Date.now(),
      uptimeSec: getUptimeSec(),
      memoryMb: getMemoryMb(),
      activeSockets: wss.clients.size,
      activeThreads: getTotalActiveThreads(),
      serverThreads: activeServerThreads,
      clientThreads: getClientThreadsTotal(),
    });
  }, 4000);

  httpServer.on('close', () => {
    clearInterval(heartbeatTimer);
    wss.close();
  });

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`LensTrace server listening on http://0.0.0.0:${PORT} (WS: /ws/diagnostics)`);
  });
}

void startServer();
