package com.cinetrack.tv.ui.theme

import androidx.compose.animation.animateColorAsState
import androidx.compose.animation.core.animateFloatAsState
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.focusable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.LocalContentColor
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.material3.darkColorScheme
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.zIndex
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.request.ImageRequest

object CineColors {
    val Background = Color(0xFF08090C)
    val Surface = Color(0xFF14161C)
    val SurfaceElevated = Color(0xFF242733)
    val NetflixRed = Color(0xFFEB102B)
    val TextPrimary = Color(0xFFF5F5F5)
    val TextSecondary = Color(0xFFB6B9C4)
    val BorderMuted = Color(0xFF2D2D2D)
    val FocusWhite = Color(0xFFFFFFFF)
}

private val CineColorScheme = darkColorScheme(
    primary = CineColors.NetflixRed,
    onPrimary = Color.White,
    background = CineColors.Background,
    onBackground = CineColors.TextPrimary,
    surface = CineColors.Surface,
    onSurface = CineColors.TextPrimary,
    surfaceVariant = CineColors.SurfaceElevated,
    onSurfaceVariant = CineColors.TextSecondary,
)

@Composable
fun CineTrackTvTheme(content: @Composable () -> Unit) {
    MaterialTheme(
        colorScheme = CineColorScheme,
        content = content
    )
}

/**
 * Bounded bitmap AsyncImage optimized for low-RAM 43" Android TVs.
 * Prevents full-res 1280x720 / 500x750 texture bloat inside rails/grids.
 */
@Composable
fun TvImage(
    url: String?,
    contentDescription: String?,
    modifier: Modifier = Modifier,
    widthPx: Int = 360,
    heightPx: Int = 540,
    contentScale: ContentScale = ContentScale.Crop
) {
    val context = LocalContext.current
    val req = remember(url, widthPx, heightPx) {
        ImageRequest.Builder(context)
            .data(url)
            .size(widthPx, heightPx)
            .crossfade(false)
            .allowRgb565(true)
            .build()
    }
    AsyncImage(
        model = req,
        contentDescription = contentDescription,
        contentScale = contentScale,
        modifier = modifier
    )
}

@Composable
fun TvActionButton(
    text: String,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    primary: Boolean = false,
    leadingIcon: (@Composable () -> Unit)? = null
) {
    var focused by remember { mutableStateOf(false) }
    val focusScale by animateFloatAsState(if (focused) 1.035f else 1f, label = "tvButtonFocusScale")
    val targetBgColor = when {
        focused -> Color.White
        primary -> CineColors.NetflixRed
        else -> Color(0xCF353741)
    }
    val bgColor by animateColorAsState(targetBgColor, label = "tvButtonFocusColor")
    val fgColor = if (focused) Color.Black else Color.White

    Surface(
        modifier = modifier
            .graphicsLayer {
                scaleX = focusScale
                scaleY = focusScale
            }
            .zIndex(if (focused) 1f else 0f)
            .onFocusChanged { focused = it.isFocused }
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                role = Role.Button,
                onClick = onClick
            ),
        shape = RoundedCornerShape(8.dp),
        color = bgColor,
        shadowElevation = if (focused) 8.dp else 0.dp,
        border = if (focused) BorderStroke(2.5.dp, CineColors.FocusWhite) else BorderStroke(1.dp, CineColors.BorderMuted)
    ) {
        Row(
            modifier = Modifier.heightIn(min = 48.dp).padding(horizontal = 18.dp, vertical = 10.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.Center
        ) {
            if (leadingIcon != null) {
                CompositionLocalProvider(LocalContentColor provides fgColor) {
                    leadingIcon()
                }
                Spacer(Modifier.width(7.dp))
            }
            Text(
                text = text,
                color = fgColor,
                fontWeight = FontWeight.Bold,
                fontSize = 15.sp,
                maxLines = 1
            )
        }
    }
}

@Composable
fun TvPillChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
    modifier: Modifier = Modifier
) {
    var focused by remember { mutableStateOf(false) }
    val focusScale by animateFloatAsState(if (focused) 1.035f else 1f, label = "tvChipFocusScale")
    val targetBgColor = when {
        focused -> Color.White
        selected -> CineColors.NetflixRed
        else -> Color(0xFF1D1D1D)
    }
    val bgColor by animateColorAsState(targetBgColor, label = "tvChipFocusColor")

    Surface(
        modifier = modifier
            .graphicsLayer {
                scaleX = focusScale
                scaleY = focusScale
            }
            .zIndex(if (focused) 1f else 0f)
            .onFocusChanged { focused = it.isFocused }
            .clickable(
                interactionSource = remember { MutableInteractionSource() },
                indication = null,
                role = Role.Button,
                onClick = onClick
            ),
        shape = RoundedCornerShape(50),
        color = bgColor,
        border = if (focused) BorderStroke(2.dp, Color.White) else BorderStroke(1.dp, CineColors.BorderMuted)
    ) {
        Text(
            text = label,
            color = if (focused) Color.Black else Color.White,
            fontWeight = if (selected || focused) FontWeight.Bold else FontWeight.Medium,
            fontSize = 13.sp,
            maxLines = 1,
            modifier = Modifier.heightIn(min = 44.dp).wrapContentHeight().padding(horizontal = 16.dp, vertical = 7.dp)
        )
    }
}

fun avatarStyle(avatarId: String): Pair<Color, String> = when (avatarId) {
    "netflix-blue" -> Color(0xFF2563EB) to "🎬"
    "netflix-green" -> Color(0xFF059669) to "🎮"
    "netflix-yellow" -> Color(0xFFF59E0B) to "⭐"
    "netflix-purple" -> Color(0xFF9333EA) to "🎭"
    "netflix-cyan" -> Color(0xFF0891B2) to "🚀"
    else -> Color(0xFFDC2626) to "🍿"
}

@Composable
fun AvatarBadge(avatarId: String, size: Dp = 76.dp) {
    val (bg, icon) = avatarStyle(avatarId)
    Box(
        modifier = Modifier
            .size(size)
            .clip(RoundedCornerShape(12.dp))
            .background(bg),
        contentAlignment = Alignment.Center
    ) {
        Text(text = icon, fontSize = (size.value * 0.44f).sp)
    }
}

fun formatTimeSeconds(totalSeconds: Long): String {
    val clamped = totalSeconds.coerceAtLeast(0L)
    val h = clamped / 3600
    val m = (clamped % 3600) / 60
    val s = clamped % 60
    return if (h > 0) "%d:%02d:%02d".format(h, m, s) else "%02d:%02d".format(m, s)
}
