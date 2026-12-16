package com.cinetrack.tv.ui.screens

import com.cinetrack.tv.ui.theme.CineLogo
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.Dns
import androidx.compose.material.icons.rounded.Wifi
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.onPreviewKeyEvent
import android.view.KeyEvent
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import com.cinetrack.tv.data.CineTrackApi
import com.cinetrack.tv.data.DiscoveredServer
import com.cinetrack.tv.data.MdnsDiscovery
import com.cinetrack.tv.data.PrefsStore
import com.cinetrack.tv.ui.theme.CineColors
import com.cinetrack.tv.ui.theme.TvActionButton
import kotlinx.coroutines.launch

@Composable
fun ConnectScreen(
    api: CineTrackApi,
    prefs: PrefsStore,
    onConnected: (String) -> Unit
) {
    val context = LocalContext.current
    val scope = rememberCoroutineScope()
    val connectFocus = remember { FocusRequester() }

    var manualInput by remember {
        mutableStateOf(prefs.serverUrl ?: "http://cinema.local:8088")
    }
    var isConnecting by remember { mutableStateOf(false) }
    var errorMessage by remember { mutableStateOf<String?>(null) }

    val discovery = remember { MdnsDiscovery(context) }
    val discovered by discovery.discoverServers(api, prefs.getRecentServers())
        .collectAsState(initial = emptyList())

    fun tryConnect(rawUrl: String) {
        val target = PrefsStore.normalizeUrl(rawUrl)
        scope.launch {
            isConnecting = true
            errorMessage = null
            val ok = api.checkHealth(target)
            isConnecting = false
            if (ok) {
                onConnected(target)
            } else {
                errorMessage = "Could not reach CineTrack at $target. Verify your PC is running on the same Wi-Fi."
            }
        }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CineColors.Background)
            .padding(horizontal = 56.dp, vertical = 36.dp)
    ) {
        Row(
            modifier = Modifier.fillMaxSize(),
            horizontalArrangement = Arrangement.spacedBy(48.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            // Left Branding + Manual IP Box
            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(16.dp)
            ) {
                CineLogo(Modifier.height(48.dp))
                Text(
                    text = "Connect to your home server",
                    color = CineColors.TextPrimary,
                    fontSize = 24.sp,
                    fontWeight = FontWeight.Bold
                )
                Text(
                    text = "Choose a discovered server, use cinema.local, or enter your PC's local address. The app remembers servers you connect to.",
                    color = CineColors.TextSecondary,
                    fontSize = 14.sp,
                    lineHeight = 20.sp
                )

                Spacer(Modifier.height(6.dp))

                OutlinedTextField(
                    value = manualInput,
                    onValueChange = { manualInput = it },
                    label = { Text("Server URL or IP (e.g. 192.168.1.12:8088)") },
                    singleLine = true,
                    colors = OutlinedTextFieldDefaults.colors(
                        focusedBorderColor = Color.White,
                        unfocusedBorderColor = CineColors.BorderMuted,
                        focusedTextColor = Color.White,
                        unfocusedTextColor = Color.White,
                        focusedLabelColor = Color.White,
                        unfocusedLabelColor = CineColors.TextSecondary,
                        cursorColor = CineColors.NetflixRed
                    ),
                    keyboardOptions = KeyboardOptions(imeAction = ImeAction.Go),
                    keyboardActions = KeyboardActions(onGo = { tryConnect(manualInput) }),
                    modifier = Modifier.fillMaxWidth().onPreviewKeyEvent {
                        if (it.nativeKeyEvent.keyCode == KeyEvent.KEYCODE_DPAD_DOWN &&
                            it.nativeKeyEvent.action == KeyEvent.ACTION_DOWN) {
                            connectFocus.requestFocus()
                            true
                        } else false
                    }
                )

                if (errorMessage != null) {
                    Text(
                        text = errorMessage!!,
                        color = Color(0xFFF87171),
                        fontSize = 13.sp
                    )
                }

                Row(
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    verticalAlignment = Alignment.CenterVertically
                ) {
                    LaunchedEffect(Unit) {
                        runCatching { connectFocus.requestFocus() }
                    }
                    TvActionButton(
                        text = if (isConnecting) "Connecting..." else "Connect Server",
                        primary = true,
                        onClick = { if (!isConnecting) tryConnect(manualInput) },
                        modifier = Modifier.focusRequester(connectFocus)
                    )
                    if (isConnecting) {
                        CircularProgressIndicator(
                            color = CineColors.NetflixRed,
                            modifier = Modifier.size(24.dp),
                            strokeWidth = 2.5.dp
                        )
                    }
                }
            }

            // Right Discovered & Saved Servers Column
            Column(
                modifier = Modifier
                    .weight(1f)
                    .fillMaxHeight(),
                verticalArrangement = Arrangement.Center
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.padding(bottom = 14.dp)
                ) {
                    Icon(
                        imageVector = Icons.Rounded.Wifi,
                        contentDescription = null,
                        tint = CineColors.NetflixRed
                    )
                    Text(
                        text = "Discovered & Saved Servers",
                        color = Color.White,
                        fontWeight = FontWeight.Bold,
                        fontSize = 18.sp
                    )
                }

                val savedUrls = prefs.getRecentServers()
                val allOptions = remember(discovered, savedUrls) {
                    val map = linkedMapOf<String, DiscoveredServer>()
                    discovered.forEach { map[it.url] = it }
                    savedUrls.forEach { url ->
                        if (!map.containsKey(url)) {
                            map[url] = DiscoveredServer("Recent Server", url)
                        }
                    }
                    if (!map.containsKey("http://cinema.local:8088")) {
                        map["http://cinema.local:8088"] = DiscoveredServer("mDNS Hostname", "http://cinema.local:8088")
                    }
                    map.values.toList()
                }

                LazyColumn(
                    verticalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    items(allOptions, key = { it.url }) { server ->
                        var focused by remember { mutableStateOf(false) }
                        val focusScale by animateFloatAsState(if (focused) 1.035f else 1f, label = "serverFocusScale")
                        Surface(
                            modifier = Modifier
                                .fillMaxWidth()
                                .graphicsLayer {
                                    scaleX = focusScale
                                    scaleY = focusScale
                                }
                                .zIndex(if (focused) 1f else 0f)
                                .onFocusChanged { focused = it.isFocused }
                                .clickable(
                                    interactionSource = remember { MutableInteractionSource() },
                                    indication = null
                                ) { tryConnect(server.url) },
                            shape = RoundedCornerShape(12.dp),
                            color = if (focused) Color(0xFF262626) else CineColors.Surface,
                            border = BorderStroke(
                                width = if (focused) 2.5.dp else 1.dp,
                                color = if (focused) Color.White else CineColors.BorderMuted
                            )
                        ) {
                            Row(
                                modifier = Modifier.padding(16.dp),
                                verticalAlignment = Alignment.CenterVertically,
                                horizontalArrangement = Arrangement.spacedBy(14.dp)
                            ) {
                                Icon(
                                    imageVector = Icons.Rounded.Dns,
                                    contentDescription = null,
                                    tint = if (focused) CineColors.NetflixRed else CineColors.TextSecondary
                                )
                                Column {
                                    Text(
                                        text = server.name,
                                        color = Color.White,
                                        fontWeight = FontWeight.Bold,
                                        fontSize = 15.sp
                                    )
                                    Text(
                                        text = server.url,
                                        color = CineColors.TextSecondary,
                                        fontSize = 13.sp
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}
