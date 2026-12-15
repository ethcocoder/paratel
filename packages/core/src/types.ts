export type SessionStatus = 'active' | 'archived';
export type MessageRole = 'user' | 'assistant' | 'system';

export const DEFAULT_SESSION_TITLE = 'New chat';
export const DEFAULT_DELETE_WINDOW_MS = 48 * 60 * 60 * 1000;
export const TELEGRAM_DELETE_BATCH_SIZE = 100;
export const TELEGRAM_MAX_MESSAGE_LENGTH = 4096;
export const DEFAULT_CHUNK_LENGTH = 4000;
export const DEFAULT_RESTORE_INTERVAL_MS = 1000;
export const DEFAULT_RESTORE_LIMIT = 20;
export const DEFAULT_TITLE_MAX_LENGTH = 48;

export interface Session {
  id: string;
  chatId: string;
  title: string;
  summary: string | null;
  status: SessionStatus;
  createdAt: number;
  updatedAt: number;
}

export interface MessageRecord {
  id: string;
  sessionId: string;
  role: MessageRole;
  content: string;
  /** Monotonic position inside a session; used for stable ordering. */
  ordinal: number;
  /** Logical time the message was originally authored. */
  sentAt: number;
  /** Telegram ids of the current viewport copy (empty when not sent/hidden). */
  tgMessageIds: number[];
  /** When the current viewport copy was sent; used for the 48h deletion window. */
  tgSentAt: number | null;
}

export interface CreateSessionInput {
  chatId: string;
  title?: string;
  summary?: string | null;
  nowMs?: number;
}

export interface AppendMessageInput {
  sessionId: string;
  role: MessageRole;
  content: string;
  sentAt?: number;
  tgMessageIds?: number[];
  tgSentAt?: number | null;
}

export interface ListMessagesOptions {
  /** Return only the most recent N messages. */
  limit?: number;
}

export interface ListSessionsOptions {
  limit?: number;
  offset?: number;
  status?: SessionStatus;
}

export interface UpdateSessionPatch {
  title?: string;
  summary?: string | null;
}

export interface SentMessage {
  messageId: number;
  sentAt: number;
}

export interface StorageAdapter {
  createSession(input: CreateSessionInput): Promise<Session>;
  getSession(sessionId: string): Promise<Session | null>;
  getActiveSession(chatId: string): Promise<Session | null>;
  archiveSession(sessionId: string, nowMs?: number): Promise<void>;
  activateSession(sessionId: string, nowMs?: number): Promise<Session>;
  updateSession(sessionId: string, patch: UpdateSessionPatch, nowMs?: number): Promise<Session>;
  listSessions(chatId: string, options?: ListSessionsOptions): Promise<Session[]>;
  appendMessage(input: AppendMessageInput): Promise<MessageRecord>;
  updateMessageTelegramIds(messageId: string, tgMessageIds: number[], tgSentAt: number): Promise<void>;
  listSessionMessages(sessionId: string, options?: ListMessagesOptions): Promise<MessageRecord[]>;
  countSessionMessages(sessionId: string): Promise<number>;
  resetTelegramIds(sessionId: string): Promise<void>;
}

export interface TelegramTransport {
  deleteMessages(chatId: string, messageIds: number[]): Promise<void>;
  sendMessage(chatId: string, text: string): Promise<SentMessage>;
}
