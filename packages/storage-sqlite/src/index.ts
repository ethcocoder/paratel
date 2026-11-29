import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import type { AppendMessageInput, CreateSessionInput, MessageRecord, Session, StorageAdapter } from '@paratel/core';

export class SqliteStorage implements StorageAdapter {
  private readonly db: DatabaseSync;
  constructor(filename = ':memory:') {
    this.db = new DatabaseSync(filename);
    this.db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  }
  createSession(input: CreateSessionInput): Promise<Session> { const now = input.nowMs ?? Date.now(); const session: Session = { id: randomUUID(), chatId: input.chatId, title: input.title ?? 'New chat', summary: input.summary ?? null, status: 'active', createdAt: now, updatedAt: now }; this.db.prepare('UPDATE sessions SET status = \'archived\', updated_at = ? WHERE chat_id = ? AND status = \'active\'').run(now, input.chatId); this.db.prepare('INSERT INTO sessions VALUES (?, ?, ?, ?, ?, ?, ?)').run(session.id, session.chatId, session.title, session.summary, session.status, session.createdAt, session.updatedAt); return Promise.resolve(session); }
  getActiveSession(chatId: string): Promise<Session | null> { return Promise.resolve(this.one('SELECT * FROM sessions WHERE chat_id = ? AND status = \'active\' ORDER BY updated_at DESC LIMIT 1', chatId)); }
  archiveSession(sessionId: string, nowMs = Date.now()): Promise<void> { this.db.prepare('UPDATE sessions SET status = \'archived\', updated_at = ? WHERE id = ?').run(nowMs, sessionId); return Promise.resolve(); }
  activateSession(sessionId: string, nowMs = Date.now()): Promise<Session> { const session = this.must(this.getSessionSync(sessionId)); this.db.prepare('UPDATE sessions SET status = \'archived\' WHERE chat_id = ? AND status = \'active\' AND id != ?').run(session.chatId, sessionId); this.db.prepare('UPDATE sessions SET status = \'active\', updated_at = ? WHERE id = ?').run(nowMs, sessionId); return Promise.resolve({ ...session, status: 'active', updatedAt: nowMs }); }
  listSessions(chatId: string, options: { limit?: number; offset?: number } = {}): Promise<Session[]> { const limit = options.limit ?? 50; const offset = options.offset ?? 0; return Promise.resolve(this.rows('SELECT * FROM sessions WHERE chat_id = ? ORDER BY updated_at DESC LIMIT ? OFFSET ?', chatId, limit, offset)); }
  getSession(sessionId: string): Promise<Session | null> { return Promise.resolve(this.getSessionSync(sessionId)); }
  appendMessage(input: AppendMessageInput): Promise<MessageRecord> { const record: MessageRecord = { id: randomUUID(), sessionId: input.sessionId, role: input.role, content: input.content, tgMessageId: input.tgMessageId ?? null, sentAt: input.sentAt ?? Date.now() }; this.db.prepare('INSERT INTO session_messages VALUES (?, ?, ?, ?, ?, ?)').run(record.id, record.sessionId, record.role, record.content, record.tgMessageId, record.sentAt); this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(record.sentAt, record.sessionId); return Promise.resolve(record); }
  updateMessageTelegramId(messageId: string, tgMessageId: number, sentAt = Date.now()): Promise<void> { this.db.prepare('UPDATE session_messages SET tg_message_id = ?, sent_at = ? WHERE id = ?').run(tgMessageId, sentAt, messageId); return Promise.resolve(); }
  listSessionMessages(sessionId: string): Promise<MessageRecord[]> { return Promise.resolve(this.rows('SELECT id, session_id, role, content, tg_message_id, sent_at FROM session_messages WHERE session_id = ? ORDER BY sent_at ASC', sessionId)); }
  countSessionMessages(sessionId: string): Promise<number> { const row = this.db.prepare('SELECT COUNT(*) AS count FROM session_messages WHERE session_id = ?').get(sessionId) as { count: number }; return Promise.resolve(row.count); }
  private getSessionSync(id: string): Session | null { return this.one('SELECT * FROM sessions WHERE id = ? LIMIT 1', id); }
  private one(sql: string, ...params: any[]): Session | null { const row = this.db.prepare(sql).get(...params) as Record<string, unknown> | undefined; return row ? this.mapSession(row) : null; }
  private rows(sql: string, ...params: any[]): any[] { return (this.db.prepare(sql).all(...params) as Record<string, unknown>[]).map((row) => 'session_id' in row ? this.mapMessage(row) : this.mapSession(row)); }
  private mapSession(row: Record<string, unknown>): Session { return { id: row.id as string, chatId: row.chat_id as string, title: row.title as string, summary: row.summary as string | null, status: row.status as Session['status'], createdAt: row.created_at as number, updatedAt: row.updated_at as number }; }
  private mapMessage(row: Record<string, unknown>): MessageRecord { return { id: row.id as string, sessionId: row.session_id as string, role: row.role as MessageRecord['role'], content: row.content as string, tgMessageId: row.tg_message_id as number | null, sentAt: row.sent_at as number }; }
  private must<T>(value: T | null): T { if (!value) throw new Error('Session not found'); return value; }
}
export * from '@paratel/core';
