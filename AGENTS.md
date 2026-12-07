# WhatsDash / ManFath

## Commands and build behavior

- Use Bun: `bun install --frozen-lockfile`; Node alone cannot run the `bun:sqlite` backend.
- `bun run dev` builds once, then watches the server. **Frontend edits require another `bun run build` and browser refresh**; there is no frontend watcher/HMR.
- `bun run start` serves existing `dist/` at `127.0.0.1:3000` by default (`HOST` and `PORT` override). Build first on a fresh checkout.
- Code verification: `bun run check && bun run test && bun run build`. `check` is strict TypeScript, not lint.
- Focused tests: `bun test agent.test.ts`; one case: `bun test agent.test.ts --test-name-pattern "conversation scope"`.
- Tests use temporary SQLite fixtures and local fake model servers; real WhatsApp data/API keys are unnecessary. `server.network.test.ts` deliberately waits 18 seconds to catch stream idle timeouts.
- Edit `public/`, not generated `dist/`. `build.ts` explicitly copies HTML/CSS/assets; register new static files there or the server will not serve them.

## Docker

- `docker compose up -d --build` rebuilds and starts WhatsDash at `http://127.0.0.1:3000`. The server binds to `0.0.0.0` inside the container; Compose publishes the port only on host loopback.
- Compose passes `.env.local` into the container at creation. After editing it, run `docker compose up -d` to reload settings; no image rebuild is needed. Keep `.env*` and local data out of the build context.
- The image includes Linux `wacrawl` for ARM64 and AMD64. Compose mounts the macOS WhatsApp Desktop source read-only. Keep `WACRAWL_SOURCE`, the mount source, and the mount target at the same absolute path so existing archives retain their source binding. Docker must have read access to the source directory.
- Compose mounts `~/.wacrawl` writable at `/archive` for sync and SQLite WAL sidecars, and persists CRM and linked-device data in `./data`. The dashboard still attaches the archive read-only. Himalaya is not installed in the supplied image.

## Runtime and data boundaries

- `server.ts` serves REST/static files; `store.ts` owns SQLite validation/queries; both REST and `agent.ts` mutate CRM through `Store`. The frontend is vanilla TypeScript DOM + Shoelace web components, not React/Next.js.
- `WACRAWL_DB` defaults to `~/.wacrawl/wacrawl.db`, attached as read-only `archive`; `CRM_DB` defaults to `./data/crm.sqlite`, storing `chat_state` and `notes`. CRM tables initialize in the `Store` constructor, without a migration runner.
- Starting the server auto-syncs every 60 seconds when `wacrawl` is on `PATH`. Both manual and automatic sync pass `WACRAWL_SOURCE` as `--source` when set. Ad-hoc server tests must isolate `WACRAWL_DB`, `CRM_DB`, and `WHATSAPP_DATA_DIR`; the delayed network test also clears child `PATH` to disable sync.
- `linked-device.ts` owns Baileys pairing, persisted credentials/history, and cached attachment downloads under `WHATSAPP_DATA_DIR` (default `./data/whatsapp`). Resume only existing credentials; tests must use fake sockets or disconnected isolated data. See `WHATSAPP.md` for pairing and download behavior. Archive `event_id` is `wa:<source_pk>`; use `msg_id` to match WhatsApp stanzas. POST prepares media; GET serves cached bytes only.
- Preserve `SQLITE_OPEN_URI` on the CRM connection so Linux SQLite honors `mode=ro` when attaching the archive. Preserve `Store.connected()`'s WAL-sidecar initialization fallback for closed archives; `store.test.ts` covers this.
- Chats use `jid`; archive kind `dm` becomes API kind `direct`. Message timestamps are Unix seconds; history uses stable `(ts,rowid)` cursors, not timestamp-only pagination.
- WhatsApp history is read-only; replies hand off to WhatsApp. The agent's `sendEmail` tool sends plain-text email through the installed Himalaya CLI. Set `HIMALAYA_FROM` to the configured sender email; optional `HIMALAYA_ACCOUNT` selects an account, and Himalaya honors `HIMALAYA_CONFIG`. Account credentials stay in Himalaya's server-side configuration. Failed sends are not automatically retried because delivery may have occurred.

## Agent integration

- The assistant requires `OPENAI_API_KEY`, `OPENAI_BASE_URL`, and `OPENAI_MODEL`. Set them in `.env.local` or pass them through the server environment; `API_KEY` and `API_BASE_URL` are not recognized. Keep credentials server-side. `agentModel()` uses the provider's **chat-completions** client and strips a trailing `/chat/completions` from the configured base URL.
- `/api/agent` streams `application/x-ndjson`, not SSE. Keep `AgentEvent` in `agent.ts` and the parser in `public/app.ts` aligned.
- Agent `searchMessages` accepts `mediaType` without `q` to find uncaptioned attachments. `downloadAttachment` uses the shared linked-device downloader, enforces chat context, and emits `attachment` only after successful preparation. Saved turns can include bounded attachment references; send only role/content to the model request.
- Preserve `server.timeout(req, 0)` on agent requests: Bun's default 10-second idle timeout caused browser “network error” while the model was thinking.
- `scope: "conversation"` requires `selectedJid`; tools enforce that chat's retrieval and mutations. Dashboard scope treats the selected chat as context, not a search restriction. Keep scope enforcement in tools, not just the prompt.
- Changing scope/chat context clears scoped agent history. Refresh CRM views even after interruption: a tool may have committed before the stream stopped. Do not automatically retry mutation requests.
- `/api/status.timezone` supplies the server's IANA timezone for display and relative agent dates. Follow-ups are calendar `YYYY-MM-DD` values, not instants to shift between timezones.

## UI conventions

- Follow `DESIGN.md` and existing ManFath assets; `PRODUCT.md`'s “No existing interface or brand assets” claim is stale.
- Preserve Arabic RTL, `dir="auto"` for customer/message content, Shoelace controls, and Lucide icons. Import each added Shoelace component in `public/app.ts`.
- Dynamic English UI templates use the `arabic` map plus `translateUi()`/MutationObserver; new or combined strings need translation too. Do not translate customer/message data.
- Keep Thmanyah restricted to Western digits (`U+0030-0039`) before Arsenica in the font stack; Arsenica alone renders placeholder numeral outlines. Preserve full logo aspect ratio.
- `public/styles.css` is one minified line: avoid broad rewrites. Agent-specific styles live in `public/agent.css`.
