import { Bot } from 'grammy';
import { SessionManager } from '@paratel/core';
import { SqliteStorage } from '@paratel/storage-sqlite';
import { chatSessionsPlugin } from '@paratel/adapter-grammy';

const token = process.env.BOT_TOKEN;
if (!token) throw new Error('Set BOT_TOKEN before starting the demo bot.');

const storage = new SqliteStorage(process.env.SQLITE_PATH ?? './data/paratel.sqlite');
const transport = {
  async deleteMessages(chatId: string, messageIds: number[]) { for (const messageId of messageIds) await bot.api.deleteMessage(chatId, messageId); },
  async sendMessage(chatId: string, text: string) { const message = await bot.api.sendMessage(chatId, text); return { messageId: message.message_id, sentAt: message.date * 1000 }; },
};
const sessions = new SessionManager(storage, transport);
const bot = new Bot(token);
bot.use(chatSessionsPlugin(sessions));
bot.on('message:text', async (ctx) => {
  const session = await sessions.ensureActiveSession(String(ctx.chat.id));
  await sessions.recordMessage({ sessionId: session.id, role: 'user', content: ctx.message.text, tgMessageId: ctx.message.message_id, sentAt: ctx.message.date * 1000 });
  const replyText = `Echo (${session.title}): ${ctx.message.text}`;
  const sent = await ctx.reply(replyText);
  await sessions.recordMessage({ sessionId: session.id, role: 'assistant', content: replyText, tgMessageId: sent.message_id, sentAt: sent.date * 1000 });
});
bot.start();
