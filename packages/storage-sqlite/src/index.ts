import { mkdirSync, readFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import type { DatabaseSync } from 'node:sqlite';
import {
  DEFAULT_SESSION_TITLE,
  type AppendMessageInput,
  type CreateSessionInput,
  type ListMessagesOptions,
  type ListSessionsOptions,
  type MessageRecord,
  type Session,
  type StorageAdapter,
  type UpdateSessionPatch,
} from '@paratel/core';

// `node:sqlite` is loaded through createRequire so bundlers/test runners that
// predate the module do not try to resolve it at build time.
const require = createRequire(import.meta.url);

type DatabaseSyncCtor = typeof import('node:sqlite').DatabaseSync;
let databaseSyncCtor: DatabaseSyncCtor | null = null;

function loadDatabaseSync(): DatabaseSyncCtor {
  if (databaseSyncCtor) return databaseSyncCtor;
  try {
    const sqlite = require('node:sqlite') as typeof import('node:sqlite');
    databaseSyncCtor = sqlite.DatabaseSync;
    return databaseSyncCtor;
  } catch {
    throw new Error(
      'paratel requires Node.js 22.5+ with the built-in node:sqlite module. On Node 22 start with --experimental-sqlite, or use Node 24+.',
    );
  }
}

type Row = Record<string, unknown>;

/**
 * SQLite persistence built on the Node built-in `node:sqlite` driver.
 * No native dependencies are required.
 */
export class SqliteStorage implements StorageAdapter {
  private readonly db: DatabaseSync;

  constructor(filename = ':memory:') {
    if (filename !== ':memory:') mkdirSync(dirname(filename), { recursive: true });
    this.db = new (loadDatabaseSync())(filename);
    this.db.exec('PRAGMA foreign_keys = ON;');
    if (filename !== ':memory:') this.db.exec('PRAGMA journal_mode = WAL;');
    this.upgradeLegacyTable();
    this.db.exec(readFileSync(new URL('./schema.sql', import.meta.url), 'utf8'));
  }

  createSession(input: CreateSessionInput): Promise<Session> {
    const now = input.nowMs ?? Date.now();
    const session: Session = {
      id: randomUUID(),
      chatId: input.chatId,
      title: input.title ?? DEFAULT_SESSION_TITLE,
      summary: input.summary ?? null,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };

    this.tx(() => {
      this.db
        .prepare("UPDATE sessions SET status = 'archived', updated_at = ? WHERE chat_id = ? AND status = 'active'")
        .run(now, input.chatId);
      this.db
        .prepare('INSERT INTO sessions (id, chat_id, title, summary, status, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(session.id, session.chatId, session.title, session.summary, session.status, session.createdAt, session.updatedAt);
    });

    return Promise.resolve(session);
  }

  getSession(sessionId: string): Promise<Session | null> {
    return Promise.resolve(this.getSessionSync(sessionId));
  }

  getActiveSession(chatId: string): Promise<Session | null> {
    const row = this.db
      .prepare("SELECT * FROM sessions WHERE chat_id = ? AND status = 'active' ORDER BY updated_at DESC LIMIT 1")
      .get(chatId) as Row | undefined;
    return Promise.resolve(row ? this.mapSession(row) : null);
  }

  archiveSession(sessionId: string, nowMs = Date.now()): Promise<void> {
    this.db.prepare("UPDATE sessions SET status = 'archived', updated_at = ? WHERE id = ?").run(nowMs, sessionId);
    return Promise.resolve();
  }

  activateSession(sessionId: string, nowMs = Date.now()): Promise<Session> {
    const existing = this.must(this.getSessionSync(sessionId));
    this.tx(() => {
      this.db
        .prepare("UPDATE sessions SET status = 'archived' WHERE chat_id = ? AND status = 'active' AND id != ?")
        .run(existing.chatId, sessionId);
      this.db.prepare("UPDATE sessions SET status = 'active', updated_at = ? WHERE id = ?").run(nowMs, sessionId);
    });
    return Promise.resolve({ ...existing, status: 'active', updatedAt: nowMs });
  }

  updateSession(sessionId: string, patch: UpdateSessionPatch, nowMs = Date.now()): Promise<Session> {
    const existing = this.must(this.getSessionSync(sessionId));
    const next: Session = { ...existing, updatedAt: nowMs };
    if (patch.title !== undefined) next.title = patch.title;
    if (patch.summary !== undefined) next.summary = patch.summary;

    this.db
      .prepare('UPDATE sessions SET title = ?, summary = ?, updated_at = ? WHERE id = ?')
      .run(next.title, next.summary, nowMs, sessionId);

    return Promise.resolve(next);
  }

  listSessions(chatId: string, options: ListSessionsOptions = {}): Promise<Session[]> {
    const limit = Math.max(1, options.limit ?? 50);
    const offset = Math.max(0, options.offset ?? 0);
    const clauses = ['chat_id = ?'];
    const params: Array<string | number> = [chatId];

    if (options.status) {
      clauses.push('status = ?');
      params.push(options.status);
    }
    params.push(limit, offset);

    const rows = this.db
      .prepare(`SELECT * FROM sessions WHERE ${clauses.join(' AND ')} ORDER BY updated_at DESC, created_at DESC LIMIT ? OFFSET ?`)
      .all(...params) as Row[];

    return Promise.resolve(rows.map((row) => this.mapSession(row)));
  }

  appendMessage(input: AppendMessageInput): Promise<MessageRecord> {
    const sentAt = input.sentAt ?? Date.now();
    const tgMessageIds = normalizeIds(input.tgMessageIds);
    const record: MessageRecord = {
      id: randomUUID(),
      sessionId: input.sessionId,
      role: input.role,
      content: input.content,
      ordinal: 0,
      sentAt,
      tgMessageIds,
      tgSentAt: input.tgSentAt !== undefined ? input.tgSentAt : tgMessageIds.length > 0 ? sentAt : null,
    };

    this.tx(() => {
      const row = this.db
        .prepare('SELECT COALESCE(MAX(ordinal), 0) AS maxOrdinal FROM session_messages WHERE session_id = ?')
        .get(input.sessionId) as { maxOrdinal: number };
      record.ordinal = Number(row.maxOrdinal) + 1;

      this.db
        .prepare('INSERT INTO session_messages (id, session_id, role, content, ordinal, sent_at, tg_message_ids, tg_sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
        .run(
          record.id,
          record.sessionId,
          record.role,
          record.content,
          record.ordinal,
          record.sentAt,
          JSON.stringify(record.tgMessageIds),
          record.tgSentAt,
        );

      this.db.prepare('UPDATE sessions SET updated_at = ? WHERE id = ?').run(sentAt, input.sessionId);
    });

    return Promise.resolve(record);
  }

  updateMessageTelegramIds(messageId: string, tgMessageIds: number[], tgSentAt: number): Promise<void> {
    this.db
      .prepare('UPDATE session_messages SET tg_message_ids = ?, tg_sent_at = ? WHERE id = ?')
      .run(JSON.stringify(normalizeIds(tgMessageIds)), tgSentAt, messageId);
    return Promise.resolve();
  }

  listSessionMessages(sessionId: string, options: ListMessagesOptions = {}): Promise<MessageRecord[]> {
    const limit = options.limit;
    if (limit !== undefined && limit > 0) {
      const rows = this.db
        .prepare('SELECT * FROM session_messages WHERE session_id = ? ORDER BY ordinal DESC LIMIT ?')
        .all(sessionId, Math.floor(limit)) as Row[];
      return Promise.resolve(rows.reverse().map((row) => this.mapMessage(row)));
    }

    const rows = this.db
      .prepare('SELECT * FROM session_messages WHERE session_id = ? ORDER BY ordinal ASC')
      .all(sessionId) as Row[];
    return Promise.resolve(rows.map((row) => this.mapMessage(row)));
  }

  countSessionMessages(sessionId: string): Promise<number> {
    const row = this.db
      .prepare('SELECT COUNT(*) AS count FROM session_messages WHERE session_id = ?')
      .get(sessionId) as { count: number };
    return Promise.resolve(Number(row.count));
  }

  resetTelegramIds(sessionId: string): Promise<void> {
    this.db
      .prepare("UPDATE session_messages SET tg_message_ids = '[]', tg_sent_at = NULL WHERE session_id = ?")
      .run(sessionId);
    return Promise.resolve();
  }

  /** Close the underlying database handle (useful for tests and shutdown). */
  close(): void {
    this.db.close();
  }

  private getSessionSync(sessionId: string): Session | null {
    const row = this.db.prepare('SELECT * FROM sessions WHERE id = ? LIMIT 1').get(sessionId) as Row | undefined;
    return row ? this.mapSession(row) : null;
  }

  private mapSession(row: Row): Session {
    return {
      id: String(row.id),
      chatId: String(row.chat_id),
      title: String(row.title),
      summary: row.summary === null || row.summary === undefined ? null : String(row.summary),
      status: row.status === 'archived' ? 'archived' : 'active',
      createdAt: Number(row.created_at),
      updatedAt: Number(row.updated_at),
    };
  }

  private mapMessage(row: Row): MessageRecord {
    return {
      id: String(row.id),
      sessionId: String(row.session_id),
      role: row.role === 'assistant' || row.role === 'system' ? row.role : 'user',
      content: String(row.content),
      ordinal: Number(row.ordinal),
      sentAt: Number(row.sent_at),
      tgMessageIds: parseIds(row.tg_message_ids),
      tgSentAt: row.tg_sent_at === null || row.tg_sent_at === undefined ? null : Number(row.tg_sent_at),
    };
  }

  private must<T>(value: T | null): T {
    if (value === null) throw new Error('Session not found');
    return value;
  }

  private tx<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  /** Additive upgrade path from the pre-0.2 schema (single tg_message_id). */
  private upgradeLegacyTable(): void {
    const exists = this.db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'session_messages'")
      .get();
    if (!exists) return;

    const columns = new Set(
      (this.db.prepare("PRAGMA table_info('session_messages')").all() as Row[]).map((row) => String(row.name)),
    );
    if (columns.has('ordinal') && columns.has('tg_message_ids') && columns.has('tg_sent_at')) return;

    this.tx(() => {
      if (!columns.has('ordinal')) {
        this.db.exec('ALTER TABLE session_messages ADD COLUMN ordinal INTEGER NOT NULL DEFAULT 0');
      }
      if (!columns.has('tg_message_ids')) {
        this.db.exec("ALTER TABLE session_messages ADD COLUMN tg_message_ids TEXT NOT NULL DEFAULT '[]'");
      }
      if (!columns.has('tg_sent_at')) {
        this.db.exec('ALTER TABLE session_messages ADD COLUMN tg_sent_at INTEGER');
      }
      if (columns.has('tg_message_id')) {
        this.db.exec(
          "UPDATE session_messages SET tg_message_ids = json_array(tg_message_id) WHERE tg_message_id IS NOT NULL AND tg_message_ids = '[]'",
        );
        this.db.exec('UPDATE session_messages SET tg_sent_at = sent_at WHERE tg_message_id IS NOT NULL AND tg_sent_at IS NULL');
      }
      this.db.exec(
        'UPDATE session_messages SET ordinal = (SELECT COUNT(*) FROM session_messages AS m2 WHERE m2.session_id = session_messages.session_id AND m2.rowid <= session_messages.rowid) WHERE ordinal = 0',
      );
    });
  }
}

function normalizeIds(ids: number[] | undefined): number[] {
  if (!ids) return [];
  return ids.filter((id) => Number.isInteger(id) && id > 0);
}

function parseIds(value: unknown): number[] {
  if (typeof value !== 'string' || value.length === 0) return [];
  try {
    const parsed: unknown = JSON.parse(value);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((id): id is number => typeof id === 'number' && Number.isInteger(id) && id > 0);
  } catch {
    return [];
  }
}

export * from '@paratel/core';
