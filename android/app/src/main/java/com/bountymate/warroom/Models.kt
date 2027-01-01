package com.bountymate.warroom

import org.json.JSONArray
import org.json.JSONObject

data class Agent(
    val id: String,
    val name: String,
    val role: String,
    val provider: String,
    val model: String,
    val configured: Boolean = false,
    val status: String = "ready",
    val tokensUsed: Int = 0,
    val requestsMade: Int = 0,
)

data class ResearchSession(
    val id: String,
    val title: String,
    val status: String,
    val createdAt: String = "",
)

data class EvidenceReference(
    val source: String,
    val excerpt: String,
)

data class ResearchMessage(
    val id: String,
    val senderType: String,
    val senderName: String,
    val agentId: String?,
    val provider: String?,
    val model: String?,
    val role: String?,
    val content: String,
    val timestamp: String,
    val taskId: String?,
    val parentMessageId: String?,
    val threadId: String?,
    val executionStatus: String,
    val deliveryStatus: String,
    val promptTokens: Int,
    val completionTokens: Int,
    val evidenceRefs: List<EvidenceReference>,
)

data class ResearchTask(
    val id: String,
    val agentId: String,
    val title: String,
    val status: String,
    val createdAt: String,
)

data class ResearchSnapshot(
    val id: String,
    val title: String,
    val scope: String,
    val status: String,
    val running: Boolean,
    val paused: Boolean,
    val agents: List<Agent>,
    val messages: List<ResearchMessage>,
    val tasks: List<ResearchTask>,
)

internal fun JSONObject.stringOrEmpty(name: String): String = optString(name).takeUnless { it == "null" } ?: ""

internal fun JSONObject.stringOrNull(name: String): String? =
    if (isNull(name)) null else optString(name).takeUnless { it == "null" }

internal fun JSONObject.toAgent(): Agent = Agent(
    id = stringOrEmpty("id"),
    name = stringOrEmpty("name"),
    role = stringOrEmpty("role"),
    provider = stringOrEmpty("provider"),
    model = stringOrEmpty("model"),
    configured = optBoolean("configured", true),
    status = stringOrEmpty("status").ifEmpty { "ready" },
    tokensUsed = optInt("tokensUsed"),
    requestsMade = optInt("requestsMade"),
)

internal fun JSONObject.toSession(): ResearchSession = ResearchSession(
    id = stringOrEmpty("id"),
    title = stringOrEmpty("title"),
    status = stringOrEmpty("status"),
    createdAt = stringOrEmpty("createdAt"),
)

internal fun JSONObject.toMessage(): ResearchMessage {
    val refs = optJSONArray("evidenceRefs").toObjectList().map {
        EvidenceReference(it.stringOrEmpty("source"), it.stringOrEmpty("excerpt"))
    }
    return ResearchMessage(
        id = stringOrEmpty("id"),
        senderType = stringOrEmpty("senderType"),
        senderName = stringOrEmpty("senderName"),
        agentId = stringOrNull("agentId"),
        provider = stringOrNull("provider"),
        model = stringOrNull("model"),
        role = stringOrNull("role"),
        content = stringOrEmpty("content"),
        timestamp = stringOrEmpty("timestamp"),
        taskId = stringOrNull("taskId"),
        parentMessageId = stringOrNull("parentMessageId"),
        threadId = stringOrNull("threadId"),
        executionStatus = stringOrEmpty("executionStatus"),
        deliveryStatus = stringOrEmpty("deliveryStatus"),
        promptTokens = optInt("promptTokens"),
        completionTokens = optInt("completionTokens"),
        evidenceRefs = refs,
    )
}

internal fun JSONObject.toTask(): ResearchTask = ResearchTask(
    id = stringOrEmpty("id"),
    agentId = stringOrEmpty("agentId"),
    title = stringOrEmpty("title"),
    status = stringOrEmpty("status"),
    createdAt = stringOrEmpty("createdAt"),
)

internal fun JSONObject.toSnapshot(): ResearchSnapshot = ResearchSnapshot(
    id = stringOrEmpty("id"),
    title = stringOrEmpty("title"),
    scope = stringOrEmpty("scope"),
    status = stringOrEmpty("status"),
    running = optBoolean("running"),
    paused = optBoolean("paused"),
    agents = optJSONArray("agents").toObjectList().map(JSONObject::toAgent),
    messages = optJSONArray("messages").toObjectList().map(JSONObject::toMessage),
    tasks = optJSONArray("tasks").toObjectList().map(JSONObject::toTask),
)

internal fun JSONArray?.toObjectList(): List<JSONObject> {
    if (this == null) return emptyList()
    return buildList(length()) {
        for (index in 0 until length()) {
            optJSONObject(index)?.let(::add)
        }
    }
}
