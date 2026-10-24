# Linked-device attachment downloads

Run `bun install --frozen-lockfile`, then `bun run build` and `bun run start`.

1. Choose **ربط واتساب لتنزيل المرفقات** in the sidebar.
2. Choose **ربط واتساب**, then scan the QR code from WhatsApp on your phone: **Settings → Linked devices → Link a device**. Link the account used by your local archive.
3. Open a conversation and choose **تنزيل المرفق** on an image, video, document, sticker, or voice/audio message.

The linked device uses Baileys to receive media metadata and retrieve attachments on demand. Conversation history still comes from the read-only wacrawl archive. Linking does not mark messages read or send chat messages. History requests and media-renewal requests may be sent to your phone when needed.

## Storage and lifecycle

- `WHATSAPP_DATA_DIR` defaults to `./data/whatsapp`, which is ignored by Git. It contains `linked.sqlite` (credentials, encryption keys, received message metadata, account aliases, download records) and `media/` (downloaded files).
- Preserve this directory to resume the connection after restarting. Only previously registered sessions resume automatically; a new session requires the pairing button.
- Cached downloads remain available while offline. New retrieval requires a connected session.
- **إلغاء الربط وحذف التنزيلات المحلية** logs out and removes the locally stored session, message metadata, and cached downloads. It leaves the wacrawl archive and CRM intact.
- Run one dashboard process per linked-device directory.

## Availability

Downloads use the archive's `msg_id` WhatsApp stanza ID, not its `event_id` (`wa:<source_pk>`). Archives without stanza IDs need importing with a current wacrawl version. The linked account is checked against the archive account fingerprint when that fingerprint is available.

New-device history is limited by what WhatsApp supplies. The dashboard requests earlier history when it has a newer archived message to use as an anchor, but cannot reconstruct absent media keys or guarantee retrieval of old/expired attachments. A missing attachment reports its status; opening the conversation on your phone and retrying may help, or the sender may need to resend it.

Each retrieval is limited to 100 MB and 60 seconds, including a short wait for history. Concurrent requests for the same attachment share one download. Originals are downloaded without transcoding.

## Asking the assistant for an attachment

Ask for a video, image, file or voice note from a conversation. The assistant can search by attachment type, including messages without captions, and prepare a download using the linked device. Successful retrieval adds a download button to its response, retained in saved sessions. Context restrictions apply to both attachment search and retrieval.

The assistant retrieves the original file; this does not analyze video frames or transcribe audio. If WhatsApp has not supplied an older message's media keys, the assistant reports that retrieval failure.

## Verification

`bun run check && bun run test && bun run build` runs TypeScript checks, offline regression tests with fake WhatsApp sockets and isolated databases, and the frontend build. Real account pairing and retrieval require scanning the QR code with your phone.
