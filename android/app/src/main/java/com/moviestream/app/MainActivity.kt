package com.moviestream.app

import android.animation.ObjectAnimator
import android.content.pm.ActivityInfo
import android.os.Bundle
import android.view.View
import android.view.animation.AccelerateInterpolator
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.runtime.CompositionLocalProvider
import androidx.core.animation.doOnEnd
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.viewmodel.compose.viewModel
import com.moviestream.app.ui.navigation.MovieStreamNavHost
import com.moviestream.app.ui.theme.MovieStreamTheme
import com.moviestream.app.ui.tv.LocalIsTvMode
import com.moviestream.app.ui.tv.isAndroidTvDevice
import com.moviestream.app.ui.viewmodel.AppViewModel

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        val isTv = isAndroidTvDevice(this)
        val splashScreen = installSplashScreen()
        splashScreen.setOnExitAnimationListener { splashScreenViewProvider ->
            val splashView = splashScreenViewProvider.view
            ObjectAnimator.ofFloat(splashView, View.ALPHA, 1f, 0f).apply {
                duration = if (isTv) 100L else 150L
                interpolator = AccelerateInterpolator()
                doOnEnd { splashScreenViewProvider.remove() }
                start()
            }
        }
        super.onCreate(savedInstanceState)

        if (isTv) {
            requestedOrientation = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
        }

        enableEdgeToEdge()
        val app = application as MovieStreamApplication
        setContent {
            CompositionLocalProvider(LocalIsTvMode provides isTv) {
                MovieStreamTheme {
                    val appViewModel: AppViewModel = viewModel(factory = app.container.appViewModelFactory)
                    MovieStreamNavHost(viewModel = appViewModel)
                }
            }
        }
    }
}
