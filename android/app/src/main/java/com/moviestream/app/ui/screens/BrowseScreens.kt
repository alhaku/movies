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
import androidx.compose.foundation.layout.aspectRatio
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
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.FilterList
import androidx.compose.material.icons.outlined.Search
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.derivedStateOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.LocalSoftwareKeyboardController
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.moviestream.app.data.model.MovieDto
import com.moviestream.app.data.model.SeriesDto
import com.moviestream.app.ui.components.MoviePosterCard
import com.moviestream.app.ui.components.ShimmerBox
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsBgSecondary
import com.moviestream.app.ui.theme.MsBorder
import com.moviestream.app.ui.theme.MsCardBg
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsTextPrimary
import com.moviestream.app.ui.theme.MsTextSecondary
import com.moviestream.app.ui.viewmodel.AppViewModel

/**
 * Movie Stream — Movies Browse Screen
 * Synced with website `/movies` filters: Genres, Categories, VJs, Release Years, and Sort order,
 * backed by paginated `/api/mobile/catalog?type=movies`.
 */
@Composable
fun MoviesBrowseScreen(
    viewModel: AppViewModel,
    onMovieClick: (MovieDto) -> Unit,
    onSearchClick: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val gridState = rememberLazyGridState()
    var showAdvancedFilters by remember { mutableStateOf(false) }

    val hasActiveFilters = state.selectedMovieGenre != null ||
        state.selectedMovieCategory != null ||
        state.selectedMovieVj != null ||
        state.selectedMovieYear != null ||
        state.selectedMovieSort != "latest"

    val activeExtraFilterCount = listOfNotNull(
        state.selectedMovieCategory,
        state.selectedMovieVj,
        state.selectedMovieYear?.toString()
    ).size

    val shouldLoadMore by remember {
        derivedStateOf {
            val total = gridState.layoutInfo.totalItemsCount
            val lastVisible = gridState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            total > 0 && lastVisible >= total - 6
        }
    }

    LaunchedEffect(shouldLoadMore, state.hasMoreMovies, state.isLoadingMoreMovies) {
        if (shouldLoadMore && state.hasMoreMovies && !state.isLoadingMoreMovies) {
            viewModel.loadMoreMovies()
        }
    }

    val sortOptions = remember {
        listOf(
            "latest" to "Latest",
            "popular" to "Popular",
            "rating" to "Top Rated",
            "title" to "A–Z",
            "category" to "Category"
        )
    }

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        // Header
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 12.dp)
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "Movies",
                    style = MaterialTheme.typography.headlineLarge,
                    color = MsTextPrimary
                )
                val countLabel = if (state.catalog.totalMovies > 0 && !hasActiveFilters) {
                    "${state.catalog.totalMovies} titles available"
                } else {
                    "${state.browseMovies.size}${if (state.hasMoreMovies) "+" else ""} titles"
                }
                Text(
                    text = countLabel,
                    style = MaterialTheme.typography.labelMedium,
                    color = MsTextSecondary
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (showAdvancedFilters || activeExtraFilterCount > 0) MsRed.copy(alpha = 0.2f) else MsCardBg)
                        .border(
                            1.dp,
                            if (showAdvancedFilters || activeExtraFilterCount > 0) MsRed else MsBorder,
                            RoundedCornerShape(10.dp)
                        )
                        .clickable { showAdvancedFilters = !showAdvancedFilters }
                        .padding(horizontal = 10.dp, vertical = 7.dp)
                ) {
                    Icon(
                        imageVector = Icons.Filled.FilterList,
                        contentDescription = "Filters",
                        tint = if (showAdvancedFilters || activeExtraFilterCount > 0) MsRed else MsTextPrimary,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(
                        text = if (activeExtraFilterCount > 0) "Filters ($activeExtraFilterCount)" else "Filters",
                        style = MaterialTheme.typography.labelMedium,
                        color = MsTextPrimary,
                        fontWeight = FontWeight.SemiBold
                    )
                }
                Spacer(Modifier.width(4.dp))
                IconButton(onClick = onSearchClick) {
                    Icon(Icons.Outlined.Search, contentDescription = "Search", tint = MsTextPrimary)
                }
            }
        }

        // Genres strip
        if (state.catalog.genres.isNotEmpty()) {
            LazyRow(
                contentPadding = PaddingValues(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                item(key = "genre_all") {
                    BrowseFilterChip(
                        label = "All Genres",
                        selected = state.selectedMovieGenre == null,
                        onClick = { viewModel.selectMovieGenre(null) }
                    )
                }
                items(state.catalog.genres, key = { "g_${it.slug}" }) { g ->
                    val label = if (g.count > 0) "${g.name} (${g.count})" else g.name
                    BrowseFilterChip(
                        label = label,
                        selected = state.selectedMovieGenre.equals(g.slug, ignoreCase = true),
                        onClick = {
                            val next = if (state.selectedMovieGenre.equals(g.slug, ignoreCase = true)) null else g.slug
                            viewModel.selectMovieGenre(next)
                        }
                    )
                }
            }
            Spacer(Modifier.height(8.dp))
        }

        // Sort strip
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            items(sortOptions, key = { it.first }) { (key, label) ->
                BrowseFilterChip(
                    label = label,
                    selected = state.selectedMovieSort == key,
                    accentMuted = true,
                    onClick = { viewModel.selectMovieSort(key) }
                )
            }
        }

        // Expandable Categories, VJs & Release Years panel
        if (showAdvancedFilters) {
            Column(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 10.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(MsBgSecondary)
                    .border(1.dp, MsBorder, RoundedCornerShape(14.dp))
                    .padding(12.dp)
            ) {
                if (state.catalog.categories.isNotEmpty()) {
                    Text("Categories", style = MaterialTheme.typography.labelMedium, color = MsTextSecondary)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        item(key = "cat_all") {
                            BrowseFilterChip(
                                label = "All",
                                selected = state.selectedMovieCategory == null,
                                onClick = { viewModel.selectMovieCategory(null) }
                            )
                        }
                        items(state.catalog.categories, key = { "c_${it.slug}" }) { cat ->
                            val label = if (cat.count > 0) "${cat.name} (${cat.count})" else cat.name
                            BrowseFilterChip(
                                label = label,
                                selected = state.selectedMovieCategory.equals(cat.slug, ignoreCase = true),
                                onClick = {
                                    val next = if (state.selectedMovieCategory.equals(cat.slug, ignoreCase = true)) null else cat.slug
                                    viewModel.selectMovieCategory(next)
                                }
                            )
                        }
                    }
                }

                if (state.catalog.vjs.isNotEmpty()) {
                    Text("VJ Translators", style = MaterialTheme.typography.labelMedium, color = MsTextSecondary)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        item(key = "vj_all") {
                            BrowseFilterChip(
                                label = "All VJs",
                                selected = state.selectedMovieVj == null,
                                onClick = { viewModel.selectMovieVj(null) }
                            )
                        }
                        items(state.catalog.vjs.take(25), key = { "vj_${it.name}" }) { vj ->
                            val label = if (vj.movieCount > 0) "${vj.name} (${vj.movieCount})" else vj.name
                            BrowseFilterChip(
                                label = label,
                                selected = state.selectedMovieVj.equals(vj.name, ignoreCase = true),
                                onClick = {
                                    val next = if (state.selectedMovieVj.equals(vj.name, ignoreCase = true)) null else vj.name
                                    viewModel.selectMovieVj(next)
                                }
                            )
                        }
                    }
                }

                if (state.catalog.years.isNotEmpty()) {
                    Text("Release Year", style = MaterialTheme.typography.labelMedium, color = MsTextSecondary)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        item(key = "yr_all") {
                            BrowseFilterChip(
                                label = "All Years",
                                selected = state.selectedMovieYear == null,
                                onClick = { viewModel.selectMovieYear(null) }
                            )
                        }
                        items(state.catalog.years.take(25), key = { "yr_${it.year}" }) { yr ->
                            BrowseFilterChip(
                                label = "${yr.year}",
                                selected = state.selectedMovieYear == yr.year,
                                onClick = {
                                    val next = if (state.selectedMovieYear == yr.year) null else yr.year
                                    viewModel.selectMovieYear(next)
                                }
                            )
                        }
                    }
                }
            }
        }

        // Active Filter Summary Bar
        if (hasActiveFilters) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp)
            ) {
                val summary = buildList {
                    state.selectedMovieGenre?.let { add("Genre: $it") }
                    state.selectedMovieCategory?.let { add("Category: $it") }
                    state.selectedMovieVj?.let { add("VJ: $it") }
                    state.selectedMovieYear?.let { add("Year: $it") }
                    if (state.selectedMovieSort != "latest") add("Sort: ${state.selectedMovieSort}")
                }.joinToString(" · ")
                Text(
                    text = summary,
                    style = MaterialTheme.typography.labelSmall,
                    color = MsTextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                TextButton(
                    onClick = { viewModel.clearMovieFilters() },
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                ) {
                    Text("Clear All", color = MsRed, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                }
            }
        }

        Spacer(Modifier.height(6.dp))

        // Content Grid
        if (state.browseMovies.isEmpty() && (state.isLoadingMoreMovies || state.isLoadingCatalog)) {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 112.dp),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(9) {
                    Column {
                        ShimmerBox(
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(2f / 3f)
                                .clip(RoundedCornerShape(12.dp))
                        )
                        Spacer(Modifier.height(6.dp))
                        ShimmerBox(
                            modifier = Modifier
                                .fillMaxWidth(0.75f)
                                .height(12.dp)
                                .clip(RoundedCornerShape(4.dp))
                        )
                    }
                }
            }
        } else if (state.browseMovies.isEmpty()) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .fillMaxSize()
                    .padding(24.dp)
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = "No movies matched your selected filters.",
                        style = MaterialTheme.typography.titleMedium,
                        color = MsTextPrimary,
                        textAlign = TextAlign.Center
                    )
                    if (hasActiveFilters) {
                        Spacer(Modifier.height(10.dp))
                        TextButton(onClick = { viewModel.clearMovieFilters() }) {
                            Text("Reset Filters", color = MsRed, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        } else {
            LazyVerticalGrid(
                state = gridState,
                columns = GridCells.Adaptive(minSize = 112.dp),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 28.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(state.browseMovies, key = { it.id }) { movie ->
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
                            CircularProgressIndicator(color = MsRed, modifier = Modifier.size(28.dp))
                        }
                    }
                }
            }
        }
    }
}

/**
 * Movie Stream — TV Series Browse Screen
 * Synced with website `/series` filters: Genres, VJs, Release Years, and Sort order,
 * backed by paginated `/api/mobile/catalog?type=series`.
 */
@Composable
fun SeriesBrowseScreen(
    viewModel: AppViewModel,
    onSeriesClick: (SeriesDto) -> Unit,
    onSearchClick: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val gridState = rememberLazyGridState()
    var showAdvancedFilters by remember { mutableStateOf(false) }

    val hasActiveFilters = state.selectedSeriesGenre != null ||
        state.selectedSeriesVj != null ||
        state.selectedSeriesYear != null ||
        state.selectedSeriesSort != "latest"

    val activeExtraFilterCount = listOfNotNull(
        state.selectedSeriesVj,
        state.selectedSeriesYear?.toString()
    ).size

    val shouldLoadMore by remember {
        derivedStateOf {
            val total = gridState.layoutInfo.totalItemsCount
            val lastVisible = gridState.layoutInfo.visibleItemsInfo.lastOrNull()?.index ?: 0
            total > 0 && lastVisible >= total - 6
        }
    }

    LaunchedEffect(shouldLoadMore, state.hasMoreSeries, state.isLoadingMoreSeries) {
        if (shouldLoadMore && state.hasMoreSeries && !state.isLoadingMoreSeries) {
            viewModel.loadMoreSeries()
        }
    }

    val sortOptions = remember {
        listOf(
            "latest" to "Latest",
            "rating" to "Top Rated",
            "title" to "A–Z"
        )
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
            Column(modifier = Modifier.weight(1f)) {
                Text(
                    text = "TV Series",
                    style = MaterialTheme.typography.headlineLarge,
                    color = MsTextPrimary
                )
                val countLabel = if (state.catalog.totalSeries > 0 && !hasActiveFilters) {
                    "${state.catalog.totalSeries} series available"
                } else {
                    "${state.browseSeries.size}${if (state.hasMoreSeries) "+" else ""} series"
                }
                Text(
                    text = countLabel,
                    style = MaterialTheme.typography.labelMedium,
                    color = MsTextSecondary
                )
            }
            Row(verticalAlignment = Alignment.CenterVertically) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(10.dp))
                        .background(if (showAdvancedFilters || activeExtraFilterCount > 0) MsRed.copy(alpha = 0.2f) else MsCardBg)
                        .border(
                            1.dp,
                            if (showAdvancedFilters || activeExtraFilterCount > 0) MsRed else MsBorder,
                            RoundedCornerShape(10.dp)
                        )
                        .clickable { showAdvancedFilters = !showAdvancedFilters }
                        .padding(horizontal = 10.dp, vertical = 7.dp)
                ) {
                    Icon(
                        imageVector = Icons.Filled.FilterList,
                        contentDescription = "Filters",
                        tint = if (showAdvancedFilters || activeExtraFilterCount > 0) MsRed else MsTextPrimary,
                        modifier = Modifier.size(16.dp)
                    )
                    Spacer(Modifier.width(4.dp))
                    Text(
                        text = if (activeExtraFilterCount > 0) "Filters ($activeExtraFilterCount)" else "Filters",
                        style = MaterialTheme.typography.labelMedium,
                        color = MsTextPrimary,
                        fontWeight = FontWeight.SemiBold
                    )
                }
                Spacer(Modifier.width(4.dp))
                IconButton(onClick = onSearchClick) {
                    Icon(Icons.Outlined.Search, contentDescription = "Search", tint = MsTextPrimary)
                }
            }
        }

        if (state.catalog.genres.isNotEmpty()) {
            LazyRow(
                contentPadding = PaddingValues(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp)
            ) {
                item(key = "s_genre_all") {
                    BrowseFilterChip(
                        label = "All Genres",
                        selected = state.selectedSeriesGenre == null,
                        onClick = { viewModel.selectSeriesGenre(null) }
                    )
                }
                items(state.catalog.genres, key = { "sg_${it.slug}" }) { g ->
                    BrowseFilterChip(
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
            Spacer(Modifier.height(8.dp))
        }

        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(8.dp)
        ) {
            items(sortOptions, key = { it.first }) { (key, label) ->
                BrowseFilterChip(
                    label = label,
                    selected = state.selectedSeriesSort == key,
                    accentMuted = true,
                    onClick = { viewModel.selectSeriesSort(key) }
                )
            }
        }

        if (showAdvancedFilters) {
            Column(
                verticalArrangement = Arrangement.spacedBy(10.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 10.dp)
                    .clip(RoundedCornerShape(14.dp))
                    .background(MsBgSecondary)
                    .border(1.dp, MsBorder, RoundedCornerShape(14.dp))
                    .padding(12.dp)
            ) {
                val seriesVjs = remember(state.catalog.vjs) {
                    state.catalog.vjs.filter { it.seriesCount > 0 }.ifEmpty { state.catalog.vjs }
                }
                if (seriesVjs.isNotEmpty()) {
                    Text("VJ Translators", style = MaterialTheme.typography.labelMedium, color = MsTextSecondary)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        item(key = "svj_all") {
                            BrowseFilterChip(
                                label = "All VJs",
                                selected = state.selectedSeriesVj == null,
                                onClick = { viewModel.selectSeriesVj(null) }
                            )
                        }
                        items(seriesVjs.take(20), key = { "svj_${it.name}" }) { vj ->
                            BrowseFilterChip(
                                label = vj.name,
                                selected = state.selectedSeriesVj.equals(vj.name, ignoreCase = true),
                                onClick = {
                                    val next = if (state.selectedSeriesVj.equals(vj.name, ignoreCase = true)) null else vj.name
                                    viewModel.selectSeriesVj(next)
                                }
                            )
                        }
                    }
                }
                if (state.catalog.years.isNotEmpty()) {
                    Text("Release Year", style = MaterialTheme.typography.labelMedium, color = MsTextSecondary)
                    LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        item(key = "syr_all") {
                            BrowseFilterChip(
                                label = "All Years",
                                selected = state.selectedSeriesYear == null,
                                onClick = { viewModel.selectSeriesYear(null) }
                            )
                        }
                        items(state.catalog.years.take(20), key = { "syr_${it.year}" }) { yr ->
                            BrowseFilterChip(
                                label = "${yr.year}",
                                selected = state.selectedSeriesYear == yr.year,
                                onClick = {
                                    val next = if (state.selectedSeriesYear == yr.year) null else yr.year
                                    viewModel.selectSeriesYear(next)
                                }
                            )
                        }
                    }
                }
            }
        }

        if (hasActiveFilters) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.SpaceBetween,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 4.dp)
            ) {
                val summary = buildList {
                    state.selectedSeriesGenre?.let { add("Genre: $it") }
                    state.selectedSeriesVj?.let { add("VJ: $it") }
                    state.selectedSeriesYear?.let { add("Year: $it") }
                    if (state.selectedSeriesSort != "latest") add("Sort: ${state.selectedSeriesSort}")
                }.joinToString(" · ")
                Text(
                    text = summary,
                    style = MaterialTheme.typography.labelSmall,
                    color = MsTextSecondary,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier.weight(1f)
                )
                TextButton(
                    onClick = { viewModel.clearSeriesFilters() },
                    contentPadding = PaddingValues(horizontal = 8.dp, vertical = 2.dp)
                ) {
                    Text("Clear All", color = MsRed, style = MaterialTheme.typography.labelMedium, fontWeight = FontWeight.Bold)
                }
            }
        }

        Spacer(Modifier.height(6.dp))

        if (state.browseSeries.isEmpty() && (state.isLoadingMoreSeries || state.isLoadingCatalog)) {
            LazyVerticalGrid(
                columns = GridCells.Adaptive(minSize = 112.dp),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 8.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(9) {
                    Column {
                        ShimmerBox(
                            modifier = Modifier
                                .fillMaxWidth()
                                .aspectRatio(2f / 3f)
                                .clip(RoundedCornerShape(12.dp))
                        )
                        Spacer(Modifier.height(6.dp))
                        ShimmerBox(
                            modifier = Modifier
                                .fillMaxWidth(0.75f)
                                .height(12.dp)
                                .clip(RoundedCornerShape(4.dp))
                        )
                    }
                }
            }
        } else if (state.browseSeries.isEmpty()) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier
                    .fillMaxSize()
                    .padding(24.dp)
            ) {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text(
                        text = "No TV series matched your selected filters.",
                        style = MaterialTheme.typography.titleMedium,
                        color = MsTextPrimary,
                        textAlign = TextAlign.Center
                    )
                    if (hasActiveFilters) {
                        Spacer(Modifier.height(10.dp))
                        TextButton(onClick = { viewModel.clearSeriesFilters() }) {
                            Text("Reset Filters", color = MsRed, fontWeight = FontWeight.Bold)
                        }
                    }
                }
            }
        } else {
            LazyVerticalGrid(
                state = gridState,
                columns = GridCells.Adaptive(minSize = 112.dp),
                contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 28.dp),
                horizontalArrangement = Arrangement.spacedBy(10.dp),
                verticalArrangement = Arrangement.spacedBy(14.dp),
                modifier = Modifier.fillMaxSize()
            ) {
                items(state.browseSeries, key = { it.id }) { show ->
                    val epTotal = if (show.episodeCount > 0) show.episodeCount else show.episodes.size
                    val badgeText = when {
                        show.vjName.isNotBlank() -> show.vjName
                        epTotal > 0 -> "$epTotal EP"
                        else -> null
                    }
                    MoviePosterCard(
                        title = show.title,
                        posterUrl = show.posterUrl,
                        rating = show.rating,
                        badge = badgeText,
                        width = null,
                        onClick = { onSeriesClick(show) }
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
                            CircularProgressIndicator(color = MsRed, modifier = Modifier.size(28.dp))
                        }
                    }
                }
            }
        }
    }
}

/**
 * Movie Stream — Unified Search Screen
 * Finds movies and TV series across title, genre, category, VJ translator, cast, director, or year.
 */
@Composable
fun SearchScreen(
    viewModel: AppViewModel,
    onBack: () -> Unit,
    onMovieClick: (MovieDto) -> Unit,
    onSeriesClick: (SeriesDto) -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    var query by remember { mutableStateOf("") }
    var activeTab by remember { mutableIntStateOf(0) } // 0 = All, 1 = Movies, 2 = Series
    val keyboardController = LocalSoftwareKeyboardController.current

    Column(
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        // Search Bar Header
        Row(
            verticalAlignment = Alignment.CenterVertically,
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 8.dp, vertical = 10.dp)
        ) {
            IconButton(onClick = onBack) {
                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = MsTextPrimary)
            }
            OutlinedTextField(
                value = query,
                onValueChange = {
                    query = it
                    viewModel.searchCatalog(it)
                },
                placeholder = {
                    Text(
                        "Search all movies, series, VJ, genre, Nollywood…",
                        color = MsTextSecondary,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                },
                leadingIcon = {
                    Icon(Icons.Outlined.Search, contentDescription = null, tint = MsTextSecondary)
                },
                trailingIcon = {
                    if (query.isNotEmpty()) {
                        IconButton(onClick = {
                            query = ""
                            viewModel.searchCatalog("")
                        }) {
                            Icon(Icons.Filled.Close, contentDescription = "Clear", tint = MsTextSecondary)
                        }
                    }
                },
                singleLine = true,
                keyboardOptions = KeyboardOptions(imeAction = ImeAction.Search),
                keyboardActions = KeyboardActions(onSearch = {
                    keyboardController?.hide()
                    viewModel.searchCatalog(query)
                }),
                shape = RoundedCornerShape(12.dp),
                colors = OutlinedTextFieldDefaults.colors(
                    focusedContainerColor = MsCardBg,
                    unfocusedContainerColor = MsCardBg,
                    focusedBorderColor = MsRed,
                    unfocusedBorderColor = MsBorder,
                    focusedTextColor = MsTextPrimary,
                    unfocusedTextColor = MsTextPrimary,
                    cursorColor = MsRed
                ),
                modifier = Modifier
                    .weight(1f)
                    .padding(end = 8.dp)
            )
        }

        if (query.trim().isEmpty()) {
            // Quick discovery suggestions (Genres, VJs, Years)
            Column(
                verticalArrangement = Arrangement.spacedBy(16.dp),
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 16.dp, vertical = 8.dp)
            ) {
                Text(
                    text = "Quick Search by Genre, VJ or Year",
                    style = MaterialTheme.typography.titleMedium,
                    color = MsTextPrimary
                )

                if (state.catalog.genres.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Popular Genres", style = MaterialTheme.typography.labelMedium, color = MsTextSecondary)
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(state.catalog.genres.take(15), key = { "sq_g_${it.slug}" }) { g ->
                                BrowseFilterChip(
                                    label = g.name,
                                    selected = false,
                                    onClick = {
                                        query = g.name
                                        viewModel.searchCatalog(g.name)
                                    }
                                )
                            }
                        }
                    }
                }

                if (state.catalog.vjs.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Top VJs", style = MaterialTheme.typography.labelMedium, color = MsTextSecondary)
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(state.catalog.vjs.take(15), key = { "sq_vj_${it.name}" }) { vj ->
                                BrowseFilterChip(
                                    label = vj.name,
                                    selected = false,
                                    onClick = {
                                        query = vj.name
                                        viewModel.searchCatalog(vj.name)
                                    }
                                )
                            }
                        }
                    }
                }

                if (state.catalog.years.isNotEmpty()) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text("Release Years", style = MaterialTheme.typography.labelMedium, color = MsTextSecondary)
                        LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            items(state.catalog.years.take(12), key = { "sq_yr_${it.year}" }) { yr ->
                                BrowseFilterChip(
                                    label = "${yr.year}",
                                    selected = false,
                                    onClick = {
                                        val yrStr = "${yr.year}"
                                        query = yrStr
                                        viewModel.searchCatalog(yrStr)
                                    }
                                )
                            }
                        }
                    }
                }
            }
            return
        }

        // Result filter tabs (All / Movies / Series)
        val totalMovies = state.searchMovies.size
        val totalSeries = state.searchSeries.size
        Row(
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp, vertical = 4.dp)
        ) {
            BrowseFilterChip(
                label = "All (${totalMovies + totalSeries})",
                selected = activeTab == 0,
                onClick = { activeTab = 0 }
            )
            BrowseFilterChip(
                label = "Movies ($totalMovies)",
                selected = activeTab == 1,
                onClick = { activeTab = 1 }
            )
            BrowseFilterChip(
                label = "Series ($totalSeries)",
                selected = activeTab == 2,
                onClick = { activeTab = 2 }
            )
        }

        Spacer(Modifier.height(6.dp))

        if (state.isSearching) {
            Box(
                contentAlignment = Alignment.Center,
                modifier = Modifier.fillMaxSize()
            ) {
                CircularProgressIndicator(color = MsRed)
            }
        } else {
            val showMovies = activeTab == 0 || activeTab == 1
            val showSeries = activeTab == 0 || activeTab == 2
            val visibleMovies = if (showMovies) state.searchMovies else emptyList()
            val visibleSeries = if (showSeries) state.searchSeries else emptyList()

            if (visibleMovies.isEmpty() && visibleSeries.isEmpty()) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .fillMaxSize()
                        .padding(24.dp)
                ) {
                    Text(
                        text = "No movies or series found for \"$query\".\nTry a title, genre, VJ name, or release year.",
                        style = MaterialTheme.typography.bodyLarge,
                        color = MsTextSecondary,
                        textAlign = TextAlign.Center
                    )
                }
            } else {
                LazyVerticalGrid(
                    columns = GridCells.Adaptive(minSize = 112.dp),
                    contentPadding = PaddingValues(start = 16.dp, end = 16.dp, top = 6.dp, bottom = 28.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    verticalArrangement = Arrangement.spacedBy(14.dp),
                    modifier = Modifier.fillMaxSize()
                ) {
                    if (visibleMovies.isNotEmpty()) {
                        item(span = { GridItemSpan(maxLineSpan) }) {
                            Text(
                                text = "Movies (${visibleMovies.size})",
                                style = MaterialTheme.typography.titleMedium,
                                color = MsTextPrimary,
                                fontWeight = FontWeight.Bold
                            )
                        }
                        items(visibleMovies, key = { "sm_${it.id}" }) { movie ->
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

                    if (visibleSeries.isNotEmpty()) {
                        item(span = { GridItemSpan(maxLineSpan) }) {
                            Text(
                                text = "TV Series (${visibleSeries.size})",
                                style = MaterialTheme.typography.titleMedium,
                                color = MsTextPrimary,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier.padding(top = if (visibleMovies.isNotEmpty()) 8.dp else 0.dp)
                            )
                        }
                        items(visibleSeries, key = { "ss_${it.id}" }) { show ->
                            val epTotal = if (show.episodeCount > 0) show.episodeCount else show.episodes.size
                            MoviePosterCard(
                                title = show.title,
                                posterUrl = show.posterUrl,
                                rating = show.rating,
                                badge = show.vjName.ifBlank { if (epTotal > 0) "$epTotal EP" else null },
                                width = null,
                                onClick = { onSeriesClick(show) }
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun BrowseFilterChip(
    label: String,
    selected: Boolean,
    accentMuted: Boolean = false,
    onClick: () -> Unit
) {
    val bgColor = when {
        selected && accentMuted -> MsRed.copy(alpha = 0.22f)
        selected -> MsRed
        else -> MsCardBg
    }
    val borderColor = if (selected) MsRed else MsBorder
    Text(
        text = label,
        style = MaterialTheme.typography.labelMedium,
        color = if (selected) MsTextPrimary else MsTextSecondary,
        fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
        maxLines = 1,
        modifier = Modifier
            .clip(RoundedCornerShape(10.dp))
            .background(bgColor)
            .border(1.dp, borderColor, RoundedCornerShape(10.dp))
            .clickable(onClick = onClick)
            .padding(horizontal = 12.dp, vertical = 7.dp)
    )
}
