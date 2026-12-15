import { describe, expect, it } from 'vitest';
import { deleteRecentMessages, DEFAULT_DELETE_WINDOW_MS, type MessageRecord } from '@paratel/core';
import { RecordingTransport } from './helpers.js';

function record(id: number, sentAt: number, extra: Partial<MessageRecord> = {}): MessageRecord {
  return {
    id: `m-${id}`,
    sessionId: 's',
    role: 'user',
    content: String(id),
    ordinal: id,
    sentAt,
    tgMessageIds: [id],
    tgSentAt: sentAt,
    ...extra,
  };
}

const NOW = 1_000_000_000;

describe('deleteRecentMessages', () => {
  it('keeps only messages inside the window and batches at 100', async () => {
    const transport = new RecordingTransport();
    const records = Array.from({ length: 205 }, (_, i) => record(i + 1, NOW - 1_000));
    // Exactly at the 48h boundary must be excluded.
    records.push(record(999, NOW - DEFAULT_DELETE_WINDOW_MS));

    const result = await deleteRecentMessages('chat', records, transport, { nowMs: NOW });

    expect(result).toEqual({ eligible: 205, deleted: 205, failed: 0, batches: 3 });
    expect(transport.deletes.map((batch) => batch.length)).toEqual([100, 100, 5]);
  });

  it('deduplicates ids across records', async () => {
    const transport = new RecordingTransport();
    const records = [record(7, NOW), record(7, NOW), record(8, NOW, { tgMessageIds: [8, 7] })];

    const result = await deleteRecentMessages('chat', records, transport, { nowMs: NOW });

    expect(result.eligible).toBe(2);
    expect(transport.deletes).toEqual([[7, 8]]);
  });

  it('ignores messages older than the window and empty id lists', async () => {
    const transport = new RecordingTransport();
    const old = record(1, NOW - DEFAULT_DELETE_WINDOW_MS - 1);
    const hidden = record(2, NOW, { tgMessageIds: [] });

    const result = await deleteRecentMessages('chat', [old, hidden], transport, { nowMs: NOW });

    expect(result).toEqual({ eligible: 0, deleted: 0, failed: 0, batches: 0 });
    expect(transport.deletes).toHaveLength(0);
  });

  it('counts failed batches without throwing', async () => {
    const transport = new RecordingTransport();
    transport.failDeletes = 1;
    const records = Array.from({ length: 150 }, (_, i) => record(i + 1, NOW));
    const failedBatches: number[][] = [];

    const result = await deleteRecentMessages('chat', records, transport, {
      nowMs: NOW,
      onError: (_error, batch) => failedBatches.push(batch),
    });

    expect(result.failed).toBe(100);
    expect(result.deleted).toBe(50);
    expect(result.batches).toBe(1);
    expect(failedBatches).toHaveLength(1);
  });
});
