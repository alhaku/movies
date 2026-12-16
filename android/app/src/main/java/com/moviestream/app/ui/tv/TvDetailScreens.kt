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
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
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
import coil.compose.AsyncImage
import coil.request.ImageRequest
import com.moviestream.app.data.model.EpisodeDto
import com.moviestream.app.data.model.MovieDto
import com.moviestream.app.data.model.SeriesDto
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
fun TvMovieDetailScreen(
    slug: String,
    viewModel: AppViewModel,
    onBack: () -> Unit,
    onPlayMovie: (MovieDto) -> Unit,
    onMovieClick: (MovieDto) -> Unit,
    onOpenPlans: () -> Unit = {}
) {
    val state by viewModel.uiState.collectAsState()
    val localMovie = remember(state.catalog.movies, state.searchMovies, state.browseMovies, slug) {
        viewModel.findMovieBySlug(slug)
    }
    var remoteMovie by remember(slug) { mutableStateOf<MovieDto?>(null) }
    var isFetching by remember(slug) { mutableStateOf(localMovie == null) }

    LaunchedEffect(slug, localMovie) {
        if (localMovie == null) {
            isFetching = true
            viewModel.fetchMovieDetail(slug) { fetched ->
                remoteMovie = fetched
                isFetching = false
            }
        } else {
            isFetching = false
        }
    }

    val movie = localMovie ?: remoteMovie
    if (movie == null) {
        Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize().background(MsBgPrimary)) {
            if (isFetching) CircularProgressIndicator(color = MsRed)
            else TvSecondaryButton(onClick = onBack) { Text("Go Back", color = MsTextPrimary) }
        }
        return
    }

    val playFocusRequester = remember { FocusRequester() }
    LaunchedEffect(movie.id) { runCatching { playFocusRequester.requestFocus() } }

    val inList = movie.id in state.watchlistIds
    val similar = remember(state.catalog.movies, movie) {
        val gIds = movie.genres.map { it.id }.toSet()
        state.catalog.movies.filter { it.id != movie.id }
            .sortedByDescending { m -> m.genres.count { it.id in gIds } }
            .take(14)
    }
    val context = LocalContext.current

    LazyColumn(
        contentPadding = PaddingValues(bottom = 48.dp),
        verticalArrangement = Arrangement.spacedBy(26.dp),
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        item(key = "tv_md_hero") {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(410.dp)
                    .background(MsBgSecondary)
            ) {
                AsyncImage(
                    model = ImageRequest.Builder(context)
                        .data(movie.backdropUrl.ifBlank { movie.posterUrl })
                        .crossfade(true)
                        .build(),
                    contentDescription = movie.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.horizontalGradient(
                                0f to MsBgPrimary.copy(alpha = 0.96f),
                                0.62f to MsBgPrimary.copy(alpha = 0.78f),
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
                                0.72f to MsBgPrimary.copy(alpha = 0.5f),
                                1f to MsBgPrimary
                            )
                        )
                )

                Row(
                    verticalAlignment = Alignment.Bottom,
                    horizontalArrangement = Arrangement.spacedBy(24.dp),
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .padding(horizontal = 36.dp, vertical = 28.dp)
                ) {
                    AsyncImage(
                        model = movie.posterUrl,
                        contentDescription = movie.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .width(156.dp)
                            .aspectRatio(2f / 3f)
                            .clip(RoundedCornerShape(14.dp))
                            .border(1.5.dp, MsBorder, RoundedCornerShape(14.dp))
                    )

                    Column(modifier = Modifier.weight(1f)) {
                        Text(
                            text = movie.title,
                            style = MaterialTheme.typography.displaySmall,
                            color = MsTextPrimary,
                            fontWeight = FontWeight.Black,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                        Spacer(Modifier.height(8.dp))
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            if (movie.rating > 0.0) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Filled.Star, contentDescription = null, tint = MsGold, modifier = Modifier.size(16.dp))
                                    Spacer(Modifier.width(4.dp))
                                    Text(String.format(Locale.US, "%.1f", movie.rating), color = MsTextPrimary, fontWeight = FontWeight.Bold)
                                }
                            }
                            if (movie.releaseYear > 0) Text("${movie.releaseYear}", color = MsTextSecondary)
                            if (movie.durationMinutes > 0) Text("${movie.durationMinutes} min", color = MsTextSecondary)
                            if (movie.vjName.isNotBlank()) Text(movie.vjName, color = MsRed, fontWeight = FontWeight.Bold)
                        }
                        if (movie.genres.isNotEmpty()) {
                            Spacer(Modifier.height(8.dp))
                            Text(
                                text = movie.genres.joinToString(" · ") { it.name },
                                style = MaterialTheme.typography.labelLarge,
                                color = MsTextSecondary
                            )
                        }
                        if (movie.description.isNotBlank()) {
                            Spacer(Modifier.height(10.dp))
                            Text(
                                text = movie.description,
                                style = MaterialTheme.typography.bodyMedium,
                                color = MsTextSecondary,
                                maxLines = 4,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                        Spacer(Modifier.height(20.dp))
                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            TvPrimaryButton(
                                onClick = { onPlayMovie(movie) },
                                modifier = Modifier.focusRequester(playFocusRequester)
                            ) {
                                Icon(Icons.Filled.PlayArrow, contentDescription = null, tint = MsTextPrimary)
                                Spacer(Modifier.width(6.dp))
                                Text("Play Movie", color = MsTextPrimary, fontWeight = FontWeight.Bold)
                            }
                            TvSecondaryButton(onClick = { viewModel.toggleWatchlist(movie.id) }) {
                                Icon(
                                    imageVector = if (inList) Icons.Filled.Check else Icons.Filled.Add,
                                    contentDescription = null,
                                    tint = if (inList) MsRed else MsTextPrimary
                                )
                                Spacer(Modifier.width(6.dp))
                                Text(if (inList) "In My List" else "Add to My List", color = MsTextPrimary)
                            }
                            TvSecondaryButton(onClick = onBack) {
                                Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = null, tint = MsTextPrimary)
                                Spacer(Modifier.width(6.dp))
                                Text("Back", color = MsTextPrimary)
                            }
                        }
                    }
                }
            }
        }

        if (similar.isNotEmpty()) {
            item(key = "tv_md_similar") {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Text(
                        text = "More Like This",
                        style = MaterialTheme.typography.titleLarge,
                        color = MsTextPrimary,
                        fontWeight = FontWeight.Bold,
                        modifier = Modifier.padding(horizontal = 36.dp)
                    )
                    LazyRow(
                        contentPadding = PaddingValues(horizontal = 36.dp),
                        horizontalArrangement = Arrangement.spacedBy(16.dp)
                    ) {
                        items(similar, key = { "tvsim_${it.id}" }) { sim ->
                            MoviePosterCard(
                                title = sim.title,
                                posterUrl = sim.posterUrl,
                                rating = sim.rating,
                                badge = sim.vjName.ifBlank { null },
                                width = 152.dp,
                                onClick = { onMovieClick(sim) }
                            )
                        }
                    }
                }
            }
        }
    }
}

@Composable
fun TvSeriesDetailScreen(
    slug: String,
    viewModel: AppViewModel,
    onBack: () -> Unit,
    onPlayEpisode: (SeriesDto, EpisodeDto) -> Unit,
    onOpenPlans: () -> Unit = {}
) {
    val state by viewModel.uiState.collectAsState()
    val localSeries = remember(state.catalog.series, state.searchSeries, state.browseSeries, slug) {
        viewModel.findSeriesBySlug(slug)
    }
    var remoteSeries by remember(slug) { mutableStateOf<SeriesDto?>(null) }
    var isFetching by remember(slug) { mutableStateOf(localSeries == null || localSeries.episodes.isEmpty()) }

    LaunchedEffect(slug) {
        isFetching = true
        viewModel.fetchSeriesDetail(slug) { fetched ->
            if (fetched != null) remoteSeries = fetched
            isFetching = false
        }
    }

    val series = remoteSeries ?: localSeries
    if (series == null) {
        Box(contentAlignment = Alignment.Center, modifier = Modifier.fillMaxSize().background(MsBgPrimary)) {
            if (isFetching) CircularProgressIndicator(color = MsRed)
            else TvSecondaryButton(onClick = onBack) { Text("Go Back", color = MsTextPrimary) }
        }
        return
    }

    val seasons = remember(series.episodes) {
        series.episodes.map { it.seasonNumber }.distinct().sorted().ifEmpty { listOf(1) }
    }
    var selectedSeason by remember(seasons) { mutableIntStateOf(seasons.first()) }
    val seasonEpisodes = remember(series.episodes, selectedSeason) {
        series.episodes.filter { it.seasonNumber == selectedSeason }.sortedBy { it.episodeNumber }
    }
    val playFirstRequester = remember { FocusRequester() }
    LaunchedEffect(series.id) { runCatching { playFirstRequester.requestFocus() } }

    LazyColumn(
        contentPadding = PaddingValues(bottom = 48.dp),
        verticalArrangement = Arrangement.spacedBy(20.dp),
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        item(key = "tv_sd_hero") {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(340.dp)
                    .background(MsBgSecondary)
            ) {
                AsyncImage(
                    model = series.backdropUrl.ifBlank { series.posterUrl },
                    contentDescription = series.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.horizontalGradient(
                                0f to MsBgPrimary.copy(alpha = 0.96f),
                                0.65f to MsBgPrimary.copy(alpha = 0.72f),
                                1f to Color.Transparent
                            )
                        )
                )
                Column(
                    verticalArrangement = Arrangement.Bottom,
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth(0.72f)
                        .padding(horizontal = 36.dp, vertical = 26.dp)
                ) {
                    Text(
                        text = series.title,
                        style = MaterialTheme.typography.displaySmall,
                        color = MsTextPrimary,
                        fontWeight = FontWeight.Black,
                        maxLines = 2
                    )
                    if (series.description.isNotBlank()) {
                        Spacer(Modifier.height(8.dp))
                        Text(
                            text = series.description,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MsTextSecondary,
                            maxLines = 3,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                    Spacer(Modifier.height(16.dp))
                    Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        val firstEp = seasonEpisodes.firstOrNull()
                        if (firstEp != null) {
                            TvPrimaryButton(
                                onClick = { onPlayEpisode(series, firstEp) },
                                modifier = Modifier.focusRequester(playFirstRequester)
                            ) {
                                Icon(Icons.Filled.PlayArrow, contentDescription = null, tint = MsTextPrimary)
                                Spacer(Modifier.width(6.dp))
                                Text("Play S${firstEp.seasonNumber} E${firstEp.episodeNumber}", color = MsTextPrimary, fontWeight = FontWeight.Bold)
                            }
                        }
                        TvSecondaryButton(onClick = onBack) {
                            Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = null, tint = MsTextPrimary)
                            Spacer(Modifier.width(6.dp))
                            Text("Back", color = MsTextPrimary)
                        }
                    }
                }
            }
        }

        if (seasons.size > 1) {
            item(key = "tv_sd_seasons") {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 36.dp),
                    horizontalArrangement = Arrangement.spacedBy(10.dp)
                ) {
                    items(seasons, key = { "tvsea_$it" }) { season ->
                        TvFilterChip(
                            label = "Season $season",
                            selected = selectedSeason == season,
                            onClick = { selectedSeason = season }
                        )
                    }
                }
            }
        }

        item(key = "tv_sd_ep_header") {
            Text(
                text = "Episodes (${seasonEpisodes.size})",
                style = MaterialTheme.typography.titleLarge,
                color = MsTextPrimary,
                fontWeight = FontWeight.Bold,
                modifier = Modifier.padding(horizontal = 36.dp)
            )
        }

        items(seasonEpisodes, key = { "tvep_${it.id}" }) { ep ->
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(16.dp),
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 36.dp)
                    .tvFocusable(
                        onClick = { onPlayEpisode(series, ep) },
                        shape = RoundedCornerShape(14.dp),
                        focusedScale = 1.02f,
                        focusedBorderColor = MsRed,
                        unfocusedBorderColor = MsBorder
                    )
                    .background(MsCardBg, RoundedCornerShape(14.dp))
                    .padding(14.dp)
            ) {
                Box(
                    contentAlignment = Alignment.Center,
                    modifier = Modifier
                        .width(136.dp)
                        .aspectRatio(16f / 9f)
                        .clip(RoundedCornerShape(10.dp))
                        .background(MsBgSecondary)
                ) {
                    AsyncImage(
                        model = ep.thumbnailUrl.ifBlank { series.backdropUrl.ifBlank { series.posterUrl } },
                        contentDescription = ep.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .size(38.dp)
                            .clip(RoundedCornerShape(19.dp))
                            .background(MsRed.copy(alpha = 0.9f))
                    ) {
                        Icon(Icons.Filled.PlayArrow, contentDescription = "Play", tint = MsTextPrimary)
                    }
                }
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "S${ep.seasonNumber} E${ep.episodeNumber} · ${ep.title.ifBlank { "Episode ${ep.episodeNumber}" }}",
                        style = MaterialTheme.typography.titleMedium,
                        color = MsTextPrimary,
                        fontWeight = FontWeight.Bold,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis
                    )
                    if (ep.description.isNotBlank()) {
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = ep.description,
                            style = MaterialTheme.typography.bodySmall,
                            color = MsTextSecondary,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                if (ep.durationMinutes > 0) {
                    Text("${ep.durationMinutes}m", style = MaterialTheme.typography.labelMedium, color = MsTextSecondary)
                }
            }
        }
    }
}
