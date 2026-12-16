package com.cinetrack.tv.ui.screens

import com.cinetrack.tv.ui.theme.CineLogo
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.activity.compose.BackHandler
import android.view.KeyEvent
import androidx.compose.ui.input.key.onPreviewKeyEvent
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.onClick
import androidx.compose.foundation.focusable
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.draw.clipToBounds
import androidx.compose.animation.Crossfade
import androidx.compose.animation.core.animateDpAsState
import androidx.compose.animation.core.tween
import androidx.compose.foundation.focusGroup
import androidx.compose.ui.focus.focusProperties
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.lazy.grid.itemsIndexed as gridItemsIndexed
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.rounded.*
import androidx.compose.material3.*
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import com.cinetrack.tv.data.CineTrackApi
import com.cinetrack.tv.data.PrefsStore
import com.cinetrack.tv.data.model.HomeResponse
import com.cinetrack.tv.data.model.MediaItem
import com.cinetrack.tv.data.model.Profile
import com.cinetrack.tv.ui.theme.*
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

enum class TvTab(val label: String) {
    HOME("Home"),
    MOVIES("Movies"),
    SERIES("TV Shows"),
    WATCHLIST("My List"),
    SEARCH("Search"),
    SETTINGS("Settings")
}

class TvLibraryCache {
    var profileId by mutableIntStateOf(-1)
    var homeData by mutableStateOf<HomeResponse?>(null)
    var movies by mutableStateOf<List<MediaItem>>(emptyList())
    var series by mutableStateOf<List<MediaItem>>(emptyList())
    var watchlist by mutableStateOf<List<MediaItem>>(emptyList())
}

@Composable
fun HomeScreen(
    api: CineTrackApi,
    prefs: PrefsStore,
    activeProfile: Profile,
    cache: TvLibraryCache,
    refreshTrigger: Int,
    onOpenDetail: (MediaItem) -> Unit,
    onPlayMedia: (MediaItem) -> Unit,
    onSwitchProfile: () -> Unit,
    onChangeServer: () -> Unit
) {
    var selectedTab by remember { mutableStateOf(TvTab.HOME) }
    var loading by remember { mutableStateOf(cache.homeData == null || cache.profileId != activeProfile.id) }
    var libraryLoading by remember { mutableStateOf(false) }
    var errorMsg by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    fun refreshInBackground(forceSpinner: Boolean = false) {
        scope.launch {
            if (forceSpinner || cache.homeData == null || cache.profileId != activeProfile.id) {
                loading = true
            }
            errorMsg = null
            runCatching {
                val profileChanged = cache.profileId != activeProfile.id
                cache.profileId = activeProfile.id
                // Fetch home immediately first so UI unlocks cleanly in 1 fast call
                val home = api.getHome()
                cache.homeData = home
                loading = false
                libraryLoading = true
                // Hydrate tabs cleanly in parallel in background
                coroutineScope {
                    val mJob = async { if (forceSpinner || profileChanged || cache.movies.isEmpty()) api.getMovies() else cache.movies }
                    val sJob = async { if (forceSpinner || profileChanged || cache.series.isEmpty()) api.getSeriesList() else cache.series }
                    val wJob = async { api.getWatchlist().mapNotNull { it.item } }
                    cache.movies = mJob.await()
                    cache.series = sJob.await()
                    cache.watchlist = wJob.await()
                }
                libraryLoading = false
            }.onFailure {
                errorMsg = it.message ?: "Failed to load library"
                loading = false
                libraryLoading = false
            }
        }
    }

    LaunchedEffect(api.baseUrl, activeProfile.id, refreshTrigger) {
        refreshInBackground(forceSpinner = cache.homeData == null || cache.profileId != activeProfile.id)
    }

    val menu = remember { TvTab.entries.associateWith { FocusRequester() } }
    val homeFocus = remember { FocusRequester() }
    val shelfFocus = remember { FocusRequester() }
    var returnToShelf by remember { mutableStateOf(false) }
    var expanded by remember { mutableStateOf(false) }
    val menuWidth by animateDpAsState(if (expanded) 205.dp else 68.dp, tween(160), label = "navigation")
    BackHandler(enabled = !expanded || selectedTab != TvTab.HOME) {
        if (expanded) selectedTab = TvTab.HOME
        menu.getValue(selectedTab).requestFocus()
    }
    Box(Modifier.fillMaxSize().background(CineColors.Background)) {
        Column(
            Modifier.fillMaxSize().padding(start = 68.dp)
                .focusProperties { left = menu.getValue(selectedTab) }.focusGroup()
        ) {
            when {
                loading && cache.homeData == null -> {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        CircularProgressIndicator(color = CineColors.NetflixRed)
                    }
                }
                errorMsg != null && cache.homeData == null -> {
                    Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                        Column(
                            horizontalAlignment = Alignment.CenterHorizontally,
                            verticalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            Text(errorMsg!!, color = Color(0xFFF87171), fontSize = 15.sp)
                            Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                TvActionButton("Retry", primary = true, onClick = { refreshInBackground(true) })
                                TvActionButton("Change Server", onClick = onChangeServer)
                            }
                        }
                    }
                }
                else -> {
                    when (selectedTab) {
                        TvTab.HOME -> HomeRailsContent(
                            api = api,
                            homeData = cache.homeData ?: HomeResponse(),
                            primary = homeFocus,
                            shelf = shelfFocus,
                            rememberShelf = { returnToShelf = it },
                            openMenu = { menu.getValue(TvTab.HOME).requestFocus() },
                            onOpenDetail = onOpenDetail,
                            onPlayMedia = onPlayMedia
                        )
                        TvTab.MOVIES -> MediaPosterGrid(
                            api = api,
                            title = "Movies (${cache.movies.size})",
                            items = cache.movies,
                            onItemClick = onOpenDetail,
                            loading = libraryLoading
                        )
                        TvTab.SERIES -> MediaPosterGrid(
                            api = api,
                            title = "TV Shows (${cache.series.size})",
                            items = cache.series,
                            onItemClick = onOpenDetail,
                            loading = libraryLoading
                        )
                        TvTab.WATCHLIST -> MediaPosterGrid(
                            api = api,
                            title = "${activeProfile.name}'s List (${cache.watchlist.size})",
                            items = cache.watchlist,
                            onItemClick = onOpenDetail,
                            loading = libraryLoading
                        )
                        TvTab.SEARCH -> TvSearchContent(
                            api = api,
                            onOpenItem = onOpenDetail
                        )
                        TvTab.SETTINGS -> TvSettingsContent(
                            api = api,
                            prefs = prefs,
                            profile = activeProfile,
                            serverUrl = api.baseUrl,
                            libraryLoading = libraryLoading,
                            onSwitchProfile = onSwitchProfile,
                            onChangeServer = onChangeServer,
                            onRefresh = { refreshInBackground(true) }
                        )
                    }
                }
            }
        }
        Column(
            Modifier.width(menuWidth).fillMaxHeight()
                .background(Brush.horizontalGradient(listOf(Color(0xFF08090C), Color(0xFC08090C), Color(0xEE08090C))))
                .onFocusChanged { expanded = it.hasFocus }.focusGroup().padding(horizontal = 10.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.SpaceEvenly
        ) {
            CineLogo(Modifier.padding(start = 6.dp).height(38.dp), expanded = menuWidth > 175.dp)
            TvTab.entries.forEach { tab ->
                val icon = when (tab) {
                    TvTab.HOME -> Icons.Rounded.Home
                    TvTab.SEARCH -> Icons.Rounded.Search
                    TvTab.MOVIES -> Icons.Rounded.Movie
                    TvTab.SERIES -> Icons.Rounded.Tv
                    TvTab.WATCHLIST -> Icons.Rounded.Bookmark
                    TvTab.SETTINGS -> Icons.Rounded.Settings
                }
                var focused by remember { mutableStateOf(false) }
                val active = selectedTab == tab
                val ink = if (focused) Color.Black else if (active) Color.White else CineColors.TextSecondary
                Row(Modifier.fillMaxWidth().height(44.dp).clip(RoundedCornerShape(9.dp))
                    .background(if (focused) Color.White else Color.Transparent)
                    .focusRequester(menu.getValue(tab)).onFocusChanged { focused = it.isFocused }
                    .onPreviewKeyEvent { event ->
                        if (tab == TvTab.HOME && selectedTab == tab && returnToShelf &&
                            event.nativeKeyEvent.action == KeyEvent.ACTION_DOWN &&
                            event.nativeKeyEvent.keyCode == KeyEvent.KEYCODE_DPAD_RIGHT) {
                            runCatching { shelfFocus.requestFocus() }.getOrDefault(false)
                        } else false
                    }
                    .clickable(role = Role.Tab) {
                        if (tab == TvTab.HOME && selectedTab == tab) {
                            runCatching { homeFocus.requestFocus() }
                        } else selectedTab = tab
                    },
                    verticalAlignment = Alignment.CenterVertically) {
                    Box(Modifier.width(3.dp).height(22.dp).background(if (active) CineColors.NetflixRed else Color.Transparent))
                    Icon(icon, tab.label, tint = ink, modifier = Modifier.padding(horizontal = 10.dp).size(24.dp))
                    if (menuWidth > 175.dp) Text(tab.label, color = ink, fontWeight = FontWeight.Bold, fontSize = 16.sp)
                }
            }
            var profileFocus by remember { mutableStateOf(false) }
            Row(Modifier.fillMaxWidth().height(46.dp).clip(RoundedCornerShape(9.dp))
                .background(if (profileFocus) Color.White else Color.Transparent)
                .onFocusChanged { profileFocus = it.isFocused }.clickable(onClick = onSwitchProfile).padding(horizontal = 8.dp),
                verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                AvatarBadge(activeProfile.avatar, 32.dp)
                if (menuWidth > 175.dp) Text(activeProfile.name, color = if (profileFocus) Color.Black else Color.White,
                    maxLines = 1, overflow = TextOverflow.Ellipsis)
            }
        }
    }
}

@Composable
private fun HomeRailsContent(
    api: CineTrackApi,
    homeData: HomeResponse,
    primary: FocusRequester,
    shelf: FocusRequester,
    rememberShelf: (Boolean) -> Unit,
    openMenu: () -> Unit,
    onOpenDetail: (MediaItem) -> Unit,
    onPlayMedia: (MediaItem) -> Unit
) {
    val rows = remember(homeData) {
        with(homeData.rails) {
            listOf("Continue Watching" to continueWatching, "Featured" to homeData.featured,
                "Recently Added" to recentlyAdded, "Movies" to popularMovies,
                "TV Shows" to allSeries, "My List" to watchlist)
                .map { (name, items) -> name to items.distinctBy { it.resolvedType to it.id } }
                .filter { it.second.isNotEmpty() }
        }
    }
    if (rows.isEmpty()) {
        Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            Text("Your library is empty. Open Settings to scan for titles.", color = CineColors.TextSecondary)
        }
        return
    }
    // Keep the remote on one mounted target while artwork and rows change.
    val positions = remember { mutableStateMapOf<String, Int>() }
    var activeRow by remember { mutableStateOf(rows.first().first) }
    val rowIndex = rows.indexOfFirst { it.first == activeRow }.coerceAtLeast(0)
    val (name, titles) = rows[rowIndex]
    val index = (positions[name] ?: 0).coerceIn(0, titles.lastIndex)
    val selected = titles[index]
    var browsing by remember { mutableStateOf(false) }
    var hero by remember { mutableStateOf(selected) }
    LaunchedEffect(selected, browsing) {
        if (browsing) delay(95)
        hero = selected
    }
    val picks = remember(rows) {
        rows.flatMap { it.second }.distinctBy { it.resolvedType to it.id }.filter {
            it.resolvedType != "episode" && !it.watched && it.progress?.completed != true &&
                (it.progress?.position ?: 0.0) <= 0.0
        }
    }
    fun activate(item: MediaItem) {
        if (item.resolvedType == "series") onOpenDetail(item) else onPlayMedia(item)
    }

    fun openCard(item: MediaItem, row: String = name) {
        if (row == "Continue Watching") activate(item) else onOpenDetail(item)
    }

    BoxWithConstraints(Modifier.fillMaxSize()) {
        val stage = maxHeight * .52f
        val visible = ((maxWidth - 44.dp) / 226.dp).toInt().coerceAtLeast(1)
        LaunchedEffect(Unit) { primary.requestFocus() }
        Crossfade(hero, animationSpec = tween(260), label = "spotlight") { title ->
            Box(Modifier.fillMaxWidth().height(stage + 96.dp)) {
                TvImage(api.resolveImageUrl(title.backdropPath ?: title.displayCardImage ?: title.posterPath),
                    null, Modifier.align(Alignment.TopEnd).fillMaxWidth(.86f).fillMaxHeight(), 960, 540)
                Box(Modifier.fillMaxSize().background(Brush.horizontalGradient(
                    .18f to CineColors.Background, .40f to Color(0xDE08090C), .78f to Color.Transparent
                )).background(Brush.verticalGradient(.46f to Color.Transparent, 1f to CineColors.Background)))
                Column(Modifier.fillMaxWidth(.59f).height(stage).padding(start = 28.dp, bottom = 64.dp, top = 10.dp),
                    verticalArrangement = Arrangement.spacedBy(6.dp, Alignment.CenterVertically)) {
                    Text(when(title.resolvedType) {
                        "series" -> "TV  SERIES"
                        "episode" -> "SEASON ${title.seasonNumber}    EPISODE ${title.episodeNumber}"
                        else -> "FILM"
                    }, color = Color(0xFFFF4957), fontSize = 12.sp, letterSpacing = 3.sp, fontWeight = FontWeight.Black)
                    Text(title.seriesTitle?.takeIf { it.isNotBlank() } ?: title.title, fontSize = 37.sp, lineHeight = 40.sp, letterSpacing = (-1).sp,
                        color = Color.White, fontWeight = FontWeight.Black, maxLines = 2, overflow = TextOverflow.Ellipsis)
                    Text(listOfNotNull(title.yearText.takeIf { it.isNotBlank() },
                        title.voteAverage?.takeIf { it > 0 }?.let { "★ %.1f".format(it) },
                        title.progress?.takeIf { !it.completed && it.duration > it.position && it.position > 0 }
                            ?.let { "${kotlin.math.ceil((it.duration - it.position) / 60).toInt()} min left" }
                            ?: title.runtime?.takeIf { it > 0 }?.let { "$it min" },
                        title.genres.take(2).joinToString("  ·  ").ifBlank { null }).joinToString("    "),
                        color = Color.White, fontWeight = FontWeight.SemiBold, fontSize = 14.sp, maxLines = 1)
                    Text(title.overview.orEmpty(), color = Color(0xFFCECFD4), fontSize = 15.sp,
                        lineHeight = 19.sp, maxLines = 2, overflow = TextOverflow.Ellipsis)
                }
            }
        }
        Column(Modifier.fillMaxSize()) {
            Box(Modifier.fillMaxWidth().height(stage), contentAlignment = Alignment.BottomStart) {
                Row(Modifier.padding(start = 28.dp, bottom = 14.dp)
                    .onFocusChanged { if (it.hasFocus) rememberShelf(false) }
                    .onPreviewKeyEvent {
                        if (it.nativeKeyEvent.action == KeyEvent.ACTION_DOWN &&
                            it.nativeKeyEvent.keyCode == KeyEvent.KEYCODE_DPAD_DOWN) {
                            shelf.requestFocus()
                            true
                        } else false
                    }.focusGroup(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    val series = selected.resolvedType == "series"
                    val resume = (selected.progress?.position ?: 0.0) > 10 && selected.progress?.completed != true
                    TvActionButton(when {
                        series -> "Episodes"
                        resume -> "Resume"
                        else -> "Play"
                    }, { activate(selected) }, Modifier.focusRequester(primary).focusProperties { left = FocusRequester.Cancel }
                        .onPreviewKeyEvent {
                            if (it.nativeKeyEvent.action == KeyEvent.ACTION_DOWN &&
                                it.nativeKeyEvent.keyCode == KeyEvent.KEYCODE_DPAD_LEFT) {
                                openMenu()
                                true
                            } else false
                        }, primary = true, leadingIcon = {
                            Icon(if (series) Icons.Rounded.Tv else Icons.Rounded.PlayArrow, null)
                        })
                    if (!series) TvActionButton("More info", { onOpenDetail(selected) },
                        leadingIcon = { Icon(Icons.Rounded.Info, null) })
                    if (picks.isNotEmpty()) TvActionButton("Surprise me", {
                        val other = picks.filterNot { it.id == selected.id && it.resolvedType == selected.resolvedType }
                        onOpenDetail((other.ifEmpty { picks }).random())
                    }, leadingIcon = { Icon(Icons.Rounded.Shuffle, null) })
                }
            }

            // Bound both axes before reading a title. No lazy child owns keyboard focus.
            Column(Modifier.fillMaxWidth().weight(1f).clipToBounds()
                .focusRequester(shelf).onFocusChanged {
                    browsing = it.isFocused
                    if (it.isFocused) rememberShelf(true)
                }
                .onPreviewKeyEvent { event ->
                    val key = event.nativeKeyEvent
                    if (key.action != KeyEvent.ACTION_DOWN) return@onPreviewKeyEvent false
                    // Several keys can arrive before Compose draws the next frame.
                    // Read both coordinates from live state for every event.
                    val y = rows.indexOfFirst { it.first == activeRow }.coerceAtLeast(0)
                    val (row, cards) = rows[y]
                    val x = (positions[row] ?: 0).coerceIn(0, cards.lastIndex)
                    when (key.keyCode) {
                        KeyEvent.KEYCODE_DPAD_LEFT -> {
                            if (x > 0) positions[row] = x - 1
                            else if (key.repeatCount == 0) openMenu()
                        }
                        KeyEvent.KEYCODE_DPAD_RIGHT -> positions[row] = (x + 1).coerceAtMost(cards.lastIndex)
                        KeyEvent.KEYCODE_DPAD_UP -> {
                            if (y > 0) activeRow = rows[y - 1].first
                            else primary.requestFocus()
                        }
                        KeyEvent.KEYCODE_DPAD_DOWN -> activeRow = rows[(y + 1).coerceAtMost(rows.lastIndex)].first
                        KeyEvent.KEYCODE_ENTER, KeyEvent.KEYCODE_DPAD_CENTER, KeyEvent.KEYCODE_NUMPAD_ENTER ->
                            if (key.repeatCount == 0) openCard(cards[x], row)
                        KeyEvent.KEYCODE_MEDIA_PLAY, KeyEvent.KEYCODE_MEDIA_PLAY_PAUSE -> {
                            if (key.repeatCount == 0) activate(cards[x])
                        }
                        KeyEvent.KEYCODE_MENU -> if (key.repeatCount == 0) onOpenDetail(cards[x])
                        else -> return@onPreviewKeyEvent false
                    }
                    true
                }.semantics {
                    contentDescription = "$name, ${selected.title}, ${index + 1} of ${titles.size}"
                    onClick { openCard(selected); true }
                }.focusable()) {
                Row(Modifier.fillMaxWidth().padding(horizontal = 28.dp), verticalAlignment = Alignment.CenterVertically) {
                    Text(name, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 19.sp)
                    Spacer(Modifier.weight(1f))
                    Text("${index + 1}   /   ${titles.size}", color = CineColors.TextSecondary, fontSize = 13.sp)
                }
                val start = (index - 1).coerceIn(0, (titles.size - visible).coerceAtLeast(0))
                Row(Modifier.fillMaxWidth().padding(start = 28.dp, top = 9.dp, bottom = 8.dp)
                    .wrapContentWidth(Alignment.Start, unbounded = true),
                    horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    for (n in start until minOf(titles.size, start + visible + 1)) {
                        val card = titles[n]
                        key(name, card.resolvedType, card.id) {
                            TvMediaCard(api, card, true, onClick = { openCard(card) },
                                modifier = Modifier.focusProperties { canFocus = false },
                                highlighted = browsing && n == index)
                        }
                    }
                }
                rows.getOrNull(rowIndex + 1)?.let { next ->
                    Row(Modifier.padding(start = 28.dp), verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Rounded.KeyboardArrowDown, null, tint = CineColors.TextSecondary)
                        Text(next.first, color = CineColors.TextSecondary, fontSize = 15.sp, fontWeight = FontWeight.Bold)
                    }
                }
            }
        }
    }
}

@Composable
fun HorizontalRail(
    api: CineTrackApi,
    title: String,
    items: List<MediaItem>,
    isWide: Boolean,
    onItemClick: (MediaItem) -> Unit,
    onFocused: (MediaItem) -> Unit = {}
) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        Text(
            text = title,
            color = Color.White,
            fontSize = 16.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(horizontal = 28.dp)
        )
        LazyRow(
            contentPadding = PaddingValues(horizontal = 28.dp, vertical = 6.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            items(items, key = { "${it.resolvedType}-${it.id}" }) { item ->
                TvMediaCard(
                    api = api,
                    item = item,
                    isWide = isWide,
                    onClick = { onItemClick(item) },
                    modifier = Modifier.onFocusChanged { if (it.isFocused) onFocused(item) }
                )
            }
        }
    }
}

@Composable
fun TvMediaCard(
    api: CineTrackApi,
    item: MediaItem,
    isWide: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    highlighted: Boolean? = null
) {
    var cardFocus by remember { mutableStateOf(false) }
    val focused = highlighted ?: cardFocus
    val focusScale by animateFloatAsState(if (focused) 1.045f else 1f, label = "tvCardFocusScale")

    val width = if (isWide) 214.dp else 152.dp
    val height = if (isWide) 120.dp else 228.dp
    val imgPath = if (isWide) item.displayCardImage else item.displayPosterImage
    val imgW = if (isWide) 384 else 240
    val imgH = if (isWide) 216 else 360

    Column(
        modifier = modifier
            .width(width)
            .graphicsLayer {
                scaleX = focusScale
                scaleY = focusScale
            }
            .zIndex(if (focused) 1f else 0f)
            .onFocusChanged { cardFocus = it.isFocused }
                .clickable(
                    interactionSource = remember { MutableInteractionSource() },
                    indication = null,
                    role = Role.Button,
                    onClick = onClick
                )
    ) {
        Surface(
            modifier = Modifier
                .width(width)
                .height(height),
            shape = RoundedCornerShape(8.dp),
            color = CineColors.Surface,
            shadowElevation = if (focused) 12.dp else 0.dp,
            border = if (focused) BorderStroke(2.5.dp, Color.White) else BorderStroke(1.dp, CineColors.BorderMuted)
        ) {
            Box(Modifier.fillMaxSize()) {
                TvImage(
                    url = api.resolveImageUrl(imgPath),
                    contentDescription = item.title,
                    widthPx = imgW,
                    heightPx = imgH,
                    modifier = Modifier.fillMaxSize()
                )

                Box(
                    modifier = Modifier
                        .align(Alignment.BottomCenter)
                        .fillMaxWidth()
                        .height(68.dp)
                        .background(Brush.verticalGradient(listOf(Color.Transparent, Color(0xCC000000))))
                )

                if (item.watched || item.progress?.completed == true) {
                    Icon(Icons.Rounded.Check, "Watched", tint = Color.White,
                        modifier = Modifier.align(Alignment.TopEnd).padding(8.dp)
                            .background(Color(0xCC121214), RoundedCornerShape(50)).padding(3.dp).size(16.dp))
                }

                if (item.resolvedType == "episode" && item.seasonNumber != null && item.episodeNumber != null) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.TopStart)
                            .padding(6.dp)
                            .clip(RoundedCornerShape(4.dp))
                            .background(Color(0xD9000000))
                            .padding(horizontal = 5.dp, vertical = 2.dp)
                    ) {
                        Text(
                            text = "S${item.seasonNumber} E${item.episodeNumber}",
                            color = Color.White,
                            fontSize = 10.sp,
                            fontWeight = FontWeight.Bold
                        )
                    }
                } else if (item.resolvedType == "series") {
                    Box(
                        modifier = Modifier
                            .align(Alignment.TopStart)
                            .padding(6.dp)
                            .clip(RoundedCornerShape(4.dp))
                            .background(Color(0xD9E50914))
                            .padding(horizontal = 5.dp, vertical = 2.dp)
                    ) {
                        Text(
                            text = "SERIES",
                            color = Color.White,
                            fontSize = 9.sp,
                            fontWeight = FontWeight.Black
                        )
                    }
                }

                val pct = ((item.progress?.percentage ?: 0.0) / 100.0).toFloat().coerceIn(0f, 1f)
                if (pct > 0.01f && item.progress?.completed != true) {
                    Box(
                        modifier = Modifier
                            .align(Alignment.BottomCenter)
                            .fillMaxWidth()
                            .height(3.5.dp)
                            .background(Color(0x99333333))
                    ) {
                        Box(
                            modifier = Modifier
                                .fillMaxHeight()
                                .fillMaxWidth(pct)
                                .background(CineColors.NetflixRed)
                        )
                    }
                }
            }
        }

        Spacer(Modifier.height(5.dp))
        Text(
            text = if (item.resolvedType == "episode" && !item.seriesTitle.isNullOrBlank()) {
                item.seriesTitle
            } else {
                item.title
            },
            color = if (focused) Color.White else Color(0xFFD4D4D4),
            fontWeight = if (focused) FontWeight.Bold else FontWeight.Medium,
            fontSize = 14.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
        if (item.resolvedType == "episode") {
            Text(
                text = item.title,
                color = CineColors.TextSecondary,
                fontSize = 12.sp,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis
            )
        }
    }
}

@Composable
private fun MediaPosterGrid(
    api: CineTrackApi,
    title: String,
    items: List<MediaItem>,
    onItemClick: (MediaItem) -> Unit,
    loading: Boolean = false
) {
    val firstCardFocus = remember(title) { FocusRequester() }
    LaunchedEffect(title, items.size) {
        if (items.isNotEmpty()) {
            delay(80)
            runCatching { firstCardFocus.requestFocus() }
        }
    }
    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 28.dp, vertical = 12.dp)
    ) {
        Text(
            text = title,
            color = Color.White,
            fontSize = 20.sp,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(bottom = 12.dp)
        )
        if (items.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                if (loading) CircularProgressIndicator(color = CineColors.NetflixRed)
                else Text("Nothing here yet.", color = CineColors.TextSecondary, fontSize = 14.sp)
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 156.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                contentPadding = PaddingValues(bottom = 32.dp)
            ) {
                gridItemsIndexed(items, key = { _, item -> "${item.resolvedType}-${item.id}" }) { index, item ->
                    TvMediaCard(
                        api = api,
                        item = item,
                        isWide = false,
                        onClick = { onItemClick(item) },
                        modifier = if (index == 0) Modifier.focusRequester(firstCardFocus) else Modifier
                    )
                }
            }
        }
    }
}

@Composable
private fun TvSearchContent(
    api: CineTrackApi,
    onOpenItem: (MediaItem) -> Unit
) {
    var query by remember { mutableStateOf("") }
    var results by remember { mutableStateOf<List<MediaItem>>(emptyList()) }
    var searching by remember { mutableStateOf(false) }
    var searchError by remember { mutableStateOf<String?>(null) }
    var immediateSearch by remember { mutableStateOf(false) }
    var submitNonce by remember { mutableIntStateOf(0) }
    val searchFocus = remember { FocusRequester() }

    LaunchedEffect(Unit) { runCatching { searchFocus.requestFocus() } }
    LaunchedEffect(query, immediateSearch, submitNonce) {
        val normalized = query.trim()
        if (normalized.length < 2) {
            results = emptyList()
            searchError = null
            searching = false
            return@LaunchedEffect
        }
        if (!immediateSearch) delay(300)
        searching = true
        searchError = null
        runCatching { api.search(normalized) }
            .onSuccess { res -> results = res.movies + res.series + res.episodes }
            .onFailure { searchError = "Search failed. Check the server connection and try again." }
        searching = false
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .padding(horizontal = 28.dp, vertical = 12.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            OutlinedTextField(
                value = query,
                onValueChange = {
                    query = it
                    immediateSearch = false
                },
                label = { Text("Search movies or TV shows") },
                singleLine = true,
                leadingIcon = { Icon(Icons.Rounded.Search, contentDescription = null) },
                colors = OutlinedTextFieldDefaults.colors(
                    focusedBorderColor = Color.White,
                    unfocusedBorderColor = CineColors.BorderMuted,
                    focusedTextColor = Color.White,
                    unfocusedTextColor = Color.White,
                    focusedLabelColor = Color.White,
                    unfocusedLabelColor = CineColors.TextSecondary,
                    cursorColor = CineColors.NetflixRed
                ),
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { immediateSearch = true; submitNonce++ }),
                modifier = Modifier.weight(1f).focusRequester(searchFocus)
            )
            TvActionButton("Search", primary = true, onClick = { immediateSearch = true; submitNonce++ })
        }

        if (searching) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = CineColors.NetflixRed)
            }
        } else if (searchError != null) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(searchError!!, color = Color(0xFFF87171), fontSize = 14.sp)
            }
        } else if (results.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text(
                    text = if (query.length < 2) "Type at least 2 characters to search your library" else "No matching titles found",
                    color = CineColors.TextSecondary,
                    fontSize = 14.sp
                )
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 156.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                contentPadding = PaddingValues(bottom = 28.dp)
            ) {
                items(results, key = { "${it.resolvedType}-${it.id}" }) { item ->
                    TvMediaCard(api = api, item = item, isWide = false, onClick = { onOpenItem(item) })
                }
            }
        }
    }
}

@Composable
private fun TvSettingsContent(
    api: CineTrackApi,
    prefs: PrefsStore,
    profile: Profile,
    serverUrl: String,
    libraryLoading: Boolean,
    onSwitchProfile: () -> Unit,
    onChangeServer: () -> Unit,
    onRefresh: () -> Unit
) {
    val scope = rememberCoroutineScope()
    val firstSetting = remember { FocusRequester() }
    var entered by remember { mutableStateOf(false) }
    var sound by remember { mutableStateOf(prefs.startupSound) }
    var autoNext by remember { mutableStateOf(prefs.autoPlayNextEpisode) }
    var quality by remember { mutableStateOf(prefs.streamQuality) }
    var speed by remember { mutableFloatStateOf(prefs.playbackSpeed) }
    var resizeMode by remember { mutableIntStateOf(prefs.resizeMode) }
    var scanStatus by remember { mutableStateOf<com.cinetrack.tv.data.model.ScanStatusResponse?>(null) }
    var scanError by remember { mutableStateOf<String?>(null) }
    val qualityOptions = listOf("auto", "original", "1080p", "720p", "480p")
    val qualityLabels = mapOf(
        "auto" to "Auto",
        "original" to "Original",
        "1080p" to "1080p",
        "720p" to "720p",
        "480p" to "480p"
    )

    LaunchedEffect(api.baseUrl) {
        runCatching { api.getScanStatus() }.onSuccess { scanStatus = it }
    }
    LaunchedEffect(scanStatus?.running) {
        if (scanStatus?.running != true) return@LaunchedEffect
        while (true) {
            delay(1200)
            val status = runCatching { api.getScanStatus() }.getOrNull() ?: continue
            scanStatus = status
            if (!status.running) {
                onRefresh()
                break
            }
        }
    }

    LazyColumn(
        modifier = Modifier.fillMaxSize(),
        contentPadding = PaddingValues(horizontal = 36.dp, vertical = 24.dp),
        verticalArrangement = Arrangement.spacedBy(18.dp)
    ) {
        item {
            Text("Settings   ·   CineTrack TV 3.2.1", color = Color.White, fontSize = 28.sp, fontWeight = FontWeight.Black)
        }
        item {
            Surface(
                shape = RoundedCornerShape(14.dp),
                color = CineColors.Surface,
                border = BorderStroke(1.dp, CineColors.BorderMuted)
            ) {
                Column(Modifier.fillMaxWidth().padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Playback", color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("Startup sound", color = Color.White, fontSize = 14.sp)
                        LaunchedEffect(Unit) {
                            if (!entered) {
                                firstSetting.requestFocus()
                                entered = true
                            }
                        }
                        TvPillChip(if (sound) "On" else "Off", sound, {
                            sound = !sound
                            prefs.startupSound = sound
                        }, modifier = Modifier.focusRequester(firstSetting))
                    }
                    Text("Default stream quality", color = CineColors.TextSecondary, fontSize = 13.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        qualityOptions.forEach { option ->
                            TvPillChip(
                                label = qualityLabels[option] ?: option,
                                selected = quality == option,
                                onClick = {
                                    quality = option
                                    prefs.streamQuality = option
                                }
                            )
                        }
                    }
                    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Text("Automatically play next episode", color = Color.White, fontSize = 14.sp)
                        TvPillChip(
                            label = if (autoNext) "On" else "Off",
                            selected = autoNext,
                            onClick = {
                                autoNext = !autoNext
                                prefs.autoPlayNextEpisode = autoNext
                            }
                        )
                    }
                    Text("Default playback speed", color = CineColors.TextSecondary, fontSize = 13.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf(0.5f, 0.75f, 1f, 1.25f, 1.5f, 2f).forEach { option ->
                            TvPillChip(
                                label = if (option == 1f) "1×" else "${option}×",
                                selected = speed == option,
                                onClick = {
                                    speed = option
                                    prefs.playbackSpeed = option
                                }
                            )
                        }
                    }
                    Text("Default picture size", color = CineColors.TextSecondary, fontSize = 13.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        listOf("Fit", "Zoom", "Stretch").forEachIndexed { index, label ->
                            TvPillChip(
                                label = label,
                                selected = resizeMode == index,
                                onClick = {
                                    resizeMode = index
                                    prefs.resizeMode = index
                                }
                            )
                        }
                    }
                }
            }
        }
        item {
            Surface(
                shape = RoundedCornerShape(14.dp),
                color = CineColors.Surface,
                border = BorderStroke(1.dp, CineColors.BorderMuted)
            ) {
                Column(Modifier.fillMaxWidth().padding(20.dp), verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text("Connection", color = Color.White, fontSize = 18.sp, fontWeight = FontWeight.Bold)
                    Text(serverUrl, color = CineColors.TextSecondary, fontSize = 14.sp)
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        TvActionButton("Change Server", onClick = onChangeServer)
                        TvActionButton("Switch Profile · ${profile.name}", onClick = onSwitchProfile)
                    }
                    Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                        TvActionButton(
                            text = if (libraryLoading) "Refreshing…" else "Refresh Library",
                            primary = true,
                            onClick = onRefresh
                        )
                        TvActionButton(
                            text = if (scanStatus?.running == true) "Scanning…" else "Scan Library",
                            onClick = {
                                if (scanStatus?.running != true) {
                                    scope.launch {
                                        scanError = null
                                        runCatching { api.startLibraryScan() }
                                            .onSuccess { scanStatus = api.getScanStatus() }
                                            .onFailure { scanError = "Could not start the library scan." }
                                    }
                                }
                            }
                        )
                    }
                    scanStatus?.takeIf { it.running }?.let { status ->
                        val fraction = if (status.total > 0) status.progress.toFloat() / status.total else 0f
                        LinearProgressIndicator(
                            progress = { fraction.coerceIn(0f, 1f) },
                            modifier = Modifier.fillMaxWidth(),
                            color = CineColors.NetflixRed,
                            trackColor = CineColors.SurfaceElevated
                        )
                        Text(
                            text = "Scanning ${status.progress}/${status.total} · ${status.currentFile.substringAfterLast('/')}",
                            color = CineColors.TextSecondary,
                            fontSize = 12.sp,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    scanError?.let { Text(it, color = Color(0xFFF87171), fontSize = 12.sp) }
                    scanStatus?.errors?.firstOrNull()?.let { Text("Last scan: $it", color = Color(0xFFFBBF24), fontSize = 12.sp) }
                }
            }
        }
    }
}
