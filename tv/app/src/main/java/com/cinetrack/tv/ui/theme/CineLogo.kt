package com.cinetrack.tv.ui.theme

import android.media.MediaPlayer
import androidx.compose.ui.platform.LocalContext
import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.*
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.drawWithContent
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.drawscope.clipRect
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.cinetrack.tv.R
import kotlinx.coroutines.flow.first

@Composable
fun CineLogo(modifier: Modifier = Modifier, expanded: Boolean = true) {
    Row(modifier, verticalAlignment = Alignment.CenterVertically) {
        Image(painterResource(R.drawable.cine_mark), "CineTrack", Modifier.fillMaxHeight().aspectRatio(1f))
        if (expanded) {
            Spacer(Modifier.width(5.dp))
            Image(painterResource(R.drawable.cine_wordmark), null, Modifier.fillMaxHeight(.42f).aspectRatio(8f))
        }
    }
}

@Composable
fun StartupLogo(ready: Boolean, sound: Boolean, onFinished: () -> Unit) {
    val clock = remember { Animatable(0f) }
    val opacity = remember { Animatable(1f) }
    val connected by rememberUpdatedState(ready)
    var waiting by remember { mutableStateOf(false) }
    val context = LocalContext.current
    DisposableEffect(sound) {
        val player = if (sound) runCatching {
            MediaPlayer.create(context, R.raw.cinetrack_open)
        }.getOrNull() else null
        runCatching {
            player?.setOnErrorListener { _, _, _ -> true }
            player?.start()
        }
        onDispose { player?.release() }
    }
    LaunchedEffect(Unit) {
        clock.animateTo(1f, tween(1250, easing = LinearEasing))
        if (!connected) {
            waiting = true
            snapshotFlow { connected }.first { it }
        }
        opacity.animateTo(0f, tween(220))
        onFinished()
    }

    fun phase(start: Float, length: Float) =
        FastOutSlowInEasing.transform(((clock.value - start) / length).coerceIn(0f, 1f))

    Box(Modifier.fillMaxSize().graphicsLayer { alpha = opacity.value }
        .background(CineColors.Background), contentAlignment = Alignment.Center) {
        Box(Modifier.size(440.dp).graphicsLayer {
            alpha = phase(0f, .32f) * (1f - .82f * phase(.44f, .52f))
        }.background(Brush.radialGradient(listOf(Color(0x52E01032), Color.Transparent))))
        Column(horizontalAlignment = Alignment.CenterHorizontally) {
            Image(painterResource(R.drawable.cine_mark), "CineTrack",
                Modifier.size(112.dp).graphicsLayer {
                    val arrival = phase(0f, .36f)
                    alpha = .35f + .65f * arrival
                    scaleX = .74f + .26f * arrival
                    scaleY = scaleX
                    translationY = 33.dp.toPx() * (1f - phase(.23f, .43f))
                })
            Spacer(Modifier.height(20.dp))
            Image(painterResource(R.drawable.cine_wordmark), null,
                Modifier.size(352.dp, 44.dp).drawWithContent {
                    val reveal = phase(.34f, .48f) * size.width / 2f
                    clipRect(left = center.x - reveal, right = center.x + reveal) {
                        this@drawWithContent.drawContent()
                    }
                })
        }
        if (waiting && !ready) {
            Text("Connecting to your library…", fontSize = 14.sp, color = CineColors.TextSecondary,
                modifier = Modifier.align(Alignment.BottomCenter).padding(bottom = 38.dp))
        }
    }
}
