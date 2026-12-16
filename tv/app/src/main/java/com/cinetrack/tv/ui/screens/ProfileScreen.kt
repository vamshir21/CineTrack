package com.cinetrack.tv.ui.screens

import com.cinetrack.tv.ui.theme.CineLogo
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import com.cinetrack.tv.data.CineTrackApi
import com.cinetrack.tv.data.model.Profile
import com.cinetrack.tv.ui.theme.AvatarBadge
import com.cinetrack.tv.ui.theme.CineColors
import com.cinetrack.tv.ui.theme.TvActionButton
import com.cinetrack.tv.ui.theme.TvPillChip
import kotlinx.coroutines.launch

@Composable
fun ProfileScreen(
    api: CineTrackApi,
    onProfileSelected: (Profile) -> Unit,
    onChangeServer: () -> Unit
) {
    var profiles by remember { mutableStateOf<List<Profile>>(emptyList()) }
    var loading by remember { mutableStateOf(true) }
    var error by remember { mutableStateOf<String?>(null) }
    var retryCount by remember { mutableIntStateOf(0) }
    var showCreateProfile by remember { mutableStateOf(false) }
    var newProfileName by remember { mutableStateOf("") }
    var newProfileAvatar by remember { mutableStateOf("netflix-blue") }
    var isCreating by remember { mutableStateOf(false) }
    var createError by remember { mutableStateOf<String?>(null) }
    val nameFocus = remember { FocusRequester() }
    val scope = rememberCoroutineScope()
    val avatars = listOf("netflix-blue", "netflix-green", "netflix-yellow", "netflix-purple", "netflix-cyan", "netflix-red")

    LaunchedEffect(showCreateProfile) {
        if (showCreateProfile) runCatching { nameFocus.requestFocus() }
    }

    LaunchedEffect(api.baseUrl, retryCount) {
        loading = true
        error = null
        runCatching { api.getProfiles() }
            .onSuccess {
                profiles = it
                loading = false
            }
            .onFailure {
                error = it.message ?: "Failed to load profiles"
                loading = false
            }
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CineColors.Background),
        contentAlignment = Alignment.Center
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.spacedBy(28.dp),
            modifier = Modifier.padding(36.dp)
        ) {
            CineLogo(Modifier.height(48.dp))
            Text(
                text = "Who's Watching?",
                color = Color.White,
                fontSize = 34.sp,
                fontWeight = FontWeight.Bold
            )

            when {
                loading -> {
                    CircularProgressIndicator(color = CineColors.NetflixRed)
                }
                error != null -> {
                    Text(text = error!!, color = Color(0xFFF87171), fontSize = 14.sp)
                    TvActionButton("Retry", primary = true, onClick = { retryCount++ })
                }
                else -> {
                    val firstFocus = remember { FocusRequester() }
                    LaunchedEffect(profiles) {
                        if (profiles.isNotEmpty()) {
                            runCatching { firstFocus.requestFocus() }
                        }
                    }
                    LazyRow(
                        horizontalArrangement = Arrangement.spacedBy(24.dp),
                        contentPadding = PaddingValues(horizontal = 24.dp)
                    ) {
                        items(profiles.indices.toList(), key = { profiles[it].id }) { idx ->
                            val profile = profiles[idx]
                            var focused by remember { mutableStateOf(false) }
                            val focusScale by animateFloatAsState(if (focused) 1.07f else 1f, label = "profileFocusScale")
                            Column(
                                horizontalAlignment = Alignment.CenterHorizontally,
                                modifier = Modifier
                                    .width(164.dp)
                                    .then(if (idx == 0) Modifier.focusRequester(firstFocus) else Modifier)
                                    .clip(RoundedCornerShape(18.dp))
                                    .background(if (focused) CineColors.SurfaceElevated else Color.Transparent)
                                    .graphicsLayer {
                                        scaleX = focusScale
                                        scaleY = focusScale
                                    }
                                    .zIndex(if (focused) 1f else 0f)
                                    .onFocusChanged { focused = it.isFocused }
                                    .clickable(
                                        interactionSource = remember { MutableInteractionSource() },
                                        indication = null,
                                        role = Role.Button
                                    ) { onProfileSelected(profile) }
                                    .padding(12.dp)
                            ) {
                                Surface(
                                    shape = RoundedCornerShape(16.dp),
                                    color = Color.Transparent,
                                    border = if (focused) {
                                        BorderStroke(3.dp, Color.White)
                                    } else {
                                        BorderStroke(1.dp, CineColors.BorderMuted)
                                    }
                                ) {
                                    Box(modifier = Modifier.padding(4.dp)) {
                                        AvatarBadge(avatarId = profile.avatar, size = 104.dp)
                                    }
                                }
                                Spacer(Modifier.height(12.dp))
                                Text(
                                    text = profile.name,
                                    color = if (focused) Color.White else CineColors.TextSecondary,
                                    fontWeight = if (focused) FontWeight.Bold else FontWeight.Medium,
                                    fontSize = 16.sp
                                )
                                if (profile.isAdmin) {
                                    Text(
                                        text = "ADMIN",
                                        color = CineColors.NetflixRed,
                                        fontWeight = FontWeight.Black,
                                        fontSize = 10.sp
                                    )
                                }
                            }
                        }
                    }
                }
            }

            Spacer(Modifier.height(8.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                TvActionButton(
                    text = "Add Profile",
                    primary = true,
                    onClick = {
                        newProfileName = ""
                        createError = null
                        showCreateProfile = true
                    }
                )
                TvActionButton(
                    text = "Change Server (${api.baseUrl.removePrefix("http://")})",
                    onClick = onChangeServer
                )
            }
        }
    }

    if (showCreateProfile) {
        AlertDialog(
            onDismissRequest = { if (!isCreating) showCreateProfile = false },
            title = { Text("Create Profile", color = Color.White, fontWeight = FontWeight.Bold) },
            text = {
                Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    OutlinedTextField(
                        value = newProfileName,
                        onValueChange = { newProfileName = it.take(32) },
                        label = { Text("Profile name") },
                        singleLine = true,
                        modifier = Modifier.fillMaxWidth().focusRequester(nameFocus)
                    )
                    Text("Choose an avatar", color = CineColors.TextSecondary, fontSize = 13.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        avatars.forEach { avatar ->
                            TvPillChip(
                                label = avatar.removePrefix("netflix-").replaceFirstChar { it.uppercase() },
                                selected = newProfileAvatar == avatar,
                                onClick = { newProfileAvatar = avatar }
                            )
                        }
                    }
                    createError?.let { Text(it, color = Color(0xFFF87171), fontSize = 12.sp) }
                }
            },
            confirmButton = {
                TvActionButton(
                    text = if (isCreating) "Creating…" else "Create",
                    primary = true,
                    onClick = {
                        val name = newProfileName.trim()
                        if (name.isNotEmpty() && !isCreating) {
                            scope.launch {
                                isCreating = true
                                createError = null
                                runCatching { api.createProfile(name, newProfileAvatar) }
                                    .onSuccess { profile ->
                                        showCreateProfile = false
                                        onProfileSelected(profile)
                                    }
                                    .onFailure { createError = it.message ?: "Could not create profile." }
                                isCreating = false
                            }
                        } else {
                            createError = "Enter a profile name to continue."
                        }
                    }
                )
            },
            dismissButton = {
                TvActionButton("Cancel", onClick = { if (!isCreating) showCreateProfile = false })
            },
            containerColor = CineColors.Surface
        )
    }
}
