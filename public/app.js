const $ = selector => document.querySelector(selector);
const api = async (path, options = {}) => {
  const response = await fetch(path, { ...options, headers: { ...(options.body ? { "content-type": "application/json" } : {}), ...options.headers } });
  const data = response.headers.get("content-type")?.includes("application/json") ? await response.json() : response;
  if (!response.ok) throw new Error(data.error || `Request failed (${response.status}).`);
  return data;
};
const agentInfo = new Map();
let activeSession = null;
let socket = null;
let sessionData = null;
let mode = "group";
let searchTimer;
const initials = name => name.split(/\s+/).slice(0, 2).map(word => word[0]).join("").toUpperCase();
const esc = value => String(value ?? "").replace(/[&<>"']/g, char => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
const time = value => new Date(value).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
const selectedFilter = () => $("#agent-filter").value;

async function loadAgents() {
  const agents = await api("/api/agents");
  for (const agent of agents) agentInfo.set(agent.id, agent);
  $("#model-label").textContent = agents[0]?.configured ? `${agents[0].provider} · ${agents[0].model}` : "Model API key not configured";
  $("#agent-picker").innerHTML = agents.map(agent => `<label class="agent-choice"><input type="checkbox" value="${esc(agent.id)}" ${agent.id === "lead" || agent.id === "false-positive" || agent.id === "verification" ? "checked" : ""}><span>${esc(agent.name)}<small>${esc(agent.provider)} · ${esc(agent.model)}${agent.configured ? "" : " · key needed"}</small></span></label>`).join("");
  $("#agent-count").textContent = `${$("#agent-picker").querySelectorAll(":checked").length} selected`;
  $("#agent-picker").addEventListener("change", () => $("#agent-count").textContent = `${$("#agent-picker").querySelectorAll(":checked").length} selected`);
  $("#agent-filter").innerHTML = `<option value="">All agents</option>${agents.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}`;
  $("#recipient").innerHTML = `<option value="">All agents</option>${agents.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}`;
}
async function loadSessions() {
  const sessions = await api("/api/sessions");
  $("#session-list").innerHTML = sessions.length ? sessions.map(s => `<button class="session-item ${s.id === activeSession ? "active" : ""}" data-session="${esc(s.id)}"><span class="session-icon">◈</span><span><span class="session-name">${esc(s.title)}</span><span class="session-status">${esc(s.status)}</span></span></button>`).join("") : `<p class="empty-state">No research sessions yet.</p>`;
  $("#session-list").querySelectorAll("[data-session]").forEach(button => button.addEventListener("click", () => openSession(button.dataset.session)));
}
async function createSession(event) {
  event.preventDefault();
  const error = $("#setup-error");
  error.textContent = "";
  const agentIds = [...$("#agent-picker").querySelectorAll("input:checked")].map(input => input.value);
  try {
    const session = await api("/api/sessions", { method: "POST", body: JSON.stringify({
      scope: $("#scope").value, context: $("#context").value, agentIds,
      maxRounds: Number($("#max-rounds").value), maxRequestsPerAgent: Number($("#request-limit").value)
    }) });
    await loadSessions();
    await openSession(session.id);
  } catch (e) { error.textContent = e.message; }
}
async function openSession(id) {
  activeSession = id;
  closeSocket();
  $("#setup-view").classList.add("hidden");
  $("#room-view").classList.remove("hidden");
  await refreshSession();
  connectSocket();
  await loadSessions();
}
async function refreshSession() {
  if (!activeSession) return;
  sessionData = await api(`/api/sessions/${activeSession}${$("#message-search").value ? `?q=${encodeURIComponent($("#message-search").value)}` : ""}`);
  $("#room-title").textContent = sessionData.title;
  $("#room-scope").textContent = sessionData.scope;
  $("#agent-strip").innerHTML = sessionData.agents.map(agent => `<div class="agent-pill"><span class="avatar">${esc(initials(agent.name))}</span><span><strong>${esc(agent.name)}</strong><small>${esc(agent.provider)} · ${esc(agent.model)}</small></span><span class="agent-state" data-agent-state="${esc(agent.id)}" title="Agent status: ${esc(agent.status)}">${agent.status === "working" ? "◌" : agent.status === "error" ? "!" : agent.status === "unconfigured" ? "○" : "●"}</span></div>`).join("");
  $("#recipient").innerHTML = `<option value="">All agents</option>${sessionData.agents.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}`;
  const select = $("#agent-filter");
  const current = select.value;
  select.innerHTML = `<option value="">All agents</option>${sessionData.agents.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("")}`;
  select.value = current;
  $("#pause-button").classList.toggle("hidden", !sessionData.running || sessionData.paused);
  $("#resume-button").classList.toggle("hidden", !sessionData.paused);
  $("#start-button").classList.toggle("hidden", sessionData.running || sessionData.status !== "idle");
  $("#stop-button").disabled = !sessionData.running;
  $("#stop-button").style.opacity = sessionData.running ? "1" : ".5";
  $("#status-line").textContent = `${sessionData.status.toUpperCase()} · ${sessionData.agents.reduce((n, a) => n + a.tokensUsed, 0).toLocaleString()} tokens · ${sessionData.tasks.length} tasks`;
  renderMessages();
  renderTimeline();
  renderThreads();
}
function filteredMessages() {
  let messages = sessionData?.messages || [];
  const filter = selectedFilter();
  if (filter) messages = messages.filter(message => message.agentId === filter);
  if (mode === "threads") {
    const thread = $("#thread-select").value;
    if (thread) messages = messages.filter(message => message.threadId === thread || message.id === thread);
  }
  return messages;
}
function renderMessages() {
  const messages = filteredMessages();
  const container = $("#conversation");
  container.classList.toggle("hidden", mode === "timeline");
  if (mode === "timeline") return;
  container.innerHTML = messages.length ? messages.map(message => {
    const system = message.senderType === "system";
    const parent = message.parentMessageId ? sessionData.messages.find(m => m.id === message.parentMessageId) : null;
    const replying = parent ? `<span class="replying">↳ replying to ${esc(parent.senderName)}</span>` : "";
    const state = message.executionStatus === "error" ? " · failed" : message.executionStatus === "completed" ? " · complete" : "";
    return `<article class="message ${system ? "system" : ""} ${message.executionStatus === "error" ? "error" : ""}">
      ${system ? "" : `<span class="avatar">${esc(initials(message.senderName))}</span>`}
      <div class="message-main"><div class="message-head"><strong>${esc(message.senderName)}</strong>${message.model ? `<span class="model">${esc(message.provider)} · ${esc(message.model)}</span>` : ""}${replying}<time>${time(message.timestamp)}</time></div>
      <div class="message-content">${esc(message.content)}</div>
      ${message.evidenceRefs?.length ? `<div class="message-status">Evidence quoted from supplied context: ${message.evidenceRefs.map(ref => `“${esc(ref.excerpt)}”`).join(" · ")}</div>` : ""}
      <div class="message-status">${esc(message.role || (system ? "System event" : message.senderType))}${message.taskId ? ` · task ${esc(message.taskId.slice(0, 8))}` : ""}${state}${message.promptTokens || message.completionTokens ? ` · ${message.promptTokens + message.completionTokens} tokens` : ""}</div></div></article>`;
  }).join("") : `<div class="empty-state"><strong>Research room is ready</strong>Start a session to dispatch real model requests. No AI messages are preloaded.</div>`;
  container.scrollTop = container.scrollHeight;
}
function renderThreads() {
  const wrap = $("#thread-select-wrap");
  wrap.classList.toggle("hidden", mode !== "threads");
  if (mode !== "threads") return;
  const threads = new Map();
  for (const m of sessionData.messages) {
    if (m.senderType === "user" || m.parentMessageId) threads.set(m.threadId, m.threadId);
  }
  const options = [...threads.keys()].map(id => {
    const message = sessionData.messages.find(m => m.threadId === id);
    return `<option value="${esc(id)}">${esc(message?.senderName || "Agent thread")} · ${esc(time(message?.timestamp || new Date()))}</option>`;
  }).join("");
  $("#thread-select").innerHTML = `<option value="">All threads</option>${options}`;
}
function renderTimeline() {
  const timeline = $("#timeline");
  timeline.classList.toggle("hidden", mode !== "timeline");
  if (mode !== "timeline") return;
  const messages = filteredMessages();
  const taskEvents = sessionData.tasks.map(task => ({ timestamp: task.createdAt, text: `${task.title} · ${task.status}`, actor: sessionData.agents.find(a => a.id === task.agentId)?.name || task.agentId }));
  timeline.innerHTML = [...messages.map(m => ({ timestamp: m.timestamp, text: m.content.slice(0, 280), actor: m.senderName, type: m.senderType })), ...taskEvents]
    .sort((a, b) => a.timestamp.localeCompare(b.timestamp))
    .map(item => `<div class="timeline-item"><time>${esc(new Date(item.timestamp).toLocaleString())}</time><span class="timeline-dot"></span><span class="timeline-text"><strong>${esc(item.actor)}</strong> · ${esc(item.text)}</span></div>`).join("") || `<div class="empty-state">Timeline events will appear as tasks and discussions progress.</div>`;
}
function connectSocket() {
  if (!activeSession) return;
  const scheme = location.protocol === "https:" ? "wss:" : "ws:";
  socket = new WebSocket(`${scheme}//${location.host}/ws/research/${activeSession}`);
  socket.addEventListener("open", () => {
    $("#connection-label").textContent = "Live";
    refreshSession().catch(showError);
  });
  socket.addEventListener("close", () => { $("#connection-label").textContent = "Reconnecting…"; if (activeSession) setTimeout(connectSocket, 1800); });
  socket.addEventListener("error", () => $("#connection-label").textContent = "Connection error");
  socket.addEventListener("message", event => {
    try {
      const data = JSON.parse(event.data);
      if (data.type === "agent_typing") {
        const indicator = $(`[data-agent-state="${CSS.escape(data.agentId)}"]`);
        if (indicator) indicator.textContent = data.active ? "◌" : "●";
        const agent = sessionData?.agents.find(a => a.id === data.agentId);
        $("#typing").textContent = data.active ? `${agent?.name || data.agentName} is working on an actual model request` : "";
        $("#typing").classList.toggle("hidden", !data.active);
      }
      if (["agent_message", "task_started", "task_completed", "finding_created", "finding_reviewed", "agent_error", "research_paused", "research_resumed", "research_completed", "agent_connected", "agent_disconnected"].includes(data.type)) {
        if (data.message && sessionData) sessionData.messages.push(data.message);
        refreshSession().catch(showError);
        loadSessions().catch(() => {});
      }
    } catch { showError(new Error("Received invalid live event.")); }
  });
}
function closeSocket() {
  if (!socket) return;
  socket.onclose = null;
  socket.close();
  socket = null;
}
function showError(error) {
  const toast = document.createElement("div");
  toast.className = "toast";
  toast.textContent = error.message || String(error);
  document.body.append(toast);
  setTimeout(() => toast.remove(), 4800);
}
async function action(path, confirmText = "") {
  if (confirmText && !confirm(confirmText)) return;
  try { await api(`/api/sessions/${activeSession}/${path}`, { method: "POST", body: "{}" }); await refreshSession(); }
  catch (error) { showError(error); }
}

$("#session-form").addEventListener("submit", createSession);
$("#new-session").addEventListener("click", () => { closeSocket(); activeSession = null; $("#room-view").classList.add("hidden"); $("#setup-view").classList.remove("hidden"); loadSessions().catch(showError); });
$("#refresh-sessions").addEventListener("click", () => loadSessions().catch(showError));
$("#pause-button").addEventListener("click", () => action("pause"));
$("#resume-button").addEventListener("click", () => action("resume"));
$("#stop-button").addEventListener("click", () => action("stop", "Stop this research session? In-flight model requests will be cancelled."));
$("#start-button").addEventListener("click", () => action("run"));
$("#export-button").addEventListener("click", () => { if (activeSession) location.href = `/api/sessions/${activeSession}/export`; });
$("#agent-filter").addEventListener("change", renderMessages);
$("#thread-select").addEventListener("change", renderMessages);
$("#message-search").addEventListener("input", () => { clearTimeout(searchTimer); searchTimer = setTimeout(() => refreshSession().catch(showError), 250); });
document.querySelectorAll(".tab").forEach(button => button.addEventListener("click", () => {
  mode = button.dataset.mode;
  document.querySelectorAll(".tab").forEach(tab => tab.classList.toggle("active", tab === button));
  renderThreads(); renderMessages(); renderTimeline();
}));
$("#composer").addEventListener("submit", async event => {
  event.preventDefault();
  if (!activeSession) return;
  const text = $("#message-input").value.trim();
  if (!text) return;
  try {
    await api(`/api/sessions/${activeSession}/messages`, { method: "POST", body: JSON.stringify({
      text, toAgentId: $("#recipient").value || null, action: $("#action").value
    }) });
    $("#message-input").value = "";
    await refreshSession();
  } catch (error) { showError(error); }
});
loadAgents().then(() => Promise.all([loadSessions(), api("/api/health")]))
  .then(([, health]) => { if (!health.modelConfigured) showError(new Error("Set AI_API_KEY or OPENAI_API_KEY to enable real AI responses.")); })
  .catch(showError);
