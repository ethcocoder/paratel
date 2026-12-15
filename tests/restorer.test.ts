import { describe, expect, it } from 'vitest';
import {
  restoreSession,
  type MessageRecord,
  type Session,
  type StorageAdapter,
} from '@paratel/core';
import { RecordingTransport } from './helpers.js';

function message(ordinal: number, content = `msg-${ordinal}`): MessageRecord {
  return {
    id: `m${ordinal}`,
    sessionId: 's',
    role: ordinal % 2 === 0 ? 'assistant' : 'user',
    content,
    ordinal,
    sentAt: ordinal,
    tgMessageIds: [],
    tgSentAt: null,
  };
}

function fakeStorage(session: Session, messages: MessageRecord[]) {
  const updates: Array<{ id: string; ids: number[]; sentAt: number }> = [];
  const storage = {
    getSession: async () => session,
    listSessionMessages: async () => messages,
    updateMessageTelegramIds: async (id: string, ids: number[], sentAt: number) => {
      updates.push({ id, ids, sentAt });
    },
  } as unknown as StorageAdapter;
  return { storage, updates };
}

const session: Session = {
  id: 's',
  chatId: 'chat',
  title: 'Saved',
  summary: null,
  status: 'archived',
  createdAt: 1,
  updatedAt: 1,
};

const noSleep = async () => undefined;

/** Strip the rendered role label ("👤 You:\n\n") from a restored message. */
function body(sent: string): string {
  return sent.replace(/^[^\n]*\n+/, '');
}

describe('restoreSession', () => {
  it('stores fresh Telegram ids for restored messages', async () => {
    const { storage, updates } = fakeStorage(session, [message(1)]);
    const transport = new RecordingTransport();

    const result = await restoreSession('chat', 's', storage, transport, { intervalMs: 0, sleep: noSleep });

    expect(result).toEqual({ sent: 1, failed: 0, messages: 1 });
    expect(updates).toHaveLength(1);
    expect(updates[0]?.id).toBe('m1');
    expect(updates[0]?.ids).toHaveLength(1);
  });

  it('restores the most recent N messages, not the oldest', async () => {
    const messages = Array.from({ length: 30 }, (_, i) => message(i + 1));
    const { storage } = fakeStorage(session, messages);
    const transport = new RecordingTransport();

    await restoreSession('chat', 's', storage, transport, { intervalMs: 0, limit: 5, sleep: noSleep });

    expect(transport.sends.map(body)).toEqual(['msg-26', 'msg-27', 'msg-28', 'msg-29', 'msg-30']);
  });

  it('prepends the summary in recent_with_summary mode', async () => {
    const messages = Array.from({ length: 5 }, (_, i) => message(i + 1));
    const withSummary: Session = { ...session, summary: 'we talked about trains' };
    const { storage } = fakeStorage(withSummary, messages);
    const transport = new RecordingTransport();

    await restoreSession('chat', 's', storage, transport, {
      intervalMs: 0,
      mode: 'recent_with_summary',
      recentCount: 2,
      sleep: noSleep,
    });

    expect(transport.sends[0]).toContain('we talked about trains');
    expect(transport.sends.slice(1).map(body)).toEqual(['msg-4', 'msg-5']);
  });

  it('chunks long messages and records every chunk id', async () => {
    const long = 'a'.repeat(9000);
    const { storage, updates } = fakeStorage(session, [message(1, long)]);
    const transport = new RecordingTransport();

    const result = await restoreSession('chat', 's', storage, transport, {
      intervalMs: 0,
      maxMessageLength: 4000,
      sleep: noSleep,
    });

    expect(result.sent).toBe(1);
    expect(transport.sends.length).toBeGreaterThan(1);
    expect(transport.sends.every((chunk) => chunk.length <= 4000)).toBe(true);
    expect(updates[0]?.ids).toHaveLength(transport.sends.length);
    // Content is preserved across chunks.
    expect(transport.sends.join('')).toBe(`👤 You:\n\n${'a'.repeat(9000)}`);
  });

  it('counts a failed message and continues', async () => {
    const { storage } = fakeStorage(session, [message(1), message(2)]);
    const transport = new RecordingTransport();
    transport.failSends = 1;

    const result = await restoreSession('chat', 's', storage, transport, { intervalMs: 0, sleep: noSleep });

    expect(result).toEqual({ sent: 1, failed: 1, messages: 2 });
  });

  it('retries once after a retry_after error', async () => {
    const { storage } = fakeStorage(session, [message(1)]);
    const transport = new RecordingTransport();
    transport.sendErrors.push({ parameters: { retry_after: 0 } });

    const result = await restoreSession('chat', 's', storage, transport, { intervalMs: 0, sleep: noSleep });

    expect(result.sent).toBe(1);
    expect(transport.sends.map(body)).toEqual(['msg-1']);
  });
});
