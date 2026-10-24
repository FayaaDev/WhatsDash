import { Database } from "bun:sqlite";
import { mkdirSync, existsSync } from "node:fs";
import { rm, rename } from "node:fs/promises";
import { resolve, join } from "node:path";
import { createHash } from "node:crypto";
import makeWASocket, { Browsers, BufferJSON, DisconnectReason, initAuthCreds, proto, jidNormalizedUser, normalizeMessageContent, downloadMediaMessage, type AuthenticationState, type SignalDataTypeMap, type WAMessage, type WAMessageKey, type WASocket, type SocketConfig } from "@whiskeysockets/baileys";
import QRCode from "qrcode";
import type { MediaMessage, Store } from "./store";

export class MediaError extends Error {
  constructor(message: string, public status = 409, public code = "media_unavailable") { super(message); }
}
type Status = { state: "disconnected" | "connecting" | "pairing" | "connected" | "reconnecting" | "error"; qr: string | null; error?: string };
type Socket = Pick<WASocket, "ev" | "user" | "end" | "logout" | "fetchMessageHistory" | "updateMediaMessage">;
type Dependencies = {
  qr: (value: string) => Promise<string>;
  socket: (config: Partial<SocketConfig> & { auth: AuthenticationState }) => Socket;
  download: (message: WAMessage, socket: Socket, signal: AbortSignal) => Promise<AsyncIterable<Uint8Array>>;
  timeout: number;
  historyWait: number;
};
const noop = () => {};
const logger = { level: "silent", child: () => logger, trace: noop, debug: noop, info: noop, warn: noop, error: noop };
const defaults: Dependencies = {
  qr: value => QRCode.toDataURL(value),
  socket: config => makeWASocket(config),
  download: (message, socket, signal) => downloadMediaMessage(message, "stream", { options: { signal } }, { logger, reuploadRequest: m => socket.updateMediaMessage(m) }),
  timeout: 60_000, historyWait: 12_000,
};
const stringify = (value: unknown) => JSON.stringify(value, BufferJSON.replacer);
const parse = (value: string) => JSON.parse(value, BufferJSON.reviver);
const hash = (value: string) => createHash("sha256").update(value).digest("hex");
export const accountFingerprint = (jid: string) => `wa-account:${hash(`account-jid\0${jidNormalizedUser(jid).toLowerCase()}`)}`;
function keyOf(row: { msg_id: string; from_me: number; sender_jid: string | null }, jid: string): WAMessageKey {
  return { remoteJid: jid, id: row.msg_id, fromMe: !!row.from_me, ...(jid.endsWith("@g.us") && !row.from_me && row.sender_jid ? { participant: row.sender_jid } : {}) };
}
export function mediaDetails(message: WAMessage) {
  const content = normalizeMessageContent(message.message);
  const media = content?.imageMessage || content?.videoMessage || content?.audioMessage || content?.documentMessage || content?.stickerMessage;
  if (!media || !media.mediaKey || !(media.directPath || media.url)) throw new MediaError("Download metadata is unavailable for this message. Sync history from your phone and try again.", 409, "metadata_unavailable");
  const mime = media.mimetype?.split(";")[0]?.toLowerCase() || "application/octet-stream";
  const type = /^[a-z0-9!#$&^_.+-]+\/[a-z0-9!#$&^_.+-]+$/.test(mime) ? mime : "application/octet-stream";
  const extension: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "video/mp4": "mp4", "audio/ogg": "ogg", "audio/mpeg": "mp3", "audio/mp4": "m4a", "application/pdf": "pdf" };
  const raw = ("fileName" in media ? media.fileName : null) || `whatsapp-${message.key.id || "media"}.${extension[type] || "bin"}`;
  const filename = raw.normalize("NFKC").replace(/[\\/\x00-\x1f\x7f<>:"|?*]/g, "_").replace(/^\.+/, "").trim().slice(0, 150) || "whatsapp-media.bin";
  return { filename, mime: type };
}

export class LinkedDevice {
  private db: Database;
  private socket?: Socket;
  private state: Status = { state: "disconnected", qr: null };
  private deps: Dependencies;
  private generation = 0;
  private stopped = true;
  private attempts = 0;
  private reconnect?: ReturnType<typeof setTimeout>;
  private disconnecting?: Promise<Status>;
  private jobs = new Map<string, Promise<{ url: string; filename: string }>>();
  private controllers = new Set<AbortController>();
  private cache: string;
  constructor(private store: Pick<Store, "mediaMessage">, dataDir = process.env.WHATSAPP_DATA_DIR || "./data/whatsapp", deps: Partial<Dependencies> = {}) {
    const dir = resolve(dataDir);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    this.cache = join(dir, "media"); mkdirSync(this.cache, { recursive: true, mode: 0o700 });
    this.db = new Database(join(dir, "linked.sqlite"), { create: true });
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS auth (id TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS messages (jid TEXT NOT NULL,id TEXT NOT NULL,from_me INTEGER NOT NULL,participant TEXT NOT NULL,ts INTEGER NOT NULL,raw TEXT NOT NULL,PRIMARY KEY(jid,id,from_me,participant));
      CREATE INDEX IF NOT EXISTS messages_stanza ON messages(id,from_me);
      CREATE TABLE IF NOT EXISTS downloads (id TEXT PRIMARY KEY,filename TEXT NOT NULL,mime TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS aliases (lid TEXT PRIMARY KEY,pn TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS settings (id TEXT PRIMARY KEY,value TEXT NOT NULL);`);
    this.deps = { ...defaults, ...deps };
  }
  status(): Status { return { ...this.state }; }
  private authGet(id: string) { const row = this.db.query("SELECT value FROM auth WHERE id=?").get(id) as { value: string } | null; return row ? parse(row.value) : null; }
  private authSet(id: string, value: unknown) {
    if (value == null) this.db.query("DELETE FROM auth WHERE id=?").run(id);
    else this.db.query("INSERT OR REPLACE INTO auth VALUES(?,?)").run(id,stringify(value));
  }
  async resume() {
    if (this.authGet("creds")?.me?.id) await this.connect();
  }
  async connect() {
    if (this.disconnecting) {
      const generation = this.generation;
      await this.disconnecting;
      if (generation !== this.generation) return this.status();
    }
    if (!this.stopped && ["connected", "connecting", "pairing", "reconnecting"].includes(this.state.state)) return this.status();
    clearTimeout(this.reconnect);
    ++this.generation;
    void this.socket?.end(undefined).catch(noop); this.socket = undefined;
    this.stopped = false; this.attempts = 0;
    this.open();
    return this.status();
  }
  private fail() {
    this.stopped = true; ++this.generation; clearTimeout(this.reconnect);
    void this.socket?.end(undefined).catch(noop); this.socket = undefined;
    this.state = { state: "error", qr: null, error: "WhatsApp connection failed. Try connecting again." };
  }
  private open() {
    if (this.stopped) return;
    const generation = ++this.generation;
    this.state = { state: this.attempts ? "reconnecting" : "connecting", qr: null };
    try {
      const creds = this.authGet("creds") || initAuthCreds();
      const auth: AuthenticationState = { creds, keys: {
        get: async (type, ids) => {
          const result: { [id: string]: SignalDataTypeMap[typeof type] } = {};
          if (generation !== this.generation) return result;
          for (const id of ids) {
            let value = this.authGet(`${type}:${id}`);
            if (type === "app-state-sync-key" && value) value = proto.Message.AppStateSyncKeyData.fromObject(value);
            if (value) result[id] = value;
          }
          return result;
        },
        set: async data => {
          if (generation !== this.generation) return;
          this.db.transaction(() => { for (const [type, entries] of Object.entries(data)) for (const [id, value] of Object.entries(entries || {})) this.authSet(`${type}:${id}`,value); })();
        },
      } };
      const socket = this.deps.socket({ auth, logger, browser: Browsers.macOS("Chrome"), syncFullHistory: true, markOnlineOnConnect: false, shouldSyncHistoryMessage: () => true, connectTimeoutMs: 20_000, defaultQueryTimeoutMs: 20_000,
        getMessage: async key => generation === this.generation ? this.find(key)?.message || undefined : undefined });
      this.socket = socket;
      // Event callbacks consume every rejection; raw library errors never reach logs/API.
      const handle = (work: () => void | Promise<void>) => { void Promise.resolve().then(() => { if (generation === this.generation) return work(); }).catch(() => { if (generation === this.generation) this.fail(); }); };
      socket.ev.on("creds.update", update => handle(() => { Object.assign(creds,update); this.authSet("creds",creds); }));
      socket.ev.on("messaging-history.set", data => handle(() => { for (const mapping of data.lidPnMappings || []) this.alias(mapping.lid,mapping.pn); this.ingest(data.messages); }));
      socket.ev.on("lid-mapping.update", mapping => handle(() => this.alias(mapping.lid,mapping.pn)));
      socket.ev.on("messages.upsert", data => handle(() => this.ingest(data.messages)));
      socket.ev.on("messages.update", updates => handle(() => {
        for (const { key, update } of updates) {
          const previous = this.find(key);
          if (previous) this.ingest([{ ...previous, ...update, key: previous.key }]);
        }
      }));
      let connectionRevision = 0;
      socket.ev.on("connection.update", update => handle(async () => {
        const revision = ++connectionRevision;
        if (update.qr) {
          const qr = await this.deps.qr(update.qr);
          if (generation !== this.generation || revision !== connectionRevision) return;
          this.state = { state: "pairing", qr };
        }
        if (update.connection === "open") {
          this.state = { state: "connected", qr: null }; this.attempts = 0;
          this.authSet("creds",creds);
          this.verifyAccount();
        }
        if (update.connection === "close") {
          ++this.generation;
          this.socket = undefined;
          const code = (update.lastDisconnect?.error as { output?: { statusCode?: number } } | undefined)?.output?.statusCode;
          if (code === DisconnectReason.loggedOut || code === DisconnectReason.badSession || code === DisconnectReason.connectionReplaced) {
            await this.disconnect(false); return;
          }
          if (++this.attempts > 6) { this.stopped = true; this.fail(); return; }
          this.state = { state: "reconnecting", qr: null };
          this.reconnect = setTimeout(() => this.open(), Math.min(1000 * 2 ** (this.attempts - 1), 30_000));
        }
      }));
    } catch { this.stopped = true; this.fail(); }
  }
  private verifyAccount(row?: MediaMessage) {
    const jid = this.socket?.user?.id;
    const previous = this.db.query("SELECT value FROM settings WHERE id='account'").get() as { value: string } | null;
    const account = jid ? accountFingerprint(jid) : previous?.value;
    if (!account) throw new MediaError("Connect WhatsApp before downloading media.", 409, "not_connected");
    if (previous && previous.value !== account) {
      this.db.exec("DELETE FROM messages; DELETE FROM downloads; DELETE FROM aliases;");
      // Old files are unaddressable after their cache records are removed.
    }
    this.db.query("INSERT OR REPLACE INTO settings VALUES('account',?)").run(account);
    if (row?.account?.startsWith("wa-account:") && row.account !== account) throw new MediaError("The linked WhatsApp account does not match this archive. Disconnect and link the archive's account.", 409, "account_mismatch");
  }
  private ingest(messages: WAMessage[]) {
    this.db.transaction(() => {
      for (const message of messages) {
        const { remoteJid: jid, id, fromMe, participant } = message.key;
        if (!jid || !id) continue;
        if (message.key.remoteJidAlt) this.alias(jid,message.key.remoteJidAlt);
        if (participant && message.key.participantAlt) this.alias(participant,message.key.participantAlt);
        if (!message.message && this.find(message.key)?.message) continue;
        this.db.query("INSERT OR REPLACE INTO messages VALUES(?,?,?,?,?,?)").run(jidNormalizedUser(jid),id,Number(!!fromMe),participant ? jidNormalizedUser(participant) : "",Number(message.messageTimestamp || 0),stringify(message));
      }
    })();
  }
  private alias(a: string, b: string) {
    a = jidNormalizedUser(a); b = jidNormalizedUser(b);
    const lid = a.endsWith("@lid") ? a : b;
    const pn = a.endsWith("@s.whatsapp.net") ? a : b;
    if (lid.endsWith("@lid") && pn.endsWith("@s.whatsapp.net")) this.db.query("INSERT OR REPLACE INTO aliases VALUES(?,?)").run(lid,pn);
  }
  private sameJid(a: string, b: string) {
    a = jidNormalizedUser(a); b = jidNormalizedUser(b);
    return a === b || !!this.db.query("SELECT 1 FROM aliases WHERE (lid=? AND pn=?) OR (lid=? AND pn=?)").get(a,b,b,a);
  }
  private find(key: WAMessageKey): WAMessage | null {
    if (!key.remoteJid || !key.id) return null;
    const remote = jidNormalizedUser(key.remoteJid);
    const rows = this.db.query(`SELECT raw FROM messages WHERE id=? AND from_me=? AND
      (jid=? OR jid IN (SELECT lid FROM aliases WHERE pn=?) OR jid IN (SELECT pn FROM aliases WHERE lid=?))`).all(key.id,Number(!!key.fromMe),remote,remote,remote) as { raw: string }[];
    const messages = rows.map(row => parse(row.raw) as WAMessage).filter(message => !key.participant || this.sameJid(message.key.participant || "",key.participant));
    const first = messages[0];
    if (!first || !messages.every(message => this.sameJid(first.key.participant || "",message.key.participant || ""))) return null;
    return messages.find(message => message.message) || first;
  }
  private lookup(jid: string, eventId: string) {
    const row = this.store.mediaMessage(jid,eventId);
    if (!row) throw new MediaError("Message not found or no longer available.",404,"message_not_found");
    return row;
  }
  private findMedia(row: MediaMessage) {
    const message = this.find(keyOf({ ...row, msg_id: row.msg_id! },row.jid));
    if (!message) return null;
    try { mediaDetails(message); return message; }
    catch (error) { if (error instanceof MediaError) return null; throw error; }
  }
  private cacheId(row: MediaMessage) { return hash(`${row.jid}\0${row.event_id}\0${row.msg_id || ""}`); }
  private cached(row: MediaMessage) {
    const id = this.cacheId(row);
    const metadata = this.db.query("SELECT filename,mime FROM downloads WHERE id=?").get(id) as { filename: string; mime: string } | null;
    const path = join(this.cache,id);
    return metadata && existsSync(path) ? { ...metadata, path } : null;
  }
  async prepare(jid: string, eventId: string) {
    const row = this.lookup(jid,eventId);
    this.verifyAccount(row);
    const cached = this.cached(row);
    if (cached) return { url: `/api/chats/${encodeURIComponent(row.jid)}/messages/${encodeURIComponent(row.event_id)}/download`, filename: cached.filename };
    if (this.state.state !== "connected") throw new MediaError("Connect WhatsApp before downloading media.",409,"not_connected");
    const id = this.cacheId(row), existing = this.jobs.get(id);
    if (existing) return existing;
    const result = this.prepareMedia(row).finally(() => this.jobs.delete(id));
    this.jobs.set(id,result);
    return result;
  }
  private async prepareMedia(row: MediaMessage) {
    const url = `/api/chats/${encodeURIComponent(row.jid)}/messages/${encodeURIComponent(row.event_id)}/download`;
    if (!row.msg_id) throw new MediaError("This archive has no WhatsApp stanza ID for this message.",409,"metadata_unavailable");
    const socket = this.socket!, generation = this.generation;
    const controller = new AbortController(); this.controllers.add(controller);
    const timer = setTimeout(() => controller.abort(),this.deps.timeout);
    const aborted = new Promise<never>((_, reject) => controller.signal.addEventListener("abort",() => reject(new MediaError("Media preparation timed out or was interrupted. Try again.",504,"download_timeout")),{ once: true }));
    const path = join(this.cache,this.cacheId(row)), partial = `${path}.${crypto.randomUUID()}.part`;
    const work = async () => {
      let message = this.findMedia(row);
      if (!message && row.anchor) {
        await Promise.race([socket.fetchMessageHistory(50,keyOf(row.anchor,row.jid),row.anchor.ts),aborted]);
        const until = Date.now() + this.deps.historyWait;
        do {
          await Promise.race([Bun.sleep(Math.min(100, this.deps.historyWait)),aborted]);
          if (controller.signal.aborted || generation !== this.generation) throw new MediaError("Download interrupted.",409);
          message = this.findMedia(row);
          if (message) break;
        } while (Date.now() < until);
      }
      if (!message) throw new MediaError("Download metadata is unavailable. WhatsApp has not supplied this older message's media keys.",409,"metadata_unavailable");
      let stream: AsyncIterable<Uint8Array>;
      try { stream = await this.deps.download(message,socket,controller.signal); }
      catch (error) {
        const failure = error as { status?: number; output?: { statusCode?: number } } | null;
        if ((failure?.status ?? failure?.output?.statusCode) !== 403) throw error;
        if (controller.signal.aborted || generation !== this.generation) throw new MediaError("Download interrupted.",409);
        try {
          // Stored protobuf JSON encodes media keys as base64; renewal needs bytes.
          message = await socket.updateMediaMessage(proto.WebMessageInfo.fromObject(message) as WAMessage);
        } catch {
          throw new MediaError("WhatsApp could not refresh this attachment's download metadata. Check the linked-device connection and try again.",502,"metadata_refresh_failed");
        }
        if (controller.signal.aborted || generation !== this.generation) throw new MediaError("Download interrupted.",409);
        this.ingest([message]);
        stream = await this.deps.download(message,socket,controller.signal);
      }
      const details = mediaDetails(message);
      if (controller.signal.aborted || generation !== this.generation) throw new MediaError("Download interrupted.",409);
      const writer = Bun.file(partial).writer();
      try {
        let size = 0;
        for await (const chunk of stream) {
          if (controller.signal.aborted || generation !== this.generation) throw new MediaError("Download interrupted.",409);
          size += chunk.byteLength;
          if (size > 100 * 1024 * 1024) throw new MediaError("This file exceeds the 100 MB download limit.",413,"file_too_large");
          writer.write(chunk);
        }
        await writer.end();
      } catch (error) { await Promise.resolve(writer.end()).catch(noop); throw error; }
      if (controller.signal.aborted || generation !== this.generation) throw new MediaError("Download interrupted.",409);
      await rename(partial,path);
      if (controller.signal.aborted || generation !== this.generation) { await rm(path,{ force: true }); throw new MediaError("Download interrupted.",409); }
      this.db.query("INSERT OR REPLACE INTO downloads VALUES(?,?,?)").run(this.cacheId(row),details.filename,details.mime);
      return { url, filename: details.filename };
    };
    // Cleanup belongs to the underlying work, including when a timeout wins the race.
    const running = work().finally(async () => { this.controllers.delete(controller); await rm(partial,{ force: true }); });
    try { return await Promise.race([running,aborted]); }
    catch (error) {
      if (error instanceof MediaError) throw error;
      throw new MediaError("Attachment retrieval failed; availability could not be confirmed. Check the linked-device connection, open the video or file on your phone, and try again.",502,"download_failed");
    } finally { clearTimeout(timer); }
  }
  download(jid: string, eventId: string) {
    const row = this.lookup(jid,eventId);
    this.verifyAccount(row);
    const cached = this.cached(row);
    if (!cached) throw new MediaError("Prepare the download first.",409,"download_not_prepared");
    return new Response(Bun.file(cached.path), { headers: { "Content-Type": cached.mime, "Content-Disposition": `attachment; filename="${cached.filename.replace(/[^\x20-\x7e]/g,"_")}"; filename*=UTF-8''${encodeURIComponent(cached.filename).replace(/['()]/g,c => `%${c.charCodeAt(0).toString(16)}`)}`, "X-Content-Type-Options": "nosniff", "Cache-Control": "no-store" } });
  }
  disconnect(logout = true): Promise<Status> {
    if (!this.disconnecting) this.disconnecting = this.clearSession(logout).finally(() => { this.disconnecting = undefined; });
    return this.disconnecting;
  }
  private async clearSession(logout: boolean) {
    this.stopped = true; ++this.generation; clearTimeout(this.reconnect);
    const generation = this.generation;
    this.state = { state: "disconnected", qr: null };
    for (const controller of this.controllers) controller.abort();
    const socket = this.socket; this.socket = undefined;
    if (socket) {
      if (logout) await Promise.race([socket.logout().catch(noop),Bun.sleep(2000)]);
      await socket.end(undefined).catch(noop);
    }
    if (generation !== this.generation) return this.status();
    this.db.exec("DELETE FROM auth; DELETE FROM messages; DELETE FROM downloads; DELETE FROM aliases; DELETE FROM settings; PRAGMA wal_checkpoint(TRUNCATE);");
    await rm(this.cache,{ recursive: true, force: true }); mkdirSync(this.cache,{ recursive: true, mode: 0o700 });
    return this.status();
  }
  close() {
    this.stopped = true; ++this.generation; clearTimeout(this.reconnect);
    for (const controller of this.controllers) controller.abort();
    void this.socket?.end(undefined).catch(noop); this.db.close();
  }
}
