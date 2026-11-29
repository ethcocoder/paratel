import type { MessageRecord, StorageAdapter, TelegramTransport } from './types.js';

export interface RestoreOptions { intervalMs?: number; limit?: number; mode?: 'full' | 'recent_with_summary'; recentCount?: number; sleep?: (ms: number) => Promise<void>; }
export interface RestoreResult { sent: number; failed: number; }

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function restoreSession(
  chatId: string,
  sessionId: string,
  storage: StorageAdapter,
  transport: TelegramTransport,
  options: RestoreOptions = {},
): Promise<RestoreResult> {
  const intervalMs = options.intervalMs ?? 1000;
  const sleep = options.sleep ?? defaultSleep;
  const session = await storage.getSession(sessionId);
  if (!session) throw new Error(`Session not found: ${sessionId}`);
  let messages = await storage.listSessionMessages(sessionId);
  if ((options.mode ?? 'full') === 'recent_with_summary') {
    const recentCount = options.recentCount ?? 10;
    messages = messages.slice(-recentCount);
    if (session.summary) messages = [{ id: `summary:${session.id}`, sessionId, role: 'system', content: `Session summary: ${session.summary}`, tgMessageId: null, sentAt: Date.now() }, ...messages];
  }
  if (options.limit && options.limit > 0) messages = messages.slice(0, options.limit);
  let sent = 0;
  let failed = 0;
  for (const [index, message] of messages.entries()) {
    if (index > 0) await sleep(intervalMs);
    try {
      const result = await sendWithRetry(chatId, message.content, transport);
      if (!message.id.startsWith('summary:')) await storage.updateMessageTelegramId(message.id, result.messageId, result.sentAt);
      sent++;
    } catch { failed++; }
  }
  return { sent, failed };
}

async function sendWithRetry(chatId: string, text: string, transport: TelegramTransport) {
  try { return await transport.sendMessage(chatId, text); }
  catch (error) {
    const retryAfter = extractRetryAfterMs(error);
    if (retryAfter === null) throw error;
    await new Promise<void>((resolve) => setTimeout(resolve, retryAfter));
    return transport.sendMessage(chatId, text);
  }
}

function extractRetryAfterMs(error: unknown): number | null {
  if (!error || typeof error !== 'object') return null;
  const parameters = (error as { parameters?: { retry_after?: number } }).parameters;
  return parameters?.retry_after ? parameters.retry_after * 1000 : null;
}
