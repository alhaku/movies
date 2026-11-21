package com.moviestream.app.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.LinearProgressIndicator
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import com.moviestream.app.data.model.MovieDto
import com.moviestream.app.data.model.SeriesDto
import com.moviestream.app.ui.components.MoviePosterCard
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsBgSecondary
import com.moviestream.app.ui.theme.MsBorder
import com.moviestream.app.ui.theme.MsCardBg
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsTextPrimary
import com.moviestream.app.ui.theme.MsTextSecondary
import com.moviestream.app.ui.viewmodel.AppViewModel

@Composable
fun MoviesBrowseScreen(
    viewModel: AppViewModel,
    onMovieClick: (MovieDto) -> Unit,
    onSearchClick: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val gridState = rememberLazyGridState()
    val movies = if (state.selectedMovieGenre == null && state.selectedMovieSort == "latest") {
        state.browseMovies.ifEmpty { state.catalog.movies }
    } else {
        state.browseMovies
    }
    val sortOptions = remember {
        listOf(
            "category" to "By Category",
            "latest" to "Latest",
            "rating" to "Top Rated",
            "popular" to "Most Watched",
            "title" to "A–Z"
        )
    }

    val shouldLoadMore by remember(movies.size, state.hasMoreMovies, state.isLoadingMoreMovies) {
        derivedStateOf {
            val lastVisible = gridState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            val totalItems = gridState.layoutInfo.totalItemsCount
            state.hasMoreMovies && !state.isLoadingMoreMovies && totalItems > 0 && lastVisible >= totalItems - 6
        }
    }

    LaunchedEffect(shouldLoadMore) {
        if (shouldLoadMore) {
            viewModel.loadMoreMovies()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 12.dp)
        ) {
            Text("Movies", style = MaterialTheme.typography.headlineLarge, color = MsTextPrimary)
            IconButton(onClick = onSearchClick) {
                Icon(Icons.Outlined.Search, contentDescription = "Search", tint = MsTextPrimary)
            }
        }

        if (state.catalog.genres.isNotEmpty()) {
            LazyRow(
                contentPadding = PaddingValues(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                item {
                    GenreChip(
                        label = "All",
                        selected = state.selectedMovieGenre == null,
                        onClick = { viewModel.selectMovieGenre(null) }
                    )
                }
                items(state.catalog.genres, key = { it.id }) { genre ->
                    val label = if (genre.count > 0) "${genre.name} (${genre.count})" else genre.name
                    GenreChip(
                        label = label,
                        selected = state.selectedMovieGenre == genre.slug,
                        onClick = { viewModel.selectMovieGenre(genre.slug) }
                    )
                }
            }
            Spacer(Modifier.height(8.dp))
        }

        // Sort order strip (including sorting by YoCinema API category)
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            items(sortOptions, key = { it.first }) { (sortKey, label) ->
                val selected = state.selectedMovieSort == sortKey
                Text(
                    text = label,
                    style = MaterialTheme.typography.labelMedium,
                    fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                    color = if (selected) MsTextPrimary else MsTextSecondary,
                    modifier = Modifier
                        .clip(RoundedCornerShape(8.dp))
                        .background(if (selected) MsBgSecondary else MsBgPrimary)
                        .border(1.dp, if (selected) MsRed else MsBorder, RoundedCornerShape(8.dp))
                        .clickable { viewModel.selectMovieSort(sortKey) }
                        .padding(horizontal = 12.dp, vertical = 6.dp)
                )
            }
        }
        Spacer(Modifier.height(10.dp))

        if (movies.isEmpty() && !state.isLoadingMoreMovies) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("No movies found in this category.", color = MsTextSecondary)
            }
        } else {
            // Adaptive grid automatically shows 3 cols on phones and 5-6 cols on tablets
            LazyVerticalGrid(
                state = gridState,
                columns = GridCells.Adaptive(minSize = 110.dp),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(movies, key = { it.id }) { movie ->
                    MoviePosterCard(
                        title = movie.title,
                        posterUrl = movie.posterUrl,
                        rating = movie.rating,
                        badge = movie.vjName.ifBlank { null },
                        width = null,
                        onClick = { onMovieClick(movie) }
                    )
                }
                if (state.isLoadingMoreMovies) {
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 16.dp)
                        ) {
                            CircularProgressIndicator(color = MsRed)
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun SeriesBrowseScreen(
    viewModel: AppViewModel,
    onSeriesClick: (SeriesDto) -> Unit,
    onSearchClick: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val gridState = rememberLazyGridState()
    val series = state.browseSeries.ifEmpty { state.catalog.series }

    val shouldLoadMore by remember(series.size, state.hasMoreSeries, state.isLoadingMoreSeries) {
        derivedStateOf {
            val lastVisible = gridState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            val totalItems = gridState.layoutInfo.totalItemsCount
            state.hasMoreSeries && !state.isLoadingMoreSeries && totalItems > 0 && lastVisible >= totalItems - 6
        }
    }

    LaunchedEffect(shouldLoadMore) {
        if (shouldLoadMore) {
            viewModel.loadMoreSeries()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 12.dp)
        ) {
            Text("TV Series", style = MaterialTheme.typography.headlineLarge, color = MsTextPrimary)
            IconButton(onClick = onSearchClick) {
                Icon(Icons.Outlined.Search, contentDescription = "Search", tint = MsTextPrimary)
            }
        }

        if (series.isEmpty() && !state.isLoadingMoreSeries) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("No TV series available yet.", color = MsTextSecondary)
            }
        } else {
            LazyVerticalGrid(
                state = gridState,
                columns = GridCells.Adaptive(minSize = 110.dp),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(series, key = { it.id }) { item ->
                    MoviePosterCard(
                        title = item.title,
                        posterUrl = item.posterUrl,
                        rating = item.rating,
                        badge = "${item.episodes.size} EP",
                        width = null,
                        onClick = { onSeriesClick(item) }
                    )
                }
                if (state.isLoadingMoreSeries) {
                    item(span = { GridItemSpan(maxLineSpan) }) {
                        Box(
                            contentAlignment = Alignment.Center,
                            modifier = Modifier
                                .fillMaxWidth()
                                .padding(vertical = 16.dp)
                        ) {
                            CircularProgressIndicator(color = MsRed)
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun SearchScreen(
    viewModel: AppViewModel,
    onBack: () -> Unit,
    onMovieClick: (MovieDto) -> Unit,
    onSeriesClick: (SeriesDto) -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    var query by remember { mutableStateOf("") }

    // Trigger live PostgreSQL backend search whenever the query changes
    LaunchedEffect(query) {
        viewModel.searchCatalog(query)
    }

    val matchingMovies = remember(state.catalog.movies, state.searchMovies, query) {
        val q = query.trim().lowercase()
        if (q.isEmpty()) {
            state.catalog.movies.take(24)
        } else {
            val localMatches = state.catalog.movies.filter { m ->
                m.title.lowercase().contains(q) ||
                    m.description.lowercase().contains(q) ||
                    m.vjName.lowercase().contains(q) ||
                    m.director.lowercase().contains(q) ||
                    m.genres.any { it.name.lowercase().contains(q) } ||
                    m.castMembers.any { it.lowercase().contains(q) }
            }
            (state.searchMovies + localMatches).distinctBy { it.id }
        }
    }

    val matchingSeries = remember(state.catalog.series, state.searchSeries, query) {
        val q = query.trim().lowercase()
        if (q.isEmpty()) {
            emptyList()
        } else {
            val localMatches = state.catalog.series.filter { s ->
                s.title.lowercase().contains(q) ||
                    s.description.lowercase().contains(q) ||
                    s.genre.lowercase().contains(q)
            }
            (state.searchSeries + localMatches).distinctBy { it.id }
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 12.dp, vertical = 10.dp)
        ) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = MsTextPrimary)
            }
            OutlinedTextField(
                value = query,
                onValueChange = { query = it },
                placeholder = { Text("Search movies, series, genres, actors…") },
                leadingIcon = { Icon(Icons.Outlined.Search, contentDescription = null) },
                trailingIcon = {
                    if (query.isNotEmpty()) {
                        IconButton(onClick = { query = "" }) {
                            Icon(Icons.Filled.Clear, contentDescription = "Clear")
                        }
                    }
                },
                singleLine = true,
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = MsBgSecondary,
                    unfocusedContainerColor = MsBgSecondary,
                    focusedBorderColor = MsRed,
                    unfocusedBorderColor = MsBorder,
                    focusedTextColor = MsTextPrimary,
                    unfocusedTextColor = MsTextPrimary
                ),
                modifier = Modifier.weight(1f)
            )
        }

        if (state.isSearching) {
            LinearProgressIndicator(
                color = MsRed,
                trackColor = MsBgSecondary,
                modifier = Modifier.fillMaxWidth()
            )
        }

        if (matchingMovies.isEmpty() && matchingSeries.isEmpty() && !state.isSearching) {
            Box(Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                Text("No results for \"$query\"", color = MsTextSecondary)
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 110.dp),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 10.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalArrangement = Arrangement.spacedBy(16.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(matchingMovies, key = { "m-${it.id}" }) { movie ->
                    MoviePosterCard(
                        title = movie.title,
                        posterUrl = movie.posterUrl,
                        rating = movie.rating,
                        badge = movie.vjName.ifBlank { null },
                        width = null,
                        onClick = { onMovieClick(movie) }
                    )
                }
                items(matchingSeries, key = { "s-${it.id}" }) { series ->
                    MoviePosterCard(
                        title = series.title,
                        posterUrl = series.posterUrl,
                        rating = series.rating,
                        badge = "SERIES",
                        width = null,
                        onClick = { onSeriesClick(series) }
                    )
                }
            }
        }
    }
}

@Composable
private fun GenreChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit
) {
    Text(
        text = label,
        style = MaterialTheme.typography.labelLarge,
        fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
        color = MsTextPrimary,
        modifier = Modifier
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) MsRed else MsCardBg)
            .border(1.dp, if (selected) MsRed else MsBorder, RoundedCornerShape(8.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 14.dp, vertical = 8.dp)
    )
}
