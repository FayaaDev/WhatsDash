import { Store, InputError, ArchiveUnavailable, archivePath } from "./store";
import { resolve, sep } from "node:path";
import { realpath } from "node:fs/promises";
import { agentResponse, timezone } from "./agent";
import { LinkedDevice, MediaError } from "./linked-device";

const store = new Store(archivePath, process.env.CRM_DB || "./data/crm.sqlite");
const whatsapp = new LinkedDevice(store);
void whatsapp.resume().catch(() => {});
const dist = resolve(import.meta.dir, "dist");
let syncing = false;
let lastSync: string | null = null;
let syncError: string | undefined;
const json = (value: unknown, status = 200) => Response.json(value, { status });
const notFound = () => json({ error: "Not found" }, 404);
async function body(req: Request, maxSize = 65536) {
  if (!req.headers.get("content-type")?.includes("application/json")) throw new InputError("Expected application/json");
  const reader = req.body?.getReader();
  if (!reader) throw new InputError("Missing JSON body");
  const chunks: Uint8Array[] = []; let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > maxSize) { await reader.cancel(); throw new InputError("Body too large"); }
    chunks.push(value);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new InputError("Invalid JSON"); }
}
async function sync(binary: string) {
  syncing = true; syncError = undefined;
  try {
    // Discard CLI output: diagnostics can include private source data.
    const source = process.env.WACRAWL_SOURCE;
    const child = Bun.spawn([binary, "--json", "--db", archivePath, ...(source ? ["--source", source] : []), "sync"], { stdout: "ignore", stderr: "ignore" });
    const code = await child.exited;
    if (code !== 0) syncError = `wacrawl sync failed (exit ${code}). Check source access and account binding.`;
    else lastSync = new Date().toISOString();
  } catch { syncError = "Unable to start wacrawl sync."; }
  finally { syncing = false; }
}
function startAutoSync() {
  const binary = Bun.which("wacrawl");
  if (!binary) return;
  setInterval(() => {
    if (!syncing) void sync(binary);
  }, 60_000);
}
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
Bun.serve({
  hostname: process.env.HOST || "127.0.0.1", port,
  async fetch(req, server) {
    try {
      const url = new URL(req.url), path = url.pathname;
      if (path.startsWith("/api/")) {
        if (path === "/api/whatsapp" && req.method === "GET") return json(whatsapp.status());
        if (path === "/api/whatsapp/connect" && req.method === "POST") return json(await whatsapp.connect());
        if (path === "/api/whatsapp" && req.method === "DELETE") return json(await whatsapp.disconnect());
        const media = path.match(/^\/api\/chats\/([^/]+)\/messages\/([^/]+)\/download$/);
        if (media && (req.method === "POST" || req.method === "GET")) {
          let jid: string, eventId: string;
          try { jid = decodeURIComponent(media[1]!); eventId = decodeURIComponent(media[2]!); } catch { throw new InputError("Invalid message path encoding"); }
          if (req.method === "GET") return whatsapp.download(jid,eventId);
          server.timeout(req,0);
          return json(await whatsapp.prepare(jid,eventId));
        }
        if (path === "/api/status" && req.method === "GET") {
          let state;
          try { state = store.status(); }
          catch { state = { connected: false, counts: { all: 0, open: 0, pending: 0, resolved: 0, followups: 0 }, messageCount: 0, contactCount: 0, lastSync: null, error: "Archive could not be read. Check its path and schema." }; }
          return json({ ...state, timezone, archivePath, installed: !!Bun.which("wacrawl"), syncing, lastSync: lastSync || state.lastSync, ...(syncError ? { error: syncError } : {}) });
        }
        if (path === "/api/agent" && req.method === "POST") {
          const input = await body(req);
          server.timeout(req, 0); // Model/tool steps can be quiet longer than Bun's default idle timeout.
          return agentResponse(store, input, req.signal, undefined, whatsapp);
        }
        if (path === "/api/chats" && req.method === "GET") return json(store.chats(url.searchParams));
        if (path === "/api/sessions" && req.method === "GET") return json(store.sessions());
        if (path === "/api/sessions" && req.method === "POST") return json(store.saveSession(await body(req, 524288)),201);
        const session = path.match(/^\/api\/sessions\/([^/]+)$/);
        if (session) {
          let id: string;
          try { id = decodeURIComponent(session[1]!); } catch { throw new InputError("Invalid session ID encoding"); }
          if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(id)) throw new InputError("Invalid session ID");
          if (req.method === "PUT") { const data = store.saveSession(await body(req, 524288),id); return data ? json(data) : notFound(); }
          if (req.method === "DELETE") return store.deleteSession(id) ? new Response(null,{ status: 204 }) : notFound();
        }
        if (path === "/api/sync" && req.method === "POST") {
          if (syncing) return json({ syncing: true }, 202);
          const binary = Bun.which("wacrawl");
          if (!binary) return json({ error: "wacrawl is not installed" }, 503);
          void sync(binary);
          return json({ syncing: true }, 202);
        }
        const chat = path.match(/^\/api\/chats\/([^/]+)(?:\/(messages|notes))?$/);
        if (chat) {
          let jid: string;
          try { jid = decodeURIComponent(chat[1]!); } catch { throw new InputError("Invalid chat ID encoding"); }
          if (!chat[2] && req.method === "GET") { const data = store.detail(jid); return data ? json(data) : notFound(); }
          if (!chat[2] && req.method === "PATCH") { const data = store.update(jid, await body(req)); return data ? json(data) : notFound(); }
          if (chat[2] === "messages" && req.method === "GET") {
            for (const key of url.searchParams.keys()) if (key !== "before") throw new InputError("Unknown message filter");
            if (!store.chat(jid)) return notFound();
            return json(store.messages(jid,url.searchParams.get("before")));
          }
          if (chat[2] === "notes" && req.method === "POST") { const note = store.addNote(jid,await body(req)); return note ? json(note,201) : notFound(); }
        }
        const note = path.match(/^\/api\/notes\/([^/]+)$/);
        if (note && req.method === "PATCH") { const data = store.updateNote(note[1]!, await body(req)); return data ? json(data) : notFound(); }
        if (note && req.method === "DELETE") return store.deleteNote(note[1]!) ? new Response(null,{ status: 204 }) : notFound();
        return notFound();
      }
      if (req.method !== "GET" && req.method !== "HEAD") return notFound();
      let decoded: string;
      try { decoded = decodeURIComponent(path); } catch { throw new InputError("Invalid path"); }
      if (decoded.includes("\0") || decoded.split("/").some(part => part.startsWith("."))) return notFound();
      const filePath = resolve(dist, `.${decoded === "/" ? "/index.html" : decoded}`);
      if (!filePath.startsWith(dist + sep)) return notFound();
      const file = Bun.file(filePath);
      if (!await file.exists()) return notFound();
      const [root, target] = await Promise.all([realpath(dist), realpath(filePath)]);
      if (!target.startsWith(root + sep)) return notFound();
      return new Response(req.method === "HEAD" ? null : file, { headers: { "Content-Type": file.type } });
    } catch (error) {
      if (error instanceof MediaError) return json({ error: error.message, code: error.code },error.status);
      if (error instanceof InputError) return json({ error: error.message },400);
      if (error instanceof ArchiveUnavailable) return json({ error: error.message },503);
      return json({ error: "Unable to complete request" },500);
    }
  },
});
startAutoSync();
console.log(`WhatsDash listening at http://127.0.0.1:${port}`);
