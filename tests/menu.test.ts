import { describe, expect, it, vi } from 'vitest';
import type { Bot } from 'grammy';
import { chatSessionCommands, registerChatSessionsMenu } from '@paratel/adapter-grammy';

describe('registerChatSessionsMenu', () => {
  it('registers all built-in commands plus extras in Telegram menu', async () => {
    const setMyCommands = vi.fn().mockResolvedValue(true);
    const setChatMenuButton = vi.fn().mockResolvedValue(true);
    const bot = { api: { setMyCommands, setChatMenuButton } } as unknown as Bot;

    await registerChatSessionsMenu(bot, [{ command: 'id', description: 'Show this chat id' }]);

    const commands = setMyCommands.mock.calls[0]?.[0] as Array<{ command: string; description: string }>;
    const names = commands.map((command) => command.command);

    expect(names).toEqual(expect.arrayContaining(['new', 'history', 'rename', 'menu', 'id']));
    for (const name of ['new', 'history', 'rename', 'menu']) expect(chatSessionCommands.map((c) => c.command)).toContain(name);

    for (const command of commands) {
      expect(command.command).toMatch(/^[a-z0-9_]{1,32}$/); // Telegram command name rules
      expect(command.description.length).toBeGreaterThanOrEqual(1);
      expect(command.description.length).toBeLessThanOrEqual(256);
    }

    expect(setChatMenuButton).toHaveBeenCalledWith({ menu_button: { type: 'commands' } });
  });

  it('deduplicates commands', async () => {
    const setMyCommands = vi.fn().mockResolvedValue(true);
    const bot = { api: { setMyCommands, setChatMenuButton: vi.fn().mockResolvedValue(true) } } as unknown as Bot;

    await registerChatSessionsMenu(bot, [{ command: 'new', description: 'duplicate' }]);

    const commands = setMyCommands.mock.calls[0]?.[0] as Array<{ command: string }>;
    expect(commands.filter((command) => command.command === 'new')).toHaveLength(1);
  });
});
