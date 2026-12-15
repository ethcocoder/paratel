import { Bot } from 'grammy';
import { SessionManager } from '@paratel/core';
import { SqliteStorage } from '@paratel/storage-sqlite';
import { chatSessions, registerChatSessionsMenu } from '@paratel/adapter-grammy';
import { createResponder } from './responder.js';

const token = process.env.BOT_TOKEN?.trim();
if (!token) {
  console.error('Set BOT_TOKEN before starting the bot. Example: BOT_TOKEN=123:abc npm start');
  process.exit(1);
}

const storagePath = process.env.SQLITE_PATH ?? './data/paratel.sqlite';
const storage = new SqliteStorage(storagePath);
const bot = new Bot(token);
const responder = createResponder();

const transport = {
  async deleteMessages(chatId: string, messageIds: number[]): Promise<void> {
    if (messageIds.length === 0) return;
    await bot.api.deleteMessages(chatId, messageIds);
  },
  async sendMessage(chatId: string, text: string): Promise<{ messageId: number; sentAt: number }> {
    const message = await bot.api.sendMessage(chatId, text);
    return { messageId: message.message_id, sentAt: (message.date ?? Math.floor(Date.now() / 1000)) * 1000 };
  },
};

const sessions = new SessionManager(storage, transport);

chatSessions(sessions)(bot);

bot.command('id', async (ctx) => {
  await ctx.reply(`chat id: ${ctx.chat.id}`);
});

bot.on('message:text', async (ctx) => {
  const chatId = String(ctx.chat.id);
  const session = await sessions.ensureActiveSession(chatId);
  const sentAt = ctx.message.date * 1000;

  await sessions.recordMessage({
    sessionId: session.id,
    role: 'user',
    content: ctx.message.text,
    sentAt,
    tgMessageIds: [ctx.message.message_id],
    tgSentAt: sentAt,
  });

  const history = await sessions.getContextMessages(session.id, { limit: 40 });

  let replyText: string;
  try {
    replyText = await responder.reply(ctx.message.text, { sessionId: session.id, history });
  } catch (error) {
    console.error('[responder]', error);
    replyText = 'Sorry, I could not generate a reply right now.';
  }

  const sent = await ctx.reply(replyText);
  const replySentAt = (sent.date ?? Math.floor(Date.now() / 1000)) * 1000;

  await sessions.recordMessage({
    sessionId: session.id,
    role: 'assistant',
    content: replyText,
    sentAt: replySentAt,
    tgMessageIds: [sent.message_id],
    tgSentAt: replySentAt,
  });
});

bot.catch((error) => {
  console.error('[bot]', error.error);
});

process.once('SIGINT', () => bot.stop());
process.once('SIGTERM', () => bot.stop());

console.log(`paratel demo starting (storage: ${storagePath}, responder: ${responder.name})`);
try {
  await bot.start({
    onStart: async (info) => {
      console.log(`@${info.username} is running`);
      try {
        await registerChatSessionsMenu(bot, [{ command: 'id', description: 'Show this chat id' }]);
        console.log('bot menu registered');
      } catch (menuError) {
        console.error('[menu]', menuError instanceof Error ? menuError.message : menuError);
      }
    },
  });
} catch (error) {
  console.error('Failed to start the bot. Check BOT_TOKEN and your connection.');
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
