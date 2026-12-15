import type { MessageRecord, TelegramTransport } from './types.js';
import { DEFAULT_DELETE_WINDOW_MS, TELEGRAM_DELETE_BATCH_SIZE } from './types.js';

export interface DeleteResult {
  /** Telegram message ids eligible for deletion (inside the window, deduplicated). */
  eligible: number;
  /** Message ids Telegram confirmed as deleted. */
  deleted: number;
  /** Message ids that were part of a batch Telegram rejected. */
  failed: number;
  /** Number of successful deleteMessages calls. */
  batches: number;
}

export interface DeleteOptions {
  nowMs?: number;
  windowMs?: number;
  batchSize?: number;
  onError?: (error: unknown, batch: number[]) => void;
}

/**
 * Delete the tracked Telegram copies of these messages, but only those sent
 * within the deletion window (Telegram rejects messages older than 48h).
 */
export async function deleteRecentMessages(
  chatId: string,
  records: MessageRecord[],
  transport: TelegramTransport,
  options: DeleteOptions = {},
): Promise<DeleteResult> {
  const nowMs = options.nowMs ?? Date.now();
  const windowMs = options.windowMs ?? DEFAULT_DELETE_WINDOW_MS;
  const batchSize = clampBatchSize(options.batchSize ?? TELEGRAM_DELETE_BATCH_SIZE);

  const ids = new Set<number>();
  for (const record of records) {
    const sentAt = record.tgSentAt ?? record.sentAt;
    if (nowMs - sentAt >= windowMs) continue;
    for (const id of record.tgMessageIds) {
      if (Number.isInteger(id) && id > 0) ids.add(id);
    }
  }

  const all = [...ids];
  let deleted = 0;
  let failed = 0;
  let batches = 0;

  for (let i = 0; i < all.length; i += batchSize) {
    const batch = all.slice(i, i + batchSize);
    try {
      await transport.deleteMessages(chatId, batch);
      deleted += batch.length;
      batches += 1;
    } catch (error) {
      failed += batch.length;
      options.onError?.(error, batch);
    }
  }

  return { eligible: all.length, deleted, failed, batches };
}

function clampBatchSize(size: number): number {
  if (!Number.isFinite(size) || size < 1) return TELEGRAM_DELETE_BATCH_SIZE;
  return Math.min(Math.floor(size), TELEGRAM_DELETE_BATCH_SIZE);
}
