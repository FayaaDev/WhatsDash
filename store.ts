import { constants, Database } from "bun:sqlite";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { homedir } from "node:os";
import { pathToFileURL } from "node:url";
import { z } from "zod";

export class InputError extends Error {}
export class ArchiveUnavailable extends Error {}
export const archivePath = resolve(process.env.WACRAWL_DB?.replace(/^~(?=\/)/, homedir()) || `${homedir()}/.wacrawl/wacrawl.db`);
const statuses = ["open", "pending", "resolved"];
const pageSize = 60;
export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new InputError("Expected an object");
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number, label: string): string {
  if (typeof value !== "string" || !value.trim() || value.length > max || value.includes("\0")) throw new InputError(`Invalid ${label}`);
  return value.trim();
}
export function jidValue(value: unknown) { return text(value, 300, "chat ID"); }
function integer(value: string | null, fallback: number, max: number) {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) > max) throw new InputError("Invalid pagination");
  return Number(value);
}
const live = "c.deleted_at IS NULL AND c.removed=0 AND c.hidden=0 AND c.kind IN ('dm','group')";
const columns = `c.jid, COALESCE(NULLIF(c.name,''),NULLIF(p.full_name,''),c.jid) AS name,
  CASE c.kind WHEN 'dm' THEN 'direct' ELSE c.kind END AS kind, COALESCE(p.phone,'') AS phone, c.last_message_at, c.unread_count,
 COALESCE(NULLIF(m.text,''),m.media_title,'') AS preview,
 COALESCE(r.status,'open') AS status, COALESCE(r.priority,'normal') AS priority, COALESCE(r.assignee,'') AS assignee,
 r.follow_up, COALESCE(r.tags,'[]') AS tags`;
const joins = `FROM archive.chats c
 LEFT JOIN archive.contacts p ON p.jid=c.jid AND p.deleted_at IS NULL
 LEFT JOIN chat_state r ON r.jid=c.jid
 LEFT JOIN archive.messages m ON m.rowid=(SELECT rowid FROM archive.messages
 WHERE chat_jid=c.jid AND deleted_at IS NULL ORDER BY ts DESC,rowid DESC LIMIT 1)`;
function chatRow(row: any) { return { ...row, tags: JSON.parse(row.tags) }; }
// ponytail: bounded JSON transcripts; use a turns table if sessions need unbounded history.
const sessionSchema = z.strictObject({
  title: z.string().trim().min(1).max(200).refine(v => !v.includes("\0")),
  messages: z.array(z.strictObject({ role: z.enum(["user", "assistant"]), content: z.string().max(16000).refine(v => !v.includes("\0")),
    attachments: z.array(z.strictObject({ jid: z.string().trim().min(1).max(300).refine(v => !v.includes("\0")), eventId: z.string().trim().min(1).max(500).refine(v => !v.includes("\0")), filename: z.string().min(1).max(150).refine(v => !/[\r\n\0]/.test(v)) })).max(10).optional(),
  })).max(200),
  contextJids: z.array(z.string()).max(20),
}).refine(v => v.messages.reduce((n, m) => n + m.content.length, 0) <= 48000, "Transcript too large");
export type AgentSession = z.infer<typeof sessionSchema> & { id: string; updatedAt: string };
export type MediaMessage = { event_id: string; jid: string; msg_id: string | null; sender_jid: string | null; from_me: number; ts: number; media_title: string | null; account: string | null; anchor?: { msg_id: string; from_me: number; sender_jid: string | null; ts: number } };
function sessionRow(row: any): AgentSession { return { id: row.id, title: row.title, messages: JSON.parse(row.messages), contextJids: JSON.parse(row.context_jids), updatedAt: row.updated_at }; }

export class Store {
  private db: Database;
  private attached = false;
  constructor(public archivePath: string, crmPath: string) {
    this.archivePath = resolve(archivePath);
    mkdirSync(dirname(resolve(crmPath)), { recursive: true });
    // Linux SQLite needs URI support enabled to honor mode=ro on ATTACH.
    const flags = constants.SQLITE_OPEN_READWRITE | constants.SQLITE_OPEN_CREATE | constants.SQLITE_OPEN_URI;
    this.db = new Database(crmPath, flags);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000;
      CREATE TABLE IF NOT EXISTS chat_state (
        jid TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'open',
        priority TEXT NOT NULL DEFAULT 'normal', follow_up TEXT, tags TEXT NOT NULL DEFAULT '[]', assignee TEXT NOT NULL DEFAULT ''
      );
      CREATE TABLE IF NOT EXISTS notes (
        id INTEGER PRIMARY KEY AUTOINCREMENT, jid TEXT NOT NULL, body TEXT NOT NULL, created_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS notes_chat ON notes(jid,id);
      CREATE TABLE IF NOT EXISTS agent_sessions (
        id TEXT PRIMARY KEY, title TEXT NOT NULL, messages TEXT NOT NULL, context_jids TEXT NOT NULL, updated_at TEXT NOT NULL
      );`);
    const fields = this.db.query("PRAGMA table_info(chat_state)").all() as { name: string }[];
    if (!fields.some(field => field.name === "assignee")) this.db.exec("ALTER TABLE chat_state ADD COLUMN assignee TEXT NOT NULL DEFAULT ''");
  }
  close() { this.db.close(); }
  connected() {
    if (!existsSync(this.archivePath)) return false;
    if (!this.attached) {
      const attach = () => this.db.query("ATTACH DATABASE ? AS archive").run(`${pathToFileURL(this.archivePath).href}?mode=ro`);
      try { attach(); }
      catch (error) {
        if ((error as { code?: string }).code !== "SQLITE_CANTOPEN") throw error;
        // A closed WAL archive may lack sidecars. Let SQLite initialize them;
        // keep this connection alive until the read-only attachment holds them.
        const initializer = new Database(this.archivePath, { readwrite: true, create: false });
        try {
          initializer.exec("PRAGMA query_only=ON; PRAGMA busy_timeout=5000");
          initializer.query("SELECT name FROM sqlite_schema LIMIT 0").all();
          attach();
        } finally { initializer.close(); }
      }
      this.attached = true;
    }
    this.db.query("SELECT jid,deleted_at FROM archive.chats LIMIT 0").all();
    return true;
  }
  private requireArchive() {
    if (!this.connected()) throw new ArchiveUnavailable("Archive not found. Run sync to import WhatsApp history.");
  }
  status() {
    const empty = { all: 0, open: 0, pending: 0, resolved: 0, followups: 0 };
    if (!this.connected()) return { connected: false, counts: empty, messageCount: 0, contactCount: 0, lastSync: null };
    const counts = this.db.query(`SELECT count(*) AS "all",
      COALESCE(sum(COALESCE(r.status,'open')='open'),0) AS open,
      COALESCE(sum(r.status='pending'),0) AS pending,
      COALESCE(sum(r.status='resolved'),0) AS resolved,
      COALESCE(sum(r.follow_up IS NOT NULL),0) AS followups
      FROM archive.chats c LEFT JOIN chat_state r ON r.jid=c.jid WHERE ${live}`).get();
    const messages = this.db.query("SELECT count(*) AS n FROM archive.messages WHERE deleted_at IS NULL").get() as any;
    const contacts = this.db.query("SELECT count(*) AS n FROM archive.contacts WHERE deleted_at IS NULL").get() as any;
    const hasSyncState = this.db.query("SELECT 1 FROM archive.sqlite_schema WHERE type='table' AND name='sync_state'").get();
    const last = hasSyncState ? (this.db.query("SELECT max(updated_at) AS ts FROM archive.sync_state").get() as any).ts : null;
    const lastSync = last > 0 && last <= 253402300799 ? new Date(last * 1000).toISOString() : null;
    return { connected: true, counts, messageCount: messages.n, contactCount: contacts.n, lastSync };
  }
  contextJids(input: unknown): string[] {
    if (!Array.isArray(input) || input.length > 20) throw new InputError("Expected up to 20 context chat IDs");
    const jids = [...new Set(input.map(jidValue))];
    for (const jid of jids) if (!this.chat(jid)) throw new InputError(`Unknown context chat ID: ${jid}`);
    return jids;
  }
  sessions() {
    return this.db.query("SELECT * FROM agent_sessions ORDER BY updated_at DESC,id ASC").all().map(sessionRow);
  }
  saveSession(input: unknown, id?: string) {
    const data = object(input);
    if ("id" in data && (id === undefined || data.id !== id)) throw new InputError("Invalid session ID");
    const { id: ignored, ...fields } = data;
    const parsed = sessionSchema.safeParse(fields);
    if (!parsed.success) throw new InputError("Invalid session: title 1–200 characters, up to 200 user/assistant messages (16000 characters each, 48000 total), and up to 20 context chat IDs required");
    const contextJids = [...new Set(parsed.data.contextJids.map(jidValue))];
    const { title, messages } = parsed.data;
    const updatedAt = new Date().toISOString();
    const row = id === undefined
      ? this.db.query("INSERT INTO agent_sessions(id,title,messages,context_jids,updated_at) VALUES(?,?,?,?,?) RETURNING *").get(crypto.randomUUID(),title,JSON.stringify(messages),JSON.stringify(contextJids),updatedAt)
      : this.db.query("UPDATE agent_sessions SET title=?,messages=?,context_jids=?,updated_at=? WHERE id=? RETURNING *").get(title,JSON.stringify(messages),JSON.stringify(contextJids),updatedAt,id);
    return row ? sessionRow(row) : null;
  }
  deleteSession(id: string) {
    return this.db.query("DELETE FROM agent_sessions WHERE id=?").run(id).changes > 0;
  }
  chats(params = new URLSearchParams(), contextJids: string[] = []) {
    for (const key of params.keys()) if (!["q","status","kind","offset","limit","jid"].includes(key)) throw new InputError("Unknown chat filter");
    const jid = params.has("jid") ? jidValue(params.get("jid")) : undefined;
    const q = params.get("q") || "";
    if (q.length > 200 || q.includes("\0")) throw new InputError("Invalid search");
    const status = params.get("status") || "all", kind = params.get("kind") || "all";
    if (!["all", "followups", ...statuses].includes(status) || !["all","direct","group"].includes(kind)) throw new InputError("Invalid filter");
    const offset = integer(params.get("offset"), 0, 1_000_000_000);
    const limit = integer(params.get("limit"), 60, 200);
    if (!limit) throw new InputError("Invalid limit");
    if (!this.connected()) return { chats: [], total: 0 };
    const where = [live]; const args: (string | number)[] = [];
    if (jid) { where.push("c.jid=?"); args.push(jid); }
    if (contextJids.length) { where.push(`c.jid IN (${contextJids.map(() => "?").join(",")})`); args.push(...contextJids); }
    if (kind !== "all") { where.push("c.kind=?"); args.push(kind === "direct" ? "dm" : kind); }
    if (status === "followups") where.push("r.follow_up IS NOT NULL");
    else if (status !== "all") { where.push("COALESCE(r.status,'open')=?"); args.push(status); }
    if (q.trim()) {
      const pattern = `%${q.trim().replace(/[\\%_]/g, "\\$&")}%`;
      where.push(`(c.name LIKE ? ESCAPE '\\' OR p.full_name LIKE ? ESCAPE '\\' OR p.phone LIKE ? ESCAPE '\\'
        OR EXISTS (SELECT 1 FROM archive.messages s WHERE s.chat_jid=c.jid AND s.deleted_at IS NULL AND s.text LIKE ? ESCAPE '\\'))`);
      args.push(pattern, pattern, pattern, pattern);
    }
    const clause = where.join(" AND ");
    const total = (this.db.query(`SELECT count(*) AS n FROM archive.chats c
      LEFT JOIN archive.contacts p ON p.jid=c.jid AND p.deleted_at IS NULL
      LEFT JOIN chat_state r ON r.jid=c.jid WHERE ${clause}`).get(...args) as any).n;
    const chats = this.db.query(`SELECT ${columns} ${joins} WHERE ${clause}
      ORDER BY c.last_message_at DESC,c.jid ASC LIMIT ? OFFSET ?`).all(...args,limit,offset).map(chatRow);
    return { chats, total };
  }
  chat(jid: string) {
    jidValue(jid); this.requireArchive();
    const row = this.db.query(`SELECT ${columns},p.about_text,p.business_name ${joins} WHERE ${live} AND c.jid=?`).get(jid);
    return row ? chatRow(row) : null;
  }
  searchContacts(params = new URLSearchParams(), contextJids: string[] = []) {
    for (const key of params.keys()) if (!["q","offset","limit"].includes(key)) throw new InputError("Unknown contact filter");
    const q = params.has("q") ? text(params.get("q"), 200, "search") : undefined;
    const offset = integer(params.get("offset"), 0, 1_000_000_000), limit = integer(params.get("limit"), 60, 200);
    if (!limit) throw new InputError("Invalid limit");
    this.requireArchive();
    const where = ["p.deleted_at IS NULL"], args: (string | number)[] = [];
    if (contextJids.length) {
      const hasMembers = this.db.query("SELECT 1 FROM archive.sqlite_schema WHERE type='table' AND name='group_participants'").get();
      if (!hasMembers && contextJids.some(jid => this.chat(jid)?.kind === "group")) throw new InputError("Group member data is unavailable in this archive. Sync an archive with group participants.");
      where.push(`EXISTS (SELECT 1 FROM archive.chats c WHERE ${live}
        AND c.jid IN (${contextJids.map(() => "?").join(",")}) AND
        ((c.kind='dm' AND (c.jid=p.jid OR c.jid=p.lid))${hasMembers ? ` OR (c.kind='group' AND EXISTS
          (SELECT 1 FROM archive.group_participants g WHERE g.group_jid=c.jid AND g.deleted_at IS NULL
          AND g.is_active=1 AND (g.user_jid=p.jid OR g.user_jid=p.lid)))` : ""}))`);
      args.push(...contextJids);
    }
    if (q !== undefined) {
      const fields = ["full_name","first_name","last_name","phone","business_name","username"];
      where.push(`(${fields.map(field => `p.${field} LIKE ? ESCAPE '\\'`).join(" OR ")})`);
      args.push(...fields.map(() => `%${q.replace(/[\\%_]/g, "\\$&")}%`));
    }
    const from = `FROM archive.contacts p WHERE ${where.join(" AND ")}`;
    const total = (this.db.query(`SELECT count(*) AS n ${from}`).get(...args) as { n: number }).n;
    const contacts = this.db.query(`SELECT p.jid,p.full_name,p.first_name,p.last_name,p.phone,p.business_name,p.username,p.lid,p.about_text
      ${from} ORDER BY COALESCE(NULLIF(p.full_name,''),p.jid),p.jid LIMIT ? OFFSET ?`).all(...args,limit,offset);
    return { contacts, total };
  }
  groupMembers(jid: string, params = new URLSearchParams()) {
    for (const key of params.keys()) if (!["q","activeOnly","offset","limit"].includes(key)) throw new InputError("Unknown member filter");
    const q = params.has("q") ? text(params.get("q"), 200, "search") : undefined;
    const activeOnly = params.get("activeOnly") ?? "true";
    if (!["true","false"].includes(activeOnly)) throw new InputError("Invalid active member filter");
    const offset = integer(params.get("offset"), 0, 1_000_000_000), limit = integer(params.get("limit"), 60, 200);
    if (!limit) throw new InputError("Invalid limit");
    const chat = this.chat(jid);
    if (!chat || chat.kind !== "group") throw new InputError("Group conversation not found");
    if (!this.db.query("SELECT 1 FROM archive.sqlite_schema WHERE type='table' AND name='group_participants'").get()) throw new InputError("Group member data is unavailable in this archive. Sync an archive with group participants.");
    const name = "COALESCE(NULLIF(p.full_name,''),NULLIF(g.contact_name,''),NULLIF(g.first_name,''),g.user_jid)";
    const args: (string | number)[] = [jid];
    let from = `FROM archive.group_participants g LEFT JOIN archive.contacts p
      ON (p.jid=g.user_jid OR p.lid=g.user_jid) AND p.deleted_at IS NULL
      WHERE g.group_jid=? AND g.deleted_at IS NULL${activeOnly === "true" ? " AND g.is_active=1" : ""}`;
    if (q !== undefined) {
      from += ` AND (${name} LIKE ? ESCAPE '\\' OR p.phone LIKE ? ESCAPE '\\')`;
      const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`; args.push(pattern,pattern);
    }
    const total = (this.db.query(`SELECT count(*) AS n ${from}`).get(...args) as { n: number }).n;
    const members = this.db.query(`SELECT g.user_jid,${name} AS name,p.phone,g.is_admin,g.is_active
      ${from} ORDER BY name,g.user_jid LIMIT ? OFFSET ?`).all(...args,limit,offset)
      .map((row: any) => ({ ...row, is_admin: !!row.is_admin, is_active: !!row.is_active }));
    return { members, total };
  }
  messages(jid: string, before?: string | null) {
    jidValue(jid);
    let cursor: number[] | undefined;
    if (before !== undefined && before !== null) {
      if (!/^-?\d+:\d+$/.test(before) || before.length > 50) throw new InputError("Invalid cursor");
      cursor = before.split(":").map(Number);
      if (!cursor.every(Number.isSafeInteger) || cursor[1]! <= 0) throw new InputError("Invalid cursor");
    }
    this.requireArchive();
    const args: (string | number)[] = [jid];
    if (cursor) args.push(cursor[0]!,cursor[1]!);
    const rows = this.db.query(`SELECT rowid,event_id,sender_name,from_me,ts,text,message_type,media_type,media_title
      FROM archive.messages WHERE chat_jid=? AND deleted_at IS NULL
      ${cursor ? "AND (ts,rowid)<(?,?)" : ""} ORDER BY ts DESC,rowid DESC LIMIT ${pageSize + 1}`).all(...args) as any[];
    const hasMore = rows.length > pageSize;
    const page = rows.slice(0,pageSize), oldest = page.at(-1);
    return { messages: page.reverse().map(({ rowid, from_me, ...row }) => ({ ...row, from_me: !!from_me })),
      hasMore, nextBefore: hasMore && oldest ? `${oldest.ts}:${oldest.rowid}` : null };
  }
  mediaMessage(jid: string, eventId: string): MediaMessage | null {
    jidValue(jid); text(eventId, 500, "message ID"); this.requireArchive();
    const fields = new Set((this.db.query("PRAGMA archive.table_info(messages)").all() as { name: string }[]).map(row => row.name));
    // wacrawl event_id is wa:<source_pk>; msg_id is the Desktop ZSTANZAID.
    // Older/minimal archives may lack msg_id: never interpret event_id as a stanza ID.
    const stanza = fields.has("msg_id") ? "s.msg_id" : "NULL";
    const sender = fields.has("sender_jid") ? "s.sender_jid" : "NULL";
    const row = this.db.query(`SELECT s.event_id,s.chat_jid AS jid,${stanza} AS msg_id,${sender} AS sender_jid,
      s.from_me,s.ts,s.media_title FROM archive.messages s JOIN archive.chats c ON c.jid=s.chat_jid
      WHERE ${live} AND s.deleted_at IS NULL AND s.chat_jid=? AND s.event_id=?`).get(jid,eventId) as Omit<MediaMessage, "account"> | null;
    if (!row) return null;
    const hasState = this.db.query("SELECT 1 FROM archive.sqlite_schema WHERE type='table' AND name='sync_state'").get();
    const account = hasState ? (this.db.query("SELECT value FROM archive.sync_state WHERE key='merge_account_identity'").get() as { value: string } | null)?.value || null : null;
    const result: MediaMessage = { ...row, account };
    if (fields.has("msg_id")) result.anchor = this.db.query(`SELECT s.msg_id,s.from_me,${sender} AS sender_jid,s.ts FROM archive.messages s
      WHERE s.chat_jid=? AND s.deleted_at IS NULL AND s.ts>? AND s.msg_id<>'' ORDER BY s.ts ASC,s.rowid ASC LIMIT 1`).get(jid,row.ts) as MediaMessage["anchor"] || undefined;
    return result;
  }
  detail(jid: string) {
    const chat = this.chat(jid);
    if (!chat) return null;
    const notes = this.db.query("SELECT id,body,created_at FROM notes WHERE jid=? ORDER BY id DESC").all(jid);
    return { chat, notes, ...this.messages(jid) };
  }
  searchMessages(params = new URLSearchParams(), contextJids: string[] = []) {
    for (const key of params.keys()) if (!["q","jid","offset","limit","mediaType"].includes(key)) throw new InputError("Unknown message filter");
    // wacrawl v0.4.3 whatsappdb/read.go stores normalized strings, not raw numeric types.
    // GIFs are video variants; voice notes share audio. Link previews are not attachments.
    const mediaTypes: Record<string, string[]> = {
      image: ["image"], video: ["video", "gif"], audio: ["audio"], document: ["document"], sticker: ["sticker"],
      all: ["image", "video", "gif", "audio", "document", "sticker"],
    };
    const mediaType = params.get("mediaType");
    if (mediaType !== null && !Object.hasOwn(mediaTypes,mediaType)) throw new InputError("Invalid media type");
    const q = params.has("q") || mediaType === null ? text(params.get("q"), 200, "search") : undefined;
    const jid = params.has("jid") ? jidValue(params.get("jid")) : undefined;
    const offset = integer(params.get("offset"), 0, 1_000_000_000);
    const limit = integer(params.get("limit"), 60, 200);
    if (!limit) throw new InputError("Invalid limit");
    this.requireArchive();
    let where = `${live} AND s.deleted_at IS NULL`;
    const args: (string | number)[] = [];
    if (q !== undefined) {
      const pattern = `%${q.replace(/[\\%_]/g, "\\$&")}%`;
      where += " AND (s.text LIKE ? ESCAPE '\\' OR s.media_title LIKE ? ESCAPE '\\')";
      args.push(pattern,pattern);
    }
    if (mediaType !== null) {
      const types = mediaTypes[mediaType]!;
      where += ` AND s.media_type IN (${types.map(() => "?").join(",")})`;
      args.push(...types);
    }
    where += `${jid ? " AND c.jid=?" : ""}${contextJids.length ? ` AND c.jid IN (${contextJids.map(() => "?").join(",")})` : ""}`;
    if (jid) args.push(jid);
    if (contextJids.length) args.push(...contextJids);
    const from = `FROM archive.messages s JOIN archive.chats c ON c.jid=s.chat_jid
      LEFT JOIN archive.contacts p ON p.jid=c.jid AND p.deleted_at IS NULL`;
    const total = (this.db.query(`SELECT count(*) AS n ${from} WHERE ${where}`).get(...args) as { n: number }).n;
    const messages = this.db.query(`SELECT s.event_id,s.chat_jid AS jid,
      COALESCE(NULLIF(c.name,''),NULLIF(p.full_name,''),c.jid) AS name,
      s.sender_name,s.from_me,s.ts,s.text,s.message_type,s.media_type,s.media_title
      ${from} WHERE ${where} ORDER BY s.ts DESC,s.rowid DESC LIMIT ? OFFSET ?`).all(...args,limit,offset)
      .map((row: any) => ({ ...row, from_me: !!row.from_me }));
    return { messages, total };
  }
  update(jid: string, input: unknown) {
    const patch = object(input), keys = Object.keys(patch);
    if (!keys.length || keys.some(k => !["status","priority","follow_up","tags","assignee"].includes(k))) throw new InputError("Invalid chat fields");
    if ("status" in patch && !statuses.includes(patch.status as string)) throw new InputError("Invalid status");
    if ("priority" in patch && !["normal","high"].includes(patch.priority as string)) throw new InputError("Invalid priority");
    if ("assignee" in patch) {
      if (typeof patch.assignee !== "string" || patch.assignee.length > 120 || patch.assignee.includes("\0")) throw new InputError("Invalid assignee");
      patch.assignee = patch.assignee.trim();
    }
    if ("follow_up" in patch && patch.follow_up !== null) {
      const date = patch.follow_up;
      if (typeof date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(Date.parse(date)) || new Date(date).toISOString().slice(0,10) !== date) throw new InputError("Invalid follow-up date");
    }
    if ("tags" in patch) {
      if (!Array.isArray(patch.tags) || patch.tags.length > 30) throw new InputError("Invalid tags");
      patch.tags = JSON.stringify([...new Set(patch.tags.map(v => text(v, 60, "tag")))]);
    }
    if (!this.chat(jid)) return null;
    this.db.query(`INSERT INTO chat_state(jid,${keys.join(",")}) VALUES(?,${keys.map(() => "?").join(",")})
      ON CONFLICT(jid) DO UPDATE SET ${keys.map(k => `${k}=excluded.${k}`).join(",")}`).run(jid,...keys.map(k => patch[k] as string | null));
    return this.chat(jid);
  }
  addNote(jid: string, input: unknown) {
    const data = object(input);
    if (Object.keys(data).some(k => k !== "body")) throw new InputError("Invalid note fields");
    const body = text(data.body, 10000, "note");
    if (!this.chat(jid)) return null;
    return this.db.query("INSERT INTO notes(jid,body,created_at) VALUES(?,?,?) RETURNING id,body,created_at").get(jid,body,new Date().toISOString());
  }
  updateNote(id: string, input: unknown) {
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) throw new InputError("Invalid note ID");
    const data = object(input);
    if (Object.keys(data).some(k => k !== "body")) throw new InputError("Invalid note fields");
    const body = text(data.body, 10000, "note");
    const note = this.db.query("SELECT jid FROM notes WHERE id=?").get(Number(id)) as { jid: string } | null;
    if (!note || !this.chat(note.jid)) return null;
    return this.db.query("UPDATE notes SET body=? WHERE id=? RETURNING id,jid,body,created_at").get(body,Number(id));
  }
  deleteNote(id: string) {
    if (!/^[1-9]\d*$/.test(id) || !Number.isSafeInteger(Number(id))) throw new InputError("Invalid note ID");
    return this.db.query("DELETE FROM notes WHERE id=?").run(Number(id)).changes > 0;
  }
}
