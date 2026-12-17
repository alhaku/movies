package com.moviestream.app.ui.tv

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.grid.GridCells
import androidx.compose.foundation.lazy.grid.GridItemSpan
import androidx.compose.foundation.lazy.grid.LazyVerticalGrid
import androidx.compose.foundation.lazy.grid.items
import androidx.compose.foundation.lazy.grid.rememberLazyGridState
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.Backspace
import androidx.compose.material.icons.filled.Clear
import androidx.compose.material.icons.filled.Search
import androidx.compose.material.icons.filled.SpaceBar
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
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
import androidx.compose.ui.ExperimentalComposeUiApi
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.focusRestorer
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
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

private val TvKeyShape = RoundedCornerShape(8.dp)

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun TvMoviesBrowseScreen(
    viewModel: AppViewModel,
    onMovieClick: (MovieDto) -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val gridState = rememberLazyGridState()
    val shouldLoadMore by remember {
        derivedStateOf {
            val total = gridState.layoutInfo.totalItemsCount
            val last = gridState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            total > 0 && last >= total - 10
        }
    }
    LaunchedEffect(shouldLoadMore, state.hasMoreMovies, state.isLoadingMoreMovies) {
        if (shouldLoadMore && state.hasMoreMovies && !state.isLoadingMoreMovies) {
            viewModel.loadMoreMovies()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
            .padding(horizontal = 28.dp, vertical = 22.dp)
    ) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier.fillMaxWidth()
        ) {
            Text("Movies", style = MaterialTheme.typography.headlineLarge, color = MsTextPrimary, fontWeight = FontWeight.Black)
            if (state.selectedMovieGenre != null || state.selectedMovieSort != "latest") {
                TvFilterChip(label = "Reset Filters", selected = false, onClick = { viewModel.clearMovieFilters() })
            }
        }

        Spacer(Modifier.height(14.dp))

        if (state.catalog.genres.isNotEmpty()) {
            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.focusRestorer()
            ) {
                item(key = "tv_m_all", contentType = "chip") {
                    TvFilterChip(
                        label = "All Genres",
                        selected = state.selectedMovieGenre == null,
                        onClick = { viewModel.selectMovieGenre(null) }
                    )
                }
                items(state.catalog.genres, key = { "tv_mg_${it.slug}" }, contentType = { "chip" }) { g ->
                    TvFilterChip(
                        label = g.name,
                        selected = state.selectedMovieGenre.equals(g.slug, ignoreCase = true),
                        onClick = {
                            val next = if (state.selectedMovieGenre.equals(g.slug, ignoreCase = true)) null else g.slug
                            viewModel.selectMovieGenre(next)
                        }
                    )
                }
            }
            Spacer(Modifier.height(14.dp))
        }

        if (state.browseMovies.isEmpty() && (state.isLoadingMoreMovies || state.isLoadingCatalog)) {
            Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                CircularProgressIndicator(color = MsRed)
            }
        } else {
            LazyVerticalGrid(
                state = gridState,
                columns = GridCells.Adaptive(minSize = 152.dp),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
                contentPadding = PaddingValues(top = 6.dp, bottom = 36.dp),
                modifier = Modifier
                    .fillMaxSize()
                    .focusRestorer()
            ) {
                items(state.browseMovies, key = { "tvm_${it.id}" }, contentType = { "poster" }) { movie ->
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
                    item(span = { GridItemSpan(maxLineSpan) }, contentType = "loader") {
                        Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxWidth().padding(18.dp)) {
                            CircularProgressIndicator(color = MsRed)
                        }
                    }
                }
            }
        }
    }
}

@OptIn(ExperimentalComposeUiApi::class)
@Composable
fun TvSeriesBrowseScreen(
    viewModel: AppViewModel,
    onSeriesClick: (SeriesDto) -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val gridState = rememberLazyGridState()
    val shouldLoadMore by remember {
        derivedStateOf {
            val total = gridState.layoutInfo.totalItemsCount
            val last = gridState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            total > 0 && last >= total - 10
        }
    }
    LaunchedEffect(shouldLoadMore, state.hasMoreSeries, state.isLoadingMoreSeries) {
        if (shouldLoadMore && state.hasMoreSeries && !state.isLoadingMoreSeries) {
            viewModel.loadMoreSeries()
        }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
            .padding(horizontal = 28.dp, vertical = 22.dp)
    ) {
        Text("TV Series", style = MaterialTheme.typography.headlineLarge, color = MsTextPrimary, fontWeight = FontWeight.Black)
        Spacer(Modifier.height(14.dp))

        if (state.catalog.genres.isNotEmpty()) {
            LazyRow(
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier.focusRestorer()
            ) {
                item(key = "tv_s_all", contentType = "chip") {
                    TvFilterChip(
                        label = "All Genres",
                        selected = state.selectedSeriesGenre == null,
                        onClick = { viewModel.selectSeriesGenre(null) }
                    )
                }
                items(state.catalog.genres, key = { "tv_sg_${it.slug}" }, contentType = { "chip" }) { g ->
                    TvFilterChip(
                        label = g.name,
                        selected = state.selectedSeriesGenre.equals(g.name, ignoreCase = true) ||
                            state.selectedSeriesGenre.equals(g.slug, ignoreCase = true),
                        onClick = {
                            val next = if (state.selectedSeriesGenre.equals(g.name, ignoreCase = true)) null else g.name
                            viewModel.selectSeriesGenre(next)
                        }
                    )
                }
            }
            Spacer(Modifier.height(14.dp))
        }

        if (state.browseSeries.isEmpty() && (state.isLoadingMoreSeries || state.isLoadingCatalog)) {
            Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                CircularProgressIndicator(color = MsRed)
            }
        } else {
            LazyVerticalGrid(
                state = gridState,
                columns = GridCells.Adaptive(minSize = 152.dp),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
                contentPadding = PaddingValues(top = 6.dp, bottom = 36.dp),
                modifier = Modifier
                    .fillMaxSize()
                    .focusRestorer()
            ) {
                items(state.browseSeries, key = { "tvs_${it.id}" }, contentType = { "poster" }) { show ->
                    val epCount = if (show.episodeCount > 0) show.episodeCount else show.episodes.size
                    MoviePosterCard(
                        title = show.title,
                        posterUrl = show.posterUrl,
                        rating = show.rating,
                        badge = show.vjName.ifBlank { if (epCount > 0) "$epCount EP" else null },
                        width = null,
                        onClick = { onSeriesClick(show) }
                    )
                }
                if (state.isLoadingMoreSeries) {
                    item(span = { GridItemSpan(maxLineSpan) }, contentType = "loader") {
                        Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxWidth().padding(18.dp)) {
                            CircularProgressIndicator(color = MsRed)
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun TvMyListScreen(
    viewModel: AppViewModel,
    onMovieClick: (MovieDto) -> Unit,
    onBrowseMovies: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val savedMovies = remember(state.account.watchlist, state.catalog.movies, state.watchlistIds) {
        val fromAccount = state.account.watchlist.mapNotNull { it.movie }
        if (fromAccount.isNotEmpty()) fromAccount
        else state.catalog.movies.filter { it.id in state.watchlistIds }
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
            .padding(horizontal = 28.dp, vertical = 22.dp)
    ) {
        Text("My List", style = MaterialTheme.typography.headlineLarge, color = MsTextPrimary, fontWeight = FontWeight.Black)
        Spacer(Modifier.height(16.dp))

        if (savedMovies.isEmpty()) {
            Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                Column(horizontalAlignment = Alignment.CenterHorizontally, verticalArrangement = Arrangement.spacedBy(14.dp)) {
                    Text(
                        text = "Your watchlist is empty. Add movies from your phone or TV and they sync automatically.",
                        style = MaterialTheme.typography.bodyLarge,
                        color = MsTextSecondary,
                        textAlign = TextAlign.Center
                    )
                    TvPrimaryButton(onClick = onBrowseMovies) {
                        Text("Browse Movies", color = MsTextPrimary, fontWeight = FontWeight.Bold)
                    }
                }
            }
        } else {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 152.dp),
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
                contentPadding = PaddingValues(top = 6.dp, bottom = 36.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(savedMovies, key = { "tvml_${it.id}" }, contentType = { "poster" }) { movie ->
                    MoviePosterCard(
                        title = movie.title,
                        posterUrl = movie.posterUrl,
                        rating = movie.rating,
                        badge = movie.vjName.ifBlank { null },
                        width = null,
                        onClick = { onMovieClick(movie) }
                    )
                }
            }
        }
    }
}

/**
 * TV Remote-friendly Search screen with a built-in D-pad on-screen keyboard on the left
 * and live Movies & TV Series results grid on the right (also supports hardware/IME keyboards).
 */
@Composable
fun TvSearchScreen(
    viewModel: AppViewModel,
    onMovieClick: (MovieDto) -> Unit,
    onSeriesClick: (SeriesDto) -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    var query by remember { mutableStateOf("") }

    fun updateQuery(next: String) {
        query = next
        viewModel.searchCatalog(next)
    }

    val keys = remember {
        listOf(
            listOf("A", "B", "C", "D", "E", "F"),
            listOf("G", "H", "I", "J", "K", "L"),
            listOf("M", "N", "O", "P", "Q", "R"),
            listOf("S", "T", "U", "V", "W", "X"),
            listOf("Y", "Z", "0", "1", "2", "3"),
            listOf("4", "5", "6", "7", "8", "9")
        )
    }

    Row(
        horizontalArrangement = Arrangement.spacedBy(24.dp),
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
            .padding(horizontal = 28.dp, vertical = 22.dp)
    ) {
        // Left: D-Pad Remote Keyboard + Text Input
        Column(
            verticalArrangement = Arrangement.spacedBy(12.dp),
            modifier = Modifier
                .width(310.dp)
                .fillMaxHeight()
                .clip(RoundedCornerShape(16.dp))
                .background(MsBgSecondary)
                .border(1.dp, MsBorder, RoundedCornerShape(16.dp))
                .padding(16.dp)
        ) {
            Text("Search", style = MaterialTheme.typography.headlineSmall, color = MsTextPrimary, fontWeight = FontWeight.Bold)

            OutlinedTextField(
                value = query,
                onValueChange = ::updateQuery,
                placeholder = { Text("Search all movies, series, VJ, Nollywood…", color = MsTextSecondary) },
                leadingIcon = { Icon(Icons.Filled.Search, contentDescription = null, tint = MsRed) },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = { viewModel.searchCatalog(query) }),
                shape = RoundedCornerShape(10.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = MsCardBg,
                    unfocusedContainerColor = MsCardBg,
                    focusedBorderColor = MsRed,
                    unfocusedBorderColor = MsBorder,
                    focusedTextColor = MsTextPrimary,
                    unfocusedTextColor = MsTextPrimary,
                    cursorColor = MsRed
                ),
                modifier = Modifier.fillMaxWidth()
            )

            // Action keys: Space, Backspace, Clear
            Row(horizontalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
                TvKeyButton(
                    onClick = { updateQuery("$query ") },
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(Icons.Filled.SpaceBar, contentDescription = "Space", tint = MsTextPrimary, modifier = Modifier.size(18.dp))
                }
                TvKeyButton(
                    onClick = { if (query.isNotEmpty()) updateQuery(query.dropLast(1)) },
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(Icons.AutoMirrored.Filled.Backspace, contentDescription = "Backspace", tint = MsTextPrimary, modifier = Modifier.size(18.dp))
                }
                TvKeyButton(
                    onClick = { updateQuery("") },
                    modifier = Modifier.weight(1f)
                ) {
                    Icon(Icons.Filled.Clear, contentDescription = "Clear", tint = MsRed, modifier = Modifier.size(18.dp))
                }
            }

            // Alphanumeric D-Pad grid
            Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                keys.forEach { row ->
                    Row(horizontalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                        row.forEach { ch ->
                            TvKeyButton(
                                onClick = { updateQuery(query + ch.lowercase()) },
                                modifier = Modifier.weight(1f)
                            ) {
                                Text(ch, color = MsTextPrimary, fontWeight = FontWeight.Bold)
                            }
                        }
                    }
                }
            }
        }

        // Right: Search Results / Quick Genres
        Column(modifier = Modifier.weight(1f).fillMaxHeight()) {
            if (query.isBlank()) {
                Text("Popular Genres", style = MaterialTheme.typography.titleLarge, color = MsTextPrimary, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(12.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                    items(state.catalog.genres.take(12), key = { "tvsq_${it.slug}" }) { g ->
                        TvFilterChip(label = g.name, selected = false, onClick = { updateQuery(g.name) })
                    }
                }
                Spacer(Modifier.height(22.dp))
                Text("Popular Right Now", style = MaterialTheme.typography.titleLarge, color = MsTextPrimary, fontWeight = FontWeight.Bold)
                Spacer(Modifier.height(12.dp))
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 142.dp),
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    verticalArrangement = Arrangement.spacedBy(18.dp),
                    modifier = Modifier.fillMaxSize()
                ) {
                    items(state.catalog.movies.take(16), key = { "tvsp_${it.id}" }) { movie ->
                        MoviePosterCard(
                            title = movie.title,
                            posterUrl = movie.posterUrl,
                            rating = movie.rating,
                            badge = movie.vjName.ifBlank { null },
                            width = null,
                            onClick = { onMovieClick(movie) }
                        )
                    }
                }
            } else if (state.isSearching) {
                Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                    CircularProgressIndicator(color = MsRed)
                }
            } else if (state.searchMovies.isEmpty() && state.searchSeries.isEmpty()) {
                Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize()) {
                    Text(
                        text = "No results found for \"$query\".",
                        style = MaterialTheme.typography.titleMedium,
                        color = MsTextSecondary
                    )
                }
            } else {
                Text(
                    text = "Results for \"$query\" (${state.searchMovies.size + state.searchSeries.size})",
                    style = MaterialTheme.typography.titleLarge,
                    color = MsTextPrimary,
                    fontWeight = FontWeight.Bold
                )
                Spacer(Modifier.height(14.dp))
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 142.dp),
                    horizontalArrangement = Arrangement.spacedBy(14.dp),
                    verticalArrangement = Arrangement.spacedBy(18.dp),
                    contentPadding = PaddingValues(bottom = 32.dp),
                    modifier = Modifier.fillMaxSize()
                ) {
                    items(state.searchMovies, key = { "tvr_m_${it.id}" }, contentType = { "poster" }) { movie ->
                        MoviePosterCard(
                            title = movie.title,
                            posterUrl = movie.posterUrl,
                            rating = movie.rating,
                            badge = movie.vjName.ifBlank { null },
                            width = null,
                            onClick = { onMovieClick(movie) }
                        )
                    }
                    items(state.searchSeries, key = { "tvr_s_${it.id}" }, contentType = { "poster" }) { show ->
                        MoviePosterCard(
                            title = show.title,
                            posterUrl = show.posterUrl,
                            rating = show.rating,
                            badge = "SERIES",
                            width = null,
                            onClick = { onSeriesClick(show) }
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun TvKeyButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    content: @Composable () -> Unit
) {
    Box(
        contentAlignment = Alignment.Center,
        modifier = modifier
            .height(40.dp)
            .tvFocusable(
                onClick = onClick,
                shape = TvKeyShape,
                focusedScale = 1.08f,
                focusedBorderColor = MsTextPrimary,
                unfocusedBorderColor = MsBorder
            )
            .background(MsCardBg, TvKeyShape)
    ) {
        content()
    }
}
