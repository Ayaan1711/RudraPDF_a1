import type { PDFDocumentProxy } from 'pdfjs-dist';
import { extractDocumentText } from './convert';

export interface AiSettings {
  endpoint: string;
  model: string;
  apiKey: string;
}

const STORAGE_KEY = 'rudrapdf.ai.settings.v1';

export const DEFAULT_AI_SETTINGS: AiSettings = {
  endpoint: 'https://api.openai.com/v1/chat/completions',
  model: 'gpt-4o-mini',
  apiKey: '',
};

export function loadAiSettings(): AiSettings {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_AI_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AiSettings>;
    return { ...DEFAULT_AI_SETTINGS, ...parsed };
  } catch {
    return { ...DEFAULT_AI_SETTINGS };
  }
}

export function saveAiSettings(settings: AiSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
  } catch {
    /* storage may be blocked */
  }
}

const STOP_WORDS = new Set(
  'a an the and or but if then than that this these those is are was were be been being to of in on for with as by at from it its into about over under between during without within we you they he she i not no do does did can could should would may might will just also more most other some such only own same so than too very s t don now'.split(
    ' ',
  ),
);

export interface LocalSummary {
  summary: string;
  keyPoints: string[];
  wordCount: number;
}

/** Fast, entirely on-device extractive summary. No network, no API key. */
export async function summariseLocally(
  doc: PDFDocumentProxy,
  onProgress?: (done: number, total: number) => void,
  ocrPages?: string[],
): Promise<LocalSummary> {
  const text = await extractDocumentText(doc, onProgress, ocrPages);
  const cleaned = text.replace(/--- Page \d+ ---/g, ' ');
  const sentences = cleaned
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+(?=[A-Z0-9"'(])/)
    .map((s) => s.trim())
    .filter((s) => s.length > 40 && s.length < 400);
  const words = cleaned.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? [];
  const freq = new Map<string, number>();
  for (const w of words) {
    if (STOP_WORDS.has(w)) continue;
    freq.set(w, (freq.get(w) ?? 0) + 1);
  }
  const max = Math.max(1, ...Array.from(freq.values()));
  const scored = sentences.map((sentence, index) => {
    const tokens = sentence.toLowerCase().match(/[a-z][a-z'-]{2,}/g) ?? [];
    let score = 0;
    for (const token of tokens) score += (freq.get(token) ?? 0) / max;
    score /= Math.sqrt(Math.max(tokens.length, 1));
    score += Math.max(0, 0.35 - index / Math.max(sentences.length, 1)) * 0.8;
    return { sentence, score, index };
  });
  const top = [...scored].sort((a, b) => b.score - a.score).slice(0, 5);
  const ordered = [...top].sort((a, b) => a.index - b.index);
  return {
    summary: ordered.map((s) => s.sentence).join(' '),
    keyPoints: top.slice(0, 4).map((s) => s.sentence),
    wordCount: words.length,
  };
}

export async function documentTextForAi(
  doc: PDFDocumentProxy,
  ocrPages?: string[],
): Promise<string> {
  const text = await extractDocumentText(doc, undefined, ocrPages);
  return text.replace(/--- Page \d+ ---/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export async function summariseWithAi(
  text: string,
  settings: AiSettings,
  question?: string,
): Promise<string> {
  if (!settings.apiKey.trim()) throw new Error('Add an API key in the AI settings first.');
  if (!settings.endpoint.trim()) throw new Error('Add an API endpoint first.');
  const prompt =
    question?.trim() ||
    'Summarise this document in a short overview, then list the five most important facts as bullet points. Be concise and do not invent details.';
  const response = await fetch(settings.endpoint, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${settings.apiKey.trim()}`,
    },
    body: JSON.stringify({
      model: settings.model,
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content:
            'You are a careful document assistant. Answer only from the supplied document text. If the answer is not present, say so.',
        },
        {
          role: 'user',
          content: `${prompt}\n\nDOCUMENT TEXT:\n${text.slice(0, 120000)}`,
        },
      ],
    }),
  });
  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(
      `The AI provider returned ${response.status}. ${detail.slice(0, 240) || 'Check the endpoint, model and key.'}`,
    );
  }
  const data = (await response.json()) as {
    choices?: { message?: { content?: string } }[];
    output_text?: string;
  };
  const content = data.choices?.[0]?.message?.content ?? data.output_text;
  if (!content) throw new Error('The AI provider returned an empty response.');
  return content;
}
