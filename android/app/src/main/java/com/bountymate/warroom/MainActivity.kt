package com.bountymate.warroom

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.material3.MaterialTheme
import androidx.compose.runtime.Composable
import androidx.lifecycle.viewmodel.compose.viewModel

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        setContent {
            BountyMateTheme {
                val model: WarRoomViewModel = viewModel()
                WarRoomApp(model)
            }
        }
    }
}

@Composable
private fun BountyMateTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = androidx.compose.material3.darkColorScheme(
            primary = androidx.compose.ui.graphics.Color(0xFF73E0B0),
            onPrimary = androidx.compose.ui.graphics.Color(0xFF10241B),
            secondary = androidx.compose.ui.graphics.Color(0xFF8EB8FF),
            background = androidx.compose.ui.graphics.Color(0xFF10141C),
            surface = androidx.compose.ui.graphics.Color(0xFF171D27),
            surfaceVariant = androidx.compose.ui.graphics.Color(0xFF202A36),
            onBackground = androidx.compose.ui.graphics.Color(0xFFE8EDF5),
            onSurface = androidx.compose.ui.graphics.Color(0xFFE8EDF5),
            onSurfaceVariant = androidx.compose.ui.graphics.Color(0xFFAAB5C5),
            error = androidx.compose.ui.graphics.Color(0xFFFF7F87),
        ),
        content = content,
    )
}
