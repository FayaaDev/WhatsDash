import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Store, InputError, ArchiveUnavailable } from "./store";

test("archive filtering, stable chronological pages, CRM persistence and validation", () => {
  const dir = mkdtempSync(join(tmpdir(),"whatsdash-test-"));
  const archive = join(dir,"archive.sqlite"), crm = join(dir,"crm.sqlite");
  let store: Store | undefined;
  try {
    const db = new Database(archive);
    db.exec(`CREATE TABLE chats(jid TEXT PRIMARY KEY,name TEXT,kind TEXT,last_message_at INTEGER,unread_count INTEGER,removed INTEGER DEFAULT 0,hidden INTEGER DEFAULT 0,deleted_at INTEGER);
      CREATE TABLE contacts(jid TEXT PRIMARY KEY,full_name TEXT,phone TEXT,about_text TEXT,business_name TEXT,deleted_at INTEGER);
      CREATE TABLE messages(rowid INTEGER PRIMARY KEY,event_id TEXT,chat_jid TEXT,sender_name TEXT,from_me INTEGER,ts INTEGER,text TEXT,message_type TEXT,media_type TEXT,media_title TEXT,deleted_at INTEGER);
      CREATE INDEX idx_messages_chat_ts ON messages(chat_jid,ts);
      INSERT INTO chats(jid,name,kind,last_message_at,unread_count) VALUES ('a','Alice','dm',100,2),('g','Team','group',90,0),('hidden','Hidden','dm',200,0),('removed','Removed','dm',200,0),('dead','Deleted','dm',200,0),('status','Status','status',200,0),('newsletter','Newsletter','newsletter',200,0);
      UPDATE chats SET hidden=1 WHERE jid='hidden'; UPDATE chats SET removed=1 WHERE jid='removed'; UPDATE chats SET deleted_at=1 WHERE jid='dead';
      INSERT INTO contacts VALUES('a','Alice Adams','15551234','Available','Example',NULL);`);
    const insert = db.query("INSERT INTO messages(rowid,event_id,chat_jid,sender_name,from_me,ts,text) VALUES(?,?,'a','Alice',0,?,?)");
    for (let i=1;i<=125;i++) insert.run(i,`event-${i}`,Math.floor(i/3), i===1 ? "invoice 100%" : `message ${i}`);
    db.exec("INSERT INTO messages VALUES(126,'deleted','a','Alice',0,1000,'secret tombstone',NULL,NULL,NULL,1)");
    db.close();
    const legacy = new Database(crm);
    legacy.exec(`CREATE TABLE chat_state (
      jid TEXT PRIMARY KEY, status TEXT NOT NULL DEFAULT 'open', priority TEXT NOT NULL DEFAULT 'normal',
      follow_up TEXT, tags TEXT NOT NULL DEFAULT '[]'
    ); INSERT INTO chat_state(jid,priority) VALUES('a','high');`);
    legacy.close();
    store = new Store(archive,crm);
    expect(store.chat("a")).toMatchObject({ priority: "high", assignee: "" });
    expect(store.chat("g").assignee).toBe("");
    expect(store.status().connected).toBe(true);
    expect(store.chats().total).toBe(2);
    const direct = store.chats(new URLSearchParams("kind=direct"));
    expect(direct.total).toBe(1);
    expect(direct.chats[0].kind).toBe("direct");
    expect(store.detail("a")!.chat.kind).toBe("direct");
    expect(store.chats(new URLSearchParams("kind=group")).chats[0].jid).toBe("g");
    expect(store.chats(new URLSearchParams("q=1555")).total).toBe(1);
    expect(store.chats(new URLSearchParams("q=invoice")).total).toBe(1);
    expect(store.chats(new URLSearchParams("q=100%25")).total).toBe(1);
    expect(store.chats(new URLSearchParams("q=secret+tombstone")).total).toBe(0);
    expect(store.chat("a").preview).toBe("message 125");
    expect(store.chats(new URLSearchParams("limit=1&offset=1")).chats[0].jid).toBe("g");
    let cursor: string | null = null; const ids: string[] = [];
    do {
      const page = store.messages("a",cursor);
      expect(page.messages.every((m,i,a) => i===0 || m.ts >= a[i-1]!.ts)).toBe(true);
      ids.unshift(...page.messages.map(m=>m.event_id));
      cursor = page.nextBefore;
    } while (cursor);
    expect(ids).toEqual(Array.from({length:125},(_,i)=>`event-${i+1}`));
    expect(store.detail("a")!.messages[0]!.from_me).toBe(false);
    // SQLite itself must refuse archive writes, including through ATTACH.
    expect(() => (store as any).db.exec("UPDATE archive.chats SET name='mutated'")).toThrow();
    expect(store.update("a",{status:"pending",priority:"high",follow_up:"2026-11-02",tags:["VIP","VIP"]}).tags).toEqual(["VIP"]);
    const note = store.addNote("a",{body:"Call tomorrow"}) as any;
    expect(store.update("a",{assignee:"  فايا  "}).assignee).toBe("فايا");
    store.close(); store = new Store(archive,crm);
    expect(store.detail("a")!.chat.assignee).toBe("فايا");
    expect(store.chats(new URLSearchParams("kind=direct")).chats[0].assignee).toBe("فايا");
    for (const assignee of [null, 1, "x".repeat(121), "bad\0name"]) {
      expect(() => store!.update("a",{assignee,status:"resolved"})).toThrow(InputError);
      expect(store.chat("a")).toMatchObject({ assignee: "فايا", status: "pending" });
    }
    expect(store.update("a",{assignee:"x".repeat(120)}).assignee).toHaveLength(120);
    expect(store.update("a",{assignee:""}).assignee).toBe("");
    store.close(); store = new Store(archive,crm);
    expect(store.chat("a").assignee).toBe("");
    expect(store.chats(new URLSearchParams("status=pending")).total).toBe(1);
    expect(store.chats(new URLSearchParams("status=followups")).total).toBe(1);
    expect((store.detail("a")!.notes[0] as any).body).toBe("Call tomorrow");
    expect(store.status().counts).toEqual({all:2,open:1,pending:1,resolved:0,followups:1});
    expect(store.deleteNote(String(note.id))).toBe(true);
    expect(store.detail("a")!.notes).toEqual([]);
    expect(store.update("a",{status:"resolved",follow_up:null}).status).toBe("resolved");
    for (const query of ["status=bad","kind=bad","limit=0","limit=201","offset=-1","q="+"x".repeat(201)]) expect(()=>store!.chats(new URLSearchParams(query))).toThrow(InputError);
    for (const patch of [{status:"bad"},{priority:"urgent"},{follow_up:"2026-02-30"},{tags:[1]},{unknown:true},{}]) expect(()=>store!.update("a",patch)).toThrow(InputError);
    expect(()=>store!.messages("a","bad")).toThrow(InputError);
    expect(()=>store!.addNote("a",{body:" "})).toThrow(InputError);
    expect(()=>store!.deleteNote("1 OR 1=1")).toThrow(InputError);
    expect(store.chat("missing")).toBeNull();
  } finally { store?.close(); rmSync(dir,{recursive:true,force:true}); }
});

test("attachment search finds uncaptioned media with scope, live filtering and stable pagination", () => {
  const dir = mkdtempSync(join(tmpdir(),"whatsdash-media-search-"));
  let store: Store | undefined;
  try {
    const archive = join(dir,"archive.sqlite"), db = new Database(archive);
    db.exec(`CREATE TABLE chats(jid TEXT PRIMARY KEY,name TEXT,kind TEXT,removed INTEGER DEFAULT 0,hidden INTEGER DEFAULT 0,deleted_at INTEGER);
      CREATE TABLE contacts(jid TEXT PRIMARY KEY,full_name TEXT,deleted_at INTEGER);
      CREATE TABLE messages(rowid INTEGER PRIMARY KEY,event_id TEXT,chat_jid TEXT,sender_name TEXT,from_me INTEGER,ts INTEGER,text TEXT,message_type TEXT,media_type TEXT,media_title TEXT,deleted_at INTEGER);
      INSERT INTO chats(jid,name,kind) VALUES ('a','Alice','dm'),('g','Team','group'),('hidden','Hidden','dm'),('removed','Removed','dm'),('dead','Deleted','dm'),('status','Status','status'),('newsletter','Newsletter','newsletter');
      UPDATE chats SET hidden=1 WHERE jid='hidden'; UPDATE chats SET removed=1 WHERE jid='removed'; UPDATE chats SET deleted_at=1 WHERE jid='dead';`);
    const insert = db.query("INSERT INTO messages(event_id,chat_jid,sender_name,from_me,ts,text,message_type,media_type,media_title,deleted_at) VALUES(?,?,'Alice',1,100,?,?,?,?,?)");
    // wacrawl v0.4.3 normalizes raw types to these strings (voice notes are audio).
    for (const type of ["image", "video", "audio", "document", "gif", "sticker"]) insert.run(type,"a",null,type,type,null,null);
    insert.run("group-video","g","", "video","video","invoice 100%_paid",null);
    insert.run("caption","a","invoice 100%_paid","video","video",null,null);
    for (const type of ["text", "system", "group_event", "reaction", "location", "contact", "type_99"]) insert.run(type,"a","invoice",type,"",null,null);
    insert.run("link","a","invoice","link","link",null,null);
    insert.run("null-media","a","invoice","text",null,null,null);
    for (const jid of ["hidden", "removed", "dead", "status", "newsletter", "missing"]) insert.run(jid,jid,null,"video","video",null,null);
    insert.run("deleted-message","a",null,"video","video",null,1);
    db.close();
    store = new Store(archive,join(dir,"crm.sqlite"));
    const search = (query: string, scope: string[] = []) => store!.searchMessages(new URLSearchParams(query),scope);
    for (const type of ["image", "audio", "document", "sticker"]) {
      expect(search(`mediaType=${type}`).messages.map(m => m.event_id)).toEqual([type]);
    }
    expect(search("mediaType=video").messages.map(m => m.event_id)).toEqual(["caption", "group-video", "gif", "video"]);
    expect(search("mediaType=all").total).toBe(8);
    expect(search("mediaType=all",["a"]).total).toBe(7);
    expect(search("mediaType=all&jid=g",["a"])).toEqual({ messages: [], total: 0 });
    expect(search("mediaType=video&jid=g",["a", "g"]).messages[0]).toEqual({
      event_id: "group-video", jid: "g", name: "Team", sender_name: "Alice", from_me: true, ts: 100,
      text: "", message_type: "video", media_type: "video", media_title: "invoice 100%_paid",
    });
    for (const jid of ["hidden", "removed", "dead", "status", "newsletter", "missing"]) expect(search(`mediaType=all&jid=${jid}`).total).toBe(0);
    const ids: string[] = [];
    for (let offset=0;offset<8;offset+=3) {
      const page = search(`mediaType=all&limit=3&offset=${offset}`);
      expect(page.total).toBe(8);
      ids.push(...page.messages.map(m => m.event_id));
    }
    expect(ids).toEqual(["caption", "group-video", "sticker", "gif", "document", "audio", "video", "image"]);
    expect(search("mediaType=all&offset=8")).toEqual({ messages: [], total: 8 });
    expect(search("q=100%25_&mediaType=video").total).toBe(2);
    expect(search("q=100%25_&mediaType=image").total).toBe(0);
    expect(search("q=invoice").total).toBe(11);
    expect(search("q=100%25_",["g"]).messages.map(m => m.event_id)).toEqual(["group-video"]);
    expect(search("q=' OR 1=1 --&mediaType=all").total).toBe(0);
    for (const query of ["", "jid=a", "q=", "q=+", "mediaType=", "mediaType=voice", "mediaType=gif", "mediaType=Video", "mediaType=3", "mediaType=all&q=", "mediaType=all&q=+", "mediaType=all&q=%00", "mediaType=all&q="+"x".repeat(201), "mediaType=all&limit=0", "mediaType=all&limit=201", "mediaType=all&offset=-1", "mediaType=all&jid=", "mediaType=all&sql=DELETE", "q=invoice&unknown=x", "mediaType=all&after=2026-01-01"]) {
      expect(() => search(query)).toThrow(InputError);
    }
  } finally { store?.close(); rmSync(dir,{recursive:true,force:true}); }
});

test("missing archive stays disconnected and can appear later", () => {
  const dir = mkdtempSync(join(tmpdir(),"whatsdash-missing-"));
  const store = new Store(join(dir,"missing.sqlite"),join(dir,"crm.sqlite"));
  try {
    expect(store.status()).toEqual({connected:false,counts:{all:0,open:0,pending:0,resolved:0,followups:0},messageCount:0,contactCount:0,lastSync:null});
    expect(store.chats()).toEqual({chats:[],total:0});
    expect(()=>store.detail("a")).toThrow(ArchiveUnavailable);
    const db = new Database(join(dir,"missing.sqlite"));
    db.exec("CREATE TABLE chats(jid TEXT,deleted_at INTEGER)"); db.close();
    expect(store.connected()).toBe(true);
  } finally { store.close(); rmSync(dir,{recursive:true,force:true}); }
});

test("sessions remain readable and editable without an archive", () => {
  const dir = mkdtempSync(join(tmpdir(),"whatsdash-sessions-"));
  const archive = join(dir,"missing.sqlite"), crm = join(dir,"crm.sqlite");
  let store = new Store(archive,crm);
  try {
    const input = { title: "Draft", messages: [{ role: "assistant", content: "Partial\n" }], contextJids: ["historical-chat"] };
    const session = store.saveSession(input)!;
    store.close(); store = new Store(archive,crm);
    expect(store.sessions()).toEqual([session]);
    expect(store.saveSession({ ...input, title: "Saved" },session.id)!.title).toBe("Saved");
    expect(store.saveSession({ ...input, title: "Saved", contextJids: [" a ", "a", "historical-chat"] },session.id)!.contextJids).toEqual(["a", "historical-chat"]);
    expect(store.sessions()[0]!.title).toBe("Saved");
    const saved = store.sessions()[0]!;
    for (const contextJids of [[""], [" "], ["bad\0id"], ["x".repeat(301)], [null], null, Array(21).fill("a")]) {
      expect(() => store.saveSession({ ...input, contextJids },session.id)).toThrow(InputError);
      expect(store.sessions()).toEqual([saved]);
    }
    const full = { ...input, messages: Array.from({ length: 200 }, () => ({ role: "assistant", content: "ع".repeat(240) })) };
    const fullSession = store.saveSession(full,session.id)!;
    store.close(); store = new Store(archive,crm);
    expect(store.sessions()).toEqual([fullSession]);
    for (const messages of [
      [...full.messages, { role: "user", content: "" }],
      [{ role: "assistant", content: "x".repeat(16001) }],
      [{ role: "assistant", content: "x".repeat(16000) }, { role: "user", content: "x".repeat(16000) }, { role: "assistant", content: "x".repeat(16000) }, { role: "user", content: "x" }],
    ]) {
      expect(() => store.saveSession({ ...full, messages },session.id)).toThrow(InputError);
      expect(store.sessions()).toEqual([fullSession]);
    }
    expect(store.deleteSession(session.id)).toBe(true);
    expect(store.sessions()).toEqual([]);
  } finally { store.close(); rmSync(dir,{recursive:true,force:true}); }
});

test("read-only archive opens WAL without sidecars and sees subsequent WAL commits", () => {
  const dir = mkdtempSync(join(tmpdir(),"whatsdash-wal-"));
  const archive = join(dir,"archive.sqlite");
  let writer: Database | undefined, store: Store | undefined;
  try {
    writer = new Database(archive);
    writer.exec("PRAGMA journal_mode=WAL; CREATE TABLE chats(jid TEXT PRIMARY KEY,deleted_at INTEGER)");
    writer.exec("PRAGMA wal_checkpoint(TRUNCATE)");
    writer.close(); writer = undefined;
    // Simulate wacrawl's closed, checkpointed WAL archive without sidecars.
    rmSync(`${archive}-wal`,{force:true}); rmSync(`${archive}-shm`,{force:true});
    expect(existsSync(`${archive}-wal`)).toBe(false);
    expect(existsSync(`${archive}-shm`)).toBe(false);
    store = new Store(archive,join(dir,"crm.sqlite"));
    expect(store.connected()).toBe(true);
    const reader = (store as any).db as Database;
    expect(reader.query("SELECT count(*) AS n FROM archive.chats").get()).toEqual({n:0});
    writer = new Database(archive);
    writer.exec("PRAGMA wal_autocheckpoint=0; INSERT INTO chats VALUES('new',NULL)");
    expect(Bun.file(`${archive}-wal`).size).toBeGreaterThan(0);
    expect(reader.query("SELECT count(*) AS n FROM archive.chats").get()).toEqual({n:1});
    expect(() => reader.exec("INSERT INTO archive.chats VALUES('forbidden',NULL)")).toThrow("readonly");
  } finally { writer?.close(); store?.close(); rmSync(dir,{recursive:true,force:true}); }
});

test("HTTP server reports missing archives and rejects malformed requests", async () => {
  const dir = mkdtempSync(join(tmpdir(),"whatsdash-http-"));
  const reserve = Bun.serve({hostname:"127.0.0.1",port:0,fetch:()=>new Response()});
  const port = reserve.port!;
  reserve.stop(true);
  const child = Bun.spawn([process.execPath,join(import.meta.dir,"server.ts")],{
    env:{...process.env,PORT:String(port),WACRAWL_DB:join(dir,"missing.sqlite"),CRM_DB:join(dir,"crm.sqlite"),WHATSAPP_DATA_DIR:join(dir,"whatsapp")},
    stdout:"ignore",stderr:"pipe",
  });
  try {
    const base = `http://127.0.0.1:${port}`;
    let response: Response | undefined;
    for (let i=0;i<100;i++) {
      try { response = await fetch(`${base}/api/status`); break; } catch { await Bun.sleep(20); }
    }
    expect(response?.status).toBe(200);
    const status = await response!.json();
    expect(status.connected).toBe(false);
    expect(status.syncing).toBe(false);
    expect(status.archivePath).toBe(join(dir,"missing.sqlite"));
    expect((await fetch(`${base}/api/chats?limit=-1`)).status).toBe(400);
    expect((await fetch(`${base}/api/chats/a`,{method:"PATCH",headers:{"Content-Type":"application/json"},body:"{"})).status).toBe(400);
    expect((await fetch(`${base}/api/chats/a`)).status).toBe(503);
    expect((await fetch(`${base}/store.ts`)).status).toBe(404);
    expect((await fetch(`${base}/%2e%2e%2fstore.ts`)).status).toBe(404);
  } finally {
    child.kill(); await child.exited;
    rmSync(dir,{recursive:true,force:true});
  }
});
