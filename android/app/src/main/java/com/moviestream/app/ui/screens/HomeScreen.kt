package com.moviestream.app.ui.screens

import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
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
import androidx.compose.foundation.pager.HorizontalPager
import androidx.compose.foundation.pager.rememberPagerState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.outlined.Notifications
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.remember
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.moviestream.app.data.model.MovieDto
import com.moviestream.app.data.model.SeriesDto
import com.moviestream.app.data.model.WatchHistoryEntryDto
import com.moviestream.app.ui.components.MoviePosterCard
import com.moviestream.app.ui.components.MovieRowSection
import com.moviestream.app.ui.components.MovieStreamWordmark
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsBgSecondary
import com.moviestream.app.ui.theme.MsBorder
import com.moviestream.app.ui.theme.MsCardBg
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsTextPrimary
import com.moviestream.app.ui.theme.MsTextSecondary
import com.moviestream.app.ui.viewmodel.AppViewModel

/**
 * Stage 3: Premium MovieStream Home Screen with featured hero carousel,
 * Continue Watching, and genre/category horizontal discovery rows.
 */
@Composable
fun HomeScreen(
    viewModel: AppViewModel,
    onSearchClick: () -> Unit,
    onProfileClick: () -> Unit,
    onSeeAllMovies: () -> Unit,
    onSeeAllSeries: () -> Unit,
    onSeeCategory: (String) -> Unit = { onSeeAllMovies() },
    onMovieClick: (MovieDto) -> Unit,
    onSeriesClick: (SeriesDto) -> Unit,
    onWatchMovie: (MovieDto) -> Unit,
    onResumeHistory: (WatchHistoryEntryDto) -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val movies = state.catalog.movies
    val series = state.catalog.series
    val history = state.account.watchHistory

    val featured = remember(movies) {
        val picked = movies.filter { it.isFeatured }.ifEmpty { movies }
        picked.take(5)
    }
    val trending = remember(movies) {
        movies.filter { m -> m.categories.any { it.slug.contains("trending", true) } }
            .ifEmpty { movies.sortedByDescending { it.viewCount } }
            .take(15)
    }
    val popular = remember(movies) { movies.sortedByDescending { it.viewCount }.take(15) }
    val latest = remember(movies) { movies.sortedByDescending { it.releaseYear }.take(15) }
    val topRated = remember(movies) { movies.sortedByDescending { it.rating }.take(15) }

    // Dynamic YoCinema API category rows (from server genreSections, with local fallback for older cache)
    val categorySections = remember(state.catalog.genreSections, state.catalog.genres, movies) {
        if (state.catalog.genreSections.isNotEmpty()) {
            state.catalog.genreSections
        } else {
            state.catalog.genres.mapNotNull { g ->
                val list = movies.filter { m ->
                    m.genres.any { it.slug.equals(g.slug, ignoreCase = true) }
                }.take(15)
                if (list.isEmpty()) null
                else com.moviestream.app.data.model.GenreSectionDto(
                    id = g.id,
                    name = g.name,
                    slug = g.slug,
                    count = if (g.count > 0) g.count else list.size,
                    movies = list
                )
            }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        // Top Navigation Bar
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxWidth()
                .background(MsBgPrimary)
                .padding(horizontal = 16.dp, vertical = 10.dp)
        ) {
            MovieStreamWordmark(fontSize = 23.sp)
            Row(verticalAlignment = Alignment.CenterVertically) {
                IconButton(onClick = onSearchClick) {
                    Icon(Icons.Outlined.Search, contentDescription = "Search", tint = MsTextPrimary)
                }
                IconButton(onClick = {
                    val sub = state.account.subscription
                    val msg = if (sub.hasUnlimitedAccess) {
                        "Active ${sub.planName ?: "Premium"} plan"
                    } else {
                        "Free preview: ${sub.previewRemaining ?: 120}s remaining"
                    }
                    viewModel.showMessage(msg)
                }) {
                    Icon(Icons.Outlined.Notifications, contentDescription = "Notifications", tint = MsTextPrimary)
                }
                IconButton(onClick = onProfileClick) {
                    Icon(Icons.Outlined.Person, contentDescription = "Profile", tint = MsTextPrimary)
                }
            }
        }

        if (state.isLoadingCatalog && movies.isEmpty()) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = MsRed)
            }
            return
        }

        if (state.catalogError != null && movies.isEmpty()) {
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                verticalArrangement = Arrangement.Center,
                modifier = Modifier
                    .fillMaxSize()
                    .padding(24.dp)
            ) {
                Text(state.catalogError!!, color = MsTextSecondary)
                Spacer(Modifier.height(14.dp))
                Button(
                    onClick = { viewModel.refreshCatalog() },
                    colors = ButtonDefaults.buttonColors(containerColor = MsRed)
                ) {
                    Text("Retry", color = MsTextPrimary)
                }
            }
            return
        }

        LazyColumn(
            contentPadding = PaddingValues(bottom = 28.dp),
            verticalArrangement = Arrangement.spacedBy(22.dp),
            modifier = Modifier.fillMaxSize()
        ) {
            if (featured.isNotEmpty()) {
                item(key = "hero") {
                    HeroBannerCarousel(
                        movies = featured,
                        watchlistIds = state.watchlistIds,
                        onWatchNow = onWatchMovie,
                        onToggleList = { viewModel.toggleWatchlist(it) },
                        onOpenDetails = onMovieClick
                    )
                }
            }

            if (categorySections.isNotEmpty()) {
                item(key = "yocinema_categories_bar") {
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 16.dp),
                        horizontalArrangement = Arrangement.spacedBy(8.dp)
                    ) {
                        items(categorySections, key = { "chip-${it.id}" }) { sec ->
                            val label = if (sec.count > 0) "${sec.name} (${sec.count})" else sec.name
                            Text(
                                text = label,
                                style = MaterialTheme.typography.labelLarge,
                                color = MsTextPrimary,
                                fontWeight = FontWeight.Medium,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(8.dp))
                                    .background(MsCardBg)
                                    .border(1.dp, MsBorder, RoundedCornerShape(8.dp))
                                    .clickable { onSeeCategory(sec.slug) }
                                    .padding(horizontal = 12.dp, vertical = 8.dp)
                            )
                        }
                    }
                }
            }

            if (history.isNotEmpty()) {
                item(key = "continue") {
                    ContinueWatchingRow(
                        items = history,
                        onClick = onResumeHistory
                    )
                }
            }

            item(key = "trending") {
                MovieRowSection("Trending Now", trending, onSeeAll = onSeeAllMovies, onMovieClick = onMovieClick)
            }
            item(key = "popular") {
                MovieRowSection("Popular Movies", popular, onSeeAll = onSeeAllMovies, onMovieClick = onMovieClick)
            }
            item(key = "latest") {
                MovieRowSection("Latest Releases", latest, onSeeAll = onSeeAllMovies, onMovieClick = onMovieClick)
            }

            items(categorySections, key = { "cat-${it.id}" }) { section ->
                if (section.movies.isNotEmpty()) {
                    MovieRowSection(
                        title = section.name,
                        movies = section.movies,
                        onSeeAll = { onSeeCategory(section.slug) },
                        onMovieClick = onMovieClick
                    )
                }
            }

            item(key = "top_rated") {
                MovieRowSection("Top Rated", topRated, onSeeAll = onSeeAllMovies, onMovieClick = onMovieClick)
            }
            if (series.isNotEmpty()) {
                item(key = "series") {
                    PopularSeriesRow(
                        seriesList = series.take(15),
                        onSeeAll = onSeeAllSeries,
                        onSeriesClick = onSeriesClick
                    )
                }
            }
        }
    }
}

@Composable
private fun HeroBannerCarousel(
    movies: List<MovieDto>,
    watchlistIds: Set<String>,
    onWatchNow: (MovieDto) -> Unit,
    onToggleList: (MovieDto) -> Unit,
    onOpenDetails: (MovieDto) -> Unit
) {
    val pagerState = rememberPagerState(pageCount = { movies.size })

    Column(modifier = Modifier.fillMaxWidth()) {
        HorizontalPager(
            state = pagerState,
            contentPadding = PaddingValues(horizontal = 16.dp),
            pageSpacing = 12.dp,
            modifier = Modifier.fillMaxWidth()
        ) { page ->
            val movie = movies[page]
            val inList = watchlistIds.contains(movie.id)

            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(340.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(MsCardBg)
                    .border(1.dp, MsBorder, RoundedCornerShape(14.dp))
                    .clickable { onOpenDetails(movie) }
            ) {
                AsyncImage(
                    model = movie.backdropUrl.ifBlank { movie.posterUrl },
                    contentDescription = movie.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
                // Clean dark bottom readability scrim over artwork
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(
                                    Color.Transparent,
                                    MsBgPrimary.copy(alpha = 0.55f),
                                    MsBgPrimary.copy(alpha = 0.96f)
                                )
                            )
                        )
                )

                Column(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .padding(16.dp)
                ) {
                    Text(
                        text = movie.title,
                        style = MaterialTheme.typography.headlineLarge,
                        color = MsTextPrimary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    Spacer(Modifier.height(4.dp))
                    val genresLine = movie.genres.take(3).joinToString(" · ") { it.name }
                        .ifBlank { "${movie.releaseYear}" }
                    Text(
                        text = genresLine,
                        style = MaterialTheme.typography.labelMedium,
                        color = MsTextSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (movie.description.isNotBlank()) {
                        Spacer(Modifier.height(6.dp))
                        Text(
                            text = movie.description,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MsTextSecondary,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Spacer(Modifier.height(14.dp))
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Button(
                            onClick = { onWatchNow(movie) },
                            colors = ButtonDefaults.buttonColors(containerColor = MsRed),
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier
                                .weight(1f)
                                .height(44.dp)
                        ) {
                            Icon(Icons.Filled.PlayArrow, contentDescription = null, tint = MsTextPrimary)
                            Spacer(Modifier.width(4.dp))
                            Text("Watch Now", color = MsTextPrimary, fontWeight = FontWeight.Bold)
                        }
                        OutlinedButton(
                            onClick = { onToggleList(movie) },
                            border = BorderStroke(1.dp, MsBorder),
                            shape = RoundedCornerShape(8.dp),
                            modifier = Modifier
                                .weight(1f)
                                .height(44.dp)
                        ) {
                            Icon(
                                imageVector = if (inList) Icons.Filled.Check else Icons.Filled.Add,
                                contentDescription = null,
                                tint = MsTextPrimary
                            )
                            Spacer(Modifier.width(4.dp))
                            Text(
                                text = if (inList) "In My List" else "My List",
                                color = MsTextPrimary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }
        }

        if (movies.size > 1) {
            Spacer(Modifier.height(10.dp))
            Row(
                horizontalArrangement = Arrangement.Center,
                modifier = Modifier.fillMaxWidth()
            ) {
                repeat(movies.size) { index ->
                    val selected = pagerState.currentPage == index
                    Box(
                        modifier = Modifier
                            .padding(horizontal = 3.dp)
                            .size(if (selected) 8.dp else 6.dp)
                            .clip(CircleShape)
                            .background(if (selected) MsRed else MsBorder)
                    )
                }
            }
        }
    }
}

@Composable
private fun ContinueWatchingRow(
    items: List<WatchHistoryEntryDto>,
    onClick: (WatchHistoryEntryDto) -> Unit
) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Text(
            text = "Continue Watching",
            style = MaterialTheme.typography.titleLarge,
            color = MsTextPrimary,
            modifier = Modifier.padding(horizontal = 16.dp)
        )
        Spacer(Modifier.height(10.dp))
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            items(items, key = { it.id }) { item ->
                val progress = if (item.durationSeconds > 0) {
                    (item.progressSeconds.toFloat() / item.durationSeconds.toFloat()).coerceIn(0f, 1f)
                } else 0.15f

                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .width(268.dp)
                        .clip(RoundedCornerShape(12.dp))
                        .background(MsBgSecondary)
                        .border(1.dp, MsBorder, RoundedCornerShape(12.dp))
                        .clickable { onClick(item) }
                        .padding(10.dp)
                ) {
                    AsyncImage(
                        model = item.backdropUrl.ifBlank { item.posterUrl },
                        contentDescription = item.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .width(90.dp)
                            .aspectRatio(16f / 10f)
                            .clip(RoundedCornerShape(8.dp))
                            .background(MsCardBg)
                    )
                    Spacer(Modifier.width(10.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = item.title,
                            style = MaterialTheme.typography.labelLarge,
                            color = MsTextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                        if (!item.subtitle.isNullOrBlank()) {
                            Text(
                                text = item.subtitle,
                                style = MaterialTheme.typography.labelSmall,
                                color = MsTextSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        Spacer(Modifier.height(8.dp))
                        LinearProgressIndicator(
                            progress = { progress },
                            color = MsRed,
                            trackColor = MsBorder,
                            modifier = Modifier
                                .fillMaxWidth()
                                .height(4.dp)
                                .clip(RoundedCornerShape(2.dp))
                        )
                    }
                    Spacer(Modifier.width(8.dp))
                    Icon(
                        imageVector = Icons.Outlined.PlayCircle,
                        contentDescription = "Resume",
                        tint = MsTextPrimary,
                        modifier = Modifier.size(30.dp)
                    )
                }
            }
        }
    }
}

@Composable
private fun PopularSeriesRow(
    seriesList: List<SeriesDto>,
    onSeeAll: () -> Unit,
    onSeriesClick: (SeriesDto) -> Unit
) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = "Popular TV Series",
                style = MaterialTheme.typography.titleLarge,
                color = MsTextPrimary
            )
            Text(
                text = "See All >",
                style = MaterialTheme.typography.labelMedium,
                color = MsRed,
                fontWeight = FontWeight.SemiBold,
                modifier = Modifier
                    .clickable(onClick = onSeeAll)
                    .padding(4.dp)
            )
        }
        Spacer(Modifier.height(10.dp))
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            items(seriesList, key = { it.id }) { s ->
                MoviePosterCard(
                    title = s.title,
                    posterUrl = s.posterUrl,
                    rating = s.rating,
                    badge = "${s.episodes.size} EP",
                    onClick = { onSeriesClick(s) }
                )
            }
        }
    }
}
