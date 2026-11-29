import type { SessionManager } from '@paratel/core';

export interface AdapterOptions { welcomeText?: string; }

/**
 * Lightweight grammY wiring. The adapter deliberately keeps Telegram-specific
 * UI decisions here while the session lifecycle stays in @paratel/core.
 */
export function chatSessionsPlugin(sessions: SessionManager, options: AdapterOptions = {}) {
  const welcomeText = options.welcomeText ?? 'New session started. Send a message to begin.';
  return (bot: any) => {
    bot.command('new', async (ctx: any) => {
      await ctx.reply('Save current chat to History and clear recent messages?', { reply_markup: { inline_keyboard: [[{ text: 'Yes, Save & Clear', callback_data: 'paratel:new:confirm' }], [{ text: 'Cancel', callback_data: 'paratel:new:cancel' }]] } });
    });
    bot.command('history', async (ctx: any) => {
      const chatId = String(ctx.chat.id);
      const history = await sessions['storage'].listSessions(chatId, { limit: 20 });
      const rows = history.filter((session: any) => session.status === 'archived').map((session: any) => [{ text: session.title, callback_data: `paratel:history:${session.id}` }]);
      await ctx.reply(rows.length ? 'Choose a saved chat:' : 'No saved chats yet.', rows.length ? { reply_markup: { inline_keyboard: rows } } : undefined);
    });
    bot.callbackQuery('paratel:new:confirm', async (ctx: any) => { const active = await sessions.ensureActiveSession(String(ctx.chat.id)); await sessions.archiveAndClear(String(ctx.chat.id), active.id); await ctx.answerCallbackQuery(); await ctx.reply(welcomeText); });
    bot.callbackQuery('paratel:new:cancel', async (ctx: any) => { await ctx.answerCallbackQuery('Cancelled.'); });
    bot.callbackQuery(/^paratel:history:(.+)$/, async (ctx: any) => { const id = ctx.match[1]; await sessions.restore(String(ctx.chat.id), id); await ctx.answerCallbackQuery(); });
    return bot;
  };
}

export const keyboards = {
  confirmNew: { inline_keyboard: [[{ text: 'Yes, Save & Clear', callback_data: 'paratel:new:confirm' }], [{ text: 'Cancel', callback_data: 'paratel:new:cancel' }]] },
};
