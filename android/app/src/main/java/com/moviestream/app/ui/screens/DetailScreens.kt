package com.moviestream.app.ui.screens

import android.content.Intent
import android.net.Uri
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
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Add
import androidx.compose.material.icons.filled.Check
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.DownloadDone
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.PlayCircle
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Tab
import androidx.compose.material3.TabRow
import androidx.compose.material3.TabRowDefaults
import androidx.compose.material3.TabRowDefaults.tabIndicatorOffset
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
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import coil.compose.AsyncImage
import com.moviestream.app.data.model.EpisodeDto
import com.moviestream.app.data.model.MovieDto
import com.moviestream.app.data.model.SeriesDto
import com.moviestream.app.ui.components.MoviePosterCard
import com.moviestream.app.ui.components.MovieRoomGradientButton
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsBgSecondary
import com.moviestream.app.ui.theme.MsBorder
import com.moviestream.app.ui.theme.MsCardBg
import com.moviestream.app.ui.theme.MsGold
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsSuccess
import com.moviestream.app.ui.theme.MsTextPrimary
import com.moviestream.app.ui.theme.MsTextSecondary
import com.moviestream.app.ui.viewmodel.AppViewModel
import java.util.Locale

/**
 * Screen D: Movie Details screen with backdrop, poster, IMDb rating, release year,
 * genres, description, gradient Play CTA, My List toggle, live Download status,
 * About metadata, Trailers, and Similar Movies.
 */
@Composable
fun MovieDetailScreen(
    slug: String,
    viewModel: AppViewModel,
    onBack: () -> Unit,
    onPlayMovie: (MovieDto) -> Unit,
    onMovieClick: (MovieDto) -> Unit,
    onOpenPlans: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val localMovie = remember(state.catalog.movies, state.searchMovies, state.browseMovies, slug) {
        viewModel.findMovieBySlug(slug)
    }
    var remoteMovie by remember(slug) { mutableStateOf<MovieDto?>(null) }
    var isFetchingRemote by remember(slug) { mutableStateOf(true) }

    LaunchedEffect(slug) {
        isFetchingRemote = true
        viewModel.fetchMovieDetail(slug) { fetched ->
            if (fetched != null) remoteMovie = fetched
            isFetchingRemote = false
        }
    }

    val movie = remember(localMovie, remoteMovie) {
        when {
            remoteMovie != null && localMovie != null -> remoteMovie!!.copy(
                posterUrl = remoteMovie!!.posterUrl.ifBlank { localMovie.posterUrl },
                backdropUrl = remoteMovie!!.backdropUrl.ifBlank { localMovie.backdropUrl },
                stillsUrl = remoteMovie!!.stillsUrl.ifBlank { localMovie.stillsUrl },
                vjName = remoteMovie!!.vjName.ifBlank { localMovie.vjName },
                genres = remoteMovie!!.genres.ifEmpty { localMovie.genres },
                categories = remoteMovie!!.categories.ifEmpty { localMovie.categories }
            )
            else -> remoteMovie ?: localMovie
        }
    }
    val context = LocalContext.current

    if (movie == null) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .fillMaxSize()
                .background(MsBgPrimary)
        ) {
            if (isFetchingRemote) {
                CircularProgressIndicator(color = MsRed)
            } else {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Movie not found", color = MsTextSecondary)
                    Spacer(Modifier.height(12.dp))
                    OutlinedButton(onClick = onBack) { Text("Go Back", color = MsTextPrimary) }
                }
            }
        }
        return
    }

    val inList = state.watchlistIds.contains(movie.id)
    val existingDownload = remember(state.downloads, movie.id) {
        state.downloads.firstOrNull { it.contentId == movie.id }
    }
    val similar = remember(state.catalog.movies, movie) {
        val genreIds = movie.genres.map { it.id }.toSet()
        state.catalog.movies
            .filter { it.id != movie.id }
            .sortedByDescending { m -> m.genres.count { it.id in genreIds } }
            .take(12)
    }

    var selectedTab by remember { mutableIntStateOf(0) }
    val tabs = listOf("About", "Trailers", "Similar")

    LazyColumn(
        contentPadding = PaddingValues(bottom = 32.dp),
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(340.dp)
                    .background(MsCardBg)
            ) {
                AsyncImage(
                    model = movie.backdropUrl.ifBlank { movie.posterUrl },
                    contentDescription = movie.title,
                    contentScale = ContentScale.Crop,
                    modifier = Modifier.fillMaxSize()
                )
                Box(
                    modifier = Modifier
                        .fillMaxSize()
                        .background(
                            Brush.verticalGradient(
                                colors = listOf(
                                    MsBgPrimary.copy(alpha = 0.55f),
                                    Color.Transparent,
                                    MsBgPrimary
                                )
                            )
                        )
                )

                IconButton(
                    onClick = onBack,
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .padding(12.dp)
                        .clip(CircleShape)
                        .background(MsBgPrimary.copy(alpha = 0.72f))
                ) {
                    Icon(
                        imageVector = Icons.AutoMirrored.Filled.ArrowBack,
                        contentDescription = "Back",
                        tint = MsTextPrimary
                    )
                }

                // Poster + Title overlay at bottom of backdrop
                Row(
                    verticalAlignment = Alignment.Bottom,
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 12.dp)
                ) {
                    AsyncImage(
                        model = movie.posterUrl,
                        contentDescription = movie.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier
                            .width(100.dp)
                            .aspectRatio(2f / 3f)
                            .clip(RoundedCornerShape(12.dp))
                            .border(1.dp, MsBorder, RoundedCornerShape(12.dp))
                    )
                    Spacer(Modifier.width(14.dp))
                    Column(modifier = Modifier.weight(1f)) {
                        if (movie.vjName.isNotBlank()) {
                            Text(
                                text = movie.vjName,
                                style = MaterialTheme.typography.labelSmall,
                                color = MsTextPrimary,
                                fontWeight = FontWeight.Bold,
                                modifier = Modifier
                                    .clip(RoundedCornerShape(5.dp))
                                    .background(MsRed)
                                    .padding(horizontal = 7.dp, vertical = 2.dp)
                            )
                            Spacer(Modifier.height(6.dp))
                        }
                        Text(
                            text = movie.title,
                            style = MaterialTheme.typography.headlineLarge,
                            color = MsTextPrimary,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                        Spacer(Modifier.height(6.dp))
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(8.dp)
                        ) {
                            if (movie.rating > 0) {
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(
                                        imageVector = Icons.Filled.Star,
                                        contentDescription = null,
                                        tint = MsGold,
                                        modifier = Modifier.size(15.dp)
                                    )
                                    Spacer(Modifier.width(3.dp))
                                    Text(
                                        text = "${String.format(Locale.US, "%.1f", movie.rating)}/10",
                                        style = MaterialTheme.typography.labelLarge,
                                        color = MsTextPrimary
                                    )
                                }
                            }
                            Text(
                                text = "${movie.releaseYear}",
                                style = MaterialTheme.typography.labelLarge,
                                color = MsTextSecondary
                            )
                            if (movie.durationMinutes > 0) {
                                Text(
                                    text = "${movie.durationMinutes}m",
                                    style = MaterialTheme.typography.labelLarge,
                                    color = MsTextSecondary
                                )
                            }
                        }
                        val genres = movie.genres.joinToString(" · ") { it.name }
                        if (genres.isNotBlank()) {
                            Spacer(Modifier.height(4.dp))
                            Text(
                                text = genres,
                                style = MaterialTheme.typography.labelMedium,
                                color = MsTextSecondary,
                                maxLines = 1,
                                overflow = TextOverflow.Ellipsis
                            )
                        }
                    }
                }
            }
        }

        item {
            Column(modifier = Modifier.padding(horizontal = 16.dp)) {
                if (movie.description.isNotBlank()) {
                    Text(
                        text = movie.description,
                        style = MaterialTheme.typography.bodyLarge,
                        color = MsTextSecondary
                    )
                    Spacer(Modifier.height(16.dp))
                }

                MovieRoomGradientButton(
                    onClick = { onPlayMovie(movie) },
                    height = 50.dp,
                    modifier = Modifier.fillMaxWidth()
                ) {
                    Icon(Icons.Filled.PlayArrow, contentDescription = null, tint = MsTextPrimary)
                    Spacer(Modifier.width(6.dp))
                    Text(
                        text = "Play Now",
                        style = MaterialTheme.typography.titleMedium,
                        fontWeight = FontWeight.Bold,
                        color = MsTextPrimary
                    )
                }

                Spacer(Modifier.height(10.dp))

                Row(
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.fillMaxWidth()
                ) {
                    OutlinedButton(
                        onClick = { viewModel.toggleWatchlist(movie) },
                        border = BorderStroke(1.dp, if (inList) MsRed else MsBorder),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .weight(1f)
                            .height(46.dp)
                    ) {
                        Icon(
                            imageVector = if (inList) Icons.Filled.Check else Icons.Filled.Add,
                            contentDescription = null,
                            tint = if (inList) MsRed else MsTextPrimary
                        )
                        Spacer(Modifier.width(6.dp))
                        Text(if (inList) "In My List" else "My List", color = MsTextPrimary)
                    }

                    val dlLabel = when (existingDownload?.status) {
                        "completed" -> "Downloaded"
                        "downloading" -> "${existingDownload.progressPercent}%"
                        "paused" -> "Paused"
                        else -> "Download"
                    }
                    OutlinedButton(
                        onClick = {
                            if (existingDownload?.status == "completed") {
                                onPlayMovie(movie)
                            } else {
                                viewModel.startDownloadForMovie(movie, onRequireSubscription = onOpenPlans)
                            }
                        },
                        border = BorderStroke(
                            1.dp,
                            if (existingDownload?.status == "completed") MsSuccess else MsBorder
                        ),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .weight(1f)
                            .height(46.dp)
                    ) {
                        Icon(
                            imageVector = if (existingDownload?.status == "completed") Icons.Filled.DownloadDone else Icons.Filled.Download,
                            contentDescription = null,
                            tint = if (existingDownload?.status == "completed") MsSuccess else MsTextPrimary
                        )
                        Spacer(Modifier.width(6.dp))
                        Text(dlLabel, color = MsTextPrimary)
                    }
                }
            }
        }

        item {
            Spacer(Modifier.height(18.dp))
            TabRow(
                selectedTabIndex = selectedTab,
                containerColor = MsBgPrimary,
                contentColor = MsTextPrimary,
                indicator = { tabPositions ->
                    TabRowDefaults.SecondaryIndicator(
                        modifier = Modifier.tabIndicatorOffset(tabPositions[selectedTab]),
                        color = MsRed
                    )
                },
                divider = { Box(Modifier.fillMaxWidth().height(1.dp).background(MsBorder)) }
            ) {
                tabs.forEachIndexed { index, title ->
                    Tab(
                        selected = selectedTab == index,
                        onClick = { selectedTab = index },
                        text = {
                            Text(
                                text = title,
                                color = if (selectedTab == index) MsTextPrimary else MsTextSecondary,
                                fontWeight = if (selectedTab == index) FontWeight.Bold else FontWeight.Normal
                            )
                        }
                    )
                }
            }
        }

        item {
            Spacer(Modifier.height(16.dp))
            when (selectedTab) {
                0 -> {
                    Column(
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                        modifier = Modifier.padding(horizontal = 16.dp)
                    ) {
                        if (movie.vjName.isNotBlank()) MetaInfoRow("Translated By", movie.vjName)
                        if (movie.director.isNotBlank()) MetaInfoRow("Director", movie.director)
                        if (movie.castMembers.isNotEmpty()) {
                            MetaInfoRow("Cast", movie.castMembers.take(10).joinToString(", "))
                        }
                        if (movie.country.isNotBlank()) MetaInfoRow("Country", movie.country)
                        MetaInfoRow("Age Rating", movie.ageRating.ifBlank { "PG-13" })
                        if (movie.qualities.isNotEmpty()) {
                            MetaInfoRow("Available Quality", movie.qualities.joinToString(" · "))
                        }
                        if (similar.isNotEmpty()) {
                            Spacer(Modifier.height(10.dp))
                            Text("Similar Movies", style = MaterialTheme.typography.titleLarge, color = MsTextPrimary)
                            Spacer(Modifier.height(4.dp))
                            LazyRow(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                                items(similar, key = { it.id }) { m ->
                                    MoviePosterCard(
                                        title = m.title,
                                        posterUrl = m.posterUrl,
                                        rating = m.rating,
                                        badge = m.vjName.ifBlank { null },
                                        onClick = { onMovieClick(m) }
                                    )
                                }
                            }
                        }
                    }
                }
                1 -> {
                    Column(modifier = Modifier.padding(horizontal = 16.dp)) {
                        if (movie.trailerUrl.isNotBlank()) {
                            Box(
                                modifier = Modifier
                                    .fillMaxWidth()
                                    .aspectRatio(16f / 9f)
                                    .clip(RoundedCornerShape(14.dp))
                                    .background(MsCardBg)
                                    .border(1.dp, MsBorder, RoundedCornerShape(14.dp))
                                    .clickable {
                                        runCatching {
                                            context.startActivity(
                                                Intent(Intent.ACTION_VIEW, Uri.parse(movie.trailerUrl))
                                            )
                                        }.onFailure {
                                            viewModel.showMessage("Could not open trailer link")
                                        }
                                    }
                            ) {
                                AsyncImage(
                                    model = movie.backdropUrl.ifBlank { movie.posterUrl },
                                    contentDescription = "Official Trailer",
                                    contentScale = ContentScale.Crop,
                                    modifier = Modifier.fillMaxSize()
                                )
                                Box(
                                    modifier = Modifier
                                        .fillMaxSize()
                                        .background(MsBgPrimary.copy(alpha = 0.48f))
                                )
                                Column(
                                    horizontalAlignment = Alignment.CenterHorizontally,
                                    modifier = Modifier.align(Alignment.Center)
                                ) {
                                    Icon(
                                        imageVector = Icons.Outlined.PlayCircle,
                                        contentDescription = "Play Trailer",
                                        tint = MsRed,
                                        modifier = Modifier.size(60.dp)
                                    )
                                    Spacer(Modifier.height(6.dp))
                                    Text("Watch Official Trailer", color = MsTextPrimary, fontWeight = FontWeight.Bold)
                                }
                            }
                        } else {
                            Text(
                                "No separate trailer is attached to this title. Tap Play Now above to watch the 2-minute free preview.",
                                style = MaterialTheme.typography.bodyMedium,
                                color = MsTextSecondary
                            )
                        }
                    }
                }
                2 -> {
                    if (similar.isEmpty()) {
                        Text(
                            "No similar titles found yet.",
                            color = MsTextSecondary,
                            modifier = Modifier.padding(horizontal = 16.dp)
                        )
                    } else {
                        LazyRow(
                            contentPadding = PaddingValues(horizontal = 16.dp),
                            horizontalArrangement = Arrangement.spacedBy(12.dp)
                        ) {
                            items(similar, key = { it.id }) { m ->
                                MoviePosterCard(
                                    title = m.title,
                                    posterUrl = m.posterUrl,
                                    rating = m.rating,
                                    badge = m.vjName.ifBlank { null },
                                    onClick = { onMovieClick(m) }
                                )
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * TV Series Details screen with Season switcher, Episode list, and per-episode Download actions.
 */
@Composable
fun SeriesDetailScreen(
    slug: String,
    viewModel: AppViewModel,
    onBack: () -> Unit,
    onPlayEpisode: (SeriesDto, EpisodeDto) -> Unit,
    onOpenPlans: () -> Unit
) {
    val state by viewModel.uiState.collectAsState()
    val localSeries = remember(state.catalog.series, state.searchSeries, state.browseSeries, slug) {
        viewModel.findSeriesBySlug(slug)
    }
    var remoteSeries by remember(slug) { mutableStateOf<SeriesDto?>(null) }
    var isFetchingRemote by remember(slug) { mutableStateOf(true) }

    LaunchedEffect(slug) {
        isFetchingRemote = true
        viewModel.fetchSeriesDetail(slug) { fetched ->
            if (fetched != null) remoteSeries = fetched
            isFetchingRemote = false
        }
    }

    val series = remember(localSeries, remoteSeries) {
        when {
            remoteSeries != null && localSeries != null -> remoteSeries!!.copy(
                posterUrl = remoteSeries!!.posterUrl.ifBlank { localSeries.posterUrl },
                backdropUrl = remoteSeries!!.backdropUrl.ifBlank { localSeries.backdropUrl },
                vjName = remoteSeries!!.vjName.ifBlank { localSeries.vjName },
                genre = remoteSeries!!.genre.ifBlank { localSeries.genre },
                episodes = remoteSeries!!.episodes.ifEmpty { localSeries.episodes }
            )
            else -> remoteSeries ?: localSeries
        }
    }

    if (series == null) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .fillMaxSize()
                .background(MsBgPrimary)
        ) {
            if (isFetchingRemote) {
                CircularProgressIndicator(color = MsRed)
            } else {
                Column(horizontalAlignment = Alignment.CenterHorizontally) {
                    Text("Series not found", color = MsTextSecondary)
                    Spacer(Modifier.height(12.dp))
                    OutlinedButton(onClick = onBack) { Text("Go Back", color = MsTextPrimary) }
                }
            }
        }
        return
    }

    val seasons = remember(series.episodes) {
        series.episodes.map { it.seasonNumber }.distinct().sorted().ifEmpty { listOf(1) }
    }
    var selectedSeason by remember(seasons) { mutableIntStateOf(seasons.first()) }
    val seasonEpisodes = remember(series.episodes, selectedSeason) {
        series.episodes.filter { it.seasonNumber == selectedSeason }
            .sortedBy { it.episodeNumber }
    }

    LazyColumn(
        contentPadding = PaddingValues(bottom = 32.dp),
        modifier = Modifier
            .fillMaxSize()
            .background(MsBgPrimary)
    ) {
        item {
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(300.dp)
                    .background(MsCardBg)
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
                            Brush.verticalGradient(
                                colors = listOf(MsBgPrimary.copy(alpha = 0.5f), Color.Transparent, MsBgPrimary)
                            )
                        )
                )
                IconButton(
                    onClick = onBack,
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .padding(12.dp)
                        .clip(CircleShape)
                        .background(MsBgPrimary.copy(alpha = 0.72f))
                ) {
                    Icon(Icons.AutoMirrored.Filled.ArrowBack, contentDescription = "Back", tint = MsTextPrimary)
                }

                Column(
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(16.dp)
                ) {
                    Text(series.title, style = MaterialTheme.typography.headlineLarge, color = MsTextPrimary)
                    Spacer(Modifier.height(4.dp))
                    Text(
                        text = "${series.releaseYear} · ${series.genre} · ${seasons.size} Season${if (seasons.size == 1) "" else "s"}",
                        style = MaterialTheme.typography.labelLarge,
                        color = MsTextSecondary
                    )
                }
            }
        }

        item {
            Column(modifier = Modifier.padding(horizontal = 16.dp)) {
                if (series.description.isNotBlank()) {
                    Text(series.description, style = MaterialTheme.typography.bodyLarge, color = MsTextSecondary)
                    Spacer(Modifier.height(14.dp))
                }
                seasonEpisodes.firstOrNull()?.let { firstEp ->
                    MovieRoomGradientButton(
                        onClick = { onPlayEpisode(series, firstEp) },
                        height = 48.dp,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        Icon(Icons.Filled.PlayArrow, contentDescription = null, tint = MsTextPrimary)
                        Spacer(Modifier.width(6.dp))
                        Text(
                            "Play S${firstEp.seasonNumber} E${firstEp.episodeNumber}",
                            fontWeight = FontWeight.Bold,
                            color = MsTextPrimary
                        )
                    }
                }
                Spacer(Modifier.height(18.dp))
                LazyRow(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    items(seasons) { sNum ->
                        val active = sNum == selectedSeason
                        Text(
                            text = "Season $sNum",
                            style = MaterialTheme.typography.labelLarge,
                            color = MsTextPrimary,
                            fontWeight = if (active) FontWeight.Bold else FontWeight.Medium,
                            modifier = Modifier
                                .clip(RoundedCornerShape(10.dp))
                                .background(if (active) MsRed else MsCardBg)
                                .border(1.dp, if (active) MsRed else MsBorder, RoundedCornerShape(10.dp))
                                .clickable { selectedSeason = sNum }
                                .padding(horizontal = 14.dp, vertical = 8.dp)
                        )
                    }
                }
                Spacer(Modifier.height(14.dp))
            }
        }

        if (isFetchingRemote && series.episodes.isEmpty()) {
            item {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.Center,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(vertical = 28.dp)
                ) {
                    CircularProgressIndicator(
                        color = MsRed,
                        modifier = Modifier.size(22.dp),
                        strokeWidth = 2.dp
                    )
                    Spacer(Modifier.width(12.dp))
                    Text(
                        text = "Loading episodes...",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MsTextSecondary
                    )
                }
            }
        }

        items(seasonEpisodes, key = { it.id }) { ep ->
            val epDl = state.downloads.firstOrNull { it.contentId == ep.id }
            Row(
                verticalAlignment = Alignment.CenterVertically,
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 6.dp)
                    .clip(RoundedCornerShape(12.dp))
                    .background(MsBgSecondary)
                    .border(1.dp, MsBorder, RoundedCornerShape(12.dp))
                    .clickable { onPlayEpisode(series, ep) }
                    .padding(10.dp)
            ) {
                Box(
                    modifier = Modifier
                        .width(124.dp)
                        .aspectRatio(16f / 9f)
                        .clip(RoundedCornerShape(8.dp))
                        .background(MsCardBg)
                ) {
                    AsyncImage(
                        model = ep.thumbnailUrl.ifBlank { series.backdropUrl },
                        contentDescription = ep.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize()
                    )
                    Icon(
                        imageVector = Icons.Outlined.PlayCircle,
                        contentDescription = null,
                        tint = MsTextPrimary,
                        modifier = Modifier
                            .align(Alignment.Center)
                            .size(30.dp)
                    )
                }
                Spacer(Modifier.width(12.dp))
                Column(modifier = Modifier.weight(1f)) {
                    Text(
                        text = "${ep.episodeNumber}. ${ep.title.ifBlank { "Episode ${ep.episodeNumber}" }}",
                        style = MaterialTheme.typography.titleMedium,
                        color = MsTextPrimary,
                        maxLines = 2,
                        overflow = TextOverflow.Ellipsis
                    )
                    Spacer(Modifier.height(3.dp))
                    Text(
                        text = "${ep.durationMinutes} min",
                        style = MaterialTheme.typography.labelMedium,
                        color = MsTextSecondary
                    )
                    if (ep.description.isNotBlank()) {
                        Spacer(Modifier.height(3.dp))
                        Text(
                            text = ep.description,
                            style = MaterialTheme.typography.bodyMedium,
                            color = MsTextSecondary,
                            maxLines = 2,
                            overflow = TextOverflow.Ellipsis
                        )
                    }
                }
                IconButton(
                    onClick = { viewModel.startDownloadForEpisode(series, ep, onRequireSubscription = onOpenPlans) }
                ) {
                    Icon(
                        imageVector = if (epDl?.status == "completed") Icons.Filled.DownloadDone else Icons.Outlined.Download,
                        contentDescription = "Download episode",
                        tint = if (epDl?.status == "completed") MsSuccess else MsTextSecondary
                    )
                }
            }
        }
    }
}

@Composable
private fun MetaInfoRow(label: String, value: String) {
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(MsBgSecondary)
            .border(1.dp, MsBorder, RoundedCornerShape(12.dp))
            .padding(12.dp)
    ) {
        Text(label, style = MaterialTheme.typography.labelMedium, color = MsTextSecondary)
        Spacer(Modifier.height(2.dp))
        Text(value, style = MaterialTheme.typography.bodyLarge, color = MsTextPrimary)
    }
}
