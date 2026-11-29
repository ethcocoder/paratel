import type { MessageRecord, TelegramTransport } from './types.js';

export const DEFAULT_DELETE_WINDOW_MS = 48 * 60 * 60 * 1000;
export const TELEGRAM_DELETE_BATCH_SIZE = 100;

export interface DeleteResult { eligible: number; deletedBatches: number; failures: number; }

export async function deleteRecentMessages(
  chatId: string,
  records: MessageRecord[],
  transport: TelegramTransport,
  nowMs = Date.now(),
  deleteWindowMs = DEFAULT_DELETE_WINDOW_MS,
  onError: (error: unknown, batch: number[]) => void = () => undefined,
): Promise<DeleteResult> {
  const ids = records
    .filter((record) => record.tgMessageId !== null && nowMs - record.sentAt < deleteWindowMs)
    .map((record) => record.tgMessageId as number);
  let deletedBatches = 0;
  let failures = 0;
  for (let i = 0; i < ids.length; i += TELEGRAM_DELETE_BATCH_SIZE) {
    const batch = ids.slice(i, i + TELEGRAM_DELETE_BATCH_SIZE);
    try { await transport.deleteMessages(chatId, batch); deletedBatches++; }
    catch (error) { failures++; onError(error, batch); }
  }
  return { eligible: ids.length, deletedBatches, failures };
}
