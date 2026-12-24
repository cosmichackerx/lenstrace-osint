/**
 * Server-side AI Provider Resilience & Groq Fallback Utilities.
 * Keeps Gemini as primary and falls back transparently to Groq Vision / Text
 * when Gemini hits rate limits (429), quota exhaustion, or transient availability issues.
 * All credentials remain strictly server-side via process.env.
 */

export const GROQ_API_URL = 'https://api.groq.com/openai/v1/chat/completions';
export const GROQ_VISION_MODEL = 'meta-llama/llama-4-scout-17b-16e-instruct';
export const GROQ_TEXT_MODEL = 'llama-3.3-70b-versatile';

export type AiProviderUsed = 'gemini' | 'groq-fallback';

export interface InlineImageInput {
  mimeType: string;
  data: string;
}

export interface ChatHistoryTurn {
  role: 'user' | 'assistant';
  text: string;
}

export type GroqContentPart =
  | { type: 'text'; text: string }
  | { type: 'image_url'; image_url: { url: string } };

export interface GroqMessage {
  role: 'system' | 'user' | 'assistant';
  content: string | GroqContentPart[];
}

export interface GroqFallbackParams {
  apiKey: string;
  systemInstruction?: string;
  prompt: string;
  images?: InlineImageInput[];
  history?: ChatHistoryTurn[];
  requireJson?: boolean;
  maxTokens?: number;
}

export function isApiKeyConfigured(value: string | undefined, placeholder: string): boolean {
  const trimmed = value?.trim();
  return Boolean(trimmed && trimmed !== placeholder);
}

/**
 * Determines whether a Gemini failure should automatically trigger the Groq fallback provider.
 */
export function shouldTriggerGroqFallback(err: unknown): boolean {
  if (!err) return true;
  const raw = err instanceof Error ? err.message : String(err);
  return /RESOURCE_EXHAUSTED|429|quota|rate[\s_-]?limit|503|500|502|504|UNAVAILABLE|DEADLINE_EXCEEDED|overloaded|API_KEY_INVALID|PERMISSION_DENIED|403|fetch failed|ECONNRESET|ETIMEDOUT/i.test(
    raw,
  );
}

/**
 * Safely parses JSON from an LLM response string, stripping optional Markdown code fences
 * or leading/trailing prose around the outermost JSON object.
 */
export function extractJsonFromModelText(raw: string): Record<string, unknown> {
  const cleaned = raw
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();

  try {
    const parsed = JSON.parse(cleaned);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // Fall through to balanced-brace extraction
  }

  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace !== -1 && lastBrace > firstBrace) {
    const slice = cleaned.slice(firstBrace, lastBrace + 1);
    const parsed = JSON.parse(slice);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  }

  throw new Error('Model response did not contain a valid JSON object.');
}

/**
 * Builds OpenAI/Groq-compatible chat completion messages with optional multimodal images
 * and conversation history.
 */
export function buildGroqChatMessages(params: {
  systemInstruction?: string;
  prompt: string;
  images?: InlineImageInput[];
  history?: ChatHistoryTurn[];
  requireJson?: boolean;
}): GroqMessage[] {
  const messages: GroqMessage[] = [];
  const jsonRule = params.requireJson
    ? ' Return ONLY a single valid JSON object matching the exact requested field names. Do not wrap in markdown or add commentary outside the JSON.'
    : '';

  if (params.systemInstruction || jsonRule) {
    messages.push({
      role: 'system',
      content: `${params.systemInstruction ?? 'You are a precise OSINT forensic investigator.'}${jsonRule}`.trim(),
    });
  }

  const safeImages = (params.images ?? []).slice(0, 3);
  const history = (params.history ?? []).filter((h) => h.text.trim().length > 0);

  if (history.length > 0) {
    const firstTurnParts: GroqContentPart[] = safeImages.map((img) => ({
      type: 'image_url',
      image_url: { url: `data:${img.mimeType};base64,${img.data}` },
    }));
    firstTurnParts.push({
      type: 'text',
      text: 'Evidence image attached for OSINT investigation.',
    });
    messages.push({ role: 'user', content: firstTurnParts });
    messages.push({
      role: 'assistant',
      content: 'Evidence image received. Ready for forensic analysis.',
    });
    for (const turn of history) {
      messages.push({
        role: turn.role === 'assistant' ? 'assistant' : 'user',
        content: turn.text.slice(0, 2000),
      });
    }
    messages.push({
      role: 'user',
      content: params.prompt,
    });
  } else if (safeImages.length > 0) {
    const parts: GroqContentPart[] = [
      ...safeImages.map((img) => ({
        type: 'image_url' as const,
        image_url: { url: `data:${img.mimeType};base64,${img.data}` },
      })),
      { type: 'text', text: params.prompt },
    ];
    messages.push({ role: 'user', content: parts });
  } else {
    messages.push({ role: 'user', content: params.prompt });
  }

  return messages;
}

export const GROQ_MODELS_URL = 'https://api.groq.com/openai/v1/models';

const GROQ_VISION_CANDIDATES = [
  GROQ_VISION_MODEL,
  'meta-llama/llama-4-maverick-17b-128e-instruct',
];

const GROQ_TEXT_CANDIDATES = [
  GROQ_TEXT_MODEL,
  'llama-3.1-8b-instant',
  'openai/gpt-oss-120b',
  'openai/gpt-oss-20b',
  'qwen/qwen3-32b',
];

const NON_CHAT_MODEL_RE =
  /whisper|tts|playai|orpheus|guard|safeguard|embed|moderation|distil-whisper|allam/i;

/**
 * Ranks available Groq model IDs from /openai/v1/models for chat/OSINT fallback,
 * filtering out audio, TTS, moderation, and guardrail models.
 */
export function selectGroqChatModelsFromCatalog(modelIds: string[]): string[] {
  const filtered = modelIds
    .map((id) => id.trim())
    .filter((id) => id.length > 0 && !NON_CHAT_MODEL_RE.test(id));

  const score = (id: string): number => {
    const lower = id.toLowerCase();
    if (lower.includes('llama-4')) return 100;
    if (lower.includes('vision')) return 95;
    if (lower.includes('llama-3.3-70b')) return 90;
    if (lower.includes('gpt-oss-120b')) return 85;
    if (lower.includes('qwen3-32b')) return 80;
    if (lower.includes('70b')) return 75;
    if (lower.includes('llama-3.1-8b')) return 70;
    if (lower.includes('gpt-oss-20b')) return 65;
    if (lower.includes('llama')) return 60;
    if (lower.includes('qwen') || lower.includes('gemma') || lower.includes('mistral')) return 50;
    return 10;
  };

  return Array.from(new Set(filtered)).sort((a, b) => score(b) - score(a));
}

let cachedDiscoveredGroqModels: { models: string[]; fetchedAt: number } | null = null;

async function discoverAvailableGroqModels(
  apiKey: string,
  signal?: AbortSignal,
): Promise<string[]> {
  const now = Date.now();
  if (cachedDiscoveredGroqModels && now - cachedDiscoveredGroqModels.fetchedAt < 5 * 60 * 1000) {
    return cachedDiscoveredGroqModels.models;
  }
  try {
    const res = await fetch(GROQ_MODELS_URL, {
      method: 'GET',
      headers: { Authorization: `Bearer ${apiKey}` },
      signal,
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { data?: Array<{ id?: string }> };
    const rawIds = Array.isArray(data.data)
      ? data.data.map((m) => (typeof m.id === 'string' ? m.id : '')).filter(Boolean)
      : [];
    const ranked = selectGroqChatModelsFromCatalog(rawIds);
    cachedDiscoveredGroqModels = { models: ranked, fetchedAt: now };
    return ranked;
  } catch {
    return [];
  }
}

async function requestGroqWithModelCascade(
  params: GroqFallbackParams,
  stream: boolean,
  signal?: AbortSignal,
): Promise<{ res: Response; model: string }> {
  const hasImages = Boolean(params.images && params.images.length > 0);
  const initialAttempts: Array<{ model: string; withImages: boolean }> = hasImages
    ? [
        ...GROQ_VISION_CANDIDATES.map((model) => ({ model, withImages: true })),
        ...GROQ_TEXT_CANDIDATES.map((model) => ({ model, withImages: false })),
      ]
    : GROQ_TEXT_CANDIDATES.map((model) => ({ model, withImages: false }));

  const tried = new Set<string>();
  const state: { lastRes: Response | null; lastModel: string } = {
    lastRes: null,
    lastModel: GROQ_TEXT_MODEL,
  };

  const tryAttempts = async (
    attempts: Array<{ model: string; withImages: boolean }>,
  ): Promise<{ res: Response; model: string } | null> => {
    for (const attempt of attempts) {
      const attemptKey = `${attempt.model}|${attempt.withImages ? 'img' : 'txt'}`;
      if (tried.has(attemptKey)) continue;
      tried.add(attemptKey);
      state.lastModel = attempt.model;

      const messages = buildGroqChatMessages({
        ...params,
        images: attempt.withImages ? params.images : [],
      });

      const executeRequest = async (useJsonFormat: boolean): Promise<Response> => {
        const body: Record<string, unknown> = {
          model: attempt.model,
          messages,
          temperature: 0.2,
          max_completion_tokens: params.maxTokens ?? 2600,
          ...(stream ? { stream: true } : {}),
        };
        if (useJsonFormat) {
          body.response_format = { type: 'json_object' };
        }
        return fetch(GROQ_API_URL, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${params.apiKey}`,
          },
          body: JSON.stringify(body),
          signal,
        });
      };

      let res = await executeRequest(Boolean(params.requireJson));
      if (!res.ok && params.requireJson && res.status === 400) {
        res = await executeRequest(false);
      }

      if (res.ok) {
        return { res, model: attempt.model };
      }

      state.lastRes = res;
      // Cascade to next candidate model if current model is missing, deprecated, or rejects multimodal payload
      if (res.status === 404 || res.status === 400 || res.status === 422) {
        continue;
      }
      return null;
    }
    return null;
  };

  const firstPass = await tryAttempts(initialAttempts);
  if (firstPass) return firstPass;

  // If hardcoded models were unavailable (e.g. 404/account permissions), dynamically discover live models on this Groq account
  const firstStatus = state.lastRes?.status;
  if (!firstStatus || firstStatus === 404 || firstStatus === 400 || firstStatus === 422) {
    const discovered = await discoverAvailableGroqModels(params.apiKey, signal);
    if (discovered.length > 0) {
      const dynamicAttempts: Array<{ model: string; withImages: boolean }> = [];
      for (const model of discovered.slice(0, 6)) {
        if (hasImages && /llama-4|vision/i.test(model)) {
          dynamicAttempts.push({ model, withImages: true });
        }
        dynamicAttempts.push({ model, withImages: false });
      }
      const secondPass = await tryAttempts(dynamicAttempts);
      if (secondPass) return secondPass;
    }
  }

  const finalRes = state.lastRes;
  let errDetail = `HTTP ${finalRes?.status ?? 502}`;
  if (finalRes) {
    try {
      const errJson = (await finalRes.json()) as { error?: { message?: string } };
      if (errJson.error?.message) errDetail = errJson.error.message;
    } catch {
      // keep HTTP status fallback
    }
  }
  throw new Error(
    `Groq fallback ${stream ? 'stream ' : 'API '}error (${finalRes?.status ?? 502}): ${errDetail} [${state.lastModel}]`,
  );
}

/**
 * Calls the official Groq OpenAI-compatible Chat Completions endpoint using
 * Vision models (when available) with automatic cascade to Llama 3.3 70B.
 */
export async function callGroqFallback(
  params: GroqFallbackParams,
): Promise<{ text: string; model: string }> {
  const { res, model } = await requestGroqWithModelCascade(params, false);
  const data = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null } }>;
  };
  const content = data.choices?.[0]?.message?.content?.trim();
  if (!content) {
    throw new Error('Groq fallback returned an empty completion.');
  }

  return { text: content, model };
}

/**
 * Parses a single Server-Sent Events (SSE) line from an OpenAI/Groq streaming response.
 * Returns the incremental content delta string, '[DONE]', or null for non-data lines.
 */
export function parseGroqSseDataLine(line: string): string | '[DONE]' | null {
  const trimmed = line.trim();
  if (!trimmed.startsWith('data:')) return null;
  const payload = trimmed.slice(5).trim();
  if (!payload) return null;
  if (payload === '[DONE]') return '[DONE]';
  try {
    const parsed = JSON.parse(payload) as {
      choices?: Array<{ delta?: { content?: string | null } }>;
    };
    const delta = parsed.choices?.[0]?.delta?.content;
    return typeof delta === 'string' && delta.length > 0 ? delta : null;
  } catch {
    return null;
  }
}

/**
 * Streams a Groq Vision or Text completion token-by-token via OpenAI-compatible SSE,
 * invoking onToken for every chunk and returning the complete assembled response text.
 */
export async function callGroqFallbackStream(
  params: GroqFallbackParams,
  onToken: (chunk: string) => void,
  signal?: AbortSignal,
): Promise<{ text: string; model: string }> {
  const { res, model } = await requestGroqWithModelCascade(params, true, signal);

  if (!res.body) {
    // Fallback if runtime response lacks readable stream body
    const fallback = await callGroqFallback(params);
    onToken(fallback.text);
    return fallback;
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let fullText = '';

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop() ?? '';
    for (const line of lines) {
      const delta = parseGroqSseDataLine(line);
      if (delta === '[DONE]') break;
      if (delta) {
        fullText += delta;
        onToken(delta);
      }
    }
  }

  if (buffer.trim()) {
    const delta = parseGroqSseDataLine(buffer);
    if (delta && delta !== '[DONE]') {
      fullText += delta;
      onToken(delta);
    }
  }

  const trimmed = fullText.trim();
  if (!trimmed) {
    throw new Error('Groq fallback stream returned an empty completion.');
  }

  return { text: trimmed, model };
}

