import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SqliteStorage } from '@paratel/storage-sqlite';

const dirs: string[] = [];

function tempFile(): string {
  const dir = mkdtempSync(join(tmpdir(), 'paratel-test-'));
  dirs.push(dir);
  return join(dir, 'test.sqlite');
}

afterEach(() => {
  for (const dir of dirs.splice(0)) {
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
});

describe('SqliteStorage', () => {
  it('creating a session archives the previous active one', async () => {
    const storage = new SqliteStorage(':memory:');
    const first = await storage.createSession({ chatId: 'c' });
    const second = await storage.createSession({ chatId: 'c' });

    expect((await storage.getActiveSession('c'))?.id).toBe(second.id);
    expect((await storage.getSession(first.id))?.status).toBe('archived');
  });

  it('activates a session and archives the rest of the chat', async () => {
    const storage = new SqliteStorage(':memory:');
    const first = await storage.createSession({ chatId: 'c' });
    const second = await storage.createSession({ chatId: 'c' });

    const active = await storage.activateSession(first.id);

    expect(active.status).toBe('active');
    expect((await storage.getActiveSession('c'))?.id).toBe(first.id);
    expect((await storage.getSession(second.id))?.status).toBe('archived');
  });

  it('orders messages by insertion ordinal, not by logical timestamp', async () => {
    const storage = new SqliteStorage(':memory:');
    const session = await storage.createSession({ chatId: 'c' });

    await storage.appendMessage({ sessionId: session.id, role: 'user', content: 'first', sentAt: 500 });
    await storage.appendMessage({ sessionId: session.id, role: 'assistant', content: 'second', sentAt: 100 });
    await storage.appendMessage({ sessionId: session.id, role: 'user', content: 'third', sentAt: 300 });

    const messages = await storage.listSessionMessages(session.id);

    expect(messages.map((message) => message.content)).toEqual(['first', 'second', 'third']);
    expect(messages.map((message) => message.ordinal)).toEqual([1, 2, 3]);
  });

  it('returns the most recent messages in ascending order when limited', async () => {
    const storage = new SqliteStorage(':memory:');
    const session = await storage.createSession({ chatId: 'c' });
    for (let i = 0; i < 5; i += 1) {
      await storage.appendMessage({ sessionId: session.id, role: 'user', content: `m${i}` });
    }

    const messages = await storage.listSessionMessages(session.id, { limit: 2 });

    expect(messages.map((message) => message.content)).toEqual(['m3', 'm4']);
  });

  it('tracks and resets Telegram ids', async () => {
    const storage = new SqliteStorage(':memory:');
    const session = await storage.createSession({ chatId: 'c' });
    const message = await storage.appendMessage({ sessionId: session.id, role: 'user', content: 'hi' });

    await storage.updateMessageTelegramIds(message.id, [11, 12], 999);
    let [stored] = await storage.listSessionMessages(session.id);
    expect(stored?.tgMessageIds).toEqual([11, 12]);
    expect(stored?.tgSentAt).toBe(999);

    await storage.resetTelegramIds(session.id);
    [stored] = await storage.listSessionMessages(session.id);
    expect(stored?.tgMessageIds).toEqual([]);
    expect(stored?.tgSentAt).toBeNull();
  });

  it('filters sessions by status and updates metadata', async () => {
    const storage = new SqliteStorage(':memory:');
    const first = await storage.createSession({ chatId: 'c', title: 'First' });
    await storage.createSession({ chatId: 'c', title: 'Second' });

    const archived = await storage.listSessions('c', { status: 'archived' });
    expect(archived.map((session) => session.id)).toEqual([first.id]);

    const updated = await storage.updateSession(first.id, { title: 'Renamed', summary: 'sum' });
    expect(updated.title).toBe('Renamed');
    expect(updated.summary).toBe('sum');
  });

  it('persists data across connections', async () => {
    const file = tempFile();
    const first = new SqliteStorage(file);
    const session = await first.createSession({ chatId: 'c', title: 'Persisted' });
    await first.appendMessage({ sessionId: session.id, role: 'user', content: 'hello' });

    const second = new SqliteStorage(file);
    expect((await second.getSession(session.id))?.title).toBe('Persisted');
    expect((await second.listSessionMessages(session.id)).map((message) => message.content)).toEqual(['hello']);

    first.close();
    second.close();
  });
});
