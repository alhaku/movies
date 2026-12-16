package com.moviestream.app.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.tween
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.graphicsLayer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.moviestream.app.ui.components.MovieStreamPlayIcon
import com.moviestream.app.ui.components.MovieStreamWordmark
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsTextSecondary
import com.moviestream.app.ui.tv.LocalIsTvMode

private val SplashStageBrush = Brush.radialGradient(
    colors = listOf(MsRed.copy(alpha = 0.22f), Color.Transparent),
    radius = 700f
)

/**
 * Screen A: Movie Stream Cinematic Splash Screen.
 * Preserves the original Movie Stream emblem and dark radial crimson stage while invoking
 * session/cache bootstrap immediately on frame 1 so Android TV reaches Home without delay.
 */
@Composable
fun SplashScreen(
    onBootstrap: () -> Unit
) {
    val isTvMode = LocalIsTvMode.current
    val scale = remember { Animatable(if (isTvMode) 0.94f else 0.88f) }
    val alpha = remember { Animatable(if (isTvMode) 0.6f else 0f) }

    // Start local cache hydration & navigation decision immediately — zero artificial delay.
    LaunchedEffect(Unit) {
        onBootstrap()
    }
    LaunchedEffect(Unit) {
        alpha.animateTo(1f, animationSpec = tween(if (isTvMode) 180 else 280, easing = FastOutSlowInEasing))
    }
    LaunchedEffect(Unit) {
        scale.animateTo(1f, animationSpec = tween(if (isTvMode) 200 else 320, easing = FastOutSlowInEasing))
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
            .background(SplashStageBrush)
            .padding(32.dp)
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
            modifier = Modifier
                .align(Alignment.Center)
                .graphicsLayer {
                    scaleX = scale.value
                    scaleY = scale.value
                    this.alpha = alpha.value
                }
        ) {
            MovieStreamPlayIcon(size = 94.dp)
            Spacer(Modifier.height(18.dp))
            MovieStreamWordmark(fontSize = 40.sp)
            Spacer(Modifier.height(10.dp))
            Text(
                text = "Cinema in Your Pocket.",
                style = MaterialTheme.typography.titleMedium,
                fontWeight = FontWeight.Medium,
                color = MsTextSecondary
            )
        }

        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            modifier = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 44.dp)
        ) {
            CircularProgressIndicator(
                color = MsRed,
                strokeWidth = 3.dp,
                modifier = Modifier.size(34.dp)
            )
            Spacer(Modifier.height(12.dp))
            Text(
                text = "Preparing Movie Stream…",
                style = MaterialTheme.typography.bodyMedium,
                color = MsTextSecondary
            )
        }
    }
}
