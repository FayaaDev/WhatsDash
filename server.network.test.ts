import { test, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("HTTP agent survives a provider quiet longer than Bun's default idle timeout", async () => {
  const dir = mkdtempSync(join(tmpdir(), "whatsdash-network-"));
  let providerRequests = 0;
  const provider = Bun.serve({ hostname: "127.0.0.1", port: 0, idleTimeout: 0, async fetch(req) {
    expect(new URL(req.url).pathname).toBe("/v1/chat/completions");
    await req.json();
    providerRequests++;
    // Bun defaults to 10 seconds, with timer granularity observed around 12 seconds.
    await Bun.sleep(18_000);
    const chunks = [{ delta: { content: "Delayed fixture reply" }, finish_reason: null }, { delta: {}, finish_reason: "stop" }];
    return new Response(chunks.map(choice => `data: ${JSON.stringify({ id: "mock", object: "chat.completion.chunk", created: 1, model: "fake", choices: [{ index: 0, ...choice }] })}\n\n`).join("") + "data: [DONE]\n\n", { headers: { "Content-Type": "text/event-stream" } });
  } });
  const reserve = Bun.serve({ hostname: "127.0.0.1", port: 0, fetch: () => new Response() });
  const port = reserve.port!; reserve.stop(true);
  const child = Bun.spawn([process.execPath, "--no-env-file", join(import.meta.dir, "server.ts")], {
    env: { PATH: "", PORT: String(port), WACRAWL_DB: join(dir, "missing-archive.sqlite"), CRM_DB: join(dir, "crm.sqlite"), WHATSAPP_DATA_DIR: join(dir, "whatsapp"),
      OPENAI_API_KEY: "fixture-key", OPENAI_MODEL: "fake", OPENAI_BASE_URL: `http://127.0.0.1:${provider.port}/v1/chat/completions` },
    stdout: "ignore", stderr: "pipe",
  });
  try {
    const base = `http://127.0.0.1:${port}`;
    let ready = false;
    for (let i = 0; i < 150; i++) {
      try {
        const status = await fetch(`${base}/api/status`, { signal: AbortSignal.timeout(1000) });
        await status.text(); ready = status.ok;
        if (ready) break;
      } catch {}
      await Bun.sleep(20);
    }
    expect(ready).toBe(true);
    const response = await fetch(`${base}/api/agent`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ messages: [{ role: "user", content: "Reply without using tools." }] }),
      signal: AbortSignal.timeout(30_000),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get("Content-Type")).toContain("application/x-ndjson");
    const events = (await response.text()).trim().split("\n").map(line => JSON.parse(line));
    expect(events).toContainEqual({ type: "text", text: "Delayed fixture reply" });
    expect(events.at(-1)).toEqual({ type: "done" });
    expect(events.some(event => event.type === "error")).toBe(false);
    expect(providerRequests).toBe(1);
  } finally {
    child.kill(); await child.exited;
    const diagnostics = await new Response(child.stderr).text();
    if (diagnostics) console.error(diagnostics);
    provider.stop(true);
    rmSync(dir, { recursive: true, force: true });
  }
}, 35_000);
