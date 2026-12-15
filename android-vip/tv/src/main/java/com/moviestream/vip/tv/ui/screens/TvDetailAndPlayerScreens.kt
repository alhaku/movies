package com.moviestream.vip.tv.ui.screens

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.automirrored.filled.ArrowBack
import androidx.compose.material.icons.filled.Lock
import androidx.compose.material.icons.filled.PlayArrow
import androidx.compose.material.icons.filled.Shield
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.WorkspacePremium
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import coil.compose.AsyncImage
import com.moviestream.vip.core.data.model.VidSrcMovieDto
import com.moviestream.vip.core.ui.player.VipWebViewPlayer
import com.moviestream.vip.core.ui.theme.VipBgPrimary
import com.moviestream.vip.core.ui.theme.VipCardBg
import com.moviestream.vip.core.ui.theme.VipDanger
import com.moviestream.vip.core.ui.theme.VipGold
import com.moviestream.vip.core.ui.theme.VipTextPrimary
import com.moviestream.vip.core.ui.theme.VipTextSecondary
import com.moviestream.vip.tv.ui.components.TvActionButton

@Composable
fun TvMovieDetailScreen(
    movie: VidSrcMovieDto,
    isVipSubscriber: Boolean,
    isAuthorizing: Boolean,
    paywallMessage: String?,
    playbackError: String?,
    onBack: () -> Unit,
    onPlayMovie: () -> Unit,
    onUpgradeToVip: () -> Unit,
) {
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(VipBgPrimary),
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
                .background(
                    Brush.horizontalGradient(
                        colors = listOf(
                            VipBgPrimary.copy(alpha = 0.96f),
                            VipBgPrimary.copy(alpha = 0.78f),
                            VipBgPrimary.copy(alpha = 0.25f),
                        )
                    )
                ),
        )

        Column(
            modifier = Modifier
                .align(Alignment.CenterStart)
                .fillMaxWidth(0.66f)
                .padding(48.dp),
            verticalArrangement = Arrangement.spacedBy(14.dp),
        ) {
            TvActionButton(
                label = "Back",
                primary = false,
                icon = Icons.AutoMirrored.Filled.ArrowBack,
                onClick = onBack,
            )

            Spacer(modifier = Modifier.height(6.dp))

            Text(
                text = movie.title,
                style = MaterialTheme.typography.displaySmall,
                color = VipTextPrimary,
            )

            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                movie.year?.let { Text("$it", color = VipTextSecondary, fontSize = 15.sp) }
                movie.rating?.takeIf { it > 0.0 }?.let { r ->
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Icon(Icons.Filled.Star, contentDescription = null, tint = VipGold, modifier = Modifier.size(16.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text(String.format("%.1f", r), color = VipGold, fontWeight = FontWeight.Bold)
                    }
                }
                Surface(color = VipGold.copy(alpha = 0.16f), shape = RoundedCornerShape(6.dp)) {
                    Row(
                        modifier = Modifier.padding(horizontal = 8.dp, vertical = 4.dp),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Icon(Icons.Filled.Shield, contentDescription = null, tint = VipGold, modifier = Modifier.size(13.dp))
                        Spacer(modifier = Modifier.width(4.dp))
                        Text("Ad-Free Stream", color = VipGold, fontSize = 12.sp, fontWeight = FontWeight.SemiBold)
                    }
                }
            }

            if (movie.genres.isNotEmpty()) {
                Text(
                    text = movie.genres.joinToString(" · "),
                    color = VipGold,
                    fontSize = 13.sp,
                    fontWeight = FontWeight.Medium,
                )
            }

            if (movie.overview.isNotBlank()) {
                Text(
                    text = movie.overview,
                    color = VipTextSecondary,
                    fontSize = 15.sp,
                    lineHeight = 22.sp,
                )
            }

            Spacer(modifier = Modifier.height(6.dp))

            if (isVipSubscriber) {
                Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                    if (isAuthorizing) {
                        CircularProgressIndicator(color = VipGold, modifier = Modifier.size(32.dp))
                        Text("Preparing ad-free stream...", color = VipTextSecondary)
                    } else {
                        TvActionButton(
                            label = "Play Movie",
                            primary = true,
                            icon = Icons.Filled.PlayArrow,
                            onClick = onPlayMovie,
                        )
                    }
                }
            } else {
                Surface(
                    color = VipCardBg.copy(alpha = 0.9f),
                    shape = RoundedCornerShape(14.dp),
                    modifier = Modifier.border(1.dp, VipGold.copy(alpha = 0.6f), RoundedCornerShape(14.dp)),
                ) {
                    Column(
                        modifier = Modifier.padding(18.dp),
                        verticalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        Row(verticalAlignment = Alignment.CenterVertically) {
                            Icon(Icons.Filled.Lock, contentDescription = null, tint = VipGold)
                            Spacer(modifier = Modifier.width(8.dp))
                            Text(
                                text = "VIP Premium Subscription Required",
                                color = VipTextPrimary,
                                fontWeight = FontWeight.Bold,
                                fontSize = 16.sp,
                            )
                        }
                        Text(
                            text = paywallMessage
                                ?: "Only active MovieStream VIP subscribers can stream movies on Android TV.",
                            color = VipTextSecondary,
                            fontSize = 14.sp,
                        )
                        TvActionButton(
                            label = "Subscribe to VIP",
                            primary = true,
                            icon = Icons.Filled.WorkspacePremium,
                            onClick = onUpgradeToVip,
                        )
                    }
                }
            }

            if (!playbackError.isNullOrBlank()) {
                Text(text = playbackError, color = VipDanger, fontSize = 14.sp)
            }
        }
    }
}

@Composable
fun TvPlayerScreen(
    embedUrl: String?,
    movieTitle: String,
    isVipSubscriber: Boolean,
    onBack: () -> Unit,
    onUpgradeToVip: () -> Unit,
) {
    if (!isVipSubscriber || embedUrl.isNullOrBlank()) {
        Column(
            modifier = Modifier
                .fillMaxSize()
                .background(VipBgPrimary)
                .padding(48.dp),
            verticalArrangement = Arrangement.Center,
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            Text("VIP Subscription Required", style = MaterialTheme.typography.headlineMedium, color = VipTextPrimary)
            Spacer(modifier = Modifier.height(10.dp))
            Text("Activate a MovieStream VIP plan to stream movies ad-free.", color = VipTextSecondary)
            Spacer(modifier = Modifier.height(20.dp))
            Row(horizontalArrangement = Arrangement.spacedBy(14.dp)) {
                TvActionButton(label = "Subscribe to VIP", primary = true, onClick = onUpgradeToVip)
                TvActionButton(label = "Back", primary = false, onClick = onBack)
            }
        }
        return
    }

    VipWebViewPlayer(
        embedUrl = embedUrl,
        movieTitle = movieTitle,
        onBack = onBack,
        isTvMode = true,
    )
}
