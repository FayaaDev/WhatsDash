import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { EventEmitter } from "node:events";
import { mkdtempSync, rmSync, readdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { proto, generateRegistrationNode, type WASocket, type WAMessage } from "@whiskeysockets/baileys";
import { DEFAULT_CONNECTION_CONFIG } from "@whiskeysockets/baileys/lib/Defaults/index.js";
import { LinkedDevice, MediaError, accountFingerprint, mediaDetails } from "./linked-device";
import { Store, type MediaMessage } from "./store";

const jid = "15550001@s.whatsapp.net";
const account = "15559999:2@s.whatsapp.net";
const row: MediaMessage = { jid, event_id: "wa:42", msg_id: "STANZA", from_me: 0, sender_jid: jid, ts: 100, media_title: null, account: accountFingerprint(account) };
const message: WAMessage = { key: { remoteJid: jid, id: "STANZA", fromMe: false }, messageTimestamp: 100,
  message: { documentMessage: { mediaKey: Buffer.from("secret-key"), directPath: "/encrypted-media", mimetype: "application/pdf", fileName: "../../receipt\r\n.pdf" } } };
const tick = () => Bun.sleep(10);
function fixture(options: Partial<NonNullable<ConstructorParameters<typeof LinkedDevice>[2]>> = {}, archiveRow: MediaMessage = row) {
  const dir = mkdtempSync(join(tmpdir(),"whatsdash-linked-"));
  const events = new EventEmitter();
  let config: Parameters<NonNullable<NonNullable<ConstructorParameters<typeof LinkedDevice>[2]>["socket"]>>[0];
  let downloads = 0, sockets = 0, history = 0;
  const socket = { ev: events as unknown as WASocket["ev"], user: { id: account }, end: async () => {}, logout: async () => {},
    fetchMessageHistory: async () => { history++; return "request"; }, updateMediaMessage: async (m: WAMessage) => m };
  const deps = { socket: (value: typeof config) => { sockets++; config = value; return socket; },
    download: async () => { downloads++; return (async function* () { yield Buffer.from("downloaded PDF"); })(); }, timeout: 1000, historyWait: 30, ...options };
  const store = { mediaMessage: (chat: string, event: string) => chat === archiveRow.jid && event === archiveRow.event_id ? archiveRow : null };
  let device = new LinkedDevice(store,dir,deps);
  return { dir, events, socket, get device() { return device; }, get downloads() { return downloads; }, get sockets() { return sockets; }, get history() { return history; },
    get config() { return config; },
    async open() { await device.connect(); events.emit("creds.update",{ me: { id: account } }); events.emit("connection.update",{ connection: "open" }); await tick(); },
    async ingest(m = message) { events.emit("messages.upsert",{ messages: [m], type: "notify" }); await tick(); },
    restart() { device.close(); device = new LinkedDevice(store,dir,deps); },
    close() { device.close(); rmSync(dir,{ recursive: true, force: true }); },
  };
}

test("explicit connection, QR status, persisted credentials resume, logout clears data and stops reconnect", async () => {
  const f = fixture();
  try {
    await f.device.resume(); expect(f.sockets).toBe(0);
    await f.device.connect(); expect(f.device.status().state).toBe("connecting");
    f.events.emit("connection.update",{ qr: "public-test-qr" }); await Bun.sleep(80);
    expect(f.device.status()).toMatchObject({ state: "pairing", qr: expect.stringContaining("data:image/png;base64,") });
    await f.open(); await f.ingest(); await f.device.prepare(jid,"wa:42");
    f.restart();
    expect(await f.device.download(jid,"wa:42").text()).toBe("downloaded PDF");
    await f.device.resume(); expect(f.sockets).toBe(2);
    await f.open();
    expect(await f.device.prepare(jid,"wa:42")).toMatchObject({ filename: expect.any(String) }); expect(f.downloads).toBe(1);
    f.events.emit("connection.update",{ connection: "close", lastDisconnect: { error: { output: { statusCode: 428 } } } }); await tick();
    expect(f.device.status().state).toBe("reconnecting");
    await f.device.disconnect(); expect(f.device.status()).toEqual({ state: "disconnected", qr: null });
    expect(readdirSync(join(f.dir,"media"))).toEqual([]);
    f.restart(); await f.device.resume(); expect(f.sockets).toBe(2);
    const db = new Database(join(f.dir,"linked.sqlite"));
    for (const table of ["auth","messages","downloads","aliases","settings"]) expect(db.query(`SELECT count(*) AS n FROM ${table}`).get()).toEqual({ n: 0 });
    db.close();
  } finally { f.close(); }
});

test("download is scoped, deduplicated and cache-only on GET with bounded attachment headers", async () => {
  const f = fixture();
  try {
    await expect(f.device.prepare(jid,"wa:42")).rejects.toMatchObject({ code: "not_connected" });
    await f.open();
    expect(() => f.device.download(jid,"wa:42")).toThrow("Prepare"); expect(f.downloads).toBe(0);
    await f.ingest();
    const results = await Promise.all([f.device.prepare(jid,"wa:42"),f.device.prepare(jid,"wa:42")]);
    expect(results[0]).toEqual(results[1]); expect(f.downloads).toBe(1);
    expect(results[0]!.url).toBe(`/api/chats/${encodeURIComponent(jid)}/messages/wa%3A42/download`);
    const response = f.device.download(jid,"wa:42");
    expect(await response.text()).toBe("downloaded PDF");
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-disposition")).toContain("attachment;");
    expect(response.headers.get("content-disposition")).not.toContain("\r");
    expect(results[0]!.filename).not.toContain("/");
    await expect(f.device.prepare("other", "wa:42")).rejects.toMatchObject({ status: 404 });
    await expect(f.device.prepare(jid, "STANZA")).rejects.toMatchObject({ status: 404 });
  } finally { f.close(); }
});

test("pairing advertises the accepted web-browser identity while requesting full history", async () => {
  const f = fixture();
  try {
    await f.device.connect();
    const payload = generateRegistrationNode(f.config.auth.creds,{ ...DEFAULT_CONNECTION_CONFIG, ...f.config });
    expect(payload.webInfo?.webSubPlatform).toBe(proto.ClientPayload.WebInfo.WebSubPlatform.WEB_BROWSER);
    const companion = proto.DeviceProps.decode(payload.devicePairingData!.deviceProps!);
    expect(companion.platformType).toBe(proto.DeviceProps.PlatformType.CHROME);
    expect(companion.requireFullSync).toBe(true);
  } finally { f.close(); }
});

test("a delayed QR cannot overwrite a newer connected state", async () => {
  let finish!: (qr: string) => void;
  const f = fixture({ qr: () => new Promise(resolve => { finish = resolve; }) });
  try {
    await f.device.connect();
    f.events.emit("connection.update",{ qr: "old-qr" }); await tick();
    await f.open();
    finish("data:image/png;base64,stale"); await tick();
    expect(f.device.status()).toEqual({ state: "connected", qr: null });
    expect(f.config.syncFullHistory).toBe(true);
  } finally { f.close(); }
});

test("message-less upserts preserve existing media keys", async () => {
  const f = fixture();
  try {
    await f.open(); await f.ingest();
    await f.ingest({ key: message.key, messageStubType: 2 });
    await expect(f.device.prepare(jid,"wa:42")).resolves.toHaveProperty("url");
    expect(f.downloads).toBe(1);
  } finally { f.close(); }
});

test("history fetch supplies real media keys; missing stanza metadata and mismatched accounts are explicit", async () => {
  const archiveRow = { ...row, anchor: { msg_id: "NEWER", from_me: 0, sender_jid: jid, ts: 101 } };
  const f = fixture({},archiveRow);
  try {
    await f.open();
    const promise = f.device.prepare(jid,"wa:42");
    await tick();
    f.events.emit("messaging-history.set",{ messages: [message] });
    await promise; expect(f.history).toBe(1);
    await f.device.disconnect(); await f.open();
    await expect(f.device.prepare(jid,"wa:42")).rejects.toMatchObject({ code: "metadata_unavailable" });
    archiveRow.msg_id = null as unknown as string;
    await expect(f.device.prepare(jid,"wa:42")).rejects.toMatchObject({ code: "metadata_unavailable" });
    archiveRow.account = accountFingerprint("199999@s.whatsapp.net");
    await expect(f.device.prepare(jid,"wa:42")).rejects.toMatchObject({ code: "account_mismatch" });
    expect(f.downloads).toBe(1);
  } finally { f.close(); }
});

test("updates replace raw media metadata, failures hide private errors, and downloads time out", async () => {
  const f = fixture({ download: async () => { throw new Error("private URL and media key"); } });
  try {
    await f.open(); await f.ingest({ ...message, message: { conversation: "pending" } });
    f.events.emit("messages.update",[{ key: message.key, update: { message: message.message } }]); await tick();
    await expect(f.device.prepare(jid,"wa:42")).rejects.toMatchObject({ code: "download_failed", status: 502 });
    try { await f.device.prepare(jid,"wa:42"); } catch (error) {
      expect(String(error)).not.toContain("private");
      expect(String(error)).not.toMatch(/expired|deleted|removed/i);
    }
  } finally { f.close(); }
  const timeout = fixture({ timeout: 20, download: async () => new Promise(() => {}) });
  try {
    await timeout.open(); await timeout.ingest();
    await expect(timeout.device.prepare(jid,"wa:42")).rejects.toMatchObject({ code: "download_timeout", status: 504 });
    expect(readdirSync(join(timeout.dir,"media"))).toEqual([]);
  } finally { timeout.close(); }
});

test("media renewal normalizes stored proto keys, persists refreshed metadata and caches the retry", async () => {
  const paths: (string | null | undefined)[] = [];
  const refreshed = proto.WebMessageInfo.fromObject(message) as WAMessage;
  refreshed.message!.documentMessage!.directPath = "/refreshed-media";
  let renewals = 0;
  const f = fixture({ download: async m => {
    paths.push(m.message?.documentMessage?.directPath);
    if (paths.length === 1) throw Object.assign(new Error("private media URL"),{ output: { statusCode: 403 } });
    return (async function* () { yield Buffer.from("renewed PDF"); })();
  } });
  f.socket.updateMediaMessage = async m => {
    renewals++;
    expect(m.message?.documentMessage?.mediaKey).toBeInstanceOf(Uint8Array);
    expect(Buffer.from(m.message!.documentMessage!.mediaKey!)).toEqual(Buffer.from("secret-key"));
    return refreshed;
  };
  try {
    await f.open(); await f.ingest(proto.WebMessageInfo.fromObject(message) as WAMessage);
    expect(typeof (await f.config.getMessage!(message.key))?.documentMessage?.mediaKey).toBe("string");
    const prepared = await f.device.prepare(jid,"wa:42");
    expect(await f.device.prepare(jid,"wa:42")).toEqual(prepared);
    expect(await f.device.download(jid,"wa:42").text()).toBe("renewed PDF");
    expect(paths).toEqual(["/encrypted-media","/refreshed-media"]); expect(renewals).toBe(1);
    f.restart(); await f.open();
    expect((await f.config.getMessage!(message.key))?.documentMessage?.directPath).toBe("/refreshed-media");
    expect(await f.device.prepare(jid,"wa:42")).toEqual(prepared); expect(paths).toHaveLength(2);
  } finally { f.close(); }
});

test("media renewal is bounded to one 403 retry and sanitizes renewal rejection", async () => {
  for (const scenario of ["second 403","non403","renewal rejected"]) {
    let downloads = 0, renewals = 0;
    const f = fixture({ download: async () => {
      downloads++;
      throw Object.assign(new Error("private URL and media key"),{ status: scenario === "non403" ? 500 : 403 });
    } });
    f.socket.updateMediaMessage = async m => {
      renewals++;
      if (scenario === "renewal rejected") throw new Error("private renewal URL and media key");
      return m;
    };
    try {
      await f.open(); await f.ingest();
      const error = await f.device.prepare(jid,"wa:42").catch(error => error);
      expect(error).toBeInstanceOf(MediaError);
      expect(error).toMatchObject({ code: scenario === "renewal rejected" ? "metadata_refresh_failed" : "download_failed", status: 502 });
      expect(String(error)).not.toContain("private"); expect(String(error)).not.toContain("media key");
      expect(downloads).toBe(scenario === "second 403" ? 2 : 1);
      expect(renewals).toBe(scenario === "non403" ? 0 : 1);
      expect(readdirSync(join(f.dir,"media"))).toEqual([]);
    } finally { f.close(); }
  }
});

test("media renewal timeout stays download_timeout and late renewal cannot persist after close", async () => {
  let finish!: (m: WAMessage) => void;
  let downloads = 0, renewals = 0;
  const f = fixture({ timeout: 20, download: async () => {
    downloads++;
    throw Object.assign(new Error("private media URL"),{ status: 403 });
  } });
  f.socket.updateMediaMessage = () => { renewals++; return new Promise(resolve => { finish = resolve; }); };
  try {
    await f.open(); await f.ingest(proto.WebMessageInfo.fromObject(message) as WAMessage);
    await expect(f.device.prepare(jid,"wa:42")).rejects.toMatchObject({ code: "download_timeout", status: 504 });
    expect(renewals).toBe(1);
    f.restart();
    const refreshed = proto.WebMessageInfo.fromObject(message) as WAMessage;
    refreshed.message!.documentMessage!.directPath = "/late-media";
    finish(refreshed); await tick(); await f.open();
    expect((await f.config.getMessage!(message.key))?.documentMessage?.directPath).toBe("/encrypted-media");
    expect(downloads).toBe(1); expect(readdirSync(join(f.dir,"media"))).toEqual([]);
    const db = new Database(join(f.dir,"linked.sqlite"),{ readonly: true });
    try { expect(db.query("SELECT count(*) AS n FROM downloads").get()).toEqual({ n: 0 }); }
    finally { db.close(); }
  } finally { f.close(); }
});

test("wrapped images, videos, voices, documents and stickers retain downloadable metadata", () => {
  for (const kind of ["imageMessage","videoMessage","audioMessage","documentMessage","stickerMessage"]) {
    const content = { [kind]: { mediaKey: Buffer.from("key"), directPath: "/media", mimetype: "audio/ogg; codecs=opus", ptt: true, fileName: "x".repeat(300) } };
    const details = mediaDetails({ ...message, message: { ephemeralMessage: { message: content } } });
    expect(details.mime).toBe("audio/ogg"); expect(details.filename.length).toBeLessThanOrEqual(150);
  }
  expect(() => mediaDetails({ ...message, message: { imageMessage: { url: "no-key" } } })).toThrow(MediaError);
});

test("LID/phone aliases match archive stanzas and group sender identities without crossing chats", async () => {
  const f = fixture();
  try {
    await f.open();
    await f.ingest({ ...message, key: { ...message.key, remoteJid: "1234@lid", remoteJidAlt: jid } });
    expect(await f.device.prepare(jid,"wa:42")).toHaveProperty("url");
  } finally { f.close(); }
  const group = { ...row, jid: "123@g.us" };
  const g = fixture({},group);
  try {
    await g.open();
    await g.ingest({ ...message, key: { ...message.key, remoteJid: group.jid, participant: "1234@lid", participantAlt: jid } });
    expect(await g.device.prepare(group.jid,"wa:42")).toHaveProperty("url");
    group.sender_jid = "wrong@s.whatsapp.net";
    await g.device.disconnect(); await g.open();
    await g.ingest({ ...message, key: { ...message.key, remoteJid: group.jid, participant: jid } });
    await expect(g.device.prepare(group.jid,"wa:42")).rejects.toMatchObject({ code: "metadata_unavailable" });
  } finally { g.close(); }
});

test("logout interrupts pending downloads and late media cannot repopulate the cache", async () => {
  let finish!: (value: AsyncIterable<Uint8Array>) => void;
  const f = fixture({ download: async () => new Promise(resolve => { finish = resolve; }) });
  try {
    await f.open(); await f.ingest();
    const preparation = f.device.prepare(jid,"wa:42");
    const rejected = expect(preparation).rejects.toMatchObject({ code: "download_timeout" });
    await tick(); await f.device.disconnect(); await rejected;
    finish((async function* () { yield Buffer.from("late media"); })()); await tick();
    expect(readdirSync(join(f.dir,"media"))).toEqual([]);
    const db = new Database(join(f.dir,"linked.sqlite"));
    expect(db.query("SELECT count(*) AS n FROM downloads").get()).toEqual({ n: 0 }); db.close();
  } finally { f.close(); }
});

test("a new connection waits for logout cleanup before creating its credentials", async () => {
  const f = fixture();
  let finish!: () => void;
  try {
    await f.open();
    f.socket.logout = () => new Promise<void>(resolve => { finish = resolve; });
    const disconnecting = f.device.disconnect();
    const connecting = f.device.connect();
    await tick(); expect(f.sockets).toBe(1);
    finish(); await disconnecting; await connecting;
    expect(f.sockets).toBe(2); expect(f.device.status().state).toBe("connecting");
  } finally { f.close(); }
});

test("timed-out work and socket callbacks cannot access SQLite after close", async () => {
  let finish!: (value: AsyncIterable<Uint8Array>) => void;
  const f = fixture({ timeout: 20, download: async () => new Promise(resolve => { finish = resolve; }) });
  try {
    await f.open(); await f.ingest();
    await expect(f.device.prepare(jid,"wa:42")).rejects.toMatchObject({ code: "download_timeout" });
    expect((f.device as any).controllers.size).toBe(1);
    f.restart();
    let consumed = false;
    finish((async function* () { consumed = true; yield Buffer.from("late media"); })());
    await f.config.auth.keys.set({ "session": { late: Buffer.from("late key") } });
    expect(await f.config.auth.keys.get("session",["late"])).toEqual({});
    expect(await f.config.getMessage!(message.key)).toBeUndefined();
    f.events.emit("messages.upsert",{ messages: [message], type: "notify" });
    f.events.emit("creds.update",{});
    await tick();
    expect(consumed).toBe(false);
    expect(readdirSync(join(f.dir,"media"))).toEqual([]);
    const db = new Database(join(f.dir,"linked.sqlite"));
    expect(db.query("SELECT count(*) AS n FROM downloads").get()).toEqual({ n: 0 }); db.close();
  } finally { f.close(); }
});

test("closing while logout is pending prevents later SQLite cleanup", async () => {
  const f = fixture();
  let finish!: () => void;
  try {
    await f.open();
    f.socket.logout = () => new Promise<void>(resolve => { finish = resolve; });
    const disconnecting = f.device.disconnect();
    const connecting = f.device.connect();
    f.restart();
    finish();
    await expect(disconnecting).resolves.toEqual({ state: "disconnected", qr: null });
    await expect(connecting).resolves.toEqual({ state: "disconnected", qr: null });
    expect(f.sockets).toBe(1);
  } finally { f.close(); }
});

test("prepared download response streams over HTTP with attachment and no-store headers", async () => {
  const f = fixture();
  const server = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    try { return req.method === "POST" ? Response.json(await f.device.prepare(jid,"wa:42")) : f.device.download(jid,"wa:42"); }
    catch (error) { if (error instanceof MediaError) return Response.json({ error: error.message, code: error.code },{ status: error.status }); throw error; }
  } });
  try {
    await f.open(); await f.ingest();
    const base = `http://127.0.0.1:${server.port}`;
    expect((await fetch(base)).status).toBe(409); expect(f.downloads).toBe(0);
    expect((await fetch(base,{ method: "POST" })).status).toBe(200);
    f.restart();
    expect(f.device.status().state).toBe("disconnected");
    expect((await fetch(base,{ method: "POST" })).status).toBe(200);
    expect(f.sockets).toBe(1);
    row.account = accountFingerprint("other@s.whatsapp.net");
    try {
      const mismatch = await fetch(base,{ method: "POST" });
      expect(mismatch.status).toBe(409);
      expect(await mismatch.json()).toHaveProperty("code","account_mismatch");
    } finally { row.account = accountFingerprint(account); }
    const response = await fetch(base);
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    expect(response.headers.get("content-disposition")).toContain("attachment;");
    expect(await response.text()).toBe("downloaded PDF"); expect(f.downloads).toBe(1);
  } finally { server.stop(true); f.close(); }
});

test("Store exact archive lookup uses msg_id, account binding and live chat scope, supports minimal schemas", () => {
  const dir = mkdtempSync(join(tmpdir(),"whatsdash-media-store-"));
  const archive = join(dir,"archive.sqlite");
  const db = new Database(archive);
  db.exec(`CREATE TABLE chats(jid TEXT,kind TEXT,deleted_at INTEGER,hidden INTEGER,removed INTEGER);
    CREATE TABLE messages(event_id TEXT,chat_jid TEXT,from_me INTEGER,ts INTEGER,media_title TEXT,deleted_at INTEGER);
    INSERT INTO chats VALUES('a','dm',NULL,0,0),('hidden','dm',NULL,1,0);
    INSERT INTO messages VALUES('wa:42','a',0,100,'receipt',NULL),('wa:43','hidden',0,100,'hidden',NULL),('dead','a',0,101,'dead',1);`);
  const store = new Store(archive,join(dir,"crm.sqlite"));
  try {
    expect(store.mediaMessage("a","wa:42")).toMatchObject({ msg_id: null, account: null });
    expect(store.mediaMessage("wrong","wa:42")).toBeNull(); expect(store.mediaMessage("hidden","wa:43")).toBeNull(); expect(store.mediaMessage("a","dead")).toBeNull();
    db.exec(`ALTER TABLE messages ADD COLUMN msg_id TEXT; ALTER TABLE messages ADD COLUMN sender_jid TEXT;
      UPDATE messages SET msg_id='STANZA',sender_jid='sender';
      CREATE TABLE sync_state(key TEXT,value TEXT); INSERT INTO sync_state VALUES('merge_account_identity','wa-account:hash');`);
    expect(store.mediaMessage("a","wa:42")).toMatchObject({ msg_id: "STANZA", sender_jid: "sender", account: "wa-account:hash" });
    expect(store.mediaMessage("a","STANZA")).toBeNull();
    expect(() => (store as any).db.exec("UPDATE archive.messages SET msg_id='changed'")).toThrow();
  } finally { store.close(); db.close(); rmSync(dir,{ recursive: true, force: true }); }
});

test("real HTTP server reports disconnected, refuses unprepared/missing downloads and clears session", async () => {
  const dir = mkdtempSync(join(tmpdir(),"whatsdash-linked-http-"));
  const listener = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = listener.port!; listener.stop(true);
  const archive = new Database(join(dir,"archive.sqlite"));
  archive.exec(`CREATE TABLE chats(jid TEXT,kind TEXT,deleted_at INTEGER,hidden INTEGER,removed INTEGER);
    CREATE TABLE messages(event_id TEXT,chat_jid TEXT,from_me INTEGER,ts INTEGER,media_title TEXT,deleted_at INTEGER);
    INSERT INTO chats VALUES('a','dm',NULL,0,0); INSERT INTO messages VALUES('wa:42','a',0,100,'receipt',NULL);`); archive.close();
  const child = Bun.spawn([process.execPath,"server.ts"], { cwd: import.meta.dir, env: { ...process.env, PORT: String(port), PATH: "", WACRAWL_DB: join(dir,"archive.sqlite"), CRM_DB: join(dir,"crm.sqlite"), WHATSAPP_DATA_DIR: join(dir,"whatsapp") }, stdout: "ignore", stderr: "ignore" });
  const base = `http://127.0.0.1:${port}`;
  try {
    let ready = false;
    for (let i=0;i<100;i++) { try { if ((await fetch(`${base}/api/whatsapp`)).ok) { ready = true; break; } } catch {} await Bun.sleep(30); }
    expect(ready).toBe(true);
    expect(await (await fetch(`${base}/api/whatsapp`)).json()).toEqual({ state: "disconnected", qr: null });
    const response = await fetch(`${base}/api/chats/a/messages/wa%3A42/download`,{ method: "POST" });
    expect(response.status).toBe(409); expect(await response.json()).toHaveProperty("code","not_connected");
    expect((await fetch(`${base}/api/chats/a/messages/missing/download`)).status).toBe(404);
    expect((await fetch(`${base}/api/chats/a/messages/%E0%A4%A/download`,{ method: "POST" })).status).toBe(400);
    expect(await (await fetch(`${base}/api/whatsapp`,{ method: "DELETE" })).json()).toEqual({ state: "disconnected", qr: null });
  } finally { child.kill(); await child.exited; rmSync(dir,{ recursive: true, force: true }); }
},10000);
