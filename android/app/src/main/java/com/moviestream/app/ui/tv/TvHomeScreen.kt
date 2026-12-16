package com.moviestream.app.ui.tv

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.ChevronLeft
import androidx.compose.material.icons.filled.ChevronRight
import androidx.compose.material.icons.filled.Info
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import coil.request.CachePolicy
import coil.request.ImageRequest
import com.moviestream.app.data.model.MovieDto
import com.moviestream.app.data.model.SeriesDto
import com.moviestream.app.data.model.WatchHistoryEntryDto
import com.moviestream.app.ui.components.MoviePosterCard
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsBgSecondary
import com.moviestream.app.ui.theme.MsBorder
import com.moviestream.app.ui.theme.MsCardBg
import com.moviestream.app.ui.theme.MsGold
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsTextPrimary
import com.moviestream.app.ui.theme.MsTextSecondary
import com.moviestream.app.ui.viewmodel.AppViewModel
import java.util.Locale

@Composable
fun TvHomeScreen(
    viewModel: AppViewModel,
    onMovieClick: (MovieDto) -> Unit,
    onSeriesClick: (SeriesDto) -> Unit,
    onWatchMovie: (MovieDto) -> Unit,
    onResumeHistory: (WatchHistoryEntryDto) -> Unit,
    onSeeGenre: (String) -> Unit,
    onSeeAllMovies: () -> Unit,
    onSeeAllSeries: () -> Unit,
    onOpenMyList: (() -> Unit)? = null
) {
    val state by viewModel.uiState.collectAsState()
    val heroFocusRequester = remember { FocusRequester() }

    val featuredPool = remember(state.catalog.movies) {
        val explicit = state.catalog.movies.filter { it.isFeatured }
        (if (explicit.isNotEmpty()) explicit else state.catalog.movies).take(8)
    }
    var heroIndex by remember(featuredPool.size) { mutableIntStateOf(0) }
    val heroMovie = featuredPool.getOrNull(heroIndex.coerceIn(0, (featuredPool.size - 1).coerceAtLeast(0)))

    val trendingMovies = remember(state.catalog.movies) {
        state.catalog.movies.sortedByDescending { it.viewCount }.take(18)
    }
    val popularMovies = remember(state.catalog.movies) {
        state.catalog.movies.sortedByDescending { it.rating }.take(18)
    }
    val latestMovies = remember(state.catalog.movies) {
        state.catalog.movies.take(18)
    }
    val recommendedMovies = remember(state.catalog.movies, state.watchlistIds) {
        state.catalog.movies.sortedByDescending { m ->
            (if (m.isFeatured) 2.0 else 0.0) + m.rating
        }.take(18)
    }
    val myListMovies = remember(state.account.watchlist, state.catalog.movies, state.watchlistIds) {
        val fromAccount = state.account.watchlist.mapNotNull { it.movie }
        if (fromAccount.isNotEmpty()) fromAccount
        else state.catalog.movies.filter { it.id in state.watchlistIds }
    }

    LaunchedEffect(heroMovie?.id) {
        if (heroMovie != null) {
            runCatching { heroFocusRequester.requestFocus() }
        }
    }

    if (state.isLoadingCatalog && state.catalog.movies.isEmpty()) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .fillMaxSize()
                .background(MsBgPrimary)
        ) {
            Column(horizontalAlignment = Alignment.CenterHorizontally) {
                CircularProgressIndicator(color = MsRed)
                Spacer(Modifier.height(14.dp))
                Text("Loading MovieStream catalog…", color = MsTextSecondary)
            }
        }
        return
    }

    LazyColumn(
        contentPadding = PaddingValues(bottom = 48.dp),
        verticalArrangement = Arrangement.spacedBy(26.dp),
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        // 1. Cinematic Featured Hero
        if (heroMovie != null) {
            item(key = "tv_hero") {
                TvHeroBanner(
                    movie = heroMovie,
                    inList = heroMovie.id in state.watchlistIds,
                    heroIndex = heroIndex,
                    heroTotal = featuredPool.size,
                    playFocusRequester = heroFocusRequester,
                    onPlay = { onWatchMovie(heroMovie) },
                    onDetails = { onMovieClick(heroMovie) },
                    onToggleList = { viewModel.toggleWatchlist(heroMovie.id) },
                    onPrev = {
                        if (featuredPool.isNotEmpty()) {
                            heroIndex = if (heroIndex <= 0) featuredPool.lastIndex else heroIndex - 1
                        }
                    },
                    onNext = {
                        if (featuredPool.isNotEmpty()) {
                            heroIndex = (heroIndex + 1) % featuredPool.size
                        }
                    }
                )
            }
        }

        // 2. Continue Watching
        if (state.account.watchHistory.isNotEmpty()) {
            item(key = "tv_continue") {
                TvContinueWatchingRow(
                    items = state.account.watchHistory,
                    onResume = onResumeHistory
                )
            }
        }

        // 3. Genre Categories Strip
        if (state.catalog.genres.isNotEmpty()) {
            item(key = "tv_genres_strip") {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(
                        text = "Browse by Genre",
                        style = MaterialTheme.typography.titleLarge,
                        color = MsTextPrimary,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(horizontal = 32.dp)
                    )
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 32.dp),
                        horizontalArrangement = Arrangement.spacedBy(10.dp)
                    ) {
                        items(state.catalog.genres, key = { "tvg_${it.slug}" }) { g ->
                            TvFilterChip(
                                label = if (g.count > 0) "${g.name} (${g.count})" else g.name,
                                selected = false,
                                onClick = { onSeeGenre(g.slug) }
                            )
                        }
                    }
                }
            }
        }

        // 4. Trending Movies
        if (trendingMovies.isNotEmpty()) {
            item(key = "tv_trending") {
                TvMovieCarouselRow(
                    title = "Trending Movies",
                    movies = trendingMovies,
                    onSeeAll = onSeeAllMovies,
                    onMovieClick = onMovieClick
                )
            }
        }

        // 5. Popular Movies
        if (popularMovies.isNotEmpty()) {
            item(key = "tv_popular") {
                TvMovieCarouselRow(
                    title = "Popular Movies",
                    movies = popularMovies,
                    onSeeAll = onSeeAllMovies,
                    onMovieClick = onMovieClick
                )
            }
        }

        // 6. Latest Movies
        if (latestMovies.isNotEmpty()) {
            item(key = "tv_latest") {
                TvMovieCarouselRow(
                    title = "Latest Movies",
                    movies = latestMovies,
                    onSeeAll = onSeeAllMovies,
                    onMovieClick = onMovieClick
                )
            }
        }

        // 7. TV Series
        if (state.catalog.series.isNotEmpty()) {
            item(key = "tv_series_row") {
                TvSeriesCarouselRow(
                    title = "TV Series",
                    series = state.catalog.series.take(18),
                    onSeeAll = onSeeAllSeries,
                    onSeriesClick = onSeriesClick
                )
            }
        }

        // 8. Recommended Movies
        if (recommendedMovies.isNotEmpty()) {
            item(key = "tv_recommended") {
                TvMovieCarouselRow(
                    title = "Recommended for You",
                    movies = recommendedMovies,
                    onSeeAll = null,
                    onMovieClick = onMovieClick
                )
            }
        }

        // 9. My List
        if (myListMovies.isNotEmpty()) {
            item(key = "tv_mylist") {
                TvMovieCarouselRow(
                    title = "My List",
                    movies = myListMovies,
                    onSeeAll = onOpenMyList,
                    onMovieClick = onMovieClick
                )
            }
        }

        // 10. Genre Carousels from Backend
        items(state.catalog.genreSections.take(6), key = { "tv_gs_${it.slug}" }) { section ->
            if (section.movies.isNotEmpty()) {
                TvMovieCarouselRow(
                    title = section.name,
                    movies = section.movies,
                    onSeeAll = { onSeeGenre(section.slug) },
                    onMovieClick = onMovieClick
                )
            }
        }
    }
}

@Composable
private fun TvHeroBanner(
    movie: MovieDto,
    inList: Boolean,
    heroIndex: Int,
    heroTotal: Int,
    playFocusRequester: FocusRequester,
    onPlay: () -> Unit,
    onDetails: () -> Unit,
    onToggleList: () -> Unit,
    onPrev: () -> Unit,
    onNext: () -> Unit
) {
    val context = LocalContext.current
    val backdrop = movie.backdropUrl.ifBlank { movie.posterUrl }

    Box(
        modifier = Modifier
            .fillMaxWidth()
            .height(360.dp)
            .background(MsBgSecondary)
    ) {
        AsyncImage(
            model = ImageRequest.Builder(context)
                .data(backdrop)
                .crossfade(true)
                .memoryCachePolicy(CachePolicy.ENABLED)
                .diskCachePolicy(CachePolicy.ENABLED)
                .build(),
            contentDescription = movie.title,
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize()
        )

        // Cinematic left & bottom gradient scrims preserving MovieStream dark obsidian tone
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.horizontalGradient(
                        0f to MsBgPrimary.copy(alpha = 0.96f),
                        0.55f to MsBgPrimary.copy(alpha = 0.72f),
                        1f to Color.Transparent
                    )
                )
        )
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(
                    Brush.verticalGradient(
                        0f to Color.Transparent,
                        0.68f to MsBgPrimary.copy(alpha = 0.55f),
                        1f to MsBgPrimary
                    )
                )
        )

        Column(
            verticalArrangement = Arrangement.Bottom,
            modifier = Modifier
                .align(Alignment.BottomStart)
                .fillMaxWidth(0.68f)
                .padding(horizontal = 32.dp, vertical = 28.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(10.dp)
            ) {
                Box(
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .background(MsRed)
                        .padding(horizontal = 8.dp, vertical = 3.dp)
                ) {
                    Text(
                        text = "FEATURED",
                        style = MaterialTheme.typography.labelSmall,
                        color = MsTextPrimary,
                        fontWeight = FontWeight.Black,
                        letterSpacing = 1.sp
                    )
                }
                if (movie.rating > 0.0) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.Star, contentDescription = null, tint = MsGold, modifier = Modifier.size(16.dp))
                        Spacer(Modifier.width(3.dp))
                        Text(
                            text = String.format(Locale.US, "%.1f", movie.rating),
                            style = MaterialTheme.typography.labelLarge,
                            color = MsTextPrimary,
                            fontWeight = FontWeight.Bold
                        )
                    }
                }
                if (movie.releaseYear > 0) {
                    Text(
                        text = "${movie.releaseYear}",
                        style = MaterialTheme.typography.labelLarge,
                        color = MsTextSecondary
                    )
                }
                if (movie.vjName.isNotBlank()) {
                    Text(
                        text = "· ${movie.vjName}",
                        style = MaterialTheme.typography.labelLarge,
                        color = MsTextSecondary
                    )
                }
            }

            Spacer(Modifier.height(10.dp))

            Text(
                text = movie.title,
                style = MaterialTheme.typography.displaySmall,
                color = MsTextPrimary,
                fontWeight = FontWeight.Black,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis
            )

            if (movie.description.isNotBlank()) {
                Spacer(Modifier.height(8.dp))
                Text(
                    text = movie.description,
                    style = MaterialTheme.typography.bodyMedium,
                    color = MsTextSecondary,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis
                )
            }

            Spacer(Modifier.height(18.dp))

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(12.dp)
            ) {
                TvPrimaryButton(
                    onClick = onPlay,
                    modifier = Modifier.focusRequester(playFocusRequester)
                ) {
                    Icon(Icons.Filled.PlayArrow, contentDescription = null, tint = MsTextPrimary, modifier = Modifier.size(22.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Watch Now", color = MsTextPrimary, fontWeight = FontWeight.Bold)
                }

                TvSecondaryButton(onClick = onDetails) {
                    Icon(Icons.Filled.Info, contentDescription = null, tint = MsTextPrimary, modifier = Modifier.size(20.dp))
                    Spacer(Modifier.width(6.dp))
                    Text("Details", color = MsTextPrimary, fontWeight = FontWeight.SemiBold)
                }

                TvSecondaryButton(onClick = onToggleList) {
                    Icon(
                        imageVector = if (inList) Icons.Filled.Check else Icons.Filled.Add,
                        contentDescription = null,
                        tint = if (inList) MsRed else MsTextPrimary,
                        modifier = Modifier.size(20.dp)
                    )
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = if (inList) "In My List" else "My List",
                        color = MsTextPrimary,
                        fontWeight = FontWeight.SemiBold
                    )
                }

                if (heroTotal > 1) {
                    TvSecondaryButton(onClick = onPrev) {
                        Icon(Icons.Filled.ChevronLeft, contentDescription = "Previous", tint = MsTextPrimary)
                    }
                    TvSecondaryButton(onClick = onNext) {
                        Icon(Icons.Filled.ChevronRight, contentDescription = "Next", tint = MsTextPrimary)
                    }
                    Text(
                        text = "${heroIndex + 1}/$heroTotal",
                        style = MaterialTheme.typography.labelMedium,
                        color = MsTextSecondary
                    )
                }
            }
        }
    }
}

@Composable
private fun TvContinueWatchingRow(
    items: List<WatchHistoryEntryDto>,
    onResume: (WatchHistoryEntryDto) -> Unit
) {
    val context = LocalContext.current
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Text(
            text = "Continue Watching",
            style = MaterialTheme.typography.titleLarge,
            color = MsTextPrimary,
            fontWeight = FontWeight.Bold,
            modifier = Modifier.padding(horizontal = 32.dp)
        )
        LazyRow(
            contentPadding = PaddingValues(horizontal = 32.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            items(items, key = { "tvc_${it.id}_${it.movieId}_${it.episodeId}" }) { entry ->
                val progress = if (entry.durationSeconds > 0) {
                    (entry.progressSeconds.toFloat() / entry.durationSeconds.toFloat()).coerceIn(0f, 1f)
                } else 0.15f
                Column(
                    modifier = Modifier
                        .width(248.dp)
                        .tvFocusable(
                            onClick = { onResume(entry) },
                            shape = RoundedCornerShape(14.dp),
                            focusedScale = 1.05f,
                            focusedBorderColor = MsRed,
                            unfocusedBorderColor = MsBorder
                        )
                        .background(MsCardBg, RoundedCornerShape(14.dp))
                ) {
                    Box(
                        modifier = Modifier
                            .fillMaxWidth()
                            .aspectRatio(16f / 9f)
                            .clip(RoundedCornerShape(topStart = 14.dp, topEnd = 14.dp))
                    ) {
                        AsyncImage(
                            model = ImageRequest.Builder(context)
                                .data(entry.backdropUrl.ifBlank { entry.posterUrl })
                                .crossfade(true)
                                .build(),
                            contentDescription = entry.title,
                            contentScale = ContentScale.Crop,
                            modifier = Modifier.fillMaxSize()
                        )
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .align(Alignment.Center)
                                .size(44.dp)
                                .clip(RoundedCornerShape(22.dp))
                                .background(MsRed.copy(alpha = 0.9f))
                        ) {
                            Icon(Icons.Filled.PlayArrow, contentDescription = "Resume", tint = MsTextPrimary)
                        }
                        LinearProgressIndicator(
                            progress = { progress },
                            color = MsRed,
                            trackColor = MsBgPrimary.copy(alpha = 0.7f),
                            modifier = Modifier
                                .align(Alignment.BottomCenter)
                                .fillMaxWidth()
                                .height(4.dp)
                        )
                    }
                    Column(modifier = Modifier.padding(horizontal = 12.dp, vertical = 10.dp)) {
                        Text(
                            text = entry.title,
                            style = MaterialTheme.typography.titleSmall,
                            color = MsTextPrimary,
                            fontWeight = FontWeight.Bold,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        if (!entry.subtitle.isNullOrBlank()) {
                            Text(
                                text = entry.subtitle,
                                style = MaterialTheme.typography.labelSmall,
                                color = MsTextSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun TvMovieCarouselRow(
    title: String,
    movies: List<MovieDto>,
    onSeeAll: (() -> Unit)?,
    onMovieClick: (MovieDto) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 32.dp)
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleLarge,
                color = MsTextPrimary,
                fontWeight = FontWeight.Bold
            )
            if (onSeeAll != null) {
                TvFilterChip(label = "See All", selected = false, onClick = onSeeAll)
            }
        }
        LazyRow(
            contentPadding = PaddingValues(horizontal = 32.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            items(movies, key = { "${title}_${it.id}" }) { movie ->
                MoviePosterCard(
                    title = movie.title,
                    posterUrl = movie.posterUrl,
                    rating = movie.rating,
                    badge = movie.vjName.ifBlank { null },
                    width = 156.dp,
                    onClick = { onMovieClick(movie) }
                )
            }
        }
    }
}

@Composable
private fun TvSeriesCarouselRow(
    title: String,
    series: List<SeriesDto>,
    onSeeAll: (() -> Unit)?,
    onSeriesClick: (SeriesDto) -> Unit
) {
    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 32.dp)
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleLarge,
                color = MsTextPrimary,
                fontWeight = FontWeight.Bold
            )
            if (onSeeAll != null) {
                TvFilterChip(label = "See All", selected = false, onClick = onSeeAll)
            }
        }
        LazyRow(
            contentPadding = PaddingValues(horizontal = 32.dp),
            horizontalArrangement = Arrangement.spacedBy(16.dp)
        ) {
            items(series, key = { "tvs_${it.id}" }) { show ->
                val epCount = if (show.episodeCount > 0) show.episodeCount else show.episodes.size
                MoviePosterCard(
                    title = show.title,
                    posterUrl = show.posterUrl,
                    rating = show.rating,
                    badge = show.vjName.ifBlank { if (epCount > 0) "$epCount EP" else null },
                    width = 156.dp,
                    onClick = { onSeriesClick(show) }
                )
            }
        }
    }
}
