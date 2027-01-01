package com.bountymate.warroom

import android.content.Intent
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.WindowInsets
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.imePadding
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AssistChip
import androidx.compose.material3.Button
import androidx.compose.material3.Card
import androidx.compose.material3.CardDefaults
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.DropdownMenu
import androidx.compose.material3.DropdownMenuItem
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.FilterChip
import androidx.compose.material3.HorizontalDivider
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Scaffold
import androidx.compose.material3.ScrollableTabRow
import androidx.compose.material3.SnackbarHost
import androidx.compose.material3.SnackbarHostState
import androidx.compose.material3.Surface
import androidx.compose.material3.Tab
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.material3.TopAppBar
import androidx.compose.material3.TopAppBarDefaults
import androidx.compose.material3.VerticalDivider
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import java.time.Instant
import java.time.ZoneId
import java.time.format.DateTimeFormatter

@OptIn(ExperimentalMaterial3Api::class)
@Composable
fun WarRoomApp(model: WarRoomViewModel) {
    val snackbar = remember { SnackbarHostState() }
    val context = LocalContext.current
    val error = model.errorMessage
    LaunchedEffect(error) {
        if (!error.isNullOrBlank()) {
            snackbar.showSnackbar(error)
            model.clearError()
        }
    }

    Scaffold(
        contentWindowInsets = WindowInsets(0, 0, 0, 0),
        topBar = {
            TopAppBar(
                title = {
                    Column {
                        Text(
                            text = model.snapshot?.title ?: "BountyMate AI",
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                            style = MaterialTheme.typography.titleMedium,
                        )
                        Text(
                            text = if (model.isLive) "RESEARCH WAR ROOM · LIVE" else "RESEARCH WAR ROOM",
                            color = if (model.isLive) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                            fontSize = 10.sp,
                            letterSpacing = 1.1.sp,
                        )
                    }
                },
                navigationIcon = {
                    if (model.activeSessionId != null) {
                        IconButton(onClick = model::closeSession) {
                            Text("‹", fontSize = 30.sp, color = MaterialTheme.colorScheme.primary)
                        }
                    } else {
                        Box(
                            modifier = Modifier
                                .padding(start = 16.dp, end = 10.dp)
                                .size(32.dp)
                                .clip(RoundedCornerShape(10.dp))
                                .background(MaterialTheme.colorScheme.primary),
                            contentAlignment = Alignment.Center,
                        ) {
                            Text("B", color = MaterialTheme.colorScheme.onPrimary, fontWeight = FontWeight.Bold)
                        }
                    }
                },
                actions = {
                    if (model.activeSessionId != null) {
                        Text(
                            if (model.isLive) "●" else "○",
                            color = if (model.isLive) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.onSurfaceVariant,
                            modifier = Modifier.padding(horizontal = 16.dp),
                        )
                    } else {
                        TextButton(onClick = model::refreshDashboard) { Text("Refresh") }
                    }
                },
                colors = TopAppBarDefaults.topAppBarColors(containerColor = MaterialTheme.colorScheme.background),
            )
        },
        snackbarHost = { SnackbarHost(snackbar) },
        containerColor = MaterialTheme.colorScheme.background,
    ) { padding ->
        BoxWithConstraints(
            modifier = Modifier.fillMaxSize().padding(padding),
        ) {
            if (maxWidth >= 840.dp) {
                Row(Modifier.fillMaxSize()) {
                    SessionSidebar(
                        sessions = model.sessions,
                        activeSessionId = model.activeSessionId,
                        onOpen = model::openSession,
                        onNew = model::closeSession,
                        modifier = Modifier.width(292.dp).fillMaxHeight(),
                    )
                    VerticalDivider(
                        modifier = Modifier.fillMaxHeight().width(1.dp),
                        color = MaterialTheme.colorScheme.outlineVariant,
                    )
                    MainPane(
                        model = model,
                        onExport = { transcript ->
                            val intent = Intent(Intent.ACTION_SEND)
                                .setType("application/json")
                                .putExtra(Intent.EXTRA_TEXT, transcript)
                            context.startActivity(Intent.createChooser(intent, "Export research session"))
                        },
                        modifier = Modifier.weight(1f).fillMaxHeight(),
                    )
                }
            } else {
                MainPane(
                    model = model,
                    onExport = { transcript ->
                        val intent = Intent(Intent.ACTION_SEND)
                            .setType("application/json")
                            .putExtra(Intent.EXTRA_TEXT, transcript)
                        context.startActivity(Intent.createChooser(intent, "Export research session"))
                    },
                    modifier = Modifier.fillMaxSize(),
                )
            }
        }
    }
}

@Composable
private fun MainPane(
    model: WarRoomViewModel,
    onExport: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    val snapshot = model.snapshot
    if (model.activeSessionId != null && snapshot != null) {
        ResearchRoom(model, snapshot, onExport, modifier)
    } else {
        SessionDashboard(model, modifier)
    }
}

@Composable
private fun SessionSidebar(
    sessions: List<ResearchSession>,
    activeSessionId: String?,
    onOpen: (String) -> Unit,
    onNew: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(modifier.padding(18.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Text("WORKSPACE", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, letterSpacing = 1.2.sp)
            Spacer(Modifier.weight(1f))
            TextButton(onClick = onNew) { Text("+ New") }
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        if (sessions.isEmpty()) {
            Text("No research sessions yet.", color = MaterialTheme.colorScheme.onSurfaceVariant, modifier = Modifier.padding(top = 20.dp))
        } else {
            LazyColumn(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 12.dp)) {
                items(sessions, key = { it.id }) { session ->
                    SessionRow(session, session.id == activeSessionId) { onOpen(session.id) }
                }
            }
        }
        Spacer(Modifier.weight(1f))
        AuthorizedNote()
    }
}

@Composable
private fun SessionDashboard(model: WarRoomViewModel, modifier: Modifier = Modifier) {
    var scopeText by remember { mutableStateOf("") }
    var contextText by remember { mutableStateOf("") }
    var maxRounds by remember { mutableIntStateOf(2) }
    var requestsPerAgent by remember { mutableIntStateOf(8) }
    val suggested = setOf("lead", "api", "false-positive", "verification")
    var selectedIds by remember { mutableStateOf(suggested) }

    Column(
        modifier = modifier.verticalScroll(rememberScrollState()).padding(horizontal = 20.dp, vertical = 18.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        Text("MULTI-AGENT ORCHESTRATION", color = MaterialTheme.colorScheme.primary, style = MaterialTheme.typography.labelSmall, letterSpacing = 1.2.sp)
        Text("AI Research War Room", style = MaterialTheme.typography.headlineMedium, fontWeight = FontWeight.Bold)
        Text("Agents share one research context, review one another’s work, and keep evidence separate from hypotheses.", color = MaterialTheme.colorScheme.onSurfaceVariant)
        BackendSettings(model)
        Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surface)) {
            Column(Modifier.padding(18.dp), verticalArrangement = Arrangement.spacedBy(13.dp)) {
                Text("Create a research session", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
                OutlinedTextField(
                    value = scopeText,
                    onValueChange = { scopeText = it },
                    label = { Text("Authorized scope") },
                    placeholder = { Text("Program, asset, or scope you are authorized to research") },
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 1,
                    maxLines = 3,
                )
                OutlinedTextField(
                    value = contextText,
                    onValueChange = { contextText = it },
                    label = { Text("Research context (optional)") },
                    placeholder = { Text("Paste supplied API docs, notes, or code excerpts. Do not include secrets.") },
                    modifier = Modifier.fillMaxWidth(),
                    minLines = 3,
                    maxLines = 7,
                )
                Text("Participating agents", style = MaterialTheme.typography.titleSmall)
                if (model.agents.isEmpty()) {
                    Text("Connect to the backend to load available agents.", color = MaterialTheme.colorScheme.onSurfaceVariant)
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(5.dp)) {
                        model.agents.forEach { agent ->
                            AgentSelectionRow(
                                agent = agent,
                                selected = agent.id in selectedIds,
                                onToggle = {
                                    selectedIds = if (agent.id in selectedIds) selectedIds - agent.id else selectedIds + agent.id
                                },
                            )
                        }
                    }
                }
                Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    DropdownField("Rounds", maxRounds.toString(), listOf("1", "2", "3", "4"), Modifier.weight(1f)) {
                        maxRounds = it.toInt()
                    }
                    DropdownField("Requests / agent", requestsPerAgent.toString(), listOf("4", "8", "12"), Modifier.weight(1f)) {
                        requestsPerAgent = it.toInt()
                    }
                }
                Button(
                    onClick = { model.createSession(scopeText, contextText, selectedIds, maxRounds, requestsPerAgent) },
                    enabled = !model.isLoading,
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    if (model.isLoading) CircularProgressIndicator(Modifier.size(18.dp), strokeWidth = 2.dp)
                    else Text("Create research session  →")
                }
                Text(
                    "Model calls use the configured provider. Responses and system events are saved by the backend.",
                    style = MaterialTheme.typography.bodySmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
        if (model.activeSessionId == null && model.sessions.isNotEmpty()) {
            Text("Previous conversations", style = MaterialTheme.typography.titleMedium, fontWeight = FontWeight.SemiBold)
            model.sessions.forEach { session ->
                SessionRow(session, false) { model.openSession(session.id) }
            }
        }
        AuthorizedNote()
    }
}

@Composable
private fun BackendSettings(model: WarRoomViewModel) {
    var url by remember(model.backendUrl) { mutableStateOf(model.backendUrl) }
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
        Column(Modifier.padding(14.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Backend connection", style = MaterialTheme.typography.titleSmall, fontWeight = FontWeight.SemiBold)
            Text(
                "Emulator default is 10.0.2.2:8080. For a device, enter the reachable backend URL.",
                style = MaterialTheme.typography.bodySmall,
                color = MaterialTheme.colorScheme.onSurfaceVariant,
            )
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                OutlinedTextField(
                    value = url,
                    onValueChange = { url = it },
                    label = { Text("Backend URL") },
                    singleLine = true,
                    modifier = Modifier.weight(1f),
                )
                Button(onClick = { model.updateBackendUrl(url); model.connect() }) { Text("Connect") }
            }
        }
    }
}

@Composable
private fun AgentSelectionRow(agent: Agent, selected: Boolean, onToggle: () -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(10.dp))
            .background(if (selected) MaterialTheme.colorScheme.surfaceVariant else Color.Transparent)
            .clickable(onClick = onToggle)
            .padding(horizontal = 8.dp, vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Checkbox(checked = selected, onCheckedChange = { onToggle() })
        Avatar(agent.name, Modifier.size(34.dp))
        Column(Modifier.weight(1f).padding(start = 10.dp)) {
            Text(agent.name, style = MaterialTheme.typography.bodyMedium, fontWeight = FontWeight.Medium)
            Text("${agent.provider} · ${agent.model}", style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
        Text(if (agent.configured) "READY" else "NEEDS KEY", style = MaterialTheme.typography.labelSmall, color = if (agent.configured) MaterialTheme.colorScheme.primary else MaterialTheme.colorScheme.tertiary)
    }
}

@Composable
private fun SessionRow(session: ResearchSession, selected: Boolean, onClick: () -> Unit) {
    Card(
        modifier = Modifier.fillMaxWidth().clickable(onClick = onClick),
        colors = CardDefaults.cardColors(
            containerColor = if (selected) MaterialTheme.colorScheme.surfaceVariant else MaterialTheme.colorScheme.surface,
        ),
    ) {
        Row(Modifier.padding(12.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("◈", color = MaterialTheme.colorScheme.primary, fontSize = 19.sp)
            Column(Modifier.weight(1f).padding(start = 10.dp)) {
                Text(session.title, maxLines = 1, overflow = TextOverflow.Ellipsis, fontWeight = FontWeight.Medium)
                Text(session.status.uppercase(), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text("›", fontSize = 22.sp, color = MaterialTheme.colorScheme.onSurfaceVariant)
        }
    }
}

@Composable
private fun AuthorizedNote() {
    Card(
        colors = CardDefaults.cardColors(containerColor = Color(0xFF18231F)),
        shape = RoundedCornerShape(12.dp),
    ) {
        Row(Modifier.padding(13.dp), verticalAlignment = Alignment.Top) {
            Text("◇", color = MaterialTheme.colorScheme.primary, fontSize = 18.sp)
            Column(Modifier.padding(start = 9.dp)) {
                Text("Authorized research only", fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodySmall)
                Text(
                    "Agents analyze supplied context. They do not scan targets or verify findings through network activity.",
                    style = MaterialTheme.typography.labelSmall,
                    color = MaterialTheme.colorScheme.onSurfaceVariant,
                )
            }
        }
    }
}

@Composable
private fun DropdownField(
    label: String,
    value: String,
    options: List<String>,
    modifier: Modifier = Modifier,
    onSelected: (String) -> Unit,
) {
    var expanded by remember { mutableStateOf(false) }
    Box(modifier) {
        OutlinedButton(onClick = { expanded = true }, modifier = Modifier.fillMaxWidth()) {
            Text("$label: $value", maxLines = 1, overflow = TextOverflow.Ellipsis)
        }
        DropdownMenu(expanded = expanded, onDismissRequest = { expanded = false }) {
            options.forEach { option ->
                DropdownMenuItem(
                    text = { Text(option) },
                    onClick = { onSelected(option); expanded = false },
                )
            }
        }
    }
}

private data class TimelineEntry(
    val timestamp: String,
    val message: ResearchMessage?,
    val task: ResearchTask?,
)

@Composable
private fun ResearchRoom(
    model: WarRoomViewModel,
    snapshot: ResearchSnapshot,
    onExport: (String) -> Unit,
    modifier: Modifier = Modifier,
) {
    var selectedMode by remember { mutableIntStateOf(0) }
    var selectedAgent by remember { mutableStateOf<String?>(null) }
    var selectedThread by remember { mutableStateOf<String?>(null) }
    var recipient by remember { mutableStateOf<String?>(null) }
    var requestAction by remember { mutableStateOf("message") }
    var composeText by remember { mutableStateOf("") }
    val filteredMessages = snapshot.messages
        .filter { selectedAgent == null || it.agentId == selectedAgent || it.senderType == "system" }
        .filter { selectedMode != 1 || selectedThread == null || it.threadId == selectedThread }
    val threads = snapshot.messages
        .filter { it.senderType == "user" || it.parentMessageId != null }
        .mapNotNull { it.threadId }
        .distinct()

    Column(modifier.padding(horizontal = 16.dp, vertical = 10.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Column(Modifier.weight(1f)) {
                Text(snapshot.title, style = MaterialTheme.typography.titleLarge, fontWeight = FontWeight.Bold)
                Text(snapshot.scope, style = MaterialTheme.typography.bodySmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 2, overflow = TextOverflow.Ellipsis)
            }
            StatusChip(snapshot.status)
        }
        Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.padding(top = 10.dp)) {
            if (!snapshot.running) {
                Button(onClick = model::startResearch, enabled = !model.isLoading) { Text("▶ Start") }
            } else {
                if (snapshot.paused) {
                    Button(onClick = model::resumeResearch) { Text("▶ Resume") }
                } else {
                    OutlinedButton(onClick = model::pauseResearch) { Text("Ⅱ Pause") }
                }
                OutlinedButton(onClick = model::stopResearch) { Text("■ Stop") }
            }
            OutlinedButton(onClick = { model.exportSession(onExport) }) { Text("Export") }
        }
        Row(
            horizontalArrangement = Arrangement.spacedBy(7.dp),
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(top = 8.dp),
        ) {
            snapshot.agents.forEach { agent ->
                AgentBadge(agent)
            }
        }
        ScrollableTabRow(selectedTabIndex = selectedMode, edgePadding = 0.dp) {
            listOf("Group chat", "Agent threads", "Timeline").forEachIndexed { index, title ->
                Tab(selected = selectedMode == index, onClick = { selectedMode = index }, text = { Text(title) })
            }
        }
        OutlinedTextField(
            value = model.searchQuery,
            onValueChange = model::refreshSession,
            label = { Text("Search conversation") },
            singleLine = true,
            modifier = Modifier.fillMaxWidth().padding(top = 7.dp),
        )
        Row(
            modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()).padding(vertical = 4.dp),
            horizontalArrangement = Arrangement.spacedBy(7.dp),
        ) {
            FilterChip(selected = selectedAgent == null, onClick = { selectedAgent = null }, label = { Text("All agents") })
            snapshot.agents.forEach { agent ->
                FilterChip(
                    selected = selectedAgent == agent.id,
                    onClick = { selectedAgent = if (selectedAgent == agent.id) null else agent.id },
                    label = { Text(agent.name) },
                )
            }
        }
        if (selectedMode == 1) {
            Row(
                modifier = Modifier.fillMaxWidth().horizontalScroll(rememberScrollState()),
                horizontalArrangement = Arrangement.spacedBy(7.dp),
            ) {
                FilterChip(selected = selectedThread == null, onClick = { selectedThread = null }, label = { Text("All threads") })
                threads.forEach { thread ->
                    val rootMessage = snapshot.messages.find { it.threadId == thread }
                    FilterChip(
                        selected = selectedThread == thread,
                        onClick = { selectedThread = if (selectedThread == thread) null else thread },
                        label = { Text(rootMessage?.senderName ?: "Thread ${thread.take(6)}") },
                    )
                }
            }
        }
        LazyColumn(
            modifier = Modifier.weight(1f).fillMaxWidth().padding(top = 5.dp),
            verticalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (selectedMode == 2) {
                val timeline = (
                    snapshot.tasks.map { TimelineEntry(it.createdAt, null, it) } +
                        filteredMessages.map { TimelineEntry(it.timestamp, it, null) }
                    ).sortedBy { it.timestamp }
                items(timeline, key = { it.message?.id ?: "task-${it.task?.id}" }) { entry ->
                    if (entry.message != null) ResearchMessageCard(entry.message)
                    else entry.task?.let { TimelineTask(it, snapshot.agents) }
                }
            } else {
                items(filteredMessages, key = { it.id }) { message ->
                    ResearchMessageCard(message)
                }
            }
            if (filteredMessages.isEmpty() && snapshot.tasks.isEmpty()) {
                item {
                    Text(
                        "No messages yet. Start research to send real model requests; no AI conversation is preloaded.",
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                        modifier = Modifier.padding(vertical = 28.dp),
                    )
                }
            }
        }
        if (model.typingAgents.isNotEmpty()) {
            Text(
                "${model.typingAgents.mapNotNull { id -> snapshot.agents.find { it.id == id }?.name }.joinToString()} is processing a model request…",
                color = MaterialTheme.colorScheme.primary,
                style = MaterialTheme.typography.labelMedium,
                modifier = Modifier.padding(vertical = 5.dp),
            )
        }
        HorizontalDivider(color = MaterialTheme.colorScheme.outlineVariant)
        Row(horizontalArrangement = Arrangement.spacedBy(7.dp), modifier = Modifier.padding(top = 6.dp)) {
            DropdownField(
                "To",
                recipient?.let { id -> snapshot.agents.find { it.id == id }?.name ?: "Agent" } ?: "All agents",
                listOf("All agents") + snapshot.agents.map { it.name },
                modifier = Modifier.weight(1f),
            ) { selected ->
                recipient = snapshot.agents.find { it.name == selected }?.id
            }
            DropdownField("Request", requestAction.label(), ACTIONS.map { it.label() }, Modifier.weight(1f)) { selected ->
                requestAction = ACTIONS.find { it.label() == selected } ?: "message"
            }
        }
        Row(
            modifier = Modifier.fillMaxWidth().padding(top = 7.dp).imePadding(),
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            OutlinedTextField(
                value = composeText,
                onValueChange = { composeText = it },
                placeholder = { Text("Share context or ask for a review…") },
                modifier = Modifier.weight(1f),
                minLines = 1,
                maxLines = 4,
            )
            Button(
                onClick = {
                    model.sendMessage(composeText, recipient, requestAction)
                    composeText = ""
                },
                enabled = composeText.isNotBlank(),
                modifier = Modifier.height(54.dp),
            ) { Text("↑") }
        }
        Text(
            "${snapshot.agents.sumOf { it.tokensUsed }} tokens · ${snapshot.tasks.size} tasks · ${if (model.isLive) "Live updates on" else "Reconnecting…"}",
            style = MaterialTheme.typography.labelSmall,
            color = MaterialTheme.colorScheme.onSurfaceVariant,
            modifier = Modifier.padding(top = 5.dp),
        )
    }
}

private val ACTIONS = listOf("message", "explain", "review", "second-opinion", "fresh-analysis")
private fun String.label(): String = when (this) {
    "explain" -> "Explain finding"
    "review" -> "Review conclusion"
    "second-opinion" -> "Second opinion"
    "fresh-analysis" -> "Fresh analysis"
    else -> "Message"
}

@Composable
private fun AgentBadge(agent: Agent) {
    Surface(shape = RoundedCornerShape(9.dp), color = MaterialTheme.colorScheme.surfaceVariant) {
        Row(Modifier.padding(horizontal = 8.dp, vertical = 6.dp), verticalAlignment = Alignment.CenterVertically) {
            Avatar(agent.name, Modifier.size(28.dp))
            Column(Modifier.padding(start = 7.dp)) {
                Text(agent.name, style = MaterialTheme.typography.labelMedium, maxLines = 1)
                Text("${agent.provider} · ${agent.model}", style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant, maxLines = 1)
            }
            Text(
                when (agent.status) { "working" -> "◌"; "error" -> "!"; "unconfigured" -> "○"; else -> "●" },
                color = if (agent.status == "error") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.primary,
                modifier = Modifier.padding(start = 7.dp),
            )
        }
    }
}

@Composable
private fun ResearchMessageCard(message: ResearchMessage) {
    val system = message.senderType == "system"
    Card(
        colors = CardDefaults.cardColors(
            containerColor = if (system) MaterialTheme.colorScheme.surfaceVariant else MaterialTheme.colorScheme.surface,
        ),
    ) {
        Column(Modifier.padding(12.dp), verticalArrangement = Arrangement.spacedBy(7.dp)) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                if (!system) Avatar(message.senderName, Modifier.size(34.dp))
                Column(Modifier.weight(1f)) {
                    Text(message.senderName, fontWeight = FontWeight.SemiBold, style = MaterialTheme.typography.bodyMedium)
                    Text(
                        listOfNotNull(message.role, message.provider, message.model).joinToString(" · ").ifBlank { "System event" },
                        style = MaterialTheme.typography.labelSmall,
                        color = MaterialTheme.colorScheme.onSurfaceVariant,
                    )
                }
                Text(formatTime(message.timestamp), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            if (message.parentMessageId != null) {
                Text("↳ Reply in thread", color = MaterialTheme.colorScheme.secondary, style = MaterialTheme.typography.labelSmall)
            }
            Text(message.content, style = MaterialTheme.typography.bodyMedium)
            message.evidenceRefs.forEach { ref ->
                Text(
                    "Evidence · ${ref.source}: “${ref.excerpt}”",
                    color = MaterialTheme.colorScheme.secondary,
                    style = MaterialTheme.typography.bodySmall,
                )
            }
            Text(
                buildString {
                    append(message.executionStatus)
                    message.taskId?.let { append(" · task ${it.take(8)}") }
                    if (message.promptTokens + message.completionTokens > 0) append(" · ${message.promptTokens + message.completionTokens} tokens")
                },
                style = MaterialTheme.typography.labelSmall,
                color = if (message.executionStatus == "error") MaterialTheme.colorScheme.error else MaterialTheme.colorScheme.onSurfaceVariant,
            )
        }
    }
}

@Composable
private fun TimelineTask(task: ResearchTask, agents: List<Agent>) {
    val agentName = agents.find { it.id == task.agentId }?.name ?: task.agentId
    Card(colors = CardDefaults.cardColors(containerColor = MaterialTheme.colorScheme.surfaceVariant)) {
        Row(Modifier.fillMaxWidth().padding(11.dp), verticalAlignment = Alignment.CenterVertically) {
            Text("◈", color = MaterialTheme.colorScheme.primary, fontSize = 18.sp)
            Column(Modifier.weight(1f).padding(start = 10.dp)) {
                Text("$agentName · ${task.title}", style = MaterialTheme.typography.bodySmall, fontWeight = FontWeight.Medium)
                Text(formatTime(task.createdAt), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.onSurfaceVariant)
            }
            Text(task.status.uppercase(), style = MaterialTheme.typography.labelSmall, color = MaterialTheme.colorScheme.primary)
        }
    }
}

@Composable
private fun StatusChip(status: String) {
    AssistChip(onClick = {}, label = { Text(status.uppercase()) })
}

@Composable
private fun Avatar(name: String, modifier: Modifier = Modifier) {
    val initials = name.trim().split(Regex("\\s+")).take(2).mapNotNull { it.firstOrNull()?.toString() }.joinToString("").uppercase()
    Box(
        modifier = modifier.clip(CircleShape).background(Color(0xFF263F3B)),
        contentAlignment = Alignment.Center,
    ) {
        Text(initials, color = MaterialTheme.colorScheme.primary, fontSize = 11.sp, fontWeight = FontWeight.Bold)
    }
}

private fun formatTime(value: String): String = runCatching {
    DateTimeFormatter.ofPattern("MMM d · HH:mm")
        .withZone(ZoneId.systemDefault())
        .format(Instant.parse(value))
}.getOrDefault(value)
