package com.moviestream.vip.tv

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.BackHandler
import androidx.activity.compose.setContent
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import com.moviestream.vip.core.ui.theme.MovieStreamVipTheme
import com.moviestream.vip.core.ui.theme.VipBgPrimary
import com.moviestream.vip.tv.ui.components.TvDestination
import com.moviestream.vip.tv.ui.components.TvNavigationRail
import com.moviestream.vip.tv.ui.screens.TvAuthScreen
import com.moviestream.vip.tv.ui.screens.TvHomeScreen
import com.moviestream.vip.tv.ui.screens.TvMovieDetailScreen
import com.moviestream.vip.tv.ui.screens.TvPlayerScreen
import com.moviestream.vip.tv.ui.screens.TvProfileScreen
import com.moviestream.vip.tv.ui.screens.TvSearchScreen
import com.moviestream.vip.tv.ui.screens.TvSettingsScreen
import com.moviestream.vip.tv.ui.screens.TvSubscriptionScreen
import com.moviestream.vip.tv.viewmodel.VipTvViewModel

class TvMainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        val app = application as MovieStreamVipTvApp

        setContent {
            MovieStreamVipTheme {
                val vm: VipTvViewModel = viewModel(
                    factory = VipTvViewModel.Factory(app.repository, app.preferences)
                )
                VipTvRoot(vm)
            }
        }
    }
}

@Composable
private fun VipTvRoot(vm: VipTvViewModel) {
    val state by vm.uiState.collectAsStateWithLifecycle()
    val settings by vm.settings.collectAsStateWithLifecycle()
    var currentTab by rememberSaveable { mutableStateOf(TvDestination.MOVIES) }

    if (!state.isSignedIn) {
        TvAuthScreen(
            isBusy = state.isAuthBusy,
            error = state.authError,
            onSignIn = vm::signIn,
            onSignUp = vm::signUp,
        )
        return
    }

    // Fullscreen distraction-free TV Player takes over completely when playing
    if (!state.activeEmbedUrl.isNullOrBlank()) {
        BackHandler { vm.exitPlayer() }
        TvPlayerScreen(
            embedUrl = state.activeEmbedUrl,
            movieTitle = state.selectedMovie?.title ?: "MovieStream VIP TV",
            isVipSubscriber = state.isVipSubscriber,
            onBack = vm::exitPlayer,
            onUpgradeToVip = {
                vm.exitPlayer()
                vm.closeMovieDetail()
                currentTab = TvDestination.SUBSCRIPTION
            },
        )
        return
    }

    // Fullscreen cinematic TV Movie Detail
    val detailMovie = state.selectedMovie
    if (detailMovie != null) {
        BackHandler { vm.closeMovieDetail() }
        TvMovieDetailScreen(
            movie = detailMovie,
            isVipSubscriber = state.isVipSubscriber,
            isAuthorizing = state.isAuthorizingPlayback,
            paywallMessage = state.paywallMessage,
            playbackError = state.playbackError,
            onBack = vm::closeMovieDetail,
            onPlayMovie = { vm.requestVipPlayback(detailMovie) },
            onUpgradeToVip = {
                vm.closeMovieDetail()
                currentTab = TvDestination.SUBSCRIPTION
            },
        )
        return
    }

    // Main 10-foot TV Layout with persistent Left Navigation Rail
    Row(
        modifier = Modifier
            .fillMaxSize()
            .background(VipBgPrimary),
    ) {
        TvNavigationRail(
            selected = currentTab,
            isVipSubscriber = state.isVipSubscriber,
            onSelect = { currentTab = it },
        )

        Box(modifier = Modifier.weight(1f).fillMaxSize()) {
            when (currentTab) {
                TvDestination.MOVIES -> TvHomeScreen(
                    state = state,
                    onMovieFocused = vm::onMovieFocused,
                    onMovieSelected = vm::openMovieDetail,
                    onPlayMovie = vm::requestVipPlayback,
                    onOpenSubscription = { currentTab = TvDestination.SUBSCRIPTION },
                    onRetry = vm::loadTvMovieRails,
                )
                TvDestination.SEARCH -> TvSearchScreen(
                    state = state,
                    onQueryChange = vm::updateSearchQuery,
                    onSearch = vm::executeSearch,
                    onMovieSelected = vm::openMovieDetail,
                )
                TvDestination.SUBSCRIPTION -> TvSubscriptionScreen(
                    state = state,
                    onPayWithMobileMoney = vm::initiatePlanPayment,
                    onRedeemPromo = vm::redeemPromo,
                )
                TvDestination.PROFILE -> TvProfileScreen(
                    state = state,
                    onRemoveDevice = vm::removeDevice,
                    onSignOut = vm::signOut,
                )
                TvDestination.SETTINGS -> TvSettingsScreen(
                    settings = settings,
                    onAutoplayChange = vm::setAutoplay,
                    onSubtitleLangChange = vm::setSubtitleLanguage,
                )
            }
        }
    }
}
