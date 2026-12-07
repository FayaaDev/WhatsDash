# WhatsDash 

A local WhatsApp support dashboard that turns your WhatsApp Desktop history into a lightweight CRM. Browse conversations, track support status, keep customer notes, and schedule follow-ups in an Arabic-first, right-to-left interface.

Built with **Bun, TypeScript, SQLite, and Shoelace**. The frontend uses vanilla TypeScript; the backend serves the app and its REST API from one local process.

## Features

- Search and browse direct and group conversations from a local WhatsApp archive.
- Organize support work with open, pending, and resolved statuses, labels, notes, and follow-up dates.
- Open WhatsApp to reply; reading the dashboard does not mark messages read in WhatsApp.
- Use an optional AI assistant to search history and manage CRM records.
- Link WhatsApp as a companion device to download attachments on demand.
- Optionally let the AI assistant send plain-text email through Himalaya.

WhatsApp history is read-only in the dashboard. CRM changes are stored separately. The archive importer, `wacrawl`, refreshes the local history; linking a device for attachments does not replace the archive.

## Requirements

- **Bun** installed and available on your `PATH`. Bun is required for the backend's `bun:sqlite` support.
- **macOS with WhatsApp Desktop** and local message history for the standard import workflow.
- **Homebrew** to install `wacrawl`, or an existing compatible `wacrawl` SQLite archive.

AI credentials, Himalaya, and phone pairing are optional; they are not required to browse an existing archive or use the CRM.

## Installation

### 1. Get the source

Clone this repository using its GitHub **Code** menu, then open a terminal in the checkout:

```sh
cd WhatsDash
bun install --frozen-lockfile
```

### 2. Set up the archive importer

For importing WhatsApp Desktop history on this Mac:

```sh
brew install openclaw/tap/wacrawl
```

If you already have a compatible archive, set `WACRAWL_DB` to its path in `.env.local` instead:

```dotenv
WACRAWL_DB=/absolute/path/to/wacrawl.db
```

The default archive location is `~/.wacrawl/wacrawl.db`.

### 3. Build and start

```sh
bun run build
bun run start
```

Open **http://127.0.0.1:3000**.

On first launch, choose **Import WhatsApp** to import local history. Use **Sync WhatsApp** for a manual refresh. When `wacrawl` is on `PATH`, the server also attempts to sync every 60 seconds.

If importing fails, check that WhatsApp Desktop has local history and that `wacrawl` can access its storage and is bound to the intended account.

### Docker

Run `docker compose up --build` and open **http://127.0.0.1:3000**. The container reads the existing archive from `~/.wacrawl` and stores CRM data and linked-device files in `./data`. Optional AI settings in `.env.local` are passed to the container; container data paths are configured in `compose.yaml`.

The image includes `wacrawl` and mounts the macOS WhatsApp Desktop data directory read-only for imports and sync. WhatsApp Desktop must already be installed, and Docker must have permission to read that directory. If you change the WhatsApp source path in `compose.yaml`, keep the container path the same as the host path: wacrawl checks it against the existing archive’s source binding. The archive directory is writable for imports and SQLite WAL sidecars; the app attaches the archive read-only. Himalaya is not included, so email sending is unavailable in the supplied image.

## Configuration

Bun automatically loads `.env.local` from the project directory. Create it only for settings you need to override, then restart the server after changing it.

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `3000` | HTTP port. |
| `HOST` | `127.0.0.1` | HTTP bind address; Docker sets this to `0.0.0.0`. |
| `WACRAWL_DB` | `~/.wacrawl/wacrawl.db` | WhatsApp history archive. |
| `WACRAWL_SOURCE` | Unset | Optional WhatsApp Desktop source directory passed to `wacrawl`. |
| `CRM_DB` | `./data/crm.sqlite` | SQLite database for CRM records and saved agent sessions. |
| `WHATSAPP_DATA_DIR` | `./data/whatsapp` | Linked-device credentials, message metadata, and downloaded media. |
| `OPENAI_API_KEY` | Unset | AI provider API key. |
| `OPENAI_BASE_URL` | Unset | OpenAI-compatible API base URL. |
| `OPENAI_MODEL` | Unset | Model identifier supported by your provider. |
| `HIMALAYA_FROM` | Unset | Sender email address for the assistant's email tool. |
| `HIMALAYA_ACCOUNT` | Himalaya's default account | Optional Himalaya account name. |
| `HIMALAYA_CONFIG` | Himalaya's default config | Optional Himalaya configuration path. |

Relative data paths resolve from the directory where you start the server.

### Optional AI assistant

Set all three AI variables in `.env.local`:

```dotenv
OPENAI_API_KEY=your-api-key
OPENAI_BASE_URL=https://api.openai.com/v1
OPENAI_MODEL=your-model-id
```

Use a model and provider that support **Chat Completions and tool calling**. Credentials remain server-side. Conversation content retrieved for assistant requests is sent to the configured model provider.

The assistant supports dashboard-wide work and context scoped to selected conversations. It can retrieve history and update CRM information, but WhatsApp replies are handed off to WhatsApp.

### Optional email sending

Install the Himalaya CLI, configure a working sending account, and make `himalaya` available on `PATH`. Keep mail credentials in Himalaya's configuration. Then add your sender settings:

```dotenv
HIMALAYA_FROM=you@example.com
HIMALAYA_ACCOUNT=work
```

`HIMALAYA_ACCOUNT` is optional. Failed sends are not automatically retried because delivery may already have occurred.

### Optional attachment downloads

1. Select **ربط واتساب لتنزيل المرفقات** in the sidebar.
2. Choose **ربط واتساب** and scan the QR code from your phone: **Settings → Linked devices → Link a device**.
3. Link the same WhatsApp account as the archive, open a conversation, and choose **تنزيل المرفق** on a supported message.

Downloaded files remain available offline. New downloads require a connected device session, and old or expired media may be unavailable. Each retrieval is limited to 100 MB and 60 seconds.

See [WHATSAPP.md](WHATSAPP.md) for storage, unlinking, history limitations, and download behavior.

## Data storage

| Location | Contents |
| --- | --- |
| `~/.wacrawl/wacrawl.db` | Imported WhatsApp history, read by the dashboard. |
| `./data/crm.sqlite` | CRM records and saved agent sessions. |
| `./data/whatsapp/` | Linked-device session and cached attachments. |

Preserve these locations to retain history, CRM work, and the linked-device session across restarts. Run one dashboard process per linked-device directory. The repository ignores `data/` and local environment files.

## Development

```sh
bun run dev
```

This builds the frontend once and watches the server. After changing frontend files, run `bun run build` again and refresh the browser; there is no frontend hot reload.

Run the project checks:

```sh
bun run check && bun run test && bun run build
```

Tests use temporary SQLite databases and fake model/WhatsApp services; real API keys and WhatsApp pairing are not required. One network regression test deliberately waits 18 seconds to verify streaming timeout behavior.

### Repository layout

| Path | Responsibility |
| --- | --- |
| `server.ts` | Local HTTP server, REST routes, static files, and archive sync. |
| `store.ts` | SQLite queries, validation, and CRM persistence. |
| `agent.ts` | AI provider integration, streaming responses, and assistant tools. |
| `linked-device.ts` | WhatsApp pairing, session persistence, and media retrieval. |
| `public/` | Frontend source, styles, and brand assets. |
| `build.ts` | Frontend bundling and static asset copying into `dist/`. |
| `*.test.ts` | Backend and integration regression tests. |

Edit frontend source in `public/`; `dist/` is generated by the build.
