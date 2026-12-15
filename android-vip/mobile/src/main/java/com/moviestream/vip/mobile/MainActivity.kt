package com.moviestream.vip.mobile

import android.os.Bundle
import androidx.activity.ComponentActivity
import androidx.activity.compose.setContent
import androidx.activity.enableEdgeToEdge
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material3.Icon
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.Scaffold
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.core.splashscreen.SplashScreen.Companion.installSplashScreen
import androidx.lifecycle.compose.collectAsStateWithLifecycle
import androidx.lifecycle.viewmodel.compose.viewModel
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.currentBackStackEntryAsState
import androidx.navigation.compose.rememberNavController
import com.moviestream.vip.core.ui.theme.MovieStreamVipTheme
import com.moviestream.vip.core.ui.theme.VipBgPrimary
import com.moviestream.vip.core.ui.theme.VipBgSecondary
import com.moviestream.vip.core.ui.theme.VipGold
import com.moviestream.vip.core.ui.theme.VipTextSecondary
import com.moviestream.vip.mobile.ui.screens.AuthScreen
import com.moviestream.vip.mobile.ui.screens.VipHomeScreen
import com.moviestream.vip.mobile.ui.screens.VipMovieDetailScreen
import com.moviestream.vip.mobile.ui.screens.VipPlayerScreen
import com.moviestream.vip.mobile.ui.screens.VipProfileScreen
import com.moviestream.vip.mobile.ui.screens.VipSearchScreen
import com.moviestream.vip.mobile.ui.screens.VipSettingsScreen
import com.moviestream.vip.mobile.ui.screens.VipSubscriptionScreen
import com.moviestream.vip.mobile.viewmodel.VipMobileViewModel

class MainActivity : ComponentActivity() {
    override fun onCreate(savedInstanceState: Bundle?) {
        installSplashScreen()
        super.onCreate(savedInstanceState)
        enableEdgeToEdge()

        val app = application as MovieStreamVipApp

        setContent {
            MovieStreamVipTheme {
                val vm: VipMobileViewModel = viewModel(
                    factory = VipMobileViewModel.Factory(app.repository, app.preferences)
                )
                VipMobileRoot(vm)
            }
        }
    }
}

private enum class VipMobileTab(
    val route: String,
    val label: String,
    val icon: ImageVector,
) {
    MOVIES("movies", "Movies", Icons.Filled.Movie),
    SEARCH("search", "Search", Icons.Filled.Search),
    VIP("subscription", "VIP", Icons.Filled.WorkspacePremium),
    PROFILE("profile", "Profile", Icons.Filled.Person),
}

@Composable
private fun VipMobileRoot(vm: VipMobileViewModel) {
    val state by vm.uiState.collectAsStateWithLifecycle()
    val settings by vm.settings.collectAsStateWithLifecycle()

    if (!state.isSignedIn) {
        AuthScreen(
            isBusy = state.isAuthBusy,
            error = state.authError,
            notice = state.authNotice,
            onSignIn = vm::signIn,
            onSignUp = vm::signUp,
            onForgotPassword = vm::requestPasswordReset,
        )
        return
    }

    val navController = rememberNavController()
    val navBackStack by navController.currentBackStackEntryAsState()
    val currentRoute = navBackStack?.destination?.route
    val showBottomBar = VipMobileTab.entries.any { it.route == currentRoute }

    Scaffold(
        containerColor = VipBgPrimary,
        bottomBar = {
            if (showBottomBar) {
                NavigationBar(containerColor = VipBgSecondary) {
                    VipMobileTab.entries.forEach { tab ->
                        val selected = currentRoute == tab.route
                        NavigationBarItem(
                            selected = selected,
                            onClick = {
                                if (!selected) {
                                    navController.navigate(tab.route) {
                                        popUpTo(VipMobileTab.MOVIES.route) { saveState = true }
                                        launchSingleTop = true
                                        restoreState = true
                                    }
                                }
                            },
                            icon = { Icon(tab.icon, contentDescription = tab.label) },
                            label = { Text(tab.label) },
                            colors = NavigationBarItemDefaults.colors(
                                selectedIconColor = VipGold,
                                selectedTextColor = VipGold,
                                unselectedIconColor = VipTextSecondary,
                                unselectedTextColor = VipTextSecondary,
                                indicatorColor = Color(0xFF221E10),
                            ),
                        )
                    }
                }
            }
        },
    ) { innerPadding ->
        Box(
            modifier = Modifier
                .fillMaxSize()
                .padding(innerPadding),
        ) {
            NavHost(
                navController = navController,
                startDestination = VipMobileTab.MOVIES.route,
            ) {
                composable(VipMobileTab.MOVIES.route) {
                    VipHomeScreen(
                        state = state,
                        onSelectCategory = vm::selectCategory,
                        onSelectGenre = vm::selectGenre,
                        onMovieClick = { movie ->
                            vm.openMovieDetail(movie)
                            navController.navigate("detail")
                        },
                        onQuickPlay = { movie ->
                            vm.requestVipMoviePlayback(movie) {
                                navController.navigate("player")
                            }
                        },
                        onLoadMore = vm::loadNextPage,
                        onOpenSubscription = { navController.navigate(VipMobileTab.VIP.route) },
                        onOpenSettings = { navController.navigate("settings") },
                        onRetry = vm::refreshDashboard,
                    )
                }

                composable(VipMobileTab.SEARCH.route) {
                    VipSearchScreen(
                        query = state.searchQuery,
                        results = state.searchResults,
                        isSearching = state.isSearching,
                        onQueryChange = vm::updateSearchQuery,
                        onSearch = vm::executeSearch,
                        onMovieClick = { movie ->
                            vm.openMovieDetail(movie)
                            navController.navigate("detail")
                        },
                    )
                }

                composable(VipMobileTab.VIP.route) {
                    VipSubscriptionScreen(
                        state = state,
                        onPayWithMobileMoney = vm::initiatePlanPayment,
                        onRedeemPromo = vm::redeemPromo,
                        onCancelSubscription = vm::cancelSubscription,
                    )
                }

                composable(VipMobileTab.PROFILE.route) {
                    VipProfileScreen(
                        state = state,
                        onUpdateProfile = vm::updateProfile,
                        onRemoveDevice = vm::removeDevice,
                        onOpenSettings = { navController.navigate("settings") },
                        onOpenSubscription = { navController.navigate(VipMobileTab.VIP.route) },
                        onSignOut = vm::signOut,
                    )
                }

                composable("detail") {
                    val movie = state.selectedMovie
                    if (movie != null) {
                        VipMovieDetailScreen(
                            movie = movie,
                            isVipSubscriber = state.isVipSubscriber,
                            isAuthorizing = state.isAuthorizingPlayback,
                            paywallMessage = state.paywallMessage,
                            playbackError = state.playbackError,
                            onBack = { navController.popBackStack() },
                            onPlayMovie = {
                                vm.requestVipMoviePlayback(movie) {
                                    navController.navigate("player")
                                }
                            },
                            onUpgradeToVip = {
                                navController.navigate(VipMobileTab.VIP.route) {
                                    launchSingleTop = true
                                }
                            },
                        )
                    }
                }

                composable("player") {
                    VipPlayerScreen(
                        embedUrl = state.activeEmbedUrl,
                        movieTitle = state.selectedMovie?.title ?: "MovieStream VIP",
                        isVipSubscriber = state.isVipSubscriber,
                        onBack = {
                            vm.clearActivePlayback()
                            navController.popBackStack()
                        },
                        onGoToSubscription = {
                            vm.clearActivePlayback()
                            navController.navigate(VipMobileTab.VIP.route) {
                                popUpTo(VipMobileTab.MOVIES.route)
                                launchSingleTop = true
                            }
                        },
                    )
                }

                composable("settings") {
                    VipSettingsScreen(
                        settings = settings,
                        onAutoplayChange = vm::setAutoplay,
                        onSubtitleLangChange = vm::setSubtitleLanguage,
                        onDataSaverChange = vm::setDataSaver,
                        onBack = { navController.popBackStack() },
                    )
                }
            }
        }
    }
}
