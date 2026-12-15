# paratel

`paratel` is a TypeScript-first foundation for Telegram AI agents that use one
private chat as a **swappable session viewport**. The database is the durable
memory; Telegram is the visible working view. Switching sessions doesn't
recreate the chat — it saves the current session, clears the recent messages it
can delete, and re-sends the selected session into the same chat.

This repository is a working prototype: it builds, its tests pass, and the demo
bot runs with a real Telegram token.

## Quick start

```bash
npm install
npm test
npm run typecheck
npm run build
```

Run the demo bot:

```bash
# Linux/macOS
BOT_TOKEN=123456:ABC-DEF... npm start

# Windows PowerShell
$env:BOT_TOKEN="123456:ABC-DEF..."; npm start
```

`npm start` builds first, then runs the compiled bot from `apps/demo-bot/dist`.
Use `/id` in the bot to confirm the chat id.

By default the bot echoes messages. To use an OpenAI-compatible model, set:

```bash
OPENAI_API_KEY=...            # enables the LLM responder
OPENAI_MODEL=gpt-4o-mini      # optional
OPENAI_BASE_URL=https://api.openai.com/v1   # optional (any compatible API)
SYSTEM_PROMPT="You are ..."   # optional
SQLITE_PATH=./data/paratel.sqlite           # optional
```

Without `OPENAI_API_KEY` the deterministic echo responder is used, so the bot
works with no external services.

## Commands in chat

| Command      | Behavior                                                               |
| ------------ | ---------------------------------------------------------------------- |
| `/new`       | Asks for confirmation, saves the chat to History, starts a fresh chat. |
| `/history`   | Lists saved chats; tap one to restore it into the chat.                |
| `/rename`    | Renames the active chat, e.g. `/rename Trip planning`.                 |
| `/menu`      | Opens an inline keyboard with the main actions.                        |
| `/id`        | Prints the current chat id.                                            |

All commands are registered in Telegram's **command menu** (the `/` list /
menu button) by `registerChatSessionsMenu` when the bot starts.

Messages are always the source of truth. `startNewSession` archives the active
session and removes **every recently tracked message in the chat** it can
within Telegram's 48-hour window — session content, restored copies, commands,
confirmation prompts, `/history`, `/menu`, notices, welcome messages — anything
the bot sent or received and remembers. It cannot remove messages sent before
the bot started, messages it never saw, or anything older than 48 hours.
`restore` archives whatever was active, activates the selected session, and
re-sends its most recent messages (20 by default), recording the new Telegram
message ids so the next switch can clean them up.

## Repository layout

```text
packages/core             session types, manager, deleter, restorer, text utils
packages/storage-sqlite   node:sqlite persistence + schema + legacy upgrade
packages/adapter-grammy   /new, /history, /rename and callback wiring
apps/demo-bot             runnable bot with echo / OpenAI responders
tests                     deleter, restorer, manager, storage and text tests
```

## Design notes

- **Durable memory vs. viewport.** Messages live in `session_messages` and are
  never deleted by `/new`; only the Telegram copies are deleted. Old messages
  older than 48 hours stay in scrollback, which is why a fresh welcome message
  marks the new session boundary.
- **Stable ordering.** Each message stores a per-session `ordinal`, so ordering
  never depends on Telegram timestamps (which change when a message is re-sent).
- **Deletion window.** Only copies whose `tg_sent_at` is inside the window are
  eligible. Exactly 48 hours is treated as expired. Deletes are batched at
  Telegram's 100-id limit and deduplicated.
- **Restore semantics.** `limit` applies to the *most recent* messages. In
  `recent_with_summary` mode the stored summary is prepended. Refreshing the
  already-active session clears its old copy first, so it never duplicates.
- **Rendering.** Telegram shows every restored message as sent *by the bot* — a
  bot can't send as the user or inject user-authored messages — so turns are
  restored in order with explicit, spaced role markers:
  ```
  👤 You:

  <user message>

  🤖 Assistant:

  <assistant reply>
  ```
  (`📝 System` for summary/system entries.) Chat-wide tracking for `/new`
  cleanup is in-memory for messages this bot instance has seen/sent; the
  transcript itself is in SQLite.
- **No orphan sessions.** Restoring archives the previous active session without
  creating a replacement, so each switch keeps exactly one active session.
- **Long messages** are split into ≤4000-character chunks, and every chunk id is
  tracked for later deletion.
- **Per-chat serialization.** A keyed async lock serializes `/new` and restore
  operations for a chat so overlapping callbacks cannot corrupt the viewport.

## Runtime requirements

`node:sqlite` is required, which means Node **22.5+** (Node 22 needs
`--experimental-sqlite`; Node 24+ is recommended). The storage package imports
it through `createRequire` so older bundlers don't need to resolve it at build
time.

## License

MIT
