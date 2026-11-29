# paratel

`paratel` is a TypeScript-first foundation for Telegram AI agents that use one private chat as a **swappable session viewport**. The database is the durable memory; Telegram is the visible working view.

## What is implemented

- Persistent `sessions` and `session_messages` SQLite schema.
- Storage contract and Node built-in SQLite adapter.
- `/new` lifecycle primitives with archive + recent-message deletion.
- Strict 48-hour deletion filtering and Telegram's 100-ID batch limit.
- Rate-limited restore with configurable limits and `retry_after` retry handling.
- A grammY adapter seam for `/new`, `/history`, confirmation, and restore callbacks.
- Demo echo bot showing where an LLM call belongs.
- Tests for cutoff behavior, batching, and fresh restored Telegram IDs.

## Repository layout

```text
packages/core             session types, manager, deleter, restorer
packages/storage-sqlite   SQLite persistence and schema
packages/adapter-grammy   grammY command/callback wiring
apps/demo-bot             runnable integration example
tests                     core behavior tests
```

## Quick start

```bash
npm install
npm test
npm run typecheck
npm run build
```

To run the example, install `grammy` in the workspace and provide a token:

```bash
npm install grammy
BOT_TOKEN=... npm run build
BOT_TOKEN=... node dist/apps/demo-bot/src/index.js
```

The demo intentionally echoes text. Replace `replyText` in `apps/demo-bot/src/index.ts` with an LLM call using `await sessions.getContextMessages(session.id)`.

## Design notes

Telegram bots cannot delete messages older than 48 hours. `deleteRecentMessages` therefore deletes only eligible tracked IDs and returns failures without preventing session state transitions. Old messages remain in scrollback; the next session's welcome/divider message makes the boundary explicit.

Restoring a session sends new Telegram messages. Each successful send updates the persisted `tg_message_id` and `sent_at`, so a later switch can clean up the newly restored viewport. The restore queue defaults to one message per second and retries a Telegram flood wait once using `parameters.retry_after`.

The current adapter is intentionally a starting point, not a full production bot: draft streaming, stop control, pagination, and concurrent-operation locking are reserved for the next phase. The core interfaces make those additions replaceable without changing persistence.

## License

MIT
