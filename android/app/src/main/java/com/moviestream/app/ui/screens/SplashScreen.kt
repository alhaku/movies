package com.moviestream.app.ui.screens

import androidx.compose.animation.core.Animatable
import androidx.compose.animation.core.FastOutSlowInEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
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
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.scale
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.moviestream.app.ui.components.MovieStreamPlayIcon
import com.moviestream.app.ui.components.MovieStreamWordmark
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsTextSecondary

/**
 * Screen A: Movie Stream Cinematic Splash Screen.
 * Animated Movie Stream emblem and wordmark over a dark radial crimson stage,
 * verifying stored authentication session and pre-hydrating the catalogue.
 */
@Composable
fun SplashScreen(
    onBootstrap: () -> Unit
) {
    val scale = remember { Animatable(0.80f) }
    val alpha = remember { Animatable(0f) }

    val pulseTransition = rememberInfiniteTransition(label = "splashPulse")
    val glowAlpha by pulseTransition.animateFloat(
        initialValue = 0.14f,
        targetValue = 0.28f,
        animationSpec = infiniteRepeatable(
            animation = tween(1400, easing = FastOutSlowInEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "glowAlpha"
    )

    LaunchedEffect(Unit) {
        alpha.animateTo(1f, animationSpec = tween(550, easing = FastOutSlowInEasing))
    }
    LaunchedEffect(Unit) {
        scale.animateTo(1f, animationSpec = tween(650, easing = FastOutSlowInEasing))
        onBootstrap()
    }

    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
            .background(
                Brush.radialGradient(
                    colors = listOf(MsRed.copy(alpha = glowAlpha), Color.Transparent),
                    radius = 700f
                )
            )
            .padding(32.dp)
    ) {
        Column(
            horizontalAlignment = Alignment.CenterHorizontally,
            verticalArrangement = Arrangement.Center,
            modifier = Modifier
                .align(Alignment.Center)
                .scale(scale.value)
                .alpha(alpha.value)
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
