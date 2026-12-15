import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DELETE_WINDOW_MS,
  SessionManager,
  type Session,
} from '@paratel/core';
import { SqliteStorage } from '@paratel/storage-sqlite';
import { RecordingTransport } from './helpers.js';

function setup(options: ConstructorParameters<typeof SessionManager>[2] = {}) {
  const storage = new SqliteStorage(':memory:');
  const transport = new RecordingTransport();
  const manager = new SessionManager(storage, transport, { restoreIntervalMs: 0, ...options });
  return { storage, transport, manager };
}

async function seed(manager: SessionManager, chatId: string, count: number): Promise<Session> {
  const session = await manager.ensureActiveSession(chatId);
  for (let i = 0; i < count; i += 1) {
    await manager.recordMessage({
      sessionId: session.id,
      role: 'user',
      content: `msg-${i}`,
      sentAt: Date.now(),
      tgMessageIds: [1000 + i],
      tgSentAt: Date.now(),
    });
  }
  return session;
}

describe('SessionManager.startNewSession', () => {
  it('archives the active session, deletes its viewport, and creates exactly one new session', async () => {
    const { storage, transport, manager } = setup();
    const first = await seed(manager, 'chat', 3);

    const { session: second, deleted } = await manager.startNewSession('chat');

    expect(second.id).not.toBe(first.id);
    expect(deleted.deleted).toBe(3);
    expect(transport.deletes.flat().sort((a, b) => a - b)).toEqual([1000, 1001, 1002]);

    const sessions = await storage.listSessions('chat');
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((session) => session.status === 'active')).toHaveLength(1);
    expect((await storage.getActiveSession('chat'))?.id).toBe(second.id);
  });

  it('removes transient + session ids within 48h; leaves ids older than 48h untouched', async () => {
    const { manager, transport } = setup();
    const session = await manager.ensureActiveSession('chat');
    await manager.recordMessage({
      sessionId: session.id,
      role: 'user',
      content: 'hi',
      tgMessageIds: [1000],
      tgSentAt: Date.now(),
    });
    const recent = Date.now();
    manager.trackChatMessage('chat', 501, recent);
    manager.trackChatMessage('chat', 502, recent - DEFAULT_DELETE_WINDOW_MS - 1);

    await manager.startNewSession('chat');

    const removed = transport.deletes.flat();
    expect(removed).toContain(1000);
    expect(removed).toContain(501);
    expect(removed).not.toContain(502);
    // Registry cleared after a clean sweep.
    expect(manager.listChatMessages('chat').map((m) => m.id)).not.toContain(501);
  });

  it('forgets chat messages when they are removed', async () => {
    const { manager } = setup();
    manager.trackChatMessage('chat', 77, Date.now());
    expect(manager.listChatMessages('chat').map((m) => m.id)).toContain(77);
    manager.forgetChatMessages('chat', [77]);
    expect(manager.listChatMessages('chat').map((m) => m.id)).not.toContain(77);
  });

  it('does not delete messages older than 48 hours', async () => {
    const { manager } = setup();
    const session = await manager.ensureActiveSession('chat');
    await manager.recordMessage({
      sessionId: session.id,
      role: 'user',
      content: 'old',
      sentAt: Date.now() - DEFAULT_DELETE_WINDOW_MS - 1000,
      tgMessageIds: [42],
      tgSentAt: Date.now() - DEFAULT_DELETE_WINDOW_MS - 1000,
    });

    const { deleted } = await manager.startNewSession('chat');

    expect(deleted.eligible).toBe(0);
  });
});

describe('SessionManager.restore', () => {
  it('restores an archived session without leaving an empty orphan session', async () => {
    const { storage, transport, manager } = setup();
    const first = await seed(manager, 'chat', 3);
    const { session: second } = await manager.startNewSession('chat');
    await manager.recordMessage({
      sessionId: second.id,
      role: 'user',
      content: 'second chat',
      tgMessageIds: [5000],
      tgSentAt: Date.now(),
    });

    const result = await manager.restore('chat', first.id);

    expect(result.sent).toBe(3);
    const sessions = await storage.listSessions('chat');
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((session) => session.status === 'archived')).toHaveLength(1);
    expect((await storage.getActiveSession('chat'))?.id).toBe(first.id);
    // The previous viewport was cleared.
    expect(transport.deletes.flat()).toContain(5000);
  });

  it('refreshing the active session clears the old copy instead of duplicating it', async () => {
    const { storage, transport, manager } = setup();
    const session = await seed(manager, 'chat', 2);

    await manager.restore('chat', session.id);
    const deletedAfterFirst = transport.deletes.flat().length;
    const sendsAfterFirst = transport.sends.length;

    const second = await manager.restore('chat', session.id);

    expect(second.sent).toBe(2);
    // First restore cleared the original viewport; refresh cleared the restored copy.
    expect(transport.deletes.flat().length).toBeGreaterThan(deletedAfterFirst);
    expect(transport.sends.length).toBe(sendsAfterFirst + 2);

    const sessions = await storage.listSessions('chat');
    expect(sessions).toHaveLength(1);
    expect(await storage.countSessionMessages(session.id)).toBe(2);
  });

  it('rejects restoring a session that belongs to another chat', async () => {
    const { manager } = setup();
    const session = await seed(manager, 'chat', 1);

    await expect(manager.restore('other-chat', session.id)).rejects.toThrow(/different chat/);
  });

  it('restores only the most recent messages when a limit is provided', async () => {
    const { manager, transport } = setup({ restoreLimit: 0 });
    const session = await seed(manager, 'chat', 10);

    await manager.restore('chat', session.id, { limit: 3 });

    const bodies = transport.sends.map((sent) => sent.replace(/^[^\n]*\n+/, ''));
    expect(bodies).toEqual(['msg-7', 'msg-8', 'msg-9']);
  });
});

describe('SessionManager.recordMessage', () => {
  it('derives a title from the first user message', async () => {
    const { manager } = setup();
    const session = await manager.ensureActiveSession('chat');

    await manager.recordMessage({ sessionId: session.id, role: 'user', content: 'Plan a train trip through Japan' });

    expect((await manager.getSession(session.id))?.title).toBe('Plan a train trip through Japan');
  });

  it('keeps the title once it has been set', async () => {
    const { manager } = setup();
    const session = await manager.ensureActiveSession('chat');

    await manager.recordMessage({ sessionId: session.id, role: 'user', content: 'First message' });
    await manager.recordMessage({ sessionId: session.id, role: 'user', content: 'Second message' });

    expect((await manager.getSession(session.id))?.title).toBe('First message');
  });

  it('can be renamed', async () => {
    const { manager } = setup();
    const session = await manager.ensureActiveSession('chat');

    const renamed = await manager.rename(session.id, '  Trip   planning  ');

    expect(renamed.title).toBe('Trip planning');
  });
});
