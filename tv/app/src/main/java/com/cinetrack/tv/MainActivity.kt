package com.cinetrack.tv

import android.os.Bundle
import android.view.WindowManager
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import com.cinetrack.tv.ui.theme.StartupLogo
import androidx.compose.runtime.*
import androidx.compose.ui.Modifier
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.cinetrack.tv.data.CineTrackApi
import com.cinetrack.tv.data.PrefsStore
import com.cinetrack.tv.data.model.MediaItem
import com.cinetrack.tv.data.model.Profile
import com.cinetrack.tv.ui.screens.*
import com.cinetrack.tv.ui.theme.CineColors
import com.cinetrack.tv.ui.theme.CineTrackTvTheme

private sealed interface TvRoute {
    data object Booting : TvRoute
    data object Connect : TvRoute
    data object Profiles : TvRoute
    data object Home : TvRoute
    data class Detail(val item: MediaItem) : TvRoute
    data class Player(val item: MediaItem) : TvRoute
}

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)

        // Sticky immersive fullscreen for 43" Android TV
        WindowCompat.setDecorFitsSystemWindows(window, false)
        WindowInsetsControllerCompat(window, window.decorView).apply {
            hide(WindowInsetsCompat.Type.systemBars())
            systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
        }
        window.addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON)

        val prefs = PrefsStore(applicationContext)
        val api = CineTrackApi()

        setContent {
            CineTrackTvTheme {
                var route by remember { mutableStateOf<TvRoute>(TvRoute.Booting) }
                var backStack by remember { mutableStateOf<List<TvRoute>>(emptyList()) }
                var activeProfile by remember { mutableStateOf<Profile?>(prefs.getSavedProfileOrNull()) }
                val libraryCache = remember { TvLibraryCache() }
                var refreshCounter by remember { mutableIntStateOf(0) }

                fun navigateTo(next: TvRoute, pushBack: Boolean = true) {
                    if (pushBack && route !is TvRoute.Booting) {
                        backStack = backStack + route
                    }
                    route = next
                }

                fun navigateBack() {
                    if (backStack.isNotEmpty()) {
                        val prev = backStack.last()
                        backStack = backStack.dropLast(1)
                        route = prev
                        refreshCounter++
                    }
                }

                LaunchedEffect(Unit) {
                    val candidates = listOfNotNull(
                        prefs.serverUrl,
                        "http://cinema.local:8088"
                    ).distinct()

                    var connectedUrl: String? = null
                    for (candidate in candidates) {
                        if (api.checkHealth(candidate)) {
                            connectedUrl = candidate
                            break
                        }
                    }

                    if (connectedUrl != null) {
                        api.baseUrl = connectedUrl
                        prefs.serverUrl = connectedUrl
                        val saved = prefs.getSavedProfileOrNull()
                        val profiles = runCatching { api.getProfiles() }.getOrDefault(emptyList())
                        val validSaved = saved?.let { candidate -> profiles.firstOrNull { it.id == candidate.id } }
                        if (validSaved != null) {
                            prefs.saveProfile(validSaved)
                            api.activeProfileId = validSaved.id
                            activeProfile = validSaved
                            route = TvRoute.Home
                        } else {
                            prefs.clearProfile()
                            api.activeProfileId = null
                            activeProfile = null
                            route = TvRoute.Profiles
                        }
                    } else {
                        route = TvRoute.Connect
                    }
                }

                BackHandler(enabled = backStack.isNotEmpty() && route !is TvRoute.Player) {
                    navigateBack()
                }

                var starting by remember { mutableStateOf(true) }
                Box(Modifier.fillMaxSize().background(CineColors.Background).onPreviewKeyEvent {
                    starting && it.nativeKeyEvent.keyCode != android.view.KeyEvent.KEYCODE_BACK
                }) {
                    when (val current = route) {
                        TvRoute.Booting -> Unit
                        TvRoute.Connect -> {
                            ConnectScreen(
                                api = api,
                                prefs = prefs,
                                onConnected = { url ->
                                    if (url != api.baseUrl) {
                                        prefs.clearProfile()
                                        api.activeProfileId = null
                                        activeProfile = null
                                        libraryCache.profileId = -1
                                        libraryCache.homeData = null
                                        libraryCache.movies = emptyList()
                                        libraryCache.series = emptyList()
                                        libraryCache.watchlist = emptyList()
                                    }
                                    api.baseUrl = url
                                    prefs.serverUrl = url
                                    backStack = emptyList()
                                    route = TvRoute.Profiles
                                }
                            )
                        }
                        TvRoute.Profiles -> {
                            ProfileScreen(
                                api = api,
                                onProfileSelected = { profile ->
                                    if (libraryCache.profileId != profile.id) {
                                        libraryCache.profileId = -1
                                        libraryCache.homeData = null
                                        libraryCache.movies = emptyList()
                                        libraryCache.series = emptyList()
                                        libraryCache.watchlist = emptyList()
                                    }
                                    prefs.saveProfile(profile)
                                    api.activeProfileId = profile.id
                                    activeProfile = profile
                                    backStack = emptyList()
                                    route = TvRoute.Home
                                },
                                onChangeServer = {
                                    navigateTo(TvRoute.Connect, pushBack = false)
                                }
                            )
                        }
                        TvRoute.Home -> {
                            val profile = activeProfile ?: Profile(1, "Admin", "netflix-red", isAdmin = true)
                            HomeScreen(
                                api = api,
                                prefs = prefs,
                                activeProfile = profile,
                                cache = libraryCache,
                                refreshTrigger = refreshCounter,
                                onOpenDetail = { item -> navigateTo(TvRoute.Detail(item)) },
                                onPlayMedia = { item -> navigateTo(TvRoute.Player(item)) },
                                onSwitchProfile = {
                                    prefs.clearProfile()
                                    navigateTo(TvRoute.Profiles, pushBack = false)
                                },
                                onChangeServer = {
                                    navigateTo(TvRoute.Connect, pushBack = false)
                                }
                            )
                        }
                        is TvRoute.Detail -> {
                            key(current.item.resolvedType, current.item.id) {
                                DetailScreen(
                                    api = api,
                                    initialItem = current.item,
                                    refreshTrigger = refreshCounter,
                                    onBack = { navigateBack() },
                                    onPlayMedia = { playItem -> navigateTo(TvRoute.Player(playItem)) },
                                    onSelectOther = { other -> navigateTo(TvRoute.Detail(other)) }
                                )
                            }
                        }
                        is TvRoute.Player -> {
                            key(current.item.resolvedType, current.item.id) {
                                PlayerScreen(
                                    api = api,
                                    prefs = prefs,
                                    media = current.item,
                                    onExit = {
                                        backStack = emptyList()
                                        route = TvRoute.Home
                                        refreshCounter++
                                    },
                                    onSwitchEpisode = { nextEp ->
                                        route = TvRoute.Player(nextEp)
                                    }
                                )
                            }
                        }
                    }
                    if (starting) {
                        StartupLogo(ready = route != TvRoute.Booting, sound = prefs.startupSound) { starting = false }
                    }
                }
            }
        }
    }
}
