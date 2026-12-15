import { DEFAULT_CHUNK_LENGTH, DEFAULT_SESSION_TITLE, DEFAULT_TITLE_MAX_LENGTH } from './types.js';

/**
 * Split a message into Telegram-safe chunks, preferring to break on a
 * newline or whitespace boundary near the limit.
 */
export function splitMessage(text: string, maxLength: number = DEFAULT_CHUNK_LENGTH): string[] {
  if (maxLength <= 0 || text.length <= maxLength) return [text];

  const chunks: string[] = [];
  let remaining = text;

  while (remaining.length > maxLength) {
    const window = remaining.slice(0, maxLength);
    const lastNewline = window.lastIndexOf('\n');
    const lastSpace = window.lastIndexOf(' ');
    // Break on whitespace only when it's past the halfway point; else hard-split.
    let breakAt = maxLength;
    if (lastNewline >= Math.floor(maxLength * 0.5)) breakAt = lastNewline;
    else if (lastSpace >= Math.floor(maxLength * 0.5)) breakAt = lastSpace;

    chunks.push(remaining.slice(0, breakAt));
    remaining = remaining.slice(breakAt).replace(/^\s+/, '');
  }

  if (remaining.length > 0) chunks.push(remaining);
  return chunks.length > 0 ? chunks : [''];
}

/** Build a short, readable session title from the first user message. */
export function makeSessionTitle(content: string, maxLength: number = DEFAULT_TITLE_MAX_LENGTH): string {
  const normalized = content.replace(/\s+/g, ' ').trim();
  if (!normalized) return DEFAULT_SESSION_TITLE;
  if (maxLength <= 0 || normalized.length <= maxLength) return normalized;
  return `${normalized.slice(0, Math.max(0, maxLength - 1)).trimEnd()}…`;
}
