import { Bot } from 'grammy';
import { SessionManager } from '@paratel/core';
import { SqliteStorage } from '@paratel/storage-sqlite';
import { chatSessions } from '@paratel/adapter-grammy';

// Exercises the compiled packages end-to-end without touching Telegram.
const storage = new SqliteStorage(':memory:');
const sent = [];
const transport = {
  async deleteMessages() {},
  async sendMessage(_chatId, text) {
    sent.push(text);
    return { messageId: sent.length + 1, sentAt: Date.now() };
  },
};

const sessions = new SessionManager(storage, transport, { restoreIntervalMs: 0 });
const chatId = 'smoke';
const first = await sessions.ensureActiveSession(chatId);
await sessions.recordMessage({
  sessionId: first.id,
  role: 'user',
  content: 'Hello from the smoke test',
  tgMessageIds: [1],
  tgSentAt: Date.now(),
});

const { session: second } = await sessions.startNewSession(chatId);
await sessions.restore(chatId, first.id);

const all = await storage.listSessions(chatId);
const active = await storage.getActiveSession(chatId);

console.log(`sessions: ${all.length}, archived: ${all.filter((s) => s.status === 'archived').length}`);
console.log(`active is first: ${active?.id === first.id}, second exists: ${Boolean(second.id)}`);
console.log(`restored messages: ${sent.length}`);

if (active?.id !== first.id) throw new Error('restore did not activate the first session');
if (all.filter((s) => s.status === 'archived').length !== 1) throw new Error('expected exactly one archived session');
if (sent.length !== 1) throw new Error('expected exactly one restored message');

// Verify the grammY adapter can be wired to a Bot instance.
const bot = new Bot('123456:ABCDEF');
chatSessions(sessions)(bot);
console.log('grammY adapter wired ok');

storage.close();
console.log('smoke test OK');
