import { TRANSLATION } from '~/core/config';
import type { AppConfig } from '~/core/domain';
import { calculateMaxTokens } from '~/core/text';
import { readTranslation, translationMessages, type TranslationInput } from '../llm-prompt';
import type { ProviderStrategy } from '~/services/translation/types';

import { fetchWithTimeout } from '../http';

/** LLM compatible con OpenAI: datos separados y recuperación acotada. */
interface RequestBudget {
  remaining: number;
}

/**
 * Normaliza la Base URL pegada por el usuario: trim, sin '/' final y sin el
 * sufijo '/chat/completions' (la ruta la añade request()).
 */
export function normalizeLlmBaseUrl(raw: string): string {
  let url = raw.trim();
  if (!url) return url;
  url = url.replace(/\/+$/, '');
  if (url.toLowerCase().endsWith('/chat/completions')) {
    url = url.slice(0, -'/chat/completions'.length);
  }
  return url;
}

/**
 * Extrae el MENSAJE REAL del body de error (formato OpenAI estándar
 * {"error":{"message":"..."}}) — statusText viene VACÍO en HTTP/2 y el
 * motivo (Invalid Token, model not found...) es lo único que ayuda.
 */
async function describeHttpError(response: Response): Promise<string> {
  const raw = await response.text().catch(() => '');
  try {
    const data = JSON.parse(raw) as { error?: { message?: string }; message?: string };
    const msg = data.error?.message ?? data.message;
    if (msg) return `OpenAI Error ${response.status}: ${msg}`;
  } catch {
    /* body no-JSON → fallback */
  }
  return `OpenAI Error ${response.status}: ${raw.slice(0, 120) || response.statusText || 'sin detalle'}`;
}

/** content llega como string O array de parts [{type:'text',text}] (gateways no estándar). */
type LlmContent = string | { type?: string; text?: string }[] | undefined;

interface ChatCompletionResponse {
  choices?: {
    message?: { content?: LlmContent; reasoning_content?: string };
    finish_reason?: string;
  }[];
}

const THINK_BLOCK_RE = /<think>[\s\S]*?<\/think>/g;
const THINK_OPEN_RE = /<think>/;

function extractContent(content: LlmContent): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((part) => part?.text ?? '').join('');
  return '';
}

/**
 * Modelos razonadores servidos por backends locales (llama.cpp/vLLM con Qwen/
 * R1) dejan el thinking INLINE en content — contamina la traducción. Bloques
 * pareados se quitan; un `<think>` sin cerrar amputa desde ahí (lo que sigue
 * es razonamiento, no respuesta).
 */
export function stripThinkBlocks(raw: string): string {
  let out = raw.replace(THINK_BLOCK_RE, '');
  const open = out.search(THINK_OPEN_RE);
  return (open >= 0 ? out.slice(0, open) : out).trim();
}

function finishReason(data: ChatCompletionResponse): string {
  return data.choices?.[0]?.finish_reason ?? '';
}

async function readCompletion(response: Response): Promise<ChatCompletionResponse> {
  try {
    return (await response.json()) as ChatCompletionResponse;
  } catch {
    throw new Error(`Respuesta no-JSON del backend OpenAI (${response.status})`);
  }
}

/**
 * UNA conversación: POST + extracción del texto del assistant con política
 * consciente de modelos razonadores:
 *  - finish_reason 'length' (presupuesto agotado — típico mientras el modelo
 *    piensa o con salidas largas): UN reintento con max_tokens ×4, nunca más;
 *  - si aún corta: error honesto — media traducción jamás es un éxito;
 *  - content vacío: diagnóstico del motivo (razonamiento sin respuesta
 *    final, filtro del backend…) en vez de un '' que la página flippearía.
 */
async function chat(
  config: AppConfig,
  body: Record<string, unknown>,
  budget: RequestBudget,
): Promise<string> {
  const base = normalizeLlmBaseUrl(config.baseUrl);
  const post = (payload: Record<string, unknown>): Promise<Response> => {
    if (budget.remaining <= 0) throw new Error('Se agotaron los intentos de traducción LLM');
    budget.remaining--;
    return fetchWithTimeout(`${base}/chat/completions`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${config.openaiKey}` },
      body: JSON.stringify(payload),
    });
  };

  let response = await post(body);
  if (!response.ok) throw new Error(await describeHttpError(response));
  let data = await readCompletion(response);

  if (finishReason(data) === 'length') {
    if (budget.remaining <= 0) {
      throw new Error('Respuesta incompleta: se agotaron los intentos de traducción (length)');
    }
    const scaled = Math.min(
      TRANSLATION.MAX_TOKENS_RETRY_CEILING,
      (Number(body.max_tokens) || TRANSLATION.MAX_TOKENS_RETRY_CEILING) * 4,
    );
    response = await post({ ...body, max_tokens: scaled });
    if (!response.ok) throw new Error(await describeHttpError(response));
    data = await readCompletion(response);
    if (finishReason(data) === 'length') {
      throw new Error('Respuesta incompleta: agotó incluso el presupuesto ampliado (length)');
    }
  }

  const message = data.choices?.[0]?.message;
  const content = extractContent(message?.content).trim();
  // Las etiquetas dentro del JSON son texto legítimo de la traducción.
  const raw = content.startsWith('{') ? content : stripThinkBlocks(content);
  if (!raw) {
    throw new Error(
      message?.reasoning_content
        ? 'El modelo solo devolvió razonamiento sin respuesta final'
        : `Respuesta vacía del modelo (finish_reason ${finishReason(data) || 'desconocido'})`,
    );
  }
  return raw;
}

/** El escalado por length y la corrección comparten DOS requests como máximo. */
async function translateSelection(input: TranslationInput, config: AppConfig): Promise<string> {
  const budget: RequestBudget = { remaining: 2 };
  let retry = false;
  while (true) {
    const raw = await chat(config, {
      model: config.model,
      messages: translationMessages(input, retry),
      max_tokens: input.kind === 'word'
        ? input.context ? TRANSLATION.MAX_TOKENS_WORD_CONTEXT : TRANSLATION.MAX_TOKENS_WORD
        : calculateMaxTokens(input.text.length),
      temperature: TRANSLATION.TEMPERATURE,
    }, budget);
    try {
      return readTranslation(raw, input);
    } catch (error) {
      if (budget.remaining <= 0) throw error;
      // Se repide el original con EL MISMO contexto; nunca se corrige a partir
      // de contenido contaminado ni se pierde la desambiguación de la palabra.
      retry = true;
    }
  }
}

export function createLlmProvider(): ProviderStrategy {
  return {
    async translateWord(word, context, source, target, config) {
      return translateSelection({ text: word, context, source, target, kind: 'word' }, config);
    },

    async translatePhrase(text, source, target, config, context = '') {
      return translateSelection({ text, context, source, target, kind: 'phrase' }, config);
    },

    async testConnection(config) {
      await translateSelection({
        text: '1', context: '', source: 'auto', target: config.targetLang, kind: 'word',
      }, config);
      return { ok: true, label: `✅ OpenAI (${config.model})` };
    },
  };
}
