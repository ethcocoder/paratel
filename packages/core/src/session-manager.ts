import { deleteRecentMessages, type DeleteResult } from './deleter.js';
import { KeyedLock } from './lock.js';
import { restoreSession, type RestoreMode, type RestoreOptions, type RestoreResult } from './restorer.js';
import { makeSessionTitle } from './text.js';
import {
  DEFAULT_CHUNK_LENGTH,
  DEFAULT_DELETE_WINDOW_MS,
  DEFAULT_RESTORE_INTERVAL_MS,
  DEFAULT_RESTORE_LIMIT,
  DEFAULT_SESSION_TITLE,
  DEFAULT_TITLE_MAX_LENGTH,
} from './types.js';
import type {
  AppendMessageInput,
  ListMessagesOptions,
  ListSessionsOptions,
  MessageRecord,
  Session,
  StorageAdapter,
  TelegramTransport,
} from './types.js';

export interface SessionManagerOptions {
  /** Telegram deletion window. Defaults to 48 hours. */
  deleteWindowMs?: number;
  /** Delay between restored messages. Defaults to 1000ms. */
  restoreIntervalMs?: number;
  /** Restore only the most recent N messages. 0 disables the limit. Defaults to 20. */
  restoreLimit?: number;
  restoreMode?: RestoreMode;
  /** Recent message count for `recent_with_summary`. Defaults to 10. */
  recentMessageCount?: number;
  maxMessageLength?: number;
  /** Derive a readable title from the first user message. Defaults to true. */
  autoTitle?: boolean;
  titleMaxLength?: number;
}

export interface NewSessionResult {
  session: Session;
  deleted: DeleteResult;
}

/**
 * Owns the session lifecycle: ensuring an active session exists, starting a new
 * one (archiving + clearing the viewport), and restoring an archived session as
 * a fresh viewport. All viewport-mutating calls for a chat are serialized.
 */
export class SessionManager {
  readonly options: Required<SessionManagerOptions>;
  private readonly lock = new KeyedLock();
  /** chat id -> (telegram message id -> sent time in ms), for chat-wide cleanup. */
  private readonly chatMessages = new Map<string, Map<number, number>>();
  private readonly transport: TelegramTransport;

  constructor(
    private readonly storage: StorageAdapter,
    transport: TelegramTransport,
    options: SessionManagerOptions = {},
  ) {
    this.options = {
      deleteWindowMs: options.deleteWindowMs ?? DEFAULT_DELETE_WINDOW_MS,
      restoreIntervalMs: options.restoreIntervalMs ?? DEFAULT_RESTORE_INTERVAL_MS,
      restoreLimit: options.restoreLimit ?? DEFAULT_RESTORE_LIMIT,
      restoreMode: options.restoreMode ?? 'full',
      recentMessageCount: options.recentMessageCount ?? 10,
      maxMessageLength: options.maxMessageLength ?? DEFAULT_CHUNK_LENGTH,
      autoTitle: options.autoTitle ?? true,
      titleMaxLength: options.titleMaxLength ?? DEFAULT_TITLE_MAX_LENGTH,
    };

    // Wrap the transport so every message we send is remembered for chat-wide
    // cleanup on /new, and forgotten when it is removed.
    this.transport = {
      deleteMessages: async (chatId, messageIds) => {
        await transport.deleteMessages(chatId, messageIds);
        this.forgetChatMessages(chatId, messageIds);
      },
      sendMessage: async (chatId, text) => {
        const result = await transport.sendMessage(chatId, text);
        this.trackChatMessage(chatId, result.messageId, result.sentAt);
        return result;
      },
    };
  }

  /** Remember a Telegram message id for later cleanup inside this chat. */
  trackChatMessage(chatId: string, messageId: number, sentAtMs = Date.now()): void {
    if (!Number.isInteger(messageId) || messageId <= 0 || !Number.isFinite(sentAtMs)) return;
    let bucket = this.chatMessages.get(chatId);
    if (!bucket) {
      bucket = new Map<number, number>();
      this.chatMessages.set(chatId, bucket);
    }
    bucket.set(messageId, sentAtMs);
  }

  /** Forget messages that are no longer in the chat. */
  forgetChatMessages(chatId: string, messageIds: number[]): void {
    const bucket = this.chatMessages.get(chatId);
    if (!bucket) return;
    for (const id of messageIds) bucket.delete(id);
  }

  /** Snapshot of remembered message ids for a chat. */
  listChatMessages(chatId: string): Array<{ id: number; sentAt: number }> {
    const bucket = this.chatMessages.get(chatId);
    if (!bucket) return [];
    return [...bucket.entries()].map(([id, sentAt]) => ({ id, sentAt }));
  }

  ensureActiveSession(chatId: string): Promise<Session> {
    return this.lock.run(chatId, () => this.getOrCreateActive(chatId));
  }

  getSession(sessionId: string): Promise<Session | null> {
    return this.storage.getSession(sessionId);
  }

  listSessions(chatId: string, options?: ListSessionsOptions): Promise<Session[]> {
    return this.storage.listSessions(chatId, options);
  }

  getContextMessages(sessionId: string, options?: ListMessagesOptions): Promise<MessageRecord[]> {
    return this.storage.listSessionMessages(sessionId, options);
  }

  async recordMessage(input: AppendMessageInput): Promise<MessageRecord> {
    const record = await this.storage.appendMessage(input);

    const telegramIds = input.tgMessageIds ?? [];
    if (telegramIds.length > 0) {
      const session = await this.storage.getSession(input.sessionId);
      if (session) {
        const sentAt = input.tgSentAt ?? input.sentAt ?? Date.now();
        for (const id of telegramIds) this.trackChatMessage(session.chatId, id, sentAt);
      }
    }

    if (this.options.autoTitle && input.role === 'user') {
      await this.maybeAutoTitle(input.sessionId, input.content);
    }
    return record;
  }

  async rename(sessionId: string, title: string): Promise<Session> {
    const normalized = title.replace(/\s+/g, ' ').trim();
    if (!normalized) throw new Error('Session title cannot be empty');
    return this.storage.updateSession(sessionId, { title: normalized.slice(0, 100) });
  }

  async setSummary(sessionId: string, summary: string | null): Promise<Session> {
    return this.storage.updateSession(sessionId, { summary });
  }

  /**
   * Save the current session to history, remove every recently sent message the
   * bot knows about in this chat (within Telegram's 48h window), and start a
   * fresh active session. Never leaves a stray archived session. Messages the
   * bot never saw, or sent before it started, can't be tracked or removed.
   */
  startNewSession(chatId: string, options: { nowMs?: number } = {}): Promise<NewSessionResult> {
    return this.lock.run(chatId, async () => {
      const nowMs = options.nowMs ?? Date.now();
      const deleted = await this.clearChatRecent(chatId, nowMs);
      const session = await this.storage.createSession({ chatId, nowMs });
      return { session, deleted };
    });
  }

  /**
   * Make an archived session the active viewport, clearing whatever was active
   * first. Restoring the already-active session refreshes it without creating a
   * duplicate session or leaking the previous copy of its messages.
   */
  restore(chatId: string, sessionId: string, options: RestoreOptions = {}): Promise<RestoreResult> {
    return this.lock.run(chatId, async () => {
      const target = await this.storage.getSession(sessionId);
      if (!target) throw new Error(`Session not found: ${sessionId}`);
      if (target.chatId !== chatId) throw new Error('Session belongs to a different chat');

      const active = await this.storage.getActiveSession(chatId);

      if (active && active.id === sessionId) {
        const messages = await this.storage.listSessionMessages(sessionId);
        const deleted = await deleteRecentMessages(chatId, messages, this.transport, {
          windowMs: this.options.deleteWindowMs,
        });
        if (deleted.failed === 0) await this.storage.resetTelegramIds(sessionId);
      } else if (active) {
        await this.archiveAndDelete(chatId, active.id, Date.now());
      }

      await this.storage.activateSession(sessionId);

      const base: RestoreOptions = {
        intervalMs: this.options.restoreIntervalMs,
        mode: this.options.restoreMode,
        recentCount: this.options.recentMessageCount,
        maxMessageLength: this.options.maxMessageLength,
      };
      if (this.options.restoreLimit > 0) base.limit = this.options.restoreLimit;

      return restoreSession(chatId, sessionId, this.storage, this.transport, { ...base, ...options });
    });
  }

  private async getOrCreateActive(chatId: string): Promise<Session> {
    const existing = await this.storage.getActiveSession(chatId);
    return existing ?? this.storage.createSession({ chatId });
  }

  /** Delete all still-eligible known messages in a chat inside the window. */
  private async clearChatRecent(chatId: string, nowMs: number): Promise<DeleteResult> {
    const chatSessions = await this.storage.listSessions(chatId, { limit: 1000 });
    const records: MessageRecord[] = [];

    for (const session of chatSessions) {
      records.push(...(await this.storage.listSessionMessages(session.id)));
    }

    for (const { id, sentAt } of this.listChatMessages(chatId)) {
      records.push({
        id: `chat:${id}`,
        sessionId: '',
        role: 'system',
        content: '',
        ordinal: 0,
        sentAt,
        tgMessageIds: [id],
        tgSentAt: sentAt,
      });
    }

    const deleted = await deleteRecentMessages(chatId, records, this.transport, {
      nowMs,
      windowMs: this.options.deleteWindowMs,
    });

    if (deleted.failed === 0) {
      this.chatMessages.delete(chatId);
      for (const session of chatSessions) await this.storage.resetTelegramIds(session.id);
    }
    return deleted;
  }

  private async archiveAndDelete(chatId: string, sessionId: string, nowMs: number): Promise<DeleteResult> {
    const messages = await this.storage.listSessionMessages(sessionId);
    const deleted = await deleteRecentMessages(chatId, messages, this.transport, {
      nowMs,
      windowMs: this.options.deleteWindowMs,
    });
    await this.storage.archiveSession(sessionId, nowMs);
    if (deleted.failed === 0) await this.storage.resetTelegramIds(sessionId);
    return deleted;
  }

  private async maybeAutoTitle(sessionId: string, content: string): Promise<void> {
    const session = await this.storage.getSession(sessionId);
    if (!session || session.title !== DEFAULT_SESSION_TITLE) return;
    const count = await this.storage.countSessionMessages(sessionId);
    if (count !== 1) return;
    await this.storage.updateSession(sessionId, {
      title: makeSessionTitle(content, this.options.titleMaxLength),
    });
  }
}
