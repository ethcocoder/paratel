import { deleteRecentMessages, DEFAULT_DELETE_WINDOW_MS, type DeleteResult } from './deleter.js';
import { restoreSession, type RestoreOptions, type RestoreResult } from './restorer.js';
import type { AppendMessageInput, MessageRecord, Session, StorageAdapter, TelegramTransport } from './types.js';

export interface SessionManagerOptions { deleteWindowMs?: number; requireConfirmOnNew?: boolean; restoreIntervalMs?: number; restoreLimit?: number; }

export class SessionManager {
  readonly options: Required<SessionManagerOptions>;
  constructor(private readonly storage: StorageAdapter, private readonly transport: TelegramTransport, options: SessionManagerOptions = {}) {
    this.options = { deleteWindowMs: options.deleteWindowMs ?? DEFAULT_DELETE_WINDOW_MS, requireConfirmOnNew: options.requireConfirmOnNew ?? true, restoreIntervalMs: options.restoreIntervalMs ?? 1000, restoreLimit: options.restoreLimit ?? 20 };
  }
  ensureActiveSession(chatId: string): Promise<Session> { return this.storage.getActiveSession(chatId).then((existing) => existing ?? this.storage.createSession({ chatId })); }
  recordMessage(input: AppendMessageInput): Promise<MessageRecord> { return this.storage.appendMessage(input); }
  getContextMessages(sessionId: string): Promise<MessageRecord[]> { return this.storage.listSessionMessages(sessionId); }
  async archiveAndClear(chatId: string, sessionId: string, nowMs = Date.now()): Promise<DeleteResult> {
    const messages = await this.storage.listSessionMessages(sessionId);
    const result = await deleteRecentMessages(chatId, messages, this.transport, nowMs, this.options.deleteWindowMs);
    await this.storage.archiveSession(sessionId, nowMs);
    await this.storage.createSession({ chatId, nowMs });
    return result;
  }
  async restore(chatId: string, sessionId: string, options: RestoreOptions = {}): Promise<RestoreResult> {
    const active = await this.storage.getActiveSession(chatId);
    if (active && active.id !== sessionId) await this.archiveAndClear(chatId, active.id);
    await this.storage.activateSession(sessionId);
    const defaults: RestoreOptions = { intervalMs: this.options.restoreIntervalMs };
    if (this.options.restoreLimit > 0) defaults.limit = this.options.restoreLimit;
    return restoreSession(chatId, sessionId, this.storage, this.transport, { ...defaults, ...options });
  }
}
