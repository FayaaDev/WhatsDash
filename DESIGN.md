---
name: WhatsDash / ManFath
colors:
  canvas: "#fafbf9"
  ink: "#172421"
  primary: "#173f39"
  muted: "#59645f"
  divider: "#d5dcd7"
  soft: "#e6eee8"
---

# WhatsDash Design

## Delivered Workspace

Local WhatsApp archive and customer-support CRM in a ChatGPT-style Arabic workspace. Vanilla TypeScript, Shoelace web components, and Lucide outline icons retain the existing ManFath identity; no dependencies were added for this UI.

- **Physical left sidebar:** 300px on desktop, with the new-session action, saved assistant sessions, then WhatsApp chat search, status/type filters, and chat list. Archive connection status, WhatsApp sync, and sync time sit together at the bottom. Sessions sit above chat search; the sidebar has no corner logo.
- **Central workspace:** either the selected read-only WhatsApp archive or the AI thread. The agent composer stays at the bottom in both views, with context chips, @mention picker, send/stop controls, streaming progress, errors, and save retry. Source buttons open archive conversations.
- **Physical right CRM drawer:** the three-dot details action opens an on-demand Shoelace drawer opposite the sidebar. It contains status, priority, calendar follow-up, free-text assignee, tags, and internal notes. Multiple context chats can be inspected through a chat picker. Field changes save immediately; notes use an explicit add action.

## Visual System

| Role | Delivered value |
| --- | --- |
| Canvas / white composer | `#fafbf9` / `#ffffff` |
| Ink / muted text | `#172421` / `#59645f` |
| Teal primary / primary shades | `#173f39` / `#275c51`, `#12332e` |
| Sidebar, user turns, context chips | `#e6eee8` |
| Active/hover rows | `#d5e3d9` |
| Dividers / field borders | `#d5dcd7` / `#b8c3bc` |
| Focus / text selection / agent error | `#276c60` / `#cce2d8` / `#8b2929` |

Flat surfaces, thin dividers, restrained teal actions, 6px control/row corners, and 12px composer/user-turn corners keep the interface quiet. The AI reading column is at most 760px; the composer wrapper is at most 808px. Desktop thread gutters are 24px; assistant text uses a relaxed 1.85 line-height. Base text is 14px, the desktop title 19px, and the welcome heading 30px.

Typography uses `"ManFath Digits", "ManFath Text"`: Thmanyah Sans Bold (700) first, restricted to Western digits `U+0030-0039`, then Arsenica Arabic Antiqua Demibold (600) for text. Do not substitute Arial or let Arsenica render Western numeral placeholder outlines. Preserve the complete logo and its aspect ratio.

The document and working regions are Arabic RTL; the outer shell is LTR only to anchor the sidebar physically left. Customer names, messages, and agent content retain `dir="auto"`. Dynamic UI labels are translated without translating customer data. Shoelace controls inherit the font stack; keyboard focus, labelled controls, status/error announcements, a skip link, and reduced-motion support are retained.

## Context and Sessions

- With no context chips, the assistant can work across all chats. Selecting an archive chat starts with its stable WhatsApp `jid`; typing `@` or using the mention button adds named chats through a keyboard-accessible Shoelace picker. Names are display labels; stable IDs determine the context, with up to 20 chats.
- A nonempty selected/mentioned set restricts server tools to exactly those chats: summaries, conversation/message searches, history retrieval, CRM changes, and note changes. This is tool-enforced, not merely prompt guidance; there is no scope selector in the delivered UI.
- Changing context after a conversation has begun starts a fresh assistant session and preserves the old saved session. New-session and saved-session controls clear the agent input so drafts do not leak into another session.
- Sessions persist in the local CRM SQLite database, with messages and context IDs stored as bounded JSON: at most 200 user/assistant messages, 16,000 characters per message, and 48,000 total message characters. The frontend asks the user to start a new session before filling this budget, reserving room for the response; it does not silently discard the saved transcript. Model requests use a bounded recent-history window.
- Session persistence validates reference ID syntax without requiring an available archive or currently live referenced chats. Agent execution separately validates context IDs against live archive chats. Saved history therefore remains available even when its archive references cannot execute.

## Interaction and Data Boundaries

Empty archive/search/session states, loading, sync progress, connection failure, streaming failure, and cancellation are explicit. Enter sends, Shift+Enter inserts a newline, and Escape dismisses mentions/navigation. An unresolved mention must be selected or dismissed before sending.

The user turn is saved before model execution; completed or interrupted assistant text is saved afterward. A failed save offers **save-only retry**, without repeating the model request or CRM mutations. Cancellation can leave already-committed tool changes, so CRM views refresh even after interruption. Internal-note drafts are isolated per chat; a pending save does not erase newer draft text or replace another chat's inspector.

WhatsApp history remains read-only, with replies handed off to WhatsApp. CRM fields and notes are stored separately. The assistant can send plain-text email through the server's configured Himalaya account, but cannot send WhatsApp messages. Retrieved records go to the configured model provider; API credentials remain server-side. Bun streams NDJSON through the existing AI SDK integration, with agent idle timeout disabled. Display timestamps and relative agent dates use the server's IANA timezone; follow-ups remain `YYYY-MM-DD` calendar dates.

## Responsive Behavior

At 1000px and below the sidebar narrows to 280px. At 760px and below navigation becomes a physical-left overlay, opened from the header, up to 310px or 90vw wide. The central view fills the screen, the header compacts to 64px, and composer controls wrap. The CRM drawer remains on the opposite right, at most 360px or the viewport width. Independently scrolling lists/threads and wrapping content keep the bottom composer usable.

## Delivered Verification

- Recorded code checks: `bun run check && bun run test && bun run build` passed; **13 tests passed, 300 assertions**.
- Isolated browser fixture and fake-model verification covered successful turns, mentions and keyboard operation, SQLite persistence/reload, cancellation, save-only retry, agent/note draft isolation, and the pending-note-save draft race.
- Desktop **1440×900** and mobile **390×844** were checked without horizontal overflow. Rendered fonts were confirmed through CDP, including Arsenica text and Thmanyah Western digits, rather than relying on computed font-family alone.
