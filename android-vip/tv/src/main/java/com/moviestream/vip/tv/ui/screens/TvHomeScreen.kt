package com.moviestream.vip.tv.ui.screens

import androidx.compose.foundation.background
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
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Star
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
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
import com.moviestream.vip.core.data.model.VidSrcMovieDto
import com.moviestream.vip.core.ui.theme.VipBgPrimary
import com.moviestream.vip.core.ui.theme.VipCardBg
import com.moviestream.vip.core.ui.theme.VipGold
import com.moviestream.vip.core.ui.theme.VipTextPrimary
import com.moviestream.vip.core.ui.theme.VipTextSecondary
import com.moviestream.vip.tv.ui.components.TvActionButton
import com.moviestream.vip.tv.ui.components.TvMoviePosterCard
import com.moviestream.vip.tv.viewmodel.VipTvUiState

@Composable
fun TvHomeScreen(
    state: VipTvUiState,
    onMovieFocused: (VidSrcMovieDto) -> Unit,
    onMovieSelected: (VidSrcMovieDto) -> Unit,
    onPlayMovie: (VidSrcMovieDto) -> Unit,
    onOpenSubscription: () -> Unit,
    onRetry: () -> Unit,
) {
    if (state.isLoadingRails && state.rails.isEmpty()) {
        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
            CircularProgressIndicator(color = VipGold)
        }
        return
    }

    if (!state.catalogError.isNullOrBlank() && state.rails.isEmpty()) {
        Column(
            modifier = Modifier.fillMaxSize(),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text(state.catalogError, color = VipTextSecondary, fontSize = 16.sp)
            Spacer(modifier = Modifier.height(16.dp))
            TvActionButton(label = "Retry", primary = true, onClick = onRetry)
        }
        return
    }

    LazyColumn(
        modifier = Modifier
            .fillMaxSize()
            .background(VipBgPrimary),
        contentPadding = PaddingValues(bottom = 36.dp),
        verticalArrangement = Arrangement.spacedBy(24.dp),
    ) {
        // Dynamic Cinematic Hero Banner reflecting currently focused VidSrc movie
        state.heroMovie?.let { hero ->
            item(key = "tv_hero") {
                Box(
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(start = 28.dp, end = 28.dp, top = 24.dp)
                        .height(270.dp)
                        .clip(RoundedCornerShape(18.dp))
                        .background(VipCardBg),
                ) {
                    AsyncImage(
                        model = hero.backdropUrl ?: hero.posterUrl,
                        contentDescription = hero.title,
                        contentScale = ContentScale.Crop,
                        modifier = Modifier.fillMaxSize(),
                    )
                    Box(
                        modifier = Modifier
                            .fillMaxSize()
                            .background(
                                Brush.horizontalGradient(
                                    colors = listOf(
                                        VipBgPrimary.copy(alpha = 0.94f),
                                        VipBgPrimary.copy(alpha = 0.55f),
                                        Color.Transparent,
                                    )
                                )
                            ),
                    )
                    Column(
                        modifier = Modifier
                            .align(Alignment.CenterStart)
                            .fillMaxWidth(0.62f)
                            .padding(28.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(12.dp),
                        ) {
                            Surface(color = VipGold.copy(alpha = 0.18f), shape = RoundedCornerShape(6.dp)) {
                                Row(
                                    modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                                    verticalAlignment = Alignment.CenterVertically,
                                ) {
                                    Icon(Icons.Filled.Shield, contentDescription = null, tint = VipGold, modifier = Modifier.size(13.dp))
                                    Spacer(modifier = Modifier.width(5.dp))
                                    Text("VIP AD-FREE", color = VipGold, fontSize = 11.sp, fontWeight = FontWeight.Bold)
                                }
                            }
                            hero.year?.let {
                                Text("$it", color = VipTextSecondary, fontSize = 13.sp, fontWeight = FontWeight.Medium)
                            }
                            hero.rating?.takeIf { it > 0.0 }?.let { r ->
                                Row(verticalAlignment = Alignment.CenterVertically) {
                                    Icon(Icons.Filled.Star, contentDescription = null, tint = VipGold, modifier = Modifier.size(14.dp))
                                    Spacer(modifier = Modifier.width(4.dp))
                                    Text(String.format("%.1f", r), color = VipGold, fontWeight = FontWeight.Bold, fontSize = 13.sp)
                                }
                            }
                        }

                        Text(
                            text = hero.title,
                            style = MaterialTheme.typography.displaySmall,
                            color = VipTextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis,
                        )

                        if (hero.overview.isNotBlank()) {
                            Text(
                                text = hero.overview,
                                color = VipTextSecondary,
                                fontSize = 13.sp,
                                maxLines = 2,
                                overflow = TextOverflow.Ellipsis,
                            )
                        }

                        Row(horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                            TvActionButton(
                                label = if (state.isVipSubscriber) "Play Movie" else "Unlock VIP",
                                primary = true,
                                icon = if (state.isVipSubscriber) Icons.Filled.PlayArrow else Icons.Filled.Lock,
                                onClick = {
                                    if (state.isVipSubscriber) onPlayMovie(hero) else onOpenSubscription()
                                },
                            )
                            TvActionButton(
                                label = "Details",
                                primary = false,
                                onClick = { onMovieSelected(hero) },
                            )
                        }
                    }
                }
            }
        }

        // VidSrc Movies-Only Horizontal Carousels
        items(state.rails, key = { it.id }) { rail ->
            Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                Text(
                    text = rail.title,
                    style = MaterialTheme.typography.titleLarge,
                    color = VipTextPrimary,
                    modifier = Modifier.padding(horizontal = 28.dp),
                )
                LazyRow(
                    contentPadding = PaddingValues(horizontal = 28.dp),
                    horizontalArrangement = Arrangement.spacedBy(16.dp),
                ) {
                    items(rail.movies, key = { "${rail.id}-${it.preferredMediaId}" }) { movie ->
                        TvMoviePosterCard(
                            movie = movie,
                            onFocused = { onMovieFocused(movie) },
                            onClick = { onMovieSelected(movie) },
                        )
                    }
                }
            }
        }
    }
}
