export type SessionStatus = 'active' | 'archived';
export type MessageRole = 'user' | 'assistant' | 'system';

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
  tgMessageId: number | null;
  sentAt: number;
}

export interface CreateSessionInput { chatId: string; title?: string; summary?: string | null; nowMs?: number; }
export interface AppendMessageInput { sessionId: string; role: MessageRole; content: string; tgMessageId?: number | null; sentAt?: number; }

export interface StorageAdapter {
  createSession(input: CreateSessionInput): Promise<Session>;
  getActiveSession(chatId: string): Promise<Session | null>;
  archiveSession(sessionId: string, nowMs?: number): Promise<void>;
  activateSession(sessionId: string, nowMs?: number): Promise<Session>;
  listSessions(chatId: string, options?: { limit?: number; offset?: number }): Promise<Session[]>;
  getSession(sessionId: string): Promise<Session | null>;
  appendMessage(input: AppendMessageInput): Promise<MessageRecord>;
  updateMessageTelegramId(messageId: string, tgMessageId: number, sentAt?: number): Promise<void>;
  listSessionMessages(sessionId: string): Promise<MessageRecord[]>;
  countSessionMessages(sessionId: string): Promise<number>;
}

export interface TelegramTransport {
  deleteMessages(chatId: string, messageIds: number[]): Promise<void>;
  sendMessage(chatId: string, text: string): Promise<{ messageId: number; sentAt: number }>;
}
