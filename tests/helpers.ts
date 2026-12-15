import type { SentMessage, TelegramTransport } from '@paratel/core';

/** Transport that records calls and can simulate Telegram failures. */
export class RecordingTransport implements TelegramTransport {
  readonly deletes: number[][] = [];
  readonly sends: string[] = [];
  private nextId = 1000;
  /** Number of upcoming deleteMessages calls that should throw. */
  failDeletes = 0;
  /** Number of upcoming sendMessage calls that should throw. */
  failSends = 0;
  /** Errors thrown by sendMessage; consumed one per call before failing generically. */
  readonly sendErrors: unknown[] = [];

  async deleteMessages(_chatId: string, messageIds: number[]): Promise<void> {
    if (this.failDeletes > 0) {
      this.failDeletes -= 1;
      throw new Error('simulated delete failure');
    }
    this.deletes.push([...messageIds]);
  }

  async sendMessage(_chatId: string, text: string): Promise<SentMessage> {
    if (this.sendErrors.length > 0) {
      throw this.sendErrors.shift();
    }
    if (this.failSends > 0) {
      this.failSends -= 1;
      throw new Error('simulated send failure');
    }
    this.sends.push(text);
    this.nextId += 1;
    return { messageId: this.nextId, sentAt: Date.now() };
  }
}
