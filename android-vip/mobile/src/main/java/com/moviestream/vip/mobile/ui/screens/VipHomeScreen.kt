package com.moviestream.vip.mobile.ui.screens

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
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Settings
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.moviestream.vip.core.data.model.VidSrcMovieDto
import com.moviestream.vip.core.ui.theme.VipBgPrimary
import com.moviestream.vip.core.ui.theme.VipBorder
import com.moviestream.vip.core.ui.theme.VipCardBg
import com.moviestream.vip.core.ui.theme.VipGold
import com.moviestream.vip.core.ui.theme.VipHeroScrim
import com.moviestream.vip.core.ui.theme.VipTextPrimary
import com.moviestream.vip.core.ui.theme.VipTextSecondary
import com.moviestream.vip.mobile.viewmodel.VipMobileUiState

@Composable
fun VipHomeScreen(
    state: VipMobileUiState,
    onSelectCategory: (String) -> Unit,
    onSelectGenre: (String) -> Unit,
    onMovieClick: (VidSrcMovieDto) -> Unit,
    onQuickPlay: (VidSrcMovieDto) -> Unit,
    onLoadMore: () -> Unit,
    onOpenSubscription: () -> Unit,
    onOpenSettings: () -> Unit,
    onRetry: () -> Unit,
) {
    LazyVerticalGrid(
        columns = GridCells.Adaptive(minSize = 152.dp),
        modifier = Modifier
            .fillMaxSize()
            .background(VipBgPrimary),
        contentPadding = PaddingValues(bottom = 28.dp),
        horizontalArrangement = Arrangement.spacedBy(12.dp),
        verticalArrangement = Arrangement.spacedBy(14.dp),
    ) {
        // Minimal Clean Top Header
        item(span = { GridItemSpan(maxLineSpan) }) {
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .padding(horizontal = 16.dp, vertical = 14.dp),
                horizontalArrangement = Arrangement.SpaceBetween,
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column {
                    Text(
                        text = "MOVIESTREAM VIP",
                        color = VipGold,
                        fontWeight = FontWeight.ExtraBold,
                        fontSize = 18.sp,
                        letterSpacing = 1.2.sp,
                    )
                    Text(
                        text = if (state.isVipSubscriber) "Premium Active · Ad-Free Cinema" else "Premium Subscription Required",
                        color = VipTextSecondary,
                        fontSize = 12.sp,
                    )
                }
                Row(verticalAlignment = Alignment.CenterVertically) {
                    if (!state.isVipSubscriber) {
                        Surface(
                            color = VipGold,
                            shape = RoundedCornerShape(10.dp),
                            modifier = Modifier.clickable(onClick = onOpenSubscription),
                        ) {
                            Row(
                                modifier = Modifier.padding(horizontal = 10.dp, vertical = 6.dp),
                                verticalAlignment = Alignment.CenterVertically,
                            ) {
                                Icon(
                                    imageVector = Icons.Filled.WorkspacePremium,
                                    contentDescription = null,
                                    tint = Color(0xFF09090B),
                                    modifier = Modifier.size(16.dp),
                                )
                                Spacer(modifier = Modifier.width(4.dp))
                                Text(
                                    text = "Go VIP",
                                    color = Color(0xFF09090B),
                                    fontWeight = FontWeight.Bold,
                                    fontSize = 12.sp,
                                )
                            }
                        }
                        Spacer(modifier = Modifier.width(4.dp))
                    }
                    IconButton(onClick = onOpenSettings) {
                        Icon(
                            imageVector = Icons.Filled.Settings,
                            contentDescription = "Settings",
                            tint = VipTextPrimary,
                        )
                    }
                }
            }
        }

        // Featured Movie Hero Spotlight
        state.featuredMovie?.let { hero ->
            item(span = { GridItemSpan(maxLineSpan) }) {
                FeaturedMovieHero(
                    movie = hero,
                    isVipSubscriber = state.isVipSubscriber,
                    onWatchClick = {
                        if (state.isVipSubscriber) onQuickPlay(hero) else onOpenSubscription()
                    },
                    onDetailsClick = { onMovieClick(hero) },
                )
            }
        }

        // Category Selector (Trending / Popular / Top Rated / New Releases)
        item(span = { GridItemSpan(maxLineSpan) }) {
            LazyRow(
                contentPadding = PaddingValues(horizontal = 16.dp),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                items(state.categories, key = { it.id }) { cat ->
                    val selected = state.selectedCategory == cat.id
                    Surface(
                        color = if (selected) VipGold else VipCardBg,
                        shape = RoundedCornerShape(10.dp),
                        modifier = Modifier
                            .border(
                                width = 1.dp,
                                color = if (selected) VipGold else VipBorder,
                                shape = RoundedCornerShape(10.dp),
                            )
                            .clickable { onSelectCategory(cat.id) },
                    ) {
                        Text(
                            text = cat.label,
                            color = if (selected) Color(0xFF09090B) else VipTextPrimary,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            fontSize = 13.sp,
                            modifier = Modifier.padding(horizontal = 14.dp, vertical = 9.dp),
                        )
                    }
                }
            }
        }

        // Genre Filter Strip (Movies Only)
        if (state.genres.isNotEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 16.dp),
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                ) {
                    item(key = "all") {
                        GenreChip(
                            label = "All Genres",
                            selected = state.selectedGenre.isBlank(),
                            onClick = { if (state.selectedGenre.isNotBlank()) onSelectGenre(state.selectedGenre) },
                        )
                    }
                    items(state.genres, key = { it.slug }) { genre ->
                        GenreChip(
                            label = genre.name,
                            selected = state.selectedGenre == genre.slug,
                            onClick = { onSelectGenre(genre.slug) },
                        )
                    }
                }
            }
        }

        // Loading / Error States
        if (state.isCatalogLoading && state.movies.isEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .height(220.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    CircularProgressIndicator(color = VipGold)
                }
            }
        } else if (!state.catalogError.isNullOrBlank() && state.movies.isEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(24.dp),
                    horizontalAlignment = Alignment.CenterHorizontally,
                ) {
                    Text(text = state.catalogError, color = VipTextSecondary)
                    Spacer(modifier = Modifier.height(12.dp))
                    OutlinedButton(onClick = onRetry) {
                        Text("Retry", color = VipGold)
                    }
                }
            }
        }

        // Movies Poster Grid
        items(state.movies, key = { it.preferredMediaId }) { movie ->
            Box(modifier = Modifier.padding(horizontal = 8.dp)) {
                VipMoviePosterCard(
                    movie = movie,
                    onClick = { onMovieClick(movie) },
                )
            }
        }

        // Load More Pagination
        if (state.hasMorePages && state.movies.isNotEmpty()) {
            item(span = { GridItemSpan(maxLineSpan) }) {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(horizontal = 16.dp, vertical = 12.dp),
                    contentAlignment = Alignment.Center,
                ) {
                    OutlinedButton(
                        onClick = onLoadMore,
                        enabled = !state.isCatalogLoading,
                        shape = RoundedCornerShape(12.dp),
                    ) {
                        if (state.isCatalogLoading) {
                            CircularProgressIndicator(
                                color = VipGold,
                                strokeWidth = 2.dp,
                                modifier = Modifier.size(18.dp),
                            )
                        } else {
                            Text(text = "Load More Movies", color = VipGold)
                        }
                    }
                }
            }
        }
    }
}

@Composable
private fun FeaturedMovieHero(
    movie: VidSrcMovieDto,
    isVipSubscriber: Boolean,
    onWatchClick: () -> Unit,
    onDetailsClick: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = 16.dp)
            .height(250.dp)
            .clip(RoundedCornerShape(18.dp))
            .background(VipCardBg)
            .clickable(onClick = onDetailsClick),
    ) {
        AsyncImage(
            model = movie.backdropUrl ?: movie.posterUrl,
            contentDescription = movie.title,
            contentScale = ContentScale.Crop,
            modifier = Modifier.fillMaxSize(),
        )
        Box(
            modifier = Modifier
                .fillMaxSize()
                .background(VipHeroScrim),
        )
        Column(
            modifier = Modifier
                .align(Alignment.BottomStart)
                .padding(18.dp),
        ) {
            Row(verticalAlignment = Alignment.CenterVertically) {
                movie.year?.let {
                    Text(text = "$it", color = VipGold, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                }
                movie.rating?.takeIf { it > 0.0 }?.let { r ->
                    Spacer(modifier = Modifier.width(10.dp))
                    Icon(
                        imageVector = Icons.Filled.Star,
                        contentDescription = null,
                        tint = VipGold,
                        modifier = Modifier.size(14.dp),
                    )
                    Spacer(modifier = Modifier.width(3.dp))
                    Text(
                        text = String.format("%.1f", r),
                        color = VipTextPrimary,
                        fontSize = 12.sp,
                        fontWeight = FontWeight.SemiBold,
                    )
                }
            }
            Spacer(modifier = Modifier.height(6.dp))
            Text(
                text = movie.title,
                style = MaterialTheme.typography.headlineSmall,
                color = VipTextPrimary,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            Spacer(modifier = Modifier.height(12.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                Button(
                    onClick = onWatchClick,
                    colors = ButtonDefaults.buttonColors(
                        containerColor = VipGold,
                        contentColor = Color(0xFF09090B),
                    ),
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Icon(
                        imageVector = if (isVipSubscriber) Icons.Filled.PlayArrow else Icons.Filled.Lock,
                        contentDescription = null,
                        modifier = Modifier.size(18.dp),
                    )
                    Spacer(modifier = Modifier.width(6.dp))
                    Text(
                        text = if (isVipSubscriber) "Watch Movie" else "Unlock VIP",
                        fontWeight = FontWeight.Bold,
                    )
                }
                OutlinedButton(
                    onClick = onDetailsClick,
                    shape = RoundedCornerShape(10.dp),
                ) {
                    Text(text = "Details", color = VipTextPrimary)
                }
            }
        }
    }
}

@Composable
private fun GenreChip(
    label: String,
    selected: Boolean,
    onClick: () -> Unit,
) {
    Surface(
        color = if (selected) VipGold.copy(alpha = 0.2f) else VipCardBg,
        shape = RoundedCornerShape(8.dp),
        modifier = Modifier
            .border(
                width = 1.dp,
                color = if (selected) VipGold else VipBorder,
                shape = RoundedCornerShape(8.dp),
            )
            .clickable(onClick = onClick),
    ) {
        Text(
            text = label,
            color = if (selected) VipGold else VipTextSecondary,
            fontSize = 12.sp,
            fontWeight = if (selected) FontWeight.SemiBold else FontWeight.Normal,
            modifier = Modifier.padding(horizontal = 12.dp, vertical = 7.dp),
        )
    }
}

@Composable
fun VipMoviePosterCard(
    movie: VidSrcMovieDto,
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
) {
    Column(
        modifier = modifier
            .fillMaxWidth()
            .clickable(onClick = onClick),
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(RoundedCornerShape(12.dp))
                .background(VipCardBg)
                .border(1.dp, VipBorder, RoundedCornerShape(12.dp)),
        ) {
            AsyncImage(
                model = movie.posterUrl ?: movie.backdropUrl,
                contentDescription = movie.title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize(),
            )
            movie.rating?.takeIf { it > 0.0 }?.let { r ->
                Surface(
                    color = VipBgPrimary.copy(alpha = 0.84f),
                    shape = RoundedCornerShape(6.dp),
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .padding(6.dp),
                ) {
                    Row(
                        modifier = Modifier.padding(horizontal = 6.dp, vertical = 3.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(
                            imageVector = Icons.Filled.Star,
                            contentDescription = null,
                            tint = VipGold,
                            modifier = Modifier.size(11.dp),
                        )
                        Spacer(modifier = Modifier.width(3.dp))
                        Text(
                            text = String.format("%.1f", r),
                            color = VipTextPrimary,
                            fontSize = 11.sp,
                            fontWeight = FontWeight.SemiBold,
                        )
                    }
                }
            }
        }
        Spacer(modifier = Modifier.height(6.dp))
        Text(
            text = movie.title,
            color = VipTextPrimary,
            fontWeight = FontWeight.Medium,
            fontSize = 13.sp,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
        movie.year?.let { y ->
            Text(
                text = "$y",
                color = VipTextSecondary,
                fontSize = 11.sp,
            )
        }
    }
}
