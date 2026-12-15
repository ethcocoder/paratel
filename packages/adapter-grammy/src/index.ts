import type { Bot, CallbackQueryContext, Context } from 'grammy';
import type { Session, SessionManager } from '@paratel/core';

export interface ChatSessionsOptions {
  /** Message sent after a new session is created. */
  welcomeText?: string;
  /** Confirmation prompt shown by /new. */
  confirmText?: string;
  /** How many archived sessions /history shows. */
  historyPageSize?: number;
  /** Custom label builder for history buttons. */
  formatHistoryLabel?: (session: Session) => string;
  /** Structured error hook (defaults to console.error). */
  onError?: (context: string, error: unknown) => void;
}

const NEW_CALLBACK = 'paratel:new:confirm';
const CANCEL_CALLBACK = 'paratel:new:cancel';
const HISTORY_PREFIX = 'paratel:history:';
const MENU_NEW = 'paratel:menu:new';
const MENU_HISTORY = 'paratel:menu:history';
const MENU_RENAME = 'paratel:menu:rename';

export interface ChatCommand {
  command: string;
  description: string;
}

/** Commands registered in Telegram's "/" menu. */
export const chatSessionCommands: readonly ChatCommand[] = [
  { command: 'new', description: 'Save this chat and start fresh' },
  { command: 'history', description: 'Restore a saved chat' },
  { command: 'rename', description: 'Rename this chat' },
  { command: 'menu', description: 'Open the action menu' },
];

/**
 * Register the chat-session commands in Telegram's bot command menu (and make
 * sure the menu button shows commands). `extraCommands` are appended.
 */
export async function registerChatSessionsMenu(bot: Bot, extraCommands: readonly ChatCommand[] = []): Promise<void> {
  const seen = new Set<string>();
  const commands = [...chatSessionCommands, ...extraCommands].filter((command) => {
    if (seen.has(command.command)) return false;
    seen.add(command.command);
    return true;
  });

  await bot.api.setMyCommands(commands);
  try {
    await bot.api.setChatMenuButton({ menu_button: { type: 'commands' } });
  } catch {
    // Default menu button already shows commands.
  }
}

/**
 * grammY wiring for the session viewport. Telegram-specific UI lives here;
 * lifecycle logic stays in @paratel/core. Transient prompts (confirmation,
 * history keyboards, slash commands) are dismissed once used, and inline
 * keyboards are cleared as a fallback when the message itself can't be deleted.
 */
export function chatSessions(sessions: SessionManager, options: ChatSessionsOptions = {}) {
  const welcomeText = options.welcomeText ?? 'New chat started. The previous chat was saved to History.';
  const confirmText = options.confirmText ?? 'Save this chat to History and clear recent messages?';
  const pageSize = Math.max(1, options.historyPageSize ?? 10);
  const formatLabel = options.formatHistoryLabel ?? defaultHistoryLabel;
  const report = options.onError ?? ((context: string, error: unknown) => console.error(`[paratel:${context}]`, error));

  const confirmKeyboard = {
    inline_keyboard: [
      [{ text: 'Yes, save & clear', callback_data: NEW_CALLBACK }],
      [{ text: 'Cancel', callback_data: CANCEL_CALLBACK }],
    ],
  };

  async function showConfirmNew(ctx: Context): Promise<void> {
    await replyTracked(ctx, confirmText, { reply_markup: confirmKeyboard });
  }

  async function showHistory(ctx: Context): Promise<void> {
    const chatId = chatIdOf(ctx);
    if (!chatId) return;
    try {
      const archived = await sessions.listSessions(chatId, { status: 'archived', limit: pageSize });
      if (archived.length === 0) {
        await replyTracked(ctx, 'No saved chats yet. Use /new to save the current one.');
        return;
      }
      const keyboard = archived.map((session) => [
        { text: formatLabel(session), callback_data: `${HISTORY_PREFIX}${session.id}` },
      ]);
      await replyTracked(ctx, 'Choose a saved chat to restore:', { reply_markup: { inline_keyboard: keyboard } });
    } catch (error) {
      report('history', error);
      await replyTracked(ctx, 'Could not load history.');
    }
  }

  async function showMenu(ctx: Context): Promise<void> {
    await replyTracked(ctx, 'Paratel menu', {
      reply_markup: {
        inline_keyboard: [
          [{ text: '🆕 New chat', callback_data: MENU_NEW }],
          [{ text: '🕘 History', callback_data: MENU_HISTORY }],
          [{ text: '✏️ Rename', callback_data: MENU_RENAME }],
        ],
      },
    });
  }

  return (bot: Bot): Bot => {
    // Remember incoming messages (including slash commands) for chat-wide
    // cleanup on /new; commands/prompts we sent are tracked when sent.
    bot.use(async (ctx, next) => {
      const chatId = ctx.chat?.id;
      const msgId = ctx.msgId;
      if (chatId !== undefined && msgId !== undefined) {
        const sentAtMs = ctx.msg?.date ? ctx.msg.date * 1000 : Date.now();
        sessions.trackChatMessage(String(chatId), msgId, sentAtMs);
      }
      await next();
    });

    bot.command('new', async (ctx) => {
      await tryDelete(sessions, ctx, ctx.msgId);
      await showConfirmNew(ctx);
    });

    bot.command('history', async (ctx) => {
      await tryDelete(sessions, ctx, ctx.msgId);
      await showHistory(ctx);
    });

    bot.command('rename', async (ctx) => {
      const chatId = chatIdOf(ctx);
      if (!chatId) return;
      const title = (ctx.match ?? '').trim();
      await tryDelete(sessions, ctx, ctx.msgId);
      if (!title) {
        await replyTracked(ctx, 'Usage: /rename <new title>');
        return;
      }
      try {
        const active = await sessions.ensureActiveSession(chatId);
        const updated = await sessions.rename(active.id, title);
        await replyTracked(ctx, `Renamed to “${updated.title}”.`);
      } catch (error) {
        report('rename', error);
        await replyTracked(ctx, 'Could not rename this chat.');
      }
    });

    bot.command('menu', async (ctx) => {
      await tryDelete(sessions, ctx, ctx.msgId);
      await showMenu(ctx);
    });

    bot.callbackQuery(NEW_CALLBACK, async (ctx) => {
      const chatId = chatIdOf(ctx);
      if (!chatId) {
        await safeAnswer(ctx, 'Missing chat.');
        return;
      }
      await safeAnswer(ctx);
      await tryDelete(sessions, ctx, ctx.msgId);
      try {
        const { deleted } = await sessions.startNewSession(chatId);
        await replyTracked(ctx, welcomeText);
        if (deleted.failed > 0) {
          await replyTracked(
            ctx,
            `Note: ${deleted.failed} old message(s) could not be removed. Telegram only allows deleting messages from the last 48 hours, and can't remove messages it never saw.`,
          );
        }
      } catch (error) {
        report('new:confirm', error);
        await replyTracked(ctx, 'Could not start a new chat. Please try again.');
      }
    });

    bot.callbackQuery(CANCEL_CALLBACK, async (ctx) => {
      await safeAnswer(ctx, 'Cancelled.');
      await tryDelete(sessions, ctx, ctx.msgId);
    });

    bot.callbackQuery(/^paratel:history:(.+)$/, async (ctx) => {
      const chatId = chatIdOf(ctx);
      if (!chatId) {
        await safeAnswer(ctx, 'Missing chat.');
        return;
      }
      const sessionId = ctx.match?.[1];
      if (!sessionId) {
        await safeAnswer(ctx, 'Invalid selection.');
        await clearButtons(ctx);
        return;
      }

      await safeAnswer(ctx, 'Restoring…');
      await tryDelete(sessions, ctx, ctx.msgId);
      try {
        const result = await sessions.restore(chatId, sessionId);
        const suffix = result.failed > 0 ? `, ${result.failed} failed.` : '.';
        await replyTracked(ctx, `Restored ${result.sent} message(s)${suffix}`);
      } catch (error) {
        report('restore', error);
        await replyTracked(ctx, 'Could not restore that chat.');
      }
    });

    bot.callbackQuery(MENU_NEW, async (ctx) => {
      await safeAnswer(ctx);
      await tryDelete(sessions, ctx, ctx.msgId);
      await showConfirmNew(ctx);
    });

    bot.callbackQuery(MENU_HISTORY, async (ctx) => {
      await safeAnswer(ctx);
      await tryDelete(sessions, ctx, ctx.msgId);
      await showHistory(ctx);
    });

    bot.callbackQuery(MENU_RENAME, async (ctx) => {
      await safeAnswer(ctx);
      await tryDelete(sessions, ctx, ctx.msgId);
      await replyTracked(ctx, 'Send /rename <new title> to rename this chat.');
    });

    return bot;
  };

  /** ctx.reply + remember the bot-sent message id for chat-wide cleanup. */
  async function replyTracked(ctx: Context, text: string, other?: Parameters<Context['reply']>[1]): Promise<void> {
    const chatId = ctx.chat?.id;
    if (chatId === undefined) return;
    const sent = await ctx.reply(text, other);
    const sentAtMs = (sent.date ?? Math.floor(Date.now() / 1000)) * 1000;
    sessions.trackChatMessage(String(chatId), sent.message_id, sentAtMs);
  }
}

export const keyboards = {
  confirmNew: {
    inline_keyboard: [
      [{ text: 'Yes, save & clear', callback_data: NEW_CALLBACK }],
      [{ text: 'Cancel', callback_data: CANCEL_CALLBACK }],
    ],
  },
} as const;

function chatIdOf(ctx: Context): string | null {
  const id = ctx.chat?.id;
  return id === undefined ? null : String(id);
}

/** Remove a message; fall back to stripping its keyboard if deletion fails. */
async function tryDelete(sessions: SessionManager, ctx: Context, messageId: number | undefined): Promise<void> {
  const chatId = ctx.chat?.id;
  if (chatId === undefined || messageId === undefined) {
    await clearButtons(ctx);
    return;
  }
  try {
    await ctx.api.deleteMessage(chatId, messageId);
    sessions.forgetChatMessages(String(chatId), [messageId]);
  } catch {
    await clearButtons(ctx);
  }
}

async function clearButtons(ctx: Context): Promise<void> {
  try {
    await ctx.editMessageReplyMarkup({ reply_markup: { inline_keyboard: [] } });
  } catch {
    // Message is gone or has no keyboard; nothing to clear.
  }
}

async function safeAnswer(ctx: CallbackQueryContext<Context>, text?: string): Promise<void> {
  try {
    await ctx.answerCallbackQuery(text);
  } catch {
    // The query may already be answered or stale; ignore.
  }
}

function defaultHistoryLabel(session: Session): string {
  const date = new Date(session.createdAt).toISOString().slice(0, 10);
  const title = session.title.length > 32 ? `${session.title.slice(0, 31)}…` : session.title;
  return `${title} · ${date}`;
}
