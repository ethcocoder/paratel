import type { MessageRecord, StorageAdapter, TelegramTransport } from './types.js';
import { DEFAULT_CHUNK_LENGTH, DEFAULT_RESTORE_INTERVAL_MS } from './types.js';
import { splitMessage } from './text.js';

/**
 * Telegram has no way for a bot to send as the user or inject user-authored
 * messages, so restored turns are re-sent by the bot. We mark who originally
 * spoke so the transcript reads like real talk.
 */
const ROLE_LABELS: Record<MessageRecord['role'], string> = {
  user: '👤 You',
  assistant: '🤖 Assistant',
  system: '📝 System',
};

export function renderRestoreContent(message: MessageRecord): string {
  const label = ROLE_LABELS[message.role] ?? message.role;
  return `${label}:\n\n${message.content}`;
}

export type RestoreMode = 'full' | 'recent_with_summary';

export interface RestoreOptions {
  /** Delay between individual Telegram sends (default 1000ms). */
  intervalMs?: number;
  /** Restore only the most recent N messages. */
  limit?: number;
  mode?: RestoreMode;
  /** How many recent messages to keep in `recent_with_summary` mode. */
  recentCount?: number;
  /** Maximum characters per Telegram message before chunking. */
  maxMessageLength?: number;
  sleep?: (ms: number) => Promise<void>;
  onMessageSent?: (message: MessageRecord, telegramIds: number[]) => void;
}

export interface RestoreResult {
  /** Logical messages successfully re-sent. */
  sent: number;
  /** Logical messages that failed to re-send. */
  failed: number;
  /** Total logical messages selected for the viewport. */
  messages: number;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Re-send a session's messages into the chat as a fresh viewport, recording
 * the new Telegram ids so the next switch can clean them up.
 */
export async function restoreSession(
  chatId: string,
  sessionId: string,
  storage: StorageAdapter,
  transport: TelegramTransport,
  options: RestoreOptions = {},
): Promise<RestoreResult> {
  const intervalMs = options.intervalMs ?? DEFAULT_RESTORE_INTERVAL_MS;
  const maxMessageLength = options.maxMessageLength ?? DEFAULT_CHUNK_LENGTH;
  const sleep = options.sleep ?? defaultSleep;
  const mode = options.mode ?? 'full';

  const session = await storage.getSession(sessionId);
  if (!session) throw new Error(`Session not found: ${sessionId}`);

  let messages = await storage.listSessionMessages(sessionId);

  if (mode === 'recent_with_summary') {
    const recentCount = Math.max(1, options.recentCount ?? 10);
    messages = messages.slice(-recentCount);
  }

  if (options.limit !== undefined && options.limit > 0) {
    messages = messages.slice(-options.limit);
  }

  const summary = mode === 'recent_with_summary' && session.summary
    ? summaryRecord(sessionId, session.summary)
    : null;

  let sent = 0;
  let failed = 0;
  let firstSend = true;

  const send = async (message: MessageRecord, persist: boolean): Promise<void> => {
    if (!firstSend) await sleep(intervalMs);
    firstSend = false;

    const chunks = splitMessage(renderRestoreContent(message), maxMessageLength).filter((chunk) => chunk.length > 0);
    if (chunks.length === 0) chunks.push(' ');

    const telegramIds: number[] = [];
    let lastSentAt = 0;

    try {
      for (const chunk of chunks) {
        if (telegramIds.length > 0) await sleep(intervalMs);
        const result = await sendWithRetry(chatId, chunk, transport);
        telegramIds.push(result.messageId);
        lastSentAt = result.sentAt;
      }
      if (persist) await storage.updateMessageTelegramIds(message.id, telegramIds, lastSentAt);
      sent += 1;
      options.onMessageSent?.(message, telegramIds);
    } catch {
      failed += 1;
    }
  };

  if (summary) await send(summary, false);
  for (const message of messages) await send(message, true);

  return { sent, failed, messages: messages.length + (summary ? 1 : 0) };
}

function summaryRecord(sessionId: string, summary: string): MessageRecord {
  return {
    id: `summary:${sessionId}`,
    sessionId,
    role: 'system',
    content: `Session summary:\n${summary}`,
    ordinal: -1,
    sentAt: 0,
    tgMessageIds: [],
    tgSentAt: null,
  };
}

async function sendWithRetry(chatId: string, text: string, transport: TelegramTransport) {
  try {
    return await transport.sendMessage(chatId, text);
  } catch (error) {
    const retryAfterMs = extractRetryAfterMs(error);
    if (retryAfterMs === null) throw error;
    await new Promise<void>((resolve) => setTimeout(resolve, retryAfterMs));
    return transport.sendMessage(chatId, text);
  }
}

function extractRetryAfterMs(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const parameters = (error as { parameters?: { retry_after?: number } }).parameters;
  const seconds = parameters?.retry_after;
  if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) return null;
  return seconds * 1000;
}
