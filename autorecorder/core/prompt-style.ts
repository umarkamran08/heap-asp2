/**
 * Chat prompts the way a person types them (owner, 2026-12-21): all lowercase, no sentence
 * punctuation, so the demo doesn't look like a script typing.
 *
 *   Find me a flight from SFO to JFK on United for $289.  ->  find me a flight from sfo to jfk on united for $289
 *
 * Kept, because changing them changes the request: identifiers (requestApproval, send_email), emails,
 * URLs, $ amounts, decimals and times (29.99, 09:00), names with a dot (next.js), in-word hyphens and
 * apostrophes. A page sets `exactPrompt: true` to be sent its prompt as written.
 *
 * `definePages` applies it once, so `config.prompt` is already the text on screen and every check that
 * looks for it compares the same string. Applying it twice changes nothing.
 */
const URL_OR_EMAIL = /^(?:https?:\/\/\S+|[\w.+-]+@[\w-]+(?:\.[\w-]+)+)$/i;
/** camelCase (starts lowercase, a capital later) or snake_case: names of tools and fields. */
const IDENTIFIER = /^(?:[a-z][a-z0-9]*[A-Z][A-Za-z0-9]*|[A-Za-z0-9]+(?:_[A-Za-z0-9]+)+)$/;
const EDGE_START = /^[^\p{L}\p{N}$#@+/\\-]+/u;
const EDGE_END = /[^\p{L}\p{N}%+/$#]+$/u;

function simpleWord(word: string): string {
  const w = word.replace(/[\u2018\u2019]/g, "'").replace(EDGE_START, '').replace(EDGE_END, '');
  if (!w || !/[\p{L}\p{N}]/u.test(w)) return /^[+&%$#]$/.test(word) ? word : '';
  if (URL_OR_EMAIL.test(w) || IDENTIFIER.test(w)) return w;
  // Punctuation still inside the word: a comma in a number goes, other marks split the word.
  const inner = w.replace(/(\d),(?=\d{3}(?!\d))/g, '$1').replace(/[,;!?"“”()[\]{}<>`*\u2013\u2014\u2026]+|:(?!\d)|(?<!\d):|\.{2,}/gu, ' ');
  if (/\s/.test(inner)) return inner.split(/\s+/).map(simpleWord).filter(Boolean).join(' ');
  return inner.toLowerCase();
}

export function simplePrompt(text: string): string {
  return text.split(/\s+/).map(simpleWord).filter(Boolean).join(' ');
}

/** Prompts of `exactPrompt` pages: sendPrompt gets only the text, so it looks here. */
const EXACT_TEXTS = new Set<string>();

/** Page definition -> the prompt(s) the take types. */
export function pagePrompts<T extends { prompt: string; prompts?: string[]; exactPrompt?: boolean }>(def: T): Pick<T, 'prompt' | 'prompts'> {
  if (def.exactPrompt) {
    for (const p of [def.prompt, ...(def.prompts ?? [])]) if (p) EXACT_TEXTS.add(p);
    return { prompt: def.prompt, ...(def.prompts ? { prompts: def.prompts } : {}) } as Pick<T, 'prompt' | 'prompts'>;
  }
  return {
    prompt: def.prompt ? simplePrompt(def.prompt) : def.prompt,
    ...(def.prompts ? { prompts: def.prompts.map(simplePrompt) } : {}),
  } as Pick<T, 'prompt' | 'prompts'>;
}

/** The text to type for a prompt written in a page action: simple, unless the page is `exactPrompt`. */
export function typedPrompt(text: string, config?: { exactPrompt?: boolean }): string {
  return config?.exactPrompt || EXACT_TEXTS.has(text) ? text : simplePrompt(text);
}
