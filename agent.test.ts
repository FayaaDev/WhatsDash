import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentTools, agentResponse, normalizeBaseURL, type AgentEvent } from "./agent";
import { Store, InputError } from "./store";
import { MediaError } from "./linked-device";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "whatsdash-agent-"));
  const archive = join(dir, "archive.sqlite"), crm = join(dir, "crm.sqlite");
  const db = new Database(archive);
  db.exec(`CREATE TABLE chats(jid TEXT PRIMARY KEY,name TEXT,kind TEXT,last_message_at INTEGER,unread_count INTEGER,removed INTEGER DEFAULT 0,hidden INTEGER DEFAULT 0,deleted_at INTEGER);
    CREATE TABLE contacts(jid TEXT PRIMARY KEY,full_name TEXT,phone TEXT,about_text TEXT,business_name TEXT,deleted_at INTEGER,first_name TEXT,last_name TEXT,username TEXT,lid TEXT);
    CREATE TABLE group_participants(group_jid TEXT,user_jid TEXT,contact_name TEXT,first_name TEXT,is_admin INTEGER,is_active INTEGER,deleted_at INTEGER);
    CREATE TABLE messages(rowid INTEGER PRIMARY KEY,event_id TEXT,chat_jid TEXT,sender_name TEXT,from_me INTEGER,ts INTEGER,text TEXT,message_type TEXT,media_type TEXT,media_title TEXT,deleted_at INTEGER);
    INSERT INTO chats(jid,name,kind,last_message_at,unread_count) VALUES ('a','Alice','dm',100,1),('g','Team','group',90,0),('hidden','Hidden','dm',100,0),('removed','Removed','dm',100,0),('deleted','Deleted','dm',100,0),('status','Status','status',100,0);
    UPDATE chats SET hidden=1 WHERE jid='hidden'; UPDATE chats SET removed=1 WHERE jid='removed'; UPDATE chats SET deleted_at=1 WHERE jid='deleted';
    INSERT INTO contacts(jid,full_name,phone,about_text,business_name,deleted_at) VALUES('a','Alice Adams','15551234',NULL,NULL,NULL);`);
  const insert = db.query("INSERT INTO messages(event_id,chat_jid,sender_name,from_me,ts,text) VALUES(?,?,'Alice',0,?,?)");
  for (let i = 1; i <= 65; i++) insert.run(`m${i}`, "a", i, i === 1 ? "invoice 100%_paid" : `invoice ${i}`);
  for (const jid of ["g", "hidden", "removed", "deleted", "status"]) insert.run(jid, jid, 99, "invoice excluded");
  insert.run("tombstone", "a", 1000, "invoice deleted");
  db.exec("UPDATE messages SET deleted_at=1 WHERE event_id='tombstone'");
  db.close();
  return { dir, archive, crm };
}

test("agent tools search live archives, paginate, emit sources and persist validated CRM mutations", async () => {
  const f = fixture(); let store = new Store(f.archive, f.crm);
  const events: AgentEvent[] = [];
  try {
    const tools = createAgentTools(store, e => events.push(e));
    const call = async (name: keyof typeof tools, input: unknown): Promise<any> => {
      const execute = tools[name].execute! as (input: unknown, options: any) => unknown;
      return await execute(input, { toolCallId: "test", messages: [] });
    };
    expect((await call("getDashboardSummary", {})).data.counts.all).toBe(2);
    expect((await call("searchConversations", { q: "1555", kind: "direct", limit: 1 })).data.chats[0].jid).toBe("a");
    const detail = (await call("getConversation", { jid: "a" })).data;
    expect(detail.messages).toHaveLength(60);
    expect(detail.hasMore).toBe(true);
    const older = (await call("getConversation", { jid: "a", before: detail.nextBefore })).data;
    expect(older.messages).toHaveLength(5);
    expect(older.hasMore).toBe(false);
    const matches = (await call("searchMessages", { q: "invoice", limit: 2, offset: 1 })).data;
    expect(matches.total).toBe(66);
    expect(matches.messages).toHaveLength(2);
    expect(matches.messages.every((m: any) => ["a", "g"].includes(m.jid))).toBe(true);
    expect((await call("searchMessages", { q: "100%_", jid: "a" })).data.total).toBe(1);
    expect((await call("searchMessages", { q: "' OR 1=1 --" })).data.total).toBe(0);
    expect((await call("searchMessages", { q: "invoice", jid: "hidden" })).data.total).toBe(0);
    expect((await call("updateConversation", { jid: "a", assignee: "Support" })).data.assignee).toBe("Support");
    expect((await call("updateConversation", { jid: "a", assignee: "" })).data.assignee).toBe("");
    expect((await call("updateConversation", { jid: "a", status: "pending", priority: "high", tags: ["VIP", "VIP"], follow_up: "2026-11-02", assignee: "Support" })).success).toBe(true);
    const note = (await call("addNote", { jid: "a", body: "Call tomorrow" })).data;
    expect((await call("updateNote", { id: String(note.id), body: "Call Monday" })).success).toBe(true);
    for (const [name, input] of [
      ["updateConversation", { jid: "a", follow_up: "2026-02-30" }],
      ["updateConversation", { jid: "a", assignee: "x".repeat(121) }], ["updateConversation", { jid: "a", assignee: null }],
      ["updateConversation", { jid: "a" }], ["addNote", { jid: "a", body: " " }],
      ["updateNote", { id: "1 OR 1=1", body: "bad" }], ["updateNote", { id: "999", body: "bad" }],
      ["searchMessages", { q: "invoice", limit: 201 }], ["getConversation", { jid: "missing" }],
    ] as const) expect((await call(name, input)).success).toBe(false);
    expect(events).toContainEqual({ type: "source", jid: "a", name: "Alice" });
    expect(events.some(e => e.type === "source" && ["hidden", "removed", "deleted", "status"].includes(e.jid))).toBe(false);
    store.close(); store = new Store(f.archive, f.crm);
    expect(store.detail("a")!.chat).toMatchObject({ status: "pending", priority: "high", tags: ["VIP"], follow_up: "2026-11-02", assignee: "Support" });
    expect(store.detail("a")!.notes).toMatchObject([{ id: note.id, body: "Call Monday" }]);
    expect(() => store.updateNote("0", { body: "bad" })).toThrow(InputError);
    expect(() => store.updateNote(String(note.id), { body: " " })).toThrow(InputError);
    expect(() => store.updateNote(String(note.id), { body: "", unknown: true })).toThrow(InputError);
    expect(() => store.searchMessages(new URLSearchParams("q=x&limit=0"))).toThrow(InputError);
    expect(() => store.searchMessages(new URLSearchParams("q=x&offset=-1"))).toThrow(InputError);
    expect(() => store.searchMessages(new URLSearchParams("q=x&sql=DELETE"))).toThrow(InputError);
  } finally { store.close(); rmSync(f.dir, { recursive: true, force: true }); }
});

test("contact search returns contact fields, literal matches and paginated dashboard or scoped contacts", async () => {
  const f = fixture(), db = new Database(f.archive);
  db.exec(`UPDATE contacts SET first_name='Alice',last_name='Adams',username='alice_handle',lid='alice@lid',about_text='Available',business_name='Acme 100%_Shop' WHERE jid='a';
    INSERT INTO contacts(jid,full_name,first_name,last_name,phone,business_name,username,lid) VALUES
      ('b','Bob Baker','Robert','Baker','15559876','Bakery','bob_handle','bob@lid'),
      ('former','Former Member',NULL,NULL,NULL,NULL,NULL,NULL),
      ('gone','Deleted Contact',NULL,NULL,'999',NULL,NULL,NULL),
      ('outside','No Direct Chat',NULL,NULL,NULL,'Acme 100XXShop',NULL,NULL);
    UPDATE contacts SET deleted_at=1 WHERE jid='gone';
    INSERT INTO group_participants(group_jid,user_jid,is_active,deleted_at) VALUES
      ('g','bob@lid',1,NULL),('g','former',0,NULL),('g','gone',1,NULL),('g','outside',1,1),('g','opaque@lid',1,NULL);`);
  db.close();
  const store = new Store(f.archive, f.crm);
  const call = async (scope: string | string[] | undefined, input: unknown): Promise<any> => {
    const tools = createAgentTools(store, () => {}, scope);
    expect(tools).toHaveProperty("searchContacts");
    const execute = (tools as Record<string, any>).searchContacts.execute;
    return await execute(input, { toolCallId: "contacts", messages: [] });
  };
  try {
    const all = await call(undefined, {});
    expect(all.success).toBe(true);
    expect(all.data.total).toBe(4);
    expect(all.data.contacts.map((c: any) => c.jid).sort()).toEqual(["a", "b", "former", "outside"]);
    expect(all.data.contacts.find((c: any) => c.jid === "a")).toEqual({
      jid: "a", full_name: "Alice Adams", first_name: "Alice", last_name: "Adams", phone: "15551234",
      business_name: "Acme 100%_Shop", username: "alice_handle", lid: "alice@lid", about_text: "Available",
    });
    for (const q of ["Alice Adams", "Alice", "Adams", "15551234", "alice_handle", "100%_"]) {
      const result = await call(undefined, { q });
      expect(result).toMatchObject({ success: true, data: { total: 1, contacts: [{ jid: "a" }] } });
    }
    expect((await call(undefined, { q: "Robert" })).data.contacts.map((c: any) => c.jid)).toEqual(["b"]);
    for (const q of ["' OR 1=1 --", "Deleted Contact"]) expect((await call(undefined, { q })).data.total).toBe(0);
    const page = await call(undefined, { limit: 1, offset: 1 });
    expect(page.data.total).toBe(4);
    expect(page.data.contacts).toEqual(all.data.contacts.slice(1, 2));
    expect((await call(undefined, { offset: 4 })).data.contacts).toEqual([]);
    for (const scope of ["a", ["a"], "alice@lid"] as const) {
      // A direct chat may itself use the contact's LID.
      if (scope === "alice@lid") {
        const archive = new Database(f.archive);
        archive.exec("INSERT INTO chats(jid,name,kind) VALUES('alice@lid','Alice LID','dm')"); archive.close();
      }
      expect((await call(typeof scope === "string" ? scope : [...scope], {})).data.contacts.map((c: any) => c.jid)).toEqual(["a"]);
    }
    expect((await call("g", {})).data.contacts.map((c: any) => c.jid)).toEqual(["b"]);
    const scoped = await call(["a", "g", "a"], {});
    expect(scoped.data.total).toBe(2);
    expect(scoped.data.contacts.map((c: any) => c.jid).sort()).toEqual(["a", "b"]);
    expect((await call(["a", "g"], { limit: 1, offset: 1 })).data.contacts).toEqual(scoped.data.contacts.slice(1, 2));
    expect((await call("g", { q: "No Direct Chat" })).data.total).toBe(0);
    for (const input of [{ limit: 0 }, { limit: 201 }, { offset: -1 }, { offset: 0.5 }, { q: 1 }, { q: "bad\0query" }, { sql: "DELETE" }]) {
      expect((await call(undefined, input)).success).toBe(false);
    }
  } finally { store.close(); rmSync(f.dir, { recursive: true, force: true }); }
});

test("group members resolve contacts and LIDs, filter and paginate, enforce scope and report unavailable tables", async () => {
  const f = fixture(), db = new Database(f.archive);
  db.exec(`INSERT INTO contacts(jid,full_name,phone,lid,deleted_at) VALUES
      ('b','Bob Baker','15559876','bob@lid',NULL),('gone','Deleted Name','999',NULL,1);
    INSERT INTO chats(jid,name,kind,hidden,removed,deleted_at) VALUES
      ('g-hidden','Hidden Group','group',1,0,NULL),('g-removed','Removed Group','group',0,1,NULL),('g-deleted','Deleted Group','group',0,0,1);
    INSERT INTO group_participants VALUES
      ('g','a','Wrong Alice','Wrong',1,1,NULL),('g','bob@lid','Wrong Bob',NULL,0,1,NULL),
      ('g','opaque@lid','Member 100%_',NULL,0,1,NULL),('g','first-only',NULL,'First Only',0,1,NULL),
      ('g','123456789@lid',NULL,NULL,0,1,NULL),('g','gone','Deleted Contact Fallback',NULL,0,1,NULL),
      ('g','former','Former Member',NULL,0,0,NULL),('g','tombstone','Deleted Participant',NULL,0,1,1);`);
  db.close();
  const store = new Store(f.archive, f.crm), events: AgentEvent[] = [];
  const call = async (input: unknown, scope?: string | string[]): Promise<any> => {
    const tools = createAgentTools(store, e => events.push(e), scope);
    expect(tools).toHaveProperty("getGroupMembers");
    return await (tools as Record<string, any>).getGroupMembers.execute(input, { toolCallId: "members", messages: [] });
  };
  try {
    const result = await call({ jid: "g" });
    expect(result.success).toBe(true);
    expect(result.data.total).toBe(6);
    const members = result.data.members;
    for (const member of [
      { user_jid: "a", name: "Alice Adams", phone: "15551234", is_admin: true, is_active: true },
      { user_jid: "bob@lid", name: "Bob Baker", phone: "15559876", is_admin: false, is_active: true },
      { user_jid: "opaque@lid", name: "Member 100%_", phone: null, is_admin: false, is_active: true },
      { user_jid: "first-only", name: "First Only", phone: null, is_admin: false, is_active: true },
      { user_jid: "123456789@lid", name: "123456789@lid", phone: null, is_admin: false, is_active: true },
      { user_jid: "gone", name: "Deleted Contact Fallback", phone: null, is_admin: false, is_active: true },
    ]) expect(members.find((m: any) => m.user_jid === member.user_jid)).toEqual(member);
    expect(events).toContainEqual({ type: "source", jid: "g", name: "Team" });
    for (const q of ["Bob Baker", "15559876", "100%_", "First Only"]) {
      expect((await call({ jid: "g", q })).data.total).toBe(1);
    }
    for (const q of ["' OR 1=1 --", "Deleted Participant", "Deleted Name", "999", "Former Member"]) {
      expect((await call({ jid: "g", q })).data.total).toBe(0);
    }
    const former = await call({ jid: "g", activeOnly: false });
    expect(former.data.total).toBe(7);
    expect(former.data.members).toContainEqual({ user_jid: "former", name: "Former Member", phone: null, is_admin: false, is_active: false });
    expect((await call({ jid: "g", activeOnly: false, q: "Deleted Participant" })).data.total).toBe(0);
    const page = await call({ jid: "g", offset: 1, limit: 2 });
    expect(page.data.total).toBe(6);
    expect(page.data.members).toEqual(members.slice(1, 3));
    expect((await call({ jid: "g", offset: 6 })).data.members).toEqual([]);
    for (const scope of ["g", ["g"], ["a", "g"]]) {
      expect((await call({ jid: "g" }, scope)).data).toEqual(result.data);
    }
    events.length = 0;
    for (const scope of ["a", ["a"]]) expect((await call({ jid: "g" }, scope)).success).toBe(false);
    for (const jid of ["missing", "a", "hidden", "removed", "deleted", "status", "g-hidden", "g-removed", "g-deleted"]) {
      expect((await call({ jid })).success).toBe(false);
    }
    for (const input of [{}, { jid: "" }, { jid: "bad\0jid" }, { jid: "g", activeOnly: "false" },
      { jid: "g", limit: 0 }, { jid: "g", limit: 201 }, { jid: "g", offset: -1 }, { jid: "g", offset: 0.5 },
      { jid: "g", q: 1 }, { jid: "g", q: "bad\0query" }, { jid: "g", sql: "DELETE" }]) {
      expect((await call(input)).success).toBe(false);
    }
    expect(events.some(e => e.type === "source")).toBe(false);
    const archive = new Database(f.archive);
    archive.exec("DROP TABLE group_participants"); archive.close();
    const unavailable = await call({ jid: "g" });
    expect(unavailable.success).toBe(false);
    expect(unavailable.error).toMatch(/(group|participant|member).*(unavailable|missing|sync|support|archive)|(?:sync|missing).*group/i);
  } finally { store.close(); rmSync(f.dir, { recursive: true, force: true }); }
});

test("agent retrieves uncaptioned videos with scoped downloads and reports media failures", async () => {
  const f = fixture(), store = new Store(f.archive, f.crm), events: AgentEvent[] = [];
  const db = new Database(f.archive);
  db.query("UPDATE messages SET text=NULL,media_type='video' WHERE event_id='m1'").run();
  db.close();
  let calls = 0, unavailable = false;
  const media = { prepare: async (jid: string, eventId: string) => {
    calls++;
    if (unavailable) throw new MediaError("WhatsApp has not supplied this older video's media keys.",409,"metadata_unavailable");
    return { url: `/api/chats/${jid}/messages/${eventId}/download`, filename: "earlier-video.mp4" };
  } };
  try {
    const tools = createAgentTools(store,e => events.push(e),["a"],media);
    const call = async (name: keyof typeof tools, input: unknown): Promise<any> => await tools[name].execute!(input as never,{ toolCallId: "test", messages: [], context: {} });
    const result = await call("searchMessages",{ mediaType: "video" });
    expect(result.data.messages.map((m: any) => m.event_id)).toEqual(["m1"]);
    expect((await call("downloadAttachment",{ jid: "g", eventId: "g" })).success).toBe(false);
    expect((await call("downloadAttachment",{ jid: "a", eventId: "missing" })).success).toBe(false);
    expect(calls).toBe(0);
    expect((await call("downloadAttachment",{ jid: "a", eventId: "m1" })).data.filename).toBe("earlier-video.mp4");
    expect(events).toContainEqual({ type: "attachment", jid: "a", eventId: "m1", filename: "earlier-video.mp4" });
    unavailable = true; events.length = 0;
    expect(await call("downloadAttachment",{ jid: "a", eventId: "m1" })).toMatchObject({ success: false, code: "metadata_unavailable", error: expect.stringContaining("media keys") });
    expect(events.some(e => e.type === "attachment")).toBe(false);
    const offline = createAgentTools(store,() => {},["a"]);
    expect(await offline.downloadAttachment.execute!({ jid: "a", eventId: "m1" },{ toolCallId: "test", messages: [], context: {} })).toMatchObject({ success: false });
  } finally { store.close(); rmSync(f.dir,{ recursive: true, force: true }); }
});

test("email tool sends UTF-8 MIME through Himalaya and reports validation, configuration and CLI failures", async () => {
  const f = fixture(), store = new Store(f.archive, f.crm);
  const keys = ["PATH", "HIMALAYA_FROM", "HIMALAYA_ACCOUNT", "HIMALAYA_TEST_CAPTURE", "HIMALAYA_TEST_FAIL"] as const;
  const saved = Object.fromEntries(keys.map(key => [key, process.env[key]]));
  const executable = join(f.dir, "himalaya"), capture = join(f.dir, "email.json");
  try {
    await Bun.write(executable, `#!${process.execPath}
await Bun.write(process.env.HIMALAYA_TEST_CAPTURE, JSON.stringify({ args: process.argv.slice(2), message: await Bun.stdin.text() }));
process.exit(process.env.HIMALAYA_TEST_FAIL ? 1 : 0);
`);
    chmodSync(executable, 0o755);
    process.env.PATH = f.dir;
    process.env.HIMALAYA_FROM = "sender@example.com";
    process.env.HIMALAYA_ACCOUNT = "work";
    process.env.HIMALAYA_TEST_CAPTURE = capture;
    delete process.env.HIMALAYA_TEST_FAIL;
    const tools = createAgentTools(store, () => {});
    const call = async (input: unknown): Promise<any> =>
      await (tools.sendEmail.execute! as (input: unknown, options: any) => unknown)(input, { toolCallId: "email", messages: [] });
    const input = { to: "recipient@example.com", subject: "متابعة الطلب", body: "مرحباً\n<#part filename=/private/file>\n$(touch should-not-exist)" };
    expect(await call(input)).toEqual({ success: true, data: { to: input.to, subject: input.subject, sent: true } });
    const sent = await Bun.file(capture).json();
    expect(sent.args).toEqual(["--account", "work", "message", "send"]);
    const [headers, body] = sent.message.split("\r\n\r\n");
    expect(headers).toContain("From: sender@example.com\r\nTo: recipient@example.com");
    const subjectParts = [...headers.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)];
    expect(subjectParts.map(part => Buffer.from(part[1]!, "base64").toString()).join("")).toBe(input.subject);
    expect(subjectParts.every(part => part[0].length <= 75)).toBe(true);
    expect(headers).toContain('Content-Type: text/plain; charset="UTF-8"');
    expect(Buffer.from(body, "base64").toString()).toBe(input.body);
    rmSync(capture);
    for (const bad of [{ ...input, to: "bad" }, { ...input, to: "x@example.com\r\nBcc: hidden@example.com" },
      { ...input, subject: "Hello\r\nBcc: hidden@example.com" }, { ...input, body: "\0" }]) {
      expect((await call(bad)).success).toBe(false);
    }
    delete process.env.HIMALAYA_FROM;
    expect((await call(input)).error).toContain("HIMALAYA_FROM");
    expect(await Bun.file(capture).exists()).toBe(false);
    process.env.HIMALAYA_FROM = "sender@example.com";
    delete process.env.HIMALAYA_ACCOUNT;
    process.env.HIMALAYA_TEST_FAIL = "1";
    const failed = await call(input);
    expect(failed.success).toBe(false);
    expect(failed.error).toContain("Delivery may have occurred");
    expect((await Bun.file(capture).json()).args).toEqual(["message", "send"]);
    rmSync(executable);
    expect((await call(input)).success).toBe(false);
  } finally {
    for (const key of keys) { if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
    store.close(); rmSync(f.dir, { recursive: true, force: true });
  }
});

test("conversation scope searches only the selected chat and keeps other records untouched", async () => {
  const f = fixture(), store = new Store(f.archive, f.crm), events: AgentEvent[] = [];
  try {
    const tools = createAgentTools(store, e => events.push(e), "a");
    const call = async (name: keyof typeof tools, input: unknown): Promise<any> =>
      await (tools[name].execute! as (input: unknown, options: any) => unknown)(input, { toolCallId: "scope", messages: [] });
    expect((await call("searchMessages", { q: "invoice" })).data.total).toBe(65);
    expect((await call("searchMessages", { q: "invoice", jid: "g" })).data.messages.every((m: any) => m.jid === "a")).toBe(true);
    const chats = (await call("searchConversations", { q: "invoice" })).data;
    expect(chats.total).toBe(1);
    expect(chats.chats.map((c: any) => c.jid)).toEqual(["a"]);
    expect((await call("searchConversations", { q: "Team" })).data.total).toBe(0);
    expect((await call("searchConversations", { q: "invoice", offset: 1 })).data.chats).toEqual([]);
    expect((await call("getDashboardSummary", {})).data).not.toHaveProperty("counts");
    expect((await call("getConversation", { jid: "g" })).success).toBe(false);
    expect((await call("updateConversation", { jid: "g", status: "resolved" })).success).toBe(false);
    expect((await call("addNote", { jid: "g", body: "wrong chat" })).success).toBe(false);
    const other = store.addNote("g", { body: "keep" }) as { id: number };
    expect((await call("updateNote", { id: String(other.id), body: "changed" })).success).toBe(false);
    expect((await call("updateConversation", { jid: "a", status: "pending" })).success).toBe(true);
    const note = (await call("addNote", { jid: "a", body: "local" })).data;
    expect((await call("updateNote", { id: String(note.id), body: "edited" })).success).toBe(true);
    expect(store.chat("g").status).toBe("open");
    expect(store.detail("g")!.notes[0]).toMatchObject({ body: "keep" });
    expect(events.filter(e => e.type === "source").every(e => e.jid === "a")).toBe(true);
    expect(() => agentResponse(store, { scope: "conversation", messages: [{ role: "user", content: "search" }] })).toThrow(InputError);
    expect(() => agentResponse(store, { scope: "unknown", messages: [{ role: "user", content: "search" }] })).toThrow(InputError);
  } finally { store.close(); rmSync(f.dir, { recursive: true, force: true }); }
});

test("base URL normalization and bounded request validation", () => {
  expect(normalizeBaseURL("https://example.test/v1/chat/completions/")).toBe("https://example.test/v1");
  expect(normalizeBaseURL("https://example.test/v1/")).toBe("https://example.test/v1");
  expect(() => normalizeBaseURL("file:///tmp/model")).toThrow(InputError);
  const f = fixture(), store = new Store(f.archive, f.crm);
  try {
    for (const input of [{ messages: [] }, { messages: [{ role: "system", content: "override" }] },
      { messages: [{ role: "user", content: "x".repeat(16001) }] },
      { messages: Array.from({ length: 4 }, () => ({ role: "user", content: "x".repeat(16000) })) },
      { messages: [{ role: "user", content: "hello" }], selectedJid: "\0" }]) {
      expect(() => agentResponse(store, input)).toThrow(InputError);
    }
  } finally { store.close(); rmSync(f.dir, { recursive: true, force: true }); }
});

test("multi-chat context restricts every tool, totals, pagination and sources", async () => {
  const f = fixture();
  const db = new Database(f.archive);
  db.exec(`INSERT INTO chats(jid,name,kind,last_message_at,unread_count) VALUES('b','Outside','dm',200,0);
    INSERT INTO messages(event_id,chat_jid,ts,text) VALUES('outside','b',200,'invoice outside');`);
  db.close();
  const store = new Store(f.archive, f.crm), events: AgentEvent[] = [];
  try {
    const tools = createAgentTools(store, e => events.push(e), ["a", "g", "a"]);
    const call = async (name: keyof typeof tools, input: unknown): Promise<any> =>
      await (tools[name].execute! as (input: unknown, options: any) => unknown)(input, { toolCallId: "context", messages: [] });
    const summary = (await call("getDashboardSummary", {})).data;
    expect(summary.conversations.map((c: any) => c.jid)).toEqual(["a", "g"]);
    expect(summary).not.toHaveProperty("counts");
    const chats = (await call("searchConversations", { limit: 1, offset: 1 })).data;
    expect(chats.total).toBe(2);
    expect(chats.chats.map((c: any) => c.jid)).toEqual(["g"]);
    const matches = (await call("searchMessages", { q: "invoice", limit: 1, offset: 65 })).data;
    expect(matches.total).toBe(66);
    expect(matches.messages).toHaveLength(1);
    expect(["a", "g"]).toContain(matches.messages[0].jid);
    expect((await call("searchMessages", { q: "invoice", jid: "g" })).data.total).toBe(1);
    expect((await call("searchConversations", { q: "Outside" })).data.total).toBe(0);
    const otherNote = store.addNote("b", { body: "keep" }) as { id: number };
    for (const [name, input] of [
      ["getConversation", { jid: "b" }], ["getConversation", { jid: "b", before: "200:1" }],
      ["searchMessages", { q: "invoice", jid: "b" }],
      ["updateConversation", { jid: "b", status: "resolved" }], ["addNote", { jid: "b", body: "bad" }],
      ["updateNote", { id: String(otherNote.id), body: "bad" }],
    ] as const) expect((await call(name, input)).success).toBe(false);
    for (const jid of ["a", "g"]) {
      const detail = (await call("getConversation", { jid })).data;
      if (detail.nextBefore) expect((await call("getConversation", { jid, before: detail.nextBefore })).success).toBe(true);
      expect((await call("updateConversation", { jid, status: "pending" })).success).toBe(true);
      const note = (await call("addNote", { jid, body: "local" })).data;
      expect((await call("updateNote", { id: String(note.id), body: "edited" })).success).toBe(true);
    }
    expect(store.detail("b")!.notes[0]).toMatchObject({ body: "keep" });
    expect(store.chat("b").status).toBe("open");
    expect(events.filter(e => e.type === "source").every(e => ["a", "g"].includes(e.jid))).toBe(true);
    const messages = [{ role: "user", content: "hello" }];
    for (const contextJids of [["missing"], ["hidden"], ["removed"], ["deleted"], ["status"], ["\0"], [1], "a", Array(21).fill("a")]) {
      expect(() => agentResponse(store, { messages, contextJids })).toThrow(InputError);
    }
    expect(createAgentTools(store, () => {}, [])).toBeDefined();
  } finally { store.close(); rmSync(f.dir, { recursive: true, force: true }); }
});

test("session transcripts remain saveable after context chats become hidden or deleted", () => {
  const f = fixture(), store = new Store(f.archive, f.crm);
  const db = new Database(f.archive);
  try {
    const input = { title: "History", messages: [{ role: "user" as const, content: "Original prompt" }], contextJids: ["a"] };
    const session = store.saveSession(input)!;
    for (const change of ["UPDATE chats SET hidden=1 WHERE jid='a'", "DELETE FROM chats WHERE jid='a'"]) {
      db.exec(change);
      const messages = [...store.sessions()[0]!.messages, { role: "assistant" as const, content: "Saved partial…\n" }];
      const saved = store.saveSession({ ...input, messages },session.id)!;
      expect(saved.messages).toEqual(messages);
      expect(saved.contextJids).toEqual(["a"]);
      expect(store.sessions()).toEqual([saved]);
      expect(() => agentResponse(store, { messages: input.messages, contextJids: saved.contextJids })).toThrow(InputError);
      expect(() => createAgentTools(store, () => {}, saved.contextJids)).toThrow(InputError);
    }
  } finally { db.close(); store.close(); rmSync(f.dir, { recursive: true, force: true }); }
});

test("session HTTP CRUD validates atomically and persists across server restarts", async () => {
  const f = fixture();
  const reserve = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = reserve.port!; reserve.stop(true);
  const base = `http://127.0.0.1:${port}/api/sessions`;
  const start = () => Bun.spawn([process.execPath, join(import.meta.dir, "server.ts")], {
    env: { ...process.env, PATH: "", PORT: String(port), WACRAWL_DB: f.archive, CRM_DB: f.crm, WHATSAPP_DATA_DIR: join(f.dir, "whatsapp") }, stdout: "ignore", stderr: "ignore",
  });
  let child = start();
  const ready = async () => {
    for (let i = 0; i < 150; i++) {
      try { const response = await fetch(base); if (response.ok) return; } catch {}
      await Bun.sleep(20);
    }
    throw new Error("Server did not start");
  };
  const write = (method: string, input: unknown, suffix = "") => fetch(base + suffix, {
    method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
  });
  try {
    await ready();
    expect(await (await fetch(base)).json()).toEqual([]);
    const input = { title: "First prompt", messages: [{ role: "user", content: "  سؤال\n" }, { role: "assistant", content: "" }], contextJids: ["g", "a", "g", "hidden", "missing"] };
    const created = await write("POST", input);
    expect(created.status).toBe(201);
    const session = await created.json();
    expect(session.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(session.contextJids).toEqual(["g", "a", "hidden", "missing"]);
    expect(session.messages).toEqual(input.messages);
    expect(new Date(session.updatedAt).toISOString()).toBe(session.updatedAt);
    const savedInput = { ...input, id: session.id, title: "Renamed", messages: [...input.messages.slice(0, 1), { role: "assistant", content: "Partial answer…\n" }] };
    const savedResponse = await write("PUT", savedInput, `/${session.id}`);
    expect(savedResponse.status).toBe(200);
    const saved = await savedResponse.json();
    for (const bad of [
      { ...savedInput, title: " " }, { ...savedInput, title: "x".repeat(201) },
      { ...savedInput, messages: [{ role: "system", content: "bad" }] },
      { ...savedInput, messages: [{ role: "user", content: "x".repeat(16001) }] },
      { ...savedInput, messages: Array(201).fill({ role: "assistant", content: "" }) },
      { ...savedInput, messages: Array(4).fill({ role: "assistant", content: "x".repeat(16000) }) },
      { ...savedInput, contextJids: [""] }, { ...savedInput, contextJids: [" "] },
      { ...savedInput, contextJids: ["bad\0id"] }, { ...savedInput, contextJids: ["x".repeat(301)] },
      { ...savedInput, contextJids: [null] }, { ...savedInput, contextJids: null },
      { ...savedInput, contextJids: Array(21).fill("a") }, { ...savedInput, contextJids: [1] },
      { ...savedInput, id: crypto.randomUUID() }, { ...savedInput, updatedAt: "client timestamp" },
    ]) {
      expect((await write("PUT", bad, `/${session.id}`)).status).toBe(400);
      expect(await (await fetch(base)).json()).toEqual([saved]);
    }
    expect((await write("POST", savedInput)).status).toBe(400);
    expect((await write("PUT", input, `/${crypto.randomUUID()}`)).status).toBe(404);
    expect((await fetch(base + "/bad", { method: "DELETE" })).status).toBe(400);
    expect((await fetch(base + "/%ZZ", { method: "DELETE" })).status).toBe(400);
    expect((await write("PUT", { ...input, messages: [{ role: "assistant", content: "x".repeat(524289) }] }, `/${session.id}`)).status).toBe(400);
    child.kill(); await child.exited;
    child = start(); await ready();
    expect(await (await fetch(base)).json()).toEqual([saved]);
    const second = await (await write("POST", { title: "Empty session", messages: [], contextJids: [] })).json();
    expect((await (await fetch(base)).json()).map((s: any) => s.id)).toEqual([second.id, saved.id]);
    expect((await fetch(`${base}/${session.id}`, { method: "DELETE" })).status).toBe(204);
    expect((await fetch(`${base}/${session.id}`, { method: "DELETE" })).status).toBe(404);
    expect((await write("PUT", input, `/${session.id}`)).status).toBe(404);
    child.kill(); await child.exited;
    child = start(); await ready();
    expect(await (await fetch(base)).json()).toEqual([second]);
  } finally { child.kill(); await child.exited; rmSync(f.dir, { recursive: true, force: true }); }
});

test("HTTP agent streams NDJSON through normalized chat completions with a local fake provider", async () => {
  const f = fixture();
  const requests: { path: string; body: any }[] = [];
  let fail = false;
  let repeat = false;
  const provider = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    requests.push({ path: new URL(req.url).pathname, body: await req.json() });
    if (fail) return Response.json({ error: { message: "private-provider-diagnostic", type: "invalid_request_error" } }, { status: 400 });
    const tool = repeat || requests.length === 1;
    const chunks = tool ? [
      { delta: { tool_calls: [{ index: 0, id: `call-${requests.length}`, type: "function", function: { name: "getConversation", arguments: '{"jid":"a"}' } }] }, finish_reason: null },
      { delta: {}, finish_reason: "tool_calls" },
    ] : [{ delta: { content: "مرحباً" }, finish_reason: null }, { delta: {}, finish_reason: "stop" }];
    return new Response(chunks.map(choice => `data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 1, model: "fake", choices: [{ index: 0, ...choice }] })}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  } });
  const reserve = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = reserve.port!; reserve.stop(true);
  const child = Bun.spawn([process.execPath, join(import.meta.dir, "server.ts")], {
    env: { ...process.env, TZ: "Asia/Riyadh", PORT: String(port), WACRAWL_DB: f.archive, CRM_DB: f.crm, WHATSAPP_DATA_DIR: join(f.dir, "whatsapp"),
      OPENAI_API_KEY: "fixture-key", OPENAI_MODEL: "fake", OPENAI_BASE_URL: `http://127.0.0.1:${provider.port}/v1/chat/completions` },
    stdout: "ignore", stderr: "ignore",
  });
  try {
    const base = `http://127.0.0.1:${port}`;
    let status: any;
    for (let i = 0; i < 150; i++) {
      try { status = await (await fetch(`${base}/api/status`)).json(); break; } catch { await Bun.sleep(20); }
    }
    expect(status.timezone).toBe("Asia/Riyadh");
    const post = (body: unknown) => fetch(`${base}/api/agent`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    expect((await post({ messages: [] })).status).toBe(400);
    const response = await post({ messages: [{ role: "user", content: "لخص المحادثة" }], selectedJid: "a" });
    expect(response.headers.get("Content-Type")).toContain("application/x-ndjson");
    const events = (await response.text()).trim().split("\n").map(line => JSON.parse(line));
    expect(events).toContainEqual({ type: "tool", name: "getConversation" });
    expect(events).toContainEqual({ type: "source", jid: "a", name: "Alice" });
    expect(events).toContainEqual({ type: "text", text: "مرحباً" });
    expect(events.at(-1)).toEqual({ type: "done" });
    expect(requests).toHaveLength(2);
    expect(requests.every(r => r.path === "/v1/chat/completions")).toBe(true);
    const system = requests[0]!.body.messages[0].content;
    expect(system).toContain(status.timezone);
    expect(system).toContain("Arabic");
    expect(system).toContain("success:true");
    expect(requests[1]!.body.messages.some((m: any) => m.role === "tool")).toBe(true);
    fail = true;
    const failed = await (await post({ messages: [{ role: "user", content: "hello" }] })).text();
    expect(failed).toContain('"type":"error"');
    expect(failed).not.toContain("private-provider-diagnostic");
    expect(failed).not.toContain('"type":"done"');
    fail = false; repeat = true;
    const before = requests.length;
    const limited = await (await post({ messages: [{ role: "user", content: "continue" }] })).text();
    expect(requests.length - before).toBe(10);
    expect(limited).toContain('"type":"done"');
    repeat = false; requests.length = 0;
    const scoped = await (await post({ scope: "conversation", selectedJid: "g", messages: [{ role: "user", content: "Search this conversation" }] })).text();
    expect(scoped).toContain('"type":"done"');
    expect(scoped).not.toContain('"type":"source"');
    expect(requests[0]!.body.messages[0].content).toContain("Search scope: conversation");
    const rejectedTool = requests[1]!.body.messages.find((m: any) => m.role === "tool");
    expect(JSON.parse(rejectedTool.content).success).toBe(false);
    for (const contextJids of [["missing"], ["hidden"], Array(21).fill("a")]) {
      expect((await post({ contextJids, messages: [{ role: "user", content: "hello" }] })).status).toBe(400);
    }
    requests.length = 0;
    const context = await (await post({ scope: "conversation", selectedJid: "a", contextJids: ["g"], messages: [{ role: "user", content: "Context only" }] })).text();
    expect(context).not.toContain('"type":"source"');
    expect(context).toContain('"type":"done"');
    expect(requests[0]!.body.messages[0].content).toContain("Search scope: context");
    expect(JSON.parse(requests[1]!.body.messages.find((m: any) => m.role === "tool").content).success).toBe(false);
    requests.length = 0;
    const withoutSelected = await post({ scope: "conversation", contextJids: ["a", "g"], messages: [{ role: "user", content: "Both chats" }] });
    expect(withoutSelected.status).toBe(200);
    expect(await withoutSelected.text()).toContain('"type":"source","jid":"a"');
    requests.length = 0;
    const dashboard = await (await post({ selectedJid: "g", contextJids: [], messages: [{ role: "user", content: "Dashboard" }] })).text();
    expect(dashboard).toContain('"type":"source","jid":"a"');
    expect(requests[0]!.body.messages[0].content).toContain("Search scope: dashboard");
  } finally { child.kill(); await child.exited; provider.stop(true); rmSync(f.dir, { recursive: true, force: true }); }
});

test("agent streams attachment tool results end-to-end and persists validated downloads offline", async () => {
  const { createOpenAI } = await import("@ai-sdk/openai");
  const f = fixture();
  const db = new Database(f.archive);
  db.exec("UPDATE messages SET text=NULL,media_type='video' WHERE event_id='m1'");
  db.close();
  let store = new Store(f.archive, f.crm), unavailable = false;
  const requests: { path: string; body: any }[] = [], prepared: string[][] = [];
  const attachment = { jid: "a", eventId: "m1", filename: "earlier-video.mp4" };
  const failure = "WhatsApp has not supplied this older video's media keys.";
  const media = { prepare: async (jid: string, eventId: string) => {
    prepared.push([jid, eventId]);
    if (unavailable) throw new MediaError(failure, 409, "metadata_unavailable");
    return { url: "/api/chats/a/messages/m1/download", filename: attachment.filename };
  } };
  const provider = Bun.serve({ hostname: "127.0.0.1", port: 0, async fetch(req) {
    requests.push({ path: new URL(req.url).pathname, body: await req.json() });
    const step = requests.length;
    const chunks = step <= 2 ? [
      { delta: { tool_calls: [{ index: 0, id: `media-${step}`, type: "function", function: {
        name: step === 1 ? "searchMessages" : "downloadAttachment",
        arguments: JSON.stringify(step === 1 ? { mediaType: "video" } : { jid: "a", eventId: "m1" }),
      } }] }, finish_reason: null },
      { delta: {}, finish_reason: "tool_calls" },
    ] : [{ delta: { content: "Media request complete." }, finish_reason: null }, { delta: {}, finish_reason: "stop" }];
    return new Response(chunks.map(choice => `data: ${JSON.stringify({ id: "media", object: "chat.completion.chunk", created: 1, model: "fake", choices: [{ index: 0, ...choice }] })}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  } });
  try {
    const model = createOpenAI({ baseURL: `http://127.0.0.1:${provider.port}/v1`, apiKey: "fixture-key" }).chat("fake");
    let attachments: { jid: string; eventId: string; filename: string }[] = [];
    for (const fail of [false, true]) {
      unavailable = fail; requests.length = 0;
      const response = agentResponse(store, { contextJids: ["a"], messages: [{ role: "user", content: "Find and download the video." }] }, undefined, model, media);
      expect(response.headers.get("Content-Type")).toContain("application/x-ndjson");
      const events: AgentEvent[] = (await response.text()).trim().split("\n").map(line => JSON.parse(line));
      expect(events.filter(e => e.type === "tool")).toEqual([{ type: "tool", name: "searchMessages" }, { type: "tool", name: "downloadAttachment" }]);
      expect(events.filter(e => e.type === "attachment")).toEqual(fail ? [] : [{ type: "attachment", ...attachment }]);
      expect(events).toContainEqual({ type: "text", text: "Media request complete." });
      expect(events.at(-1)).toEqual({ type: "done" });
      expect(requests).toHaveLength(3);
      expect(requests.every(r => r.path === "/v1/chat/completions")).toBe(true);
      const system = requests[0]!.body.messages[0].content;
      expect(system).toContain("then call downloadAttachment with its jid and event_id");
      expect(system).toContain("A successful retrieval displays a download button");
      expect(system).toContain("If retrieval fails, explain the actual tool error");
      const search = requests[1]!.body.messages.find((m: any) => m.role === "tool");
      expect(JSON.parse(search.content)).toMatchObject({ success: true, data: { total: 1, messages: [{ jid: "a", event_id: "m1" }] } });
      const download = requests[2]!.body.messages.find((m: any) => m.role === "tool" && m.tool_call_id === "media-2");
      expect(JSON.parse(download.content)).toEqual(fail
        ? { success: false, error: failure, code: "metadata_unavailable" }
        : { success: true, data: { ...attachment, url: "/api/chats/a/messages/m1/download" } });
      if (!fail) attachments = events.filter(e => e.type === "attachment").map(({ jid, eventId, filename }) => ({ jid, eventId, filename }));
    }
    expect(prepared).toEqual([["a", "m1"], ["a", "m1"]]);
    const input = { title: "Video download", contextJids: ["a"], messages: [{ role: "assistant", content: "Video", attachments }] };
    const saved = store.saveSession(input)!;
    expect(saved.messages[0]!.attachments).toEqual([attachment]);
    store.close(); rmSync(f.archive);
    store = new Store(f.archive, f.crm);
    expect(store.sessions()).toEqual([saved]);
    expect(store.saveSession(input, saved.id)!.messages[0]!.attachments).toEqual([attachment]);
    const before = store.sessions();
    for (const bad of [
      { ...attachment, filename: "" }, { ...attachment, filename: "bad\r\nname" }, { ...attachment, filename: "bad\0name" }, { ...attachment, filename: "x".repeat(151) },
      { ...attachment, jid: " " }, { ...attachment, jid: "bad\0jid" }, { ...attachment, jid: "x".repeat(301) },
      { ...attachment, eventId: "" }, { ...attachment, eventId: "bad\0id" }, { ...attachment, eventId: "x".repeat(501) },
    ]) {
      expect(() => store.saveSession({ ...input, messages: [{ role: "assistant", content: "Video", attachments: [bad] }] }, saved.id)).toThrow(InputError);
    }
    expect(() => store.saveSession({ ...input, messages: [{ role: "assistant", content: "Video", attachments: Array(11).fill(attachment) }] }, saved.id)).toThrow(InputError);
    expect(store.sessions()).toEqual(before);
  } finally { provider.stop(true); store.close(); rmSync(f.dir, { recursive: true, force: true }); }
});
