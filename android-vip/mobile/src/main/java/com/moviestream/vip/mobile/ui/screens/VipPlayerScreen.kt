package com.moviestream.vip.mobile.ui.screens

import android.app.Activity
import android.content.pm.ActivityInfo
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.core.view.WindowCompat
import androidx.core.view.WindowInsetsCompat
import androidx.core.view.WindowInsetsControllerCompat
import com.moviestream.vip.core.ui.player.VipWebViewPlayer
import com.moviestream.vip.core.ui.theme.VipBgPrimary
import com.moviestream.vip.core.ui.theme.VipGold
import com.moviestream.vip.core.ui.theme.VipTextPrimary
import com.moviestream.vip.core.ui.theme.VipTextSecondary

@Composable
fun VipPlayerScreen(
    embedUrl: String?,
    movieTitle: String,
    isVipSubscriber: Boolean,
    onBack: () -> Unit,
    onGoToSubscription: () -> Unit,
) {
    val context = LocalContext.current

    // Lock immersive landscape mode during video playback and restore cleanly on exit
    DisposableEffect(Unit) {
        val activity = context as? Activity
        val previousOrientation = activity?.requestedOrientation ?: ActivityInfo.SCREEN_ORIENTATION_UNSPECIFIED
        activity?.let { act ->
            act.requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
            val controller = WindowCompat.getInsetsController(act.window, act.window.decorView)
            controller.systemBarsBehavior = WindowInsetsControllerCompat.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE
            controller.hide(WindowInsetsCompat.Type.systemBars())
        }
        onDispose {
            activity?.let { act ->
                act.requestedOrientation = previousOrientation
                val controller = WindowCompat.getInsetsController(act.window, act.window.decorView)
                controller.show(WindowInsetsCompat.Type.systemBars())
            }
        }
    }

    if (!isVipSubscriber || embedUrl.isNullOrBlank()) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(VipBgPrimary)
                .padding(24.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(
                text = "VIP Subscription Required",
                color = VipTextPrimary,
                fontWeight = FontWeight.Bold,
            )
            Spacer(modifier = Modifier.height(8.dp))
            Text(
                text = "Only active MovieStream VIP subscribers can stream movies.",
                color = VipTextSecondary,
            )
            Spacer(modifier = Modifier.height(16.dp))
            Button(
                onClick = onGoToSubscription,
                colors = ButtonDefaults.buttonColors(
                    containerColor = VipGold,
                    contentColor = Color(0xFF09090B),
                ),
            ) {
                Text("Subscribe to VIP", fontWeight = FontWeight.Bold)
            }
        }
        return
    }

    VipWebViewPlayer(
        embedUrl = embedUrl,
        movieTitle = movieTitle,
        onBack = onBack,
        isTvMode = false,
    )
}
