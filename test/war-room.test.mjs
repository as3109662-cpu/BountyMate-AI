import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

test("persists actual provider responses and reports provider/model/token metadata", async () => {
  let providerCalls = 0;
  const provider = createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const request = JSON.parse(body);
    providerCalls++;
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      choices: [{ message: { content: `Provider response ${providerCalls}: Evidence quote: "Supplied test specification". Reviewed ${request.messages.at(-1).content.slice(0, 40)}` } }],
      usage: { prompt_tokens: 11, completion_tokens: 7 }
    }));
  });
  await new Promise(resolve => provider.listen(0, "127.0.0.1", resolve));
  const providerAddress = provider.address();
  const dir = await mkdtemp(join(tmpdir(), "bountymate-test-"));
  const appPort = await new Promise(resolve => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
  const app = spawn(process.execPath, ["server.mjs"], {
    cwd: new URL("..", import.meta.url),
    env: {
      ...process.env, HOST: "127.0.0.1", PORT: String(appPort),
      DB_PATH: join(dir, "test.sqlite"), AI_API_KEY: "test-key",
      AI_BASE_URL: `http://127.0.0.1:${providerAddress.port}/v1/chat/completions`,
      AI_PROVIDER: "Test provider", AI_MODEL: "test-model"
    },
    stdio: ["ignore", "ignore", "pipe"]
  });
  const base = `http://127.0.0.1:${appPort}`;
  try {
    let ready = false;
    for (let i = 0; i < 80; i++) {
      if (app.exitCode !== null) throw new Error("App exited before it became ready.");
      try {
        const response = await fetch(`${base}/api/health`);
        if (response.ok) { ready = true; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(ready, true, "app should start and expose its health endpoint");
    const created = await fetch(`${base}/api/sessions`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({
        title: "Test session", scope: "Authorized sample scope",
        context: "Supplied test specification", agentIds: ["lead", "api", "false-positive", "verification", "report"],
        maxRounds: 4, maxRequestsPerAgent: 8
      })
    });
    assert.equal(created.status, 201);
    const session = await created.json();
    assert.match(await (await fetch(base)).text(), /AI Research War Room/);
    const ws = new WebSocket(`ws://127.0.0.1:${appPort}/ws/research/${session.id}`);
    const wsEvents = [];
    ws.addEventListener("message", event => wsEvents.push(JSON.parse(event.data)));
    const connected = await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new Error(`WebSocket did not connect (state ${ws.readyState}).`)), 3000);
      ws.addEventListener("message", event => {
        const value = JSON.parse(event.data);
        if (value.type === "connected") {
          clearTimeout(timeout);
          resolve(value);
        }
      });
      ws.addEventListener("error", event => { clearTimeout(timeout); reject(new Error(`WebSocket connection failed: ${event.message || ""}`)); }, { once: true });
    });
    assert.equal(connected.sessionId, session.id);
    assert.equal((await fetch(`${base}/api/sessions/${session.id}/run`, { method: "POST" })).status, 202);
    let result;
    for (let i = 0; i < 300; i++) {
      result = await (await fetch(`${base}/api/sessions/${session.id}`)).json();
      if (["completed", "error", "stopped"].includes(result.status)) break;
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(result.status, "completed");
    assert.equal(providerCalls, 8, "lead, four specialist rounds, reviewers, and report should use provider calls");
    const responses = result.messages.filter(message => message.senderType === "agent");
    assert.ok(responses.length >= 5);
    assert.ok(responses.every(message => message.provider === "Test provider" && message.model === "test-model"));
    assert.ok(responses.every(message => message.promptTokens === 11 && message.completionTokens === 7));
    assert.ok(responses.every(message => message.content.startsWith("Provider response ")));
    assert.ok(responses.every(message => message.evidenceRefs.some(ref => ref.excerpt === "Supplied test specification")));
    assert.equal(wsEvents.filter(event => event.type === "agent_connected").length, 8);
    assert.ok(wsEvents.some(event => event.type === "agent_typing" && event.active));
    assert.ok(result.agents.some(agent => agent.tokensUsed > 0));
    const exportResponse = await fetch(`${base}/api/sessions/${session.id}/export`);
    assert.equal(exportResponse.status, 200);
    const exported = await exportResponse.json();
    assert.equal(exported.messages.length, result.messages.length);
    ws.close();
  } finally {
    app.kill("SIGTERM");
    await new Promise(resolve => app.once("exit", resolve));
    await new Promise(resolve => provider.close(resolve));
    await rm(dir, { recursive: true, force: true });
  }
});
