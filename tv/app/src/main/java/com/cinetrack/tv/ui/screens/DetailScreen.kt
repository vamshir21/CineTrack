package com.cinetrack.tv.ui.screens

import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.rounded.ArrowBack
import androidx.compose.material.icons.rounded.Add
import androidx.compose.material.icons.rounded.Check
import androidx.compose.material.icons.rounded.DoneAll
import androidx.compose.material.icons.rounded.PlayArrow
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
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.zIndex
import com.cinetrack.tv.data.CineTrackApi
import com.cinetrack.tv.data.model.MediaItem
import com.cinetrack.tv.data.model.SeriesDetail
import com.cinetrack.tv.ui.theme.CineColors
import com.cinetrack.tv.ui.theme.TvActionButton
import com.cinetrack.tv.ui.theme.TvImage
import com.cinetrack.tv.ui.theme.TvPillChip
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

@Composable
fun DetailScreen(
    api: CineTrackApi,
    initialItem: MediaItem,
    refreshTrigger: Int,
    onBack: () -> Unit,
    onPlayMedia: (MediaItem) -> Unit,
    onSelectOther: (MediaItem) -> Unit
) {
    val itemType = if (initialItem.resolvedType == "series") "series" else "movie"
    val targetId = if (initialItem.resolvedType == "episode" && initialItem.seriesId != null) {
        initialItem.seriesId
    } else {
        initialItem.id
    }
    val effectiveType = if (initialItem.resolvedType == "episode") "series" else itemType

    var movieDetail by remember(targetId, effectiveType) { mutableStateOf<MediaItem?>(null) }
    var seriesDetail by remember(targetId, effectiveType) { mutableStateOf<SeriesDetail?>(null) }
    var selectedSeason by remember(targetId, effectiveType) { mutableIntStateOf(initialItem.seasonNumber ?: 1) }
    var episodes by remember(targetId, effectiveType) { mutableStateOf<List<MediaItem>>(emptyList()) }
    var moreLikeThis by remember(targetId, effectiveType) { mutableStateOf<List<MediaItem>>(emptyList()) }
    var inWatchlist by remember(targetId, effectiveType) { mutableStateOf(false) }
    var isWatched by remember(targetId, effectiveType) {
        mutableStateOf(initialItem.watched || initialItem.progress?.completed == true)
    }
    var isSavingAction by remember { mutableStateOf(false) }
    var actionError by remember { mutableStateOf<String?>(null) }
    var loading by remember(targetId, effectiveType) { mutableStateOf(true) }
    var detailError by remember(targetId, effectiveType) { mutableStateOf<String?>(null) }
    var retryCount by remember(targetId, effectiveType) { mutableIntStateOf(0) }

    val scope = rememberCoroutineScope()

    LaunchedEffect(targetId, effectiveType, refreshTrigger, retryCount) {
        detailError = null
        if (movieDetail == null && seriesDetail == null) loading = true
        runCatching {
            coroutineScope {
                val wlJob = async { api.checkWatchlist(effectiveType, targetId) }
                val recJob = async { api.getMoreLikeThis(effectiveType, targetId) }
                if (effectiveType == "series") {
                    val s = api.getSeriesDetail(targetId)
                    seriesDetail = s
                    isWatched = s.watched || s.progress?.completed == true
                    val seasonNum = s.seasons.firstOrNull { it.seasonNumber == selectedSeason }?.seasonNumber
                        ?: s.seasons.firstOrNull()?.seasonNumber
                        ?: 1
                    selectedSeason = seasonNum
                    episodes = api.getSeasonEpisodes(targetId, seasonNum)
                } else {
                    val m = api.getMovieDetail(targetId)
                    movieDetail = m
                    isWatched = m.watched || m.progress?.completed == true
                }
                inWatchlist = wlJob.await()
                moreLikeThis = recJob.await()
            }
        }.onFailure { detailError = "Could not load this title. Check the server and try again." }
        loading = false
    }

    LaunchedEffect(selectedSeason, seriesDetail?.id) {
        if (effectiveType == "series" && seriesDetail != null) {
            runCatching {
                episodes = api.getSeasonEpisodes(seriesDetail!!.id, selectedSeason)
            }
        }
    }

    val title = seriesDetail?.title ?: movieDetail?.title ?: initialItem.title
    val overview = seriesDetail?.overview ?: movieDetail?.overview ?: initialItem.overview
    val backdrop = seriesDetail?.backdropPath ?: movieDetail?.backdropPath ?: initialItem.backdropPath ?: initialItem.posterPath
    val genres = seriesDetail?.genres ?: movieDetail?.genres ?: initialItem.genres
    val languages = seriesDetail?.languages ?: movieDetail?.languages ?: initialItem.languages
    val voteAverage = seriesDetail?.voteAverage ?: movieDetail?.voteAverage ?: initialItem.voteAverage
    val year = (seriesDetail?.firstAirDate ?: movieDetail?.releaseDate ?: initialItem.yearText).take(4)

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(CineColors.Background)
    ) {
        TvImage(
            url = api.resolveImageUrl(backdrop),
            contentDescription = title,
            widthPx = 960,
            heightPx = 540,
            modifier = Modifier
                .fillMaxWidth()
                .height(370.dp)
        )
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(370.dp)
                .background(Brush.horizontalGradient(0f to CineColors.Background, .44f to Color(0xC008090C), .85f to Color.Transparent))
                .background(
                    Brush.verticalGradient(
                        .35f to Color.Transparent, 1f to CineColors.Background
                    )
                )
        )

        if (loading) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = CineColors.NetflixRed)
            }
        } else if (detailError != null) {
            Column(
                modifier = Modifier.fillMaxSize().padding(40.dp),
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center
            ) {
                Text(detailError!!, color = Color(0xFFF87171), fontSize = 17.sp)
                Spacer(Modifier.height(16.dp))
                Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                    TvActionButton("Retry", primary = true, onClick = { retryCount++ })
                    TvActionButton("Back", onClick = onBack)
                }
            }
        } else {
            LazyColumn(
                modifier = Modifier.fillMaxSize(),
                contentPadding = PaddingValues(top = 20.dp, bottom = 40.dp),
                verticalArrangement = Arrangement.spacedBy(18.dp)
            ) {
                item {
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .padding(horizontal = 36.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        TvActionButton(
                            text = "Back",
                            onClick = onBack,
                            leadingIcon = { Icon(Icons.AutoMirrored.Rounded.ArrowBack, contentDescription = null) }
                        )

                        Spacer(Modifier.height(14.dp))

                        Text(
                            text = title,
                            color = Color.White,
                            fontSize = 37.sp, lineHeight = 40.sp,
                            fontWeight = FontWeight.Black,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )

                        Row(
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            verticalAlignment = Alignment.CenterVertically
                        ) {
                            if (year.isNotEmpty()) {
                                Text(year, color = Color.White, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                            }
                            voteAverage?.takeIf { it > 0 }?.let {
                                Text("★ ${"%.1f".format(it)}", color = Color(0xFFFACC15), fontWeight = FontWeight.Bold, fontSize = 13.sp)
                            }
                            movieDetail?.runtime?.takeIf { it > 0 }?.let { mins ->
                                Text("${mins / 60}h ${mins % 60}m", color = CineColors.TextSecondary, fontSize = 13.sp)
                            }
                            seriesDetail?.let {
                                Text("${it.numberOfSeasons} Season${if (it.numberOfSeasons == 1) "" else "s"}", color = CineColors.TextSecondary, fontSize = 13.sp)
                            }
                            if (genres.isNotEmpty()) {
                                Text(genres.take(3).joinToString(" • "), color = CineColors.TextSecondary, fontSize = 13.sp)
                            }
                            if (languages.isNotEmpty()) {
                                Box(
                                    modifier = Modifier
                                        .clip(RoundedCornerShape(4.dp))
                                        .background(Color(0xFF262626))
                                        .padding(horizontal = 8.dp, vertical = 2.dp)
                                ) {
                                    Text(languages.joinToString(", "), color = Color.White, fontSize = 11.sp)
                                }
                            }
                        }

                        if (!overview.isNullOrBlank()) {
                            Text(
                                text = overview,
                                color = Color(0xFFE0E0E0),
                                fontSize = 14.sp,
                                lineHeight = 20.sp,
                                maxLines = 3,
                                overflow = TextOverflow.Ellipsis,
                                modifier = Modifier.fillMaxWidth(0.61f)
                            )
                        }

                        Row(
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                            modifier = Modifier.padding(top = 4.dp)
                        ) {
                            val playFocus = remember { FocusRequester() }
                            LaunchedEffect(targetId) {
                                runCatching { playFocus.requestFocus() }
                            }
                            if (effectiveType == "movie") {
                                val m = movieDetail ?: initialItem
                                val hasResume = (m.progress?.position ?: 0.0) > 10.0 && m.progress?.completed != true
                                TvActionButton(
                                    text = if (hasResume) "Resume Movie" else "Play Movie",
                                    primary = true,
                                    onClick = { onPlayMedia(m) },
                                    leadingIcon = { Icon(Icons.Rounded.PlayArrow, contentDescription = null) },
                                    modifier = Modifier.focusRequester(playFocus)
                                )
                            } else {
                                val nextEp = episodes.firstOrNull { (it.progress?.position ?: 0.0) > 10.0 && it.progress?.completed != true }
                                    ?: episodes.firstOrNull { it.progress?.completed != true }
                                    ?: episodes.firstOrNull()
                                if (nextEp != null) {
                                    val label = if ((nextEp.progress?.position ?: 0.0) > 10.0) {
                                        "Resume S${nextEp.seasonNumber} E${nextEp.episodeNumber}"
                                    } else {
                                        "Play S${nextEp.seasonNumber} E${nextEp.episodeNumber}"
                                    }
                                    TvActionButton(
                                        text = label,
                                        primary = true,
                                        onClick = { onPlayMedia(nextEp.copy(seriesTitle = title)) },
                                        leadingIcon = { Icon(Icons.Rounded.PlayArrow, contentDescription = null) },
                                        modifier = Modifier.focusRequester(playFocus)
                                    )
                                }
                            }

                            TvActionButton(
                                text = if (inWatchlist) "In My List" else "Add to My List",
                                onClick = {
                                    scope.launch {
                                        if (!isSavingAction) {
                                            isSavingAction = true
                                            actionError = null
                                            val next = !inWatchlist
                                            runCatching {
                                                if (next) api.addToWatchlist(effectiveType, targetId)
                                                else api.removeFromWatchlist(effectiveType, targetId)
                                            }.onSuccess { inWatchlist = next }
                                                .onFailure { actionError = "Could not update My List. Try again." }
                                            isSavingAction = false
                                        }
                                    }
                                },
                                leadingIcon = {
                                    Icon(
                                        if (inWatchlist) Icons.Rounded.Check else Icons.Rounded.Add,
                                        contentDescription = null
                                    )
                                }
                            )
                            TvActionButton(
                                text = if (isWatched) "Mark Unwatched" else "Mark Watched",
                                onClick = {
                                    scope.launch {
                                        if (!isSavingAction) {
                                            isSavingAction = true
                                            actionError = null
                                            val next = !isWatched
                                            runCatching { api.setWatched(effectiveType, targetId, next) }
                                                .onSuccess { isWatched = next }
                                                .onFailure { actionError = "Could not update watch status. Try again." }
                                            isSavingAction = false
                                        }
                                    }
                                },
                                leadingIcon = { Icon(Icons.Rounded.DoneAll, contentDescription = null) }
                            )
                        }
                        actionError?.let { Text(it, color = Color(0xFFF87171), fontSize = 12.sp) }
                    }
                }

                if (effectiveType == "series" && seriesDetail != null) {
                    val seasons = seriesDetail!!.seasons
                    if (seasons.isNotEmpty()) {
                        item {
                            LazyRow(
                                contentPadding = PaddingValues(horizontal = 36.dp),
                                horizontalArrangement = Arrangement.spacedBy(10.dp)
                            ) {
                                items(seasons, key = { it.id }) { season ->
                                    TvPillChip(
                                        label = "Season ${season.seasonNumber}",
                                        selected = selectedSeason == season.seasonNumber,
                                        onClick = { selectedSeason = season.seasonNumber }
                                    )
                                }
                            }
                        }
                    }

                    items(episodes, key = { it.id }) { ep ->
                        EpisodeTvRow(
                            api = api,
                            episode = ep,
                            onPlay = { onPlayMedia(ep.copy(seriesTitle = title)) }
                        )
                    }
                }

                if (moreLikeThis.isNotEmpty()) {
                    item {
                        HorizontalRail(
                            api = api,
                            title = "More Like This",
                            items = moreLikeThis,
                            isWide = false,
                            onItemClick = onSelectOther
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun EpisodeTvRow(
    api: CineTrackApi,
    episode: MediaItem,
    onPlay: () -> Unit
) {
    var focused by remember { mutableStateOf(false) }
    val focusScale by animateFloatAsState(if (focused) 1.015f else 1f, label = "episodeFocusScale")
    Surface(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 36.dp)
            .graphicsLayer {
                scaleX = focusScale
                scaleY = focusScale
            }
            .zIndex(if (focused) 1f else 0f)
            .onFocusChanged { focused = it.isFocused }
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                onClick = onPlay
            ),
        shape = RoundedCornerShape(10.dp),
        color = if (focused) Color(0xFF242424) else CineColors.Surface,
        border = if (focused) BorderStroke(2.5.dp, Color.White) else BorderStroke(1.dp, CineColors.BorderMuted)
    ) {
        Row(
            modifier = Modifier.padding(12.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp),
            verticalAlignment = Alignment.CenterVertically
        ) {
            Box(
                modifier = Modifier
                    .width(176.dp)
                    .height(99.dp)
                    .clip(RoundedCornerShape(8.dp))
                    .background(Color(0xFF1F1F1F))
            ) {
                TvImage(
                    url = api.resolveImageUrl(episode.stillPath ?: episode.backdropPath),
                    contentDescription = episode.title,
                    widthPx = 340,
                    heightPx = 192,
                    modifier = Modifier.fillMaxSize()
                )
                Icon(
                    imageVector = Icons.Rounded.PlayArrow,
                    contentDescription = null,
                    tint = Color.White,
                    modifier = Modifier
                        .align(Alignment.Center)
                        .size(32.dp)
                )
                val pct = ((episode.progress?.percentage ?: 0.0) / 100.0).toFloat().coerceIn(0f, 1f)
                if (pct > 0.01f && episode.progress?.completed != true) {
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

            Column(
                modifier = Modifier.weight(1f),
                verticalArrangement = Arrangement.spacedBy(4.dp)
            ) {
                Text(
                    text = "${episode.episodeNumber ?: ""}. ${episode.title}",
                    color = Color.White,
                    fontWeight = FontWeight.Bold,
                    fontSize = 15.sp,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis
                )
                if ((episode.runtime ?: 0) > 0) {
                    Text(
                        text = "${episode.runtime} min",
                        color = CineColors.TextSecondary,
                        fontSize = 12.sp
                    )
                }
                if (!episode.overview.isNullOrBlank()) {
                    Text(
                        text = episode.overview,
                        color = Color(0xFFC4C4C4),
                        fontSize = 12.sp,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis,
                        lineHeight = 16.sp
                    )
                }
            }
        }
    }
}
