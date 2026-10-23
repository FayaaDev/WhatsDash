import { test, expect } from "bun:test";
import { Database } from "bun:sqlite";
import { chmodSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createAgentTools, agentResponse, normalizeBaseURL, type AgentEvent } from "./agent";
import { Store, InputError } from "./store";

function fixture() {
  const dir = mkdtempSync(join(tmpdir(), "whatsdash-agent-"));
  const archive = join(dir, "archive.sqlite"), crm = join(dir, "crm.sqlite");
  const db = new Database(archive);
  db.exec(`CREATE TABLE chats(jid TEXT PRIMARY KEY,name TEXT,kind TEXT,last_message_at INTEGER,unread_count INTEGER,removed INTEGER DEFAULT 0,hidden INTEGER DEFAULT 0,deleted_at INTEGER);
    CREATE TABLE contacts(jid TEXT PRIMARY KEY,full_name TEXT,phone TEXT,about_text TEXT,business_name TEXT,deleted_at INTEGER);
    CREATE TABLE messages(rowid INTEGER PRIMARY KEY,event_id TEXT,chat_jid TEXT,sender_name TEXT,from_me INTEGER,ts INTEGER,text TEXT,message_type TEXT,media_type TEXT,media_title TEXT,deleted_at INTEGER);
    INSERT INTO chats(jid,name,kind,last_message_at,unread_count) VALUES ('a','Alice','dm',100,1),('g','Team','group',90,0),('hidden','Hidden','dm',100,0),('removed','Removed','dm',100,0),('deleted','Deleted','dm',100,0),('status','Status','status',100,0);
    UPDATE chats SET hidden=1 WHERE jid='hidden'; UPDATE chats SET removed=1 WHERE jid='removed'; UPDATE chats SET deleted_at=1 WHERE jid='deleted';
    INSERT INTO contacts VALUES('a','Alice Adams','15551234',NULL,NULL,NULL);`);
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
    env: { ...process.env, PATH: "", PORT: String(port), WACRAWL_DB: f.archive, CRM_DB: f.crm }, stdout: "ignore", stderr: "ignore",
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
    env: { ...process.env, TZ: "Asia/Riyadh", PORT: String(port), WACRAWL_DB: f.archive, CRM_DB: f.crm,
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
