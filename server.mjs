import { createServer } from "node:http";
import { randomUUID, createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { mkdirSync } from "node:fs";
import { dirname, extname, join, normalize } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";

const root = dirname(fileURLToPath(import.meta.url));
const publicDir = join(root, "public");
const dbPath = process.env.DB_PATH || join(root, "data", "bountymate.sqlite");
mkdirSync(dirname(dbPath), { recursive: true });
const db = new DatabaseSync(dbPath);
db.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY, title TEXT NOT NULL, scope TEXT NOT NULL,
    context TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'idle',
    max_rounds INTEGER NOT NULL DEFAULT 2, max_requests_per_agent INTEGER NOT NULL DEFAULT 8,
    created_at TEXT NOT NULL, updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS agents (
    id TEXT NOT NULL, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    name TEXT NOT NULL, role TEXT NOT NULL, provider TEXT NOT NULL, model TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'unconfigured', enabled INTEGER NOT NULL DEFAULT 1,
    tokens_used INTEGER NOT NULL DEFAULT 0, requests_made INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (session_id, id)
  );
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    conversation_id TEXT NOT NULL, thread_id TEXT NOT NULL, agent_id TEXT,
    sender_type TEXT NOT NULL, sender_name TEXT NOT NULL, provider TEXT, model TEXT,
    role TEXT, content TEXT NOT NULL, timestamp TEXT NOT NULL, task_id TEXT,
    parent_message_id TEXT, evidence_refs TEXT NOT NULL DEFAULT '[]',
    execution_status TEXT NOT NULL, delivery_status TEXT NOT NULL DEFAULT 'delivered',
    prompt_tokens INTEGER NOT NULL DEFAULT 0, completion_tokens INTEGER NOT NULL DEFAULT 0
  );
  CREATE INDEX IF NOT EXISTS messages_session_time ON messages(session_id, timestamp);
  CREATE TABLE IF NOT EXISTS tasks (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    agent_id TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL,
    source_message_id TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
    UNIQUE (session_id, agent_id, title, source_message_id)
  );
  CREATE TABLE IF NOT EXISTS findings (
    id TEXT PRIMARY KEY, session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
    message_id TEXT NOT NULL, agent_id TEXT NOT NULL, summary TEXT NOT NULL,
    classification TEXT NOT NULL, evidence_refs TEXT NOT NULL DEFAULT '[]',
    review_status TEXT NOT NULL DEFAULT 'unreviewed', created_at TEXT NOT NULL
  );
`);

const AGENT_DEFS = [
  ["lead", "Lead Researcher", "Lead Researcher"],
  ["api", "API Analyst", "API Analyst"],
  ["web", "Web Security Analyst", "Web Security Analyst"],
  ["code", "Code Analyst", "Code Analyst"],
  ["auth", "Authentication Analyst", "Authentication Analyst"],
  ["false-positive", "False Positive Reviewer", "False Positive Reviewer"],
  ["verification", "Verification Agent", "Verification Agent"],
  ["report", "Report Writer", "Report Writer"]
];
const providerName = process.env.AI_PROVIDER || "OpenAI-compatible";
const modelName = process.env.AI_MODEL || "gpt-4o-mini";
const apiKey = process.env.AI_API_KEY || process.env.OPENAI_API_KEY || "";
const apiUrl = process.env.AI_BASE_URL || "https://api.openai.com/v1/chat/completions";
const fallbackModel = process.env.AI_FALLBACK_MODEL || "";
const maxInputLength = 20000;

const hubs = new Map();
const wsSockets = new Set();
const running = new Map();
const paused = new Set();
const cancelled = new Set();

function now() { return new Date().toISOString(); }
function safeJson(res, status, value) {
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" });
  res.end(JSON.stringify(value));
}
async function bodyJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1024 * 1024) throw new Error("Request body exceeds 1 MB.");
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString("utf8")); }
  catch { throw new Error("Request body must be valid JSON."); }
}
function getSession(id) {
  return db.prepare("SELECT * FROM sessions WHERE id = ?").get(id);
}
function getAgents(sessionId) {
  return db.prepare("SELECT * FROM agents WHERE session_id = ? AND enabled = 1 ORDER BY rowid").all(sessionId);
}
function event(sessionId, type, data = {}) {
  const payload = JSON.stringify({ type, timestamp: now(), ...data });
  for (const client of hubs.get(sessionId) || []) {
    if (client.isWsOpen) sendFrame(client, payload);
  }
}
function makeMessage(sessionId, message) {
  const id = randomUUID();
  const timestamp = now();
  const full = {
    id, sessionId, conversationId: sessionId, threadId: message.threadId || sessionId,
    agentId: message.agentId || null, senderType: message.senderType,
    senderName: message.senderName, provider: message.provider || null,
    model: message.model || null, role: message.role || null, content: message.content,
    timestamp, taskId: message.taskId || null, parentMessageId: message.parentMessageId || null,
    evidenceRefs: message.evidenceRefs || [], executionStatus: message.executionStatus || "completed",
    deliveryStatus: "delivered", promptTokens: message.promptTokens || 0,
    completionTokens: message.completionTokens || 0
  };
  db.prepare(`INSERT INTO messages
    (id, session_id, conversation_id, thread_id, agent_id, sender_type, sender_name, provider, model,
    role, content, timestamp, task_id, parent_message_id, evidence_refs, execution_status,
    delivery_status, prompt_tokens, completion_tokens)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    .run(full.id, sessionId, full.conversationId, full.threadId, full.agentId, full.senderType,
      full.senderName, full.provider, full.model, full.role, full.content, full.timestamp,
      full.taskId, full.parentMessageId, JSON.stringify(full.evidenceRefs), full.executionStatus,
      full.deliveryStatus, full.promptTokens, full.completionTokens);
  event(sessionId, "agent_message", { message: full });
  return full;
}
function systemMessage(sessionId, type, content, extra = {}) {
  const msg = makeMessage(sessionId, {
    senderType: "system", senderName: "Research System", role: "System",
    content, executionStatus: "system", ...extra
  });
  event(sessionId, type, { message: msg, ...extra });
  return msg;
}
function messageRows(sessionId, q = "") {
  const rows = q
    ? db.prepare(`SELECT * FROM messages WHERE session_id = ? AND
      (content LIKE ? OR sender_name LIKE ? OR role LIKE ?) ORDER BY timestamp`)
      .all(sessionId, `%${q}%`, `%${q}%`, `%${q}%`)
    : db.prepare("SELECT * FROM messages WHERE session_id = ? ORDER BY timestamp").all(sessionId);
  return rows.map(row => ({
    id: row.id, sessionId: row.session_id, conversationId: row.conversation_id,
    threadId: row.thread_id, agentId: row.agent_id, senderType: row.sender_type,
    senderName: row.sender_name, provider: row.provider, model: row.model, role: row.role,
    content: row.content, timestamp: row.timestamp, taskId: row.task_id,
    parentMessageId: row.parent_message_id, evidenceRefs: JSON.parse(row.evidence_refs),
    executionStatus: row.execution_status, deliveryStatus: row.delivery_status,
    promptTokens: row.prompt_tokens, completionTokens: row.completion_tokens
  }));
}
function taskUpdate(taskId, status) {
  db.prepare("UPDATE tasks SET status = ?, updated_at = ? WHERE id = ?").run(status, now(), taskId);
}
function createTask(sessionId, agent, title, sourceMessageId = null) {
  const existing = db.prepare(`SELECT * FROM tasks WHERE session_id = ? AND agent_id = ?
    AND title = ? AND source_message_id IS ?`).get(sessionId, agent.id, title, sourceMessageId);
  if (existing && ["queued", "running", "completed"].includes(existing.status)) return null;
  const id = randomUUID();
  db.prepare(`INSERT INTO tasks (id, session_id, agent_id, title, status, source_message_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, 'queued', ?, ?, ?)`)
    .run(id, sessionId, agent.id, title, sourceMessageId, now(), now());
  return id;
}
function taskEvent(sessionId, taskId, type, agent, title) {
  event(sessionId, type, { taskId, agentId: agent.id, title, agentName: agent.name });
}
function systemPrompt(session, task, agent) {
  return [
    `You are ${agent.name}, a specialist in an authorized security research session.`,
    `Analyze only the user-supplied scope and materials. Do not perform network access,`,
    `suggest exploit execution, claim a vulnerability is confirmed without evidence, or`,
    `invent observations. Clearly separate supplied facts, hypotheses, and missing evidence.`,
    `The target scope supplied by the user is: ${session.scope}`,
    `Session context: ${session.context || "(none supplied)"}`,
    `Research task: ${task}`
  ].join("\n");
}
function citedEvidence(content, sessionContext) {
  if (!sessionContext) return [];
  const refs = [];
  const seen = new Set();
  for (const match of content.matchAll(/["“]([\s\S]{20,300}?)["”]/g)) {
    const excerpt = match[1].trim();
    if (excerpt && sessionContext.includes(excerpt) && !seen.has(excerpt)) {
      seen.add(excerpt);
      refs.push({ source: "User-supplied research context", excerpt });
    }
  }
  return refs;
}
function sharedContext(sessionId, limit = 18) {
  return messageRows(sessionId).slice(-limit).map(m =>
    `[${m.senderName}${m.model ? ` / ${m.model}` : ""} @ ${m.timestamp}] ${m.content}`
  ).join("\n\n");
}
async function callModel(sessionId, agent, task, opts = {}) {
  if (!apiKey) throw new Error("No model API key is configured. Set AI_API_KEY or OPENAI_API_KEY.");
  const session = getSession(sessionId);
  const budget = db.prepare("SELECT requests_made FROM agents WHERE session_id = ? AND id = ?")
    .get(sessionId, agent.id);
  if (budget.requests_made >= session.max_requests_per_agent) {
    throw new Error(`Per-agent request limit (${session.max_requests_per_agent}) reached.`);
  }
  const controller = new AbortController();
  const controllers = running.get(sessionId)?.controllers || new Set();
  controllers.add(controller);
  const timeout = setTimeout(() => controller.abort(new Error("Model request timed out.")), 90000);
  const selectedModel = agent.model || modelName;
  const tryModel = async (model) => {
    db.prepare("UPDATE agents SET status = 'working', requests_made = requests_made + 1 WHERE session_id = ? AND id = ?")
      .run(sessionId, agent.id);
    event(sessionId, "agent_typing", { agentId: agent.id, agentName: agent.name, taskId: opts.taskId, active: true });
    const response = await fetch(apiUrl, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: systemPrompt(session, task, agent) },
          ...(opts.context ? [{ role: "user", content: `Shared research room context:\n${opts.context}` }] : []),
          { role: "user", content: task }
        ],
        temperature: 0.2
      }),
      signal: controller.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error?.message || `Model provider returned HTTP ${response.status}.`);
    const content = data.choices?.[0]?.message?.content;
    if (typeof content !== "string" || !content.trim()) throw new Error("Model provider returned an empty response.");
    return { content: content.trim(), usage: data.usage || {}, model };
  };
  try {
    let result;
    try { result = await tryModel(selectedModel); }
    catch (error) {
      if (!fallbackModel || fallbackModel === selectedModel || controller.signal.aborted) throw error;
      event(sessionId, "agent_error", { agentId: agent.id, agentName: agent.name, message: error.message, fallback: fallbackModel });
      result = await tryModel(fallbackModel);
    }
    const promptTokens = Number(result.usage.prompt_tokens || 0);
    const completionTokens = Number(result.usage.completion_tokens || 0);
    db.prepare(`UPDATE agents SET status = 'ready', tokens_used = tokens_used + ?
      WHERE session_id = ? AND id = ?`).run(promptTokens + completionTokens, sessionId, agent.id);
    event(sessionId, "agent_connected", { agentId: agent.id, agentName: agent.name, provider: providerName, model: result.model });
    return { ...result, promptTokens, completionTokens };
  } finally {
    clearTimeout(timeout);
    controllers.delete(controller);
    db.prepare("UPDATE agents SET status = 'ready' WHERE session_id = ? AND id = ? AND status = 'working'")
      .run(sessionId, agent.id);
    event(sessionId, "agent_typing", { agentId: agent.id, agentName: agent.name, taskId: opts.taskId, active: false });
  }
}
async function waitWhilePaused(sessionId) {
  while (paused.has(sessionId) && !cancelled.has(sessionId)) {
    await new Promise(resolve => setTimeout(resolve, 200));
  }
  if (cancelled.has(sessionId)) throw new Error("Research stopped by user.");
}
async function runAgent(sessionId, agent, title, prompt, sourceMessageId = null, parentMessageId = null, threadId = sessionId) {
  const taskId = createTask(sessionId, agent, title, sourceMessageId);
  if (!taskId) return null;
  await waitWhilePaused(sessionId);
  taskUpdate(taskId, "running");
  taskEvent(sessionId, taskId, "task_started", agent, title);
  try {
    const result = await callModel(sessionId, agent, prompt, { taskId, context: sharedContext(sessionId) });
    const msg = makeMessage(sessionId, {
      agentId: agent.id, senderType: "agent", senderName: agent.name,
      provider: providerName, model: result.model, role: agent.role, content: result.content,
      taskId, parentMessageId, threadId, evidenceRefs: citedEvidence(result.content, getSession(sessionId).context),
      promptTokens: result.promptTokens,
      completionTokens: result.completionTokens, executionStatus: "completed"
    });
    taskUpdate(taskId, "completed");
    taskEvent(sessionId, taskId, "task_completed", agent, title);
    return msg;
  } catch (error) {
    taskUpdate(taskId, "failed");
    db.prepare("UPDATE agents SET status = 'error' WHERE session_id = ? AND id = ?").run(sessionId, agent.id);
    const detail = error.name === "AbortError" ? "Model request was cancelled or timed out." : error.message;
    const msg = makeMessage(sessionId, {
      agentId: agent.id, senderType: "system", senderName: agent.name, role: agent.role,
      content: `Agent request failed: ${detail}`, taskId, parentMessageId, threadId,
      executionStatus: "error"
    });
    event(sessionId, "agent_error", { agentId: agent.id, agentName: agent.name, taskId, message: detail });
    event(sessionId, "agent_disconnected", { agentId: agent.id, agentName: agent.name, taskId, message: detail });
    taskEvent(sessionId, taskId, "task_completed", agent, title);
    return msg;
  }
}
function recordFinding(sessionId, message) {
  const classification = /confirmed|verified/i.test(message.content) ? "unverified-claim" : "hypothesis";
  const summary = message.content.slice(0, 500);
  const id = randomUUID();
  db.prepare(`INSERT INTO findings (id, session_id, message_id, agent_id, summary, classification, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)`).run(id, sessionId, message.id, message.agentId, summary, classification, now());
  event(sessionId, "finding_created", { findingId: id, messageId: message.id, agentId: message.agentId, classification });
}
async function executeRun(sessionId) {
  const session = getSession(sessionId);
  const agents = getAgents(sessionId);
  const lead = agents.find(a => a.id === "lead") || agents[0];
  if (!lead) throw new Error("Select at least one agent.");
  try {
    db.prepare("UPDATE sessions SET status = 'running', updated_at = ? WHERE id = ?").run(now(), sessionId);
    systemMessage(sessionId, "task_started", "Authorized research run started. Analysis is limited to user-provided context and evidence.");
    const plan = await runAgent(sessionId, lead, "Plan session research",
      "Create a concise research plan for this session. Assign one focused, non-duplicative question to each enabled specialist; ask them to use only supplied material and label uncertainty. Do not state findings.", null);
    if (plan?.executionStatus === "completed") recordFinding(sessionId, plan);
    await waitWhilePaused(sessionId);
    const specialists = agents.filter(a => a.id !== lead.id && !["false-positive", "verification", "report"].includes(a.id));
    const specialistResults = [];
    for (let round = 1; round <= session.max_rounds; round++) {
      await waitWhilePaused(sessionId);
      const tasks = specialists.map(agent => {
        const task = round === 1
          ? `Independently analyze the supplied materials as ${agent.role}. Focus on your specialty. State any relevant evidence by quoting or identifying the supplied source, explain plausible alternatives, list missing evidence, and do not call a hypothesis a confirmed vulnerability.`
          : `Continue the discussion as ${agent.role}. Review prior agents' actual responses, answer relevant challenges, state where you disagree, identify alternative explanations, and note what evidence is still missing. Quote only exact evidence from supplied context; do not claim a hypothesis is confirmed.`;
        return runAgent(sessionId, agent, `Round ${round}: ${agent.role}`, task, plan?.id || null, specialistResults.at(-1)?.id || plan?.id || null);
      });
      const roundResults = await Promise.all(tasks);
      specialistResults.push(...roundResults.filter(Boolean));
      roundResults.filter(m => m?.executionStatus === "completed").forEach(m => recordFinding(sessionId, m));
    }
    await waitWhilePaused(sessionId);
    const reviewer = agents.find(a => a.id === "false-positive");
    const verifier = agents.find(a => a.id === "verification");
    const reviewInputs = specialistResults.filter(Boolean).map(m => `${m.senderName} (${m.model || "request failed"}): ${m.content}`).join("\n\n");
    const reviews = await Promise.all([
      reviewer && runAgent(sessionId, reviewer, "Review alternative explanations and false positives",
        `Review these actual agent responses. Challenge assumptions, identify false-positive explanations, and list what evidence would be required to support any claim. Do not invent evidence.\n\n${reviewInputs}`,
        null, specialistResults.find(Boolean)?.id || plan?.id || null),
      verifier && runAgent(sessionId, verifier, "Assess evidence and verification status",
        `Assess the quality and sufficiency of evidence in these actual agent responses. Distinguish supplied evidence from opinions and hypotheses; explicitly mark claims unverified when supporting evidence is absent.\n\n${reviewInputs}`,
        null, specialistResults.find(Boolean)?.id || plan?.id || null)
    ]);
    reviews.filter(m => m?.executionStatus === "completed").forEach(m => recordFinding(sessionId, m));
    await waitWhilePaused(sessionId);
    const reportWriter = agents.find(a => a.id === "report") || lead;
    const finalPrompt = `Prepare the consolidated session conclusion using only the actual conversation below. Include individual agent conclusions, agreement, disagreement, unresolved questions, evidence-backed observations versus AI hypotheses, false-positive concerns, lead assessment, and next permitted evidence-gathering steps. Do not upgrade an unverified claim to a finding. If evidence is insufficient, say so plainly.\n\n${sharedContext(sessionId, 30)}`;
    const finalMessage = await runAgent(sessionId, reportWriter, "Consolidate research conclusion", finalPrompt, null, null);
    if (finalMessage?.executionStatus === "completed") recordFinding(sessionId, finalMessage);
    if (!cancelled.has(sessionId)) {
      db.prepare("UPDATE sessions SET status = 'completed', updated_at = ? WHERE id = ?").run(now(), sessionId);
      systemMessage(sessionId, "research_completed", "Research run completed. Review the evidence and unresolved questions before drawing conclusions.");
    }
  } catch (error) {
    if (cancelled.has(sessionId)) {
      db.prepare("UPDATE sessions SET status = 'stopped', updated_at = ? WHERE id = ?").run(now(), sessionId);
      systemMessage(sessionId, "research_completed", "Research run stopped by user.");
    } else {
      db.prepare("UPDATE sessions SET status = 'error', updated_at = ? WHERE id = ?").run(now(), sessionId);
      systemMessage(sessionId, "agent_error", `Research run stopped: ${error.message}`);
    }
  } finally {
    running.delete(sessionId);
    paused.delete(sessionId);
    cancelled.delete(sessionId);
  }
}
function startRun(sessionId) {
  if (running.has(sessionId)) return false;
  cancelled.delete(sessionId);
  paused.delete(sessionId);
  const state = { controllers: new Set() };
  running.set(sessionId, state);
  executeRun(sessionId);
  return true;
}
async function handleUserRequest(sessionId, input) {
  const text = typeof input.text === "string" ? input.text.trim() : "";
  if (!text || text.length > maxInputLength) throw new Error(`Message must be between 1 and ${maxInputLength} characters.`);
  const session = getSession(sessionId);
  if (!session) throw new Error("Research session not found.");
  const agents = getAgents(sessionId);
  const target = input.toAgentId ? agents.filter(a => a.id === input.toAgentId) : agents;
  if (!target.length) throw new Error("Select a connected agent.");
  const userMsg = makeMessage(sessionId, {
    senderType: "user", senderName: "You", role: "Researcher", content: text,
    executionStatus: "submitted", threadId: input.toAgentId || sessionId
  });
  const action = input.action || "message";
  const prompt = action === "explain" ? `Explain the reasoning and uncertainty behind your earlier statement. Use only supplied evidence and do not add unsupported claims.\n\nUser request: ${text}`
    : action === "review" ? `Independently review this conclusion, challenge assumptions, and explain what evidence is missing. Do not perform active testing.\n\nConclusion to review: ${text}`
    : action === "second-opinion" ? `Provide an independent second opinion on this question. Identify plausible alternatives and label uncertainty.\n\nQuestion: ${text}`
    : action === "fresh-analysis" ? `Perform a fresh analysis of the supplied authorized context without relying on earlier conclusions. Clearly distinguish facts, hypotheses, and missing evidence.\n\nRequest: ${text}`
    : text;
  if (running.has(sessionId)) {
    const task = async () => {
      await waitWhilePaused(sessionId);
      await Promise.all(target.map(agent => runAgent(sessionId, agent, `User ${action}`, prompt, userMsg.id, userMsg.id, input.toAgentId || sessionId)));
    };
    task().catch(error => systemMessage(sessionId, "agent_error", error.message));
  } else {
    const state = { controllers: new Set() };
    running.set(sessionId, state);
    const task = async () => {
      try {
        await Promise.all(target.map(agent => runAgent(sessionId, agent, `User ${action}`, prompt, userMsg.id, userMsg.id, input.toAgentId || sessionId)));
      } finally { running.delete(sessionId); }
    };
    task().catch(error => systemMessage(sessionId, "agent_error", error.message));
  }
  return userMsg;
}

function sendFrame(socket, text) {
  const data = Buffer.from(text);
  let header;
  if (data.length < 126) {
    header = Buffer.from([0x81, data.length]);
  } else if (data.length < 65536) {
    header = Buffer.alloc(4);
    header[0] = 0x81; header[1] = 126; header.writeUInt16BE(data.length, 2);
  } else {
    header = Buffer.alloc(10);
    header[0] = 0x81; header[1] = 127; header.writeBigUInt64BE(BigInt(data.length), 2);
  }
  socket.write(Buffer.concat([header, data]));
}
function upgradeWebSocket(req, socket, sessionId) {
  if (!getSession(sessionId)) { socket.end("HTTP/1.1 404 Not Found\r\n\r\n"); return; }
  const key = req.headers["sec-websocket-key"];
  if (!key || req.headers.upgrade?.toLowerCase() !== "websocket") {
    socket.end("HTTP/1.1 400 Bad Request\r\n\r\n"); return;
  }
  const accept = createHash("sha1").update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").digest("base64");
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.isWsOpen = true;
  wsSockets.add(socket);
  if (!hubs.has(sessionId)) hubs.set(sessionId, new Set());
  hubs.get(sessionId).add(socket);
  socket.on("data", data => {
    if ((data[0] & 0x0f) === 0x8) socket.end(Buffer.from([0x88, 0x00]));
    else if ((data[0] & 0x0f) === 0x9) socket.write(Buffer.from([0x8a, 0x00]));
  });
  socket.on("close", () => { socket.isWsOpen = false; wsSockets.delete(socket); hubs.get(sessionId)?.delete(socket); });
  socket.on("error", () => { socket.isWsOpen = false; wsSockets.delete(socket); hubs.get(sessionId)?.delete(socket); });
  sendFrame(socket, JSON.stringify({ type: "connected", sessionId, timestamp: now() }));
}

async function handleApi(req, res, url) {
  const parts = url.pathname.split("/").filter(Boolean);
  if (req.method === "GET" && url.pathname === "/api/health") {
    return safeJson(res, 200, { ok: true, modelProvider: providerName, modelConfigured: Boolean(apiKey) });
  }
  if (req.method === "GET" && url.pathname === "/api/agents") {
    return safeJson(res, 200, AGENT_DEFS.map(([id, name, role]) => ({
      id, name, role, provider: providerName, model: modelName, configured: Boolean(apiKey)
    })));
  }
  if (req.method === "GET" && url.pathname === "/api/sessions") {
    return safeJson(res, 200, db.prepare("SELECT id, title, status, created_at AS createdAt, updated_at AS updatedAt FROM sessions ORDER BY created_at DESC").all());
  }
  if (req.method === "POST" && url.pathname === "/api/sessions") {
    const input = await bodyJson(req);
    const scope = typeof input.scope === "string" ? input.scope.trim() : "";
    if (!scope || scope.length > maxInputLength) return safeJson(res, 400, { error: "Provide an authorized research scope (up to 20,000 characters)." });
    const chosen = Array.isArray(input.agentIds) ? [...new Set(input.agentIds)] : [];
    if (!chosen.length || chosen.some(id => !AGENT_DEFS.some(a => a[0] === id))) {
      return safeJson(res, 400, { error: "Choose one or more listed agents." });
    }
    const id = randomUUID();
    const timestamp = now();
    const title = (typeof input.title === "string" && input.title.trim() ? input.title.trim() : scope.slice(0, 64)) || "Research session";
    const maxRounds = Math.max(1, Math.min(AGENT_DEFS.length, Number(input.maxRounds) || 4));
    const maxRequests = Math.max(1, Math.min(30, Number(input.maxRequestsPerAgent) || 8));
    db.prepare(`INSERT INTO sessions (id, title, scope, context, max_rounds, max_requests_per_agent, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(id, title, scope, String(input.context || "").slice(0, maxInputLength), maxRounds, maxRequests, timestamp, timestamp);
    const insertAgent = db.prepare(`INSERT INTO agents (id, session_id, name, role, provider, model, status)
      VALUES (?, ?, ?, ?, ?, ?, ?)`);
    for (const [agentId, name, role] of AGENT_DEFS.filter(a => chosen.includes(a[0]))) {
      insertAgent.run(agentId, id, name, role, providerName, modelName, apiKey ? "ready" : "unconfigured");
    }
    systemMessage(id, "task_completed", apiKey
      ? "Session created. Start research to send requests to the configured model provider."
      : "Session created. Configure a model API key to enable real agent responses.");
    return safeJson(res, 201, { id, title, status: "idle", scope, createdAt: timestamp, agents: getAgents(id).map(a => ({ id: a.id, name: a.name, role: a.role, provider: a.provider, model: a.model })) });
  }
  if (parts[0] !== "api" || parts[1] !== "sessions" || !parts[2]) return safeJson(res, 404, { error: "Not found." });
  const sessionId = parts[2];
  const session = getSession(sessionId);
  if (!session) return safeJson(res, 404, { error: "Research session not found." });
  if (req.method === "GET" && parts.length === 3) {
    const q = (url.searchParams.get("q") || "").slice(0, 200);
    return safeJson(res, 200, {
      id: session.id, title: session.title, scope: session.scope, context: session.context,
      status: session.status, maxRounds: session.max_rounds, createdAt: session.created_at,
      updatedAt: session.updated_at, running: running.has(sessionId), paused: paused.has(sessionId),
      agents: db.prepare("SELECT id, name, role, provider, model, status, enabled, tokens_used AS tokensUsed, requests_made AS requestsMade FROM agents WHERE session_id = ? ORDER BY rowid").all(sessionId),
      messages: messageRows(sessionId, q),
      tasks: db.prepare("SELECT id, agent_id AS agentId, title, status, source_message_id AS sourceMessageId, created_at AS createdAt FROM tasks WHERE session_id = ? ORDER BY created_at").all(sessionId),
      findings: db.prepare("SELECT id, message_id AS messageId, agent_id AS agentId, summary, classification, review_status AS reviewStatus, created_at AS createdAt FROM findings WHERE session_id = ? ORDER BY created_at").all(sessionId)
    });
  }
  if (req.method === "GET" && parts[3] === "export") {
    const detail = {
      session: { id: session.id, title: session.title, status: session.status, scope: session.scope },
      agents: db.prepare("SELECT id, name, role, provider, model, tokens_used AS tokensUsed, requests_made AS requestsMade FROM agents WHERE session_id = ?").all(sessionId),
      tasks: db.prepare("SELECT id, agent_id AS agentId, title, status, created_at AS createdAt FROM tasks WHERE session_id = ? ORDER BY created_at").all(sessionId),
      findings: db.prepare("SELECT id, message_id AS messageId, agent_id AS agentId, summary, classification, review_status AS reviewStatus FROM findings WHERE session_id = ?").all(sessionId),
      messages: messageRows(sessionId)
    };
    res.writeHead(200, {
      "content-type": "application/json; charset=utf-8",
      "content-disposition": `attachment; filename="bountymate-${sessionId}.json"`,
      "cache-control": "no-store"
    });
    return res.end(JSON.stringify(detail, null, 2));
  }
  if (req.method === "POST" && parts[3] === "run") {
    if (!apiKey) return safeJson(res, 503, { error: "No model API key configured. Set AI_API_KEY or OPENAI_API_KEY, then restart the server." });
    if (!startRun(sessionId)) return safeJson(res, 409, { error: "A research run is already active." });
    return safeJson(res, 202, { status: "running" });
  }
  if (req.method === "POST" && parts[3] === "pause") {
    if (!running.has(sessionId)) return safeJson(res, 409, { error: "No research run is active." });
    paused.add(sessionId);
    db.prepare("UPDATE sessions SET status = 'paused', updated_at = ? WHERE id = ?").run(now(), sessionId);
    systemMessage(sessionId, "research_paused", "Research paused. Any in-flight model request may finish; no subsequent task starts until resumed.");
    return safeJson(res, 200, { status: "paused" });
  }
  if (req.method === "POST" && parts[3] === "resume") {
    if (!running.has(sessionId) || !paused.has(sessionId)) return safeJson(res, 409, { error: "No paused research run is active." });
    paused.delete(sessionId);
    db.prepare("UPDATE sessions SET status = 'running', updated_at = ? WHERE id = ?").run(now(), sessionId);
    systemMessage(sessionId, "research_resumed", "Research resumed.");
    return safeJson(res, 200, { status: "running" });
  }
  if (req.method === "POST" && parts[3] === "stop") {
    if (!running.has(sessionId)) return safeJson(res, 409, { error: "No research run is active." });
    cancelled.add(sessionId);
    paused.delete(sessionId);
    for (const controller of running.get(sessionId).controllers) controller.abort();
    return safeJson(res, 202, { status: "stopping" });
  }
  if (req.method === "POST" && parts[3] === "messages") {
    const input = await bodyJson(req);
    try {
      const message = await handleUserRequest(sessionId, input);
      return safeJson(res, 202, { message });
    } catch (error) { return safeJson(res, 400, { error: error.message }); }
  }
  return safeJson(res, 404, { error: "Not found." });
}

const mime = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml" };
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || "localhost"}`);
    if (url.pathname.startsWith("/api/")) return await handleApi(req, res, url);
    const filename = normalize(url.pathname === "/" ? "/index.html" : url.pathname);
    const path = join(publicDir, filename);
    if (!path.startsWith(publicDir)) return safeJson(res, 403, { error: "Forbidden." });
    const body = await readFile(path);
    res.writeHead(200, { "content-type": mime[extname(path)] || "application/octet-stream", "cache-control": "no-cache" });
    res.end(body);
  } catch (error) {
    if (!res.headersSent) safeJson(res, 500, { error: error.message || "Internal server error." });
    else res.destroy();
  }
});
server.on("upgrade", (req, socket) => {
  const match = /^\/ws\/research\/([0-9a-f-]+)$/i.exec(new URL(req.url, "http://localhost").pathname);
  if (!match) { socket.end("HTTP/1.1 404 Not Found\r\n\r\n"); return; }
  upgradeWebSocket(req, socket, match[1]);
});
server.listen(Number(process.env.PORT || 8080), process.env.HOST || "127.0.0.1", () => {
  console.log(`BountyMate AI Research War Room listening on http://${process.env.HOST || "127.0.0.1"}:${process.env.PORT || 8080}`);
});
function shutdown() {
  for (const socket of wsSockets) socket.destroy();
  server.close(() => { db.close(); process.exit(0); });
  server.closeAllConnections();
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
