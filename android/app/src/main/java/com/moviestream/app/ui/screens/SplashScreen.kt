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
import androidx.compose.ui.draw.alpha
import androidx.compose.ui.draw.scale
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.moviestream.app.ui.components.MovieStreamPlayIcon
import com.moviestream.app.ui.components.MovieStreamWordmark
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsTextSecondary

/**
 * Stage 1: MovieStream Splash Screen.
 * Displays the red play emblem, white/red MovieStream wordmark, tagline,
 * subtle scale/fade cinematic entrance, and red loading indicator while checking auth.
 */
@Composable
fun SplashScreen(
    onBootstrap: () -> Unit
) {
    val scale = remember { Animatable(0.84f) }
    val alpha = remember { Animatable(0f) }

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
            MovieStreamPlayIcon(size = 86.dp)
            Spacer(Modifier.height(18.dp))
            MovieStreamWordmark(fontSize = 40.sp)
            Spacer(Modifier.height(10.dp))
            Text(
                text = "Watch More. Feel More.",
                style = MaterialTheme.typography.titleMedium,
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
                text = "Loading...",
                style = MaterialTheme.typography.bodyMedium,
                color = MsTextSecondary
            )
        }
    }
}
