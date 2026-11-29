import { describe, expect, it, vi } from 'vitest';
import { deleteRecentMessages } from '@paratel/core';
import { restoreSession } from '@paratel/core';
import type { MessageRecord, Session, StorageAdapter } from '@paratel/core';

const record = (id: number, sentAt: number): MessageRecord => ({ id: String(id), sessionId: 's', role: 'user', content: String(id), tgMessageId: id, sentAt });

describe('deleteRecentMessages', () => {
  it('filters the 48-hour cutoff and chunks at 100', async () => {
    const transport = { deleteMessages: vi.fn().mockResolvedValue(undefined), sendMessage: vi.fn() };
    const now = 200_000_000;
    const records = Array.from({ length: 205 }, (_, i) => record(i + 1, now - 1_000));
    records.push(record(999, now - 48 * 60 * 60 * 1000));
    const result = await deleteRecentMessages('chat', records, transport, now);
    expect(result).toEqual({ eligible: 205, deletedBatches: 3, failures: 0 });
    expect(transport.deleteMessages).toHaveBeenCalledTimes(3);
    expect(transport.deleteMessages.mock.calls.map((call) => call[1].length)).toEqual([100, 100, 5]);
  });
});

describe('restoreSession', () => {
  it('stores fresh Telegram IDs for restored messages', async () => {
    const message = record(1, 1);
    const session: Session = { id: 's', chatId: 'chat', title: 'Saved', summary: null, status: 'archived', createdAt: 1, updatedAt: 1 };
    const storage = { getSession: vi.fn().mockResolvedValue(session), listSessionMessages: vi.fn().mockResolvedValue([message]), updateMessageTelegramId: vi.fn().mockResolvedValue(undefined) } as unknown as StorageAdapter;
    const transport = { sendMessage: vi.fn().mockResolvedValue({ messageId: 42, sentAt: 99 }), deleteMessages: vi.fn() };
    const result = await restoreSession('chat', 's', storage, transport, { intervalMs: 0, sleep: async () => undefined });
    expect(result).toEqual({ sent: 1, failed: 0 });
    expect(storage.updateMessageTelegramId).toHaveBeenCalledWith('1', 42, 99);
  });
});
