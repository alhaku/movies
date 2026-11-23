package com.moviestream.app

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.lifecycle.viewmodel.compose.viewModel
import com.moviestream.app.ui.navigation.MovieStreamNavHost
import com.moviestream.app.ui.theme.MovieStreamTheme
import com.moviestream.app.ui.viewmodel.AppViewModel

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()
        val app = application as MovieStreamApplication
        setContent {
            MovieStreamTheme {
                val appViewModel: AppViewModel = viewModel(factory = app.container.appViewModelFactory)
                MovieStreamNavHost(viewModel = appViewModel)
            }
        }
    }
}
