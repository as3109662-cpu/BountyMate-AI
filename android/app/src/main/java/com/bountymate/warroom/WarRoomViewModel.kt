package com.bountymate.warroom

import android.app.Application
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext
import kotlinx.coroutines.Dispatchers
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.WebSocket
import okhttp3.WebSocketListener
import org.json.JSONArray
import org.json.JSONObject
import java.util.concurrent.TimeUnit

class WarRoomViewModel(application: Application) : AndroidViewModel(application) {
    private val preferences = application.getSharedPreferences("war-room", 0)
    private val http = OkHttpClient.Builder()
        .connectTimeout(12, TimeUnit.SECONDS)
        .readTimeout(35, TimeUnit.SECONDS)
        .build()
    private val jsonType = "application/json; charset=utf-8".toMediaType()
    private var socket: WebSocket? = null
    private var searchJob: Job? = null

    var backendUrl = preferences.getString(KEY_BACKEND_URL, DEFAULT_BACKEND_URL) ?: DEFAULT_BACKEND_URL
        private set
    var agents: List<Agent> by mutableStateOf(emptyList())
        private set
    var sessions: List<ResearchSession> by mutableStateOf(emptyList())
        private set
    var snapshot: ResearchSnapshot? by mutableStateOf(null)
        private set
    var activeSessionId: String? by mutableStateOf(null)
        private set
    var isLive by mutableStateOf(false)
        private set
    var isLoading by mutableStateOf(false)
        private set
    var errorMessage: String? by mutableStateOf(null)
        private set
    var typingAgents: Set<String> by mutableStateOf(emptySet())
        private set
    var searchQuery by mutableStateOf("")
        private set

    init {
        refreshDashboard()
    }

    fun clearError() {
        errorMessage = null
    }

    fun updateBackendUrl(value: String) {
        backendUrl = value.trim().trimEnd('/')
    }

    fun connect() {
        val normalized = backendUrl.trim().trimEnd('/')
        if (!normalized.startsWith("http://") && !normalized.startsWith("https://")) {
            errorMessage = "Backend URL must start with http:// or https://."
            return
        }
        backendUrl = normalized
        preferences.edit().putString(KEY_BACKEND_URL, normalized).apply()
        refreshDashboard()
    }

    fun refreshDashboard() {
        viewModelScope.launch {
            isLoading = true
            try {
                val loadedAgents = withContext(Dispatchers.IO) {
                    apiArray("/api/agents").toObjectList().map(JSONObject::toAgent)
                }
                val loadedSessions = withContext(Dispatchers.IO) {
                    apiArray("/api/sessions").toObjectList().map(JSONObject::toSession)
                }
                agents = loadedAgents
                sessions = loadedSessions
            } catch (error: Exception) {
                errorMessage = error.message ?: "Could not reach the BountyMate backend."
            } finally {
                isLoading = false
            }
        }
    }

    fun createSession(
        scope: String,
        context: String,
        selectedAgentIds: Set<String>,
        maxRounds: Int,
        maxRequestsPerAgent: Int,
    ) {
        if (scope.isBlank()) {
            errorMessage = "Enter the authorized research scope."
            return
        }
        if (selectedAgentIds.isEmpty()) {
            errorMessage = "Select at least one research agent."
            return
        }
        viewModelScope.launch {
            isLoading = true
            try {
                val body = JSONObject()
                    .put("scope", scope.trim())
                    .put("context", context.trim())
                    .put("agentIds", JSONArray(selectedAgentIds.toList()))
                    .put("maxRounds", maxRounds)
                    .put("maxRequestsPerAgent", maxRequestsPerAgent)
                val result = withContext(Dispatchers.IO) { api("/api/sessions", "POST", body) }
                val sessionId = result.getString("id")
                refreshDashboard()
                openSession(sessionId)
            } catch (error: Exception) {
                errorMessage = error.message ?: "Could not create the research session."
            } finally {
                isLoading = false
            }
        }
    }

    fun openSession(sessionId: String) {
        activeSessionId = sessionId
        searchQuery = ""
        refreshSession()
        connectSocket(sessionId)
    }

    fun closeSession() {
        activeSessionId = null
        snapshot = null
        typingAgents = emptySet()
        searchJob?.cancel()
        searchJob = null
        socket?.close(1000, "Session closed")
        socket = null
        isLive = false
        refreshDashboard()
    }

    fun refreshSession(query: String = searchQuery) {
        val id = activeSessionId ?: return
        searchQuery = query
        searchJob?.cancel()
        searchJob = viewModelScope.launch {
            if (query.isNotBlank()) delay(250)
            try {
                val encoded = java.net.URLEncoder.encode(query, Charsets.UTF_8.name())
                val suffix = if (query.isBlank()) "" else "?q=$encoded"
                val result = withContext(Dispatchers.IO) { api("/api/sessions/$id$suffix") }
                snapshot = result.toSnapshot()
                sessions = sessions.map { session ->
                    if (session.id == id) session.copy(status = result.optString("status", session.status)) else session
                }
            } catch (error: Exception) {
                errorMessage = error.message ?: "Could not reload this research session."
            }
        }
    }

    fun startResearch() = sessionAction("run")
    fun pauseResearch() = sessionAction("pause")
    fun resumeResearch() = sessionAction("resume")
    fun stopResearch() = sessionAction("stop")

    fun sendMessage(text: String, toAgentId: String?, action: String) {
        val id = activeSessionId ?: return
        if (text.isBlank()) return
        viewModelScope.launch {
            try {
                val body = JSONObject()
                    .put("text", text.trim())
                    .put("action", action)
                    .put("toAgentId", toAgentId ?: JSONObject.NULL)
                withContext(Dispatchers.IO) { api("/api/sessions/$id/messages", "POST", body) }
                refreshSession()
            } catch (error: Exception) {
                errorMessage = error.message ?: "Message could not be sent."
            }
        }
    }

    fun exportSession(onExport: (String) -> Unit) {
        val id = activeSessionId ?: return
        viewModelScope.launch {
            try {
                val text = withContext(Dispatchers.IO) {
                    apiText("/api/sessions/$id/export")
                }
                onExport(text)
            } catch (error: Exception) {
                errorMessage = error.message ?: "Could not export this session."
            }
        }
    }

    private fun sessionAction(action: String) {
        val id = activeSessionId ?: return
        viewModelScope.launch {
            try {
                withContext(Dispatchers.IO) {
                    api("/api/sessions/$id/$action", "POST", JSONObject())
                }
                refreshSession()
                refreshDashboard()
            } catch (error: Exception) {
                errorMessage = error.message ?: "Could not $action this session."
            }
        }
    }

    private fun connectSocket(sessionId: String) {
        socket?.close(1000, "Switching session")
        isLive = false
        val wsUrl = backendUrl
            .replaceFirst("https://", "wss://")
            .replaceFirst("http://", "ws://") + "/ws/research/$sessionId"
        val request = runCatching { Request.Builder().url(wsUrl).build() }.getOrElse {
            errorMessage = "Invalid backend URL: ${it.message}"
            return
        }
        socket = http.newWebSocket(request, object : WebSocketListener() {
            override fun onOpen(webSocket: WebSocket, response: Response) {
                viewModelScope.launch {
                    if (activeSessionId == sessionId) {
                        isLive = true
                        refreshSession()
                    }
                }
            }

            override fun onMessage(webSocket: WebSocket, text: String) {
                if (activeSessionId != sessionId) return
                viewModelScope.launch {
                    runCatching { JSONObject(text) }.getOrNull()?.let { event ->
                        when (event.optString("type")) {
                            "agent_typing" -> {
                                val agentId = event.optString("agentId")
                                typingAgents = if (event.optBoolean("active")) {
                                    typingAgents + agentId
                                } else {
                                    typingAgents - agentId
                                }
                            }
                            else -> refreshSession()
                        }
                    }
                }
            }

            override fun onClosed(webSocket: WebSocket, code: Int, reason: String) {
                connectionLost(sessionId)
            }

            override fun onFailure(webSocket: WebSocket, t: Throwable, response: Response?) {
                viewModelScope.launch {
                    if (activeSessionId == sessionId) {
                        isLive = false
                        errorMessage = t.message ?: "Live connection lost. Reconnecting…"
                    }
                }
                connectionLost(sessionId)
            }
        })
    }

    private fun connectionLost(sessionId: String) {
        viewModelScope.launch {
            if (activeSessionId != sessionId) return@launch
            isLive = false
            delay(1800)
            if (activeSessionId == sessionId && !isLive) connectSocket(sessionId)
        }
    }

    private fun api(
        path: String,
        method: String = "GET",
        body: JSONObject? = null,
    ): JSONObject {
        val responseText = apiText(path, method, body)
        return if (responseText.isBlank()) JSONObject() else JSONObject(responseText)
    }

    private fun apiArray(path: String): JSONArray = JSONArray(apiText(path))

    private fun apiText(
        path: String,
        method: String = "GET",
        body: JSONObject? = null,
    ): String {
        val requestBody = body?.toString()?.toRequestBody(jsonType)
        val builder = Request.Builder().url(backendUrl.trimEnd('/') + path)
        when (method) {
            "POST" -> builder.post(requestBody ?: "{}".toRequestBody(jsonType))
            else -> builder.get()
        }
        http.newCall(builder.build()).execute().use { response ->
            val text = response.body?.string().orEmpty()
            if (!response.isSuccessful) {
                val message = runCatching { JSONObject(text).optString("error") }.getOrNull()
                throw IllegalStateException(message?.takeIf(String::isNotBlank) ?: "Backend returned HTTP ${response.code}.")
            }
            return text
        }
    }

    override fun onCleared() {
        searchJob?.cancel()
        socket?.close(1000, "App closed")
        http.dispatcher.cancelAll()
        super.onCleared()
    }

    companion object {
        private const val KEY_BACKEND_URL = "backend_url"
        const val DEFAULT_BACKEND_URL = "http://10.0.2.2:8080"
    }
}
