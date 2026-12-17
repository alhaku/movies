package com.moviestream.app.ui.components

import androidx.compose.animation.core.LinearEasing
import androidx.compose.animation.core.RepeatMode
import androidx.compose.animation.core.animateFloat
import androidx.compose.animation.core.infiniteRepeatable
import androidx.compose.animation.core.rememberInfiniteTransition
import androidx.compose.animation.core.tween
import androidx.compose.foundation.BorderStroke
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.RowScope
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.aspectRatio
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.lazy.LazyRow
import androidx.compose.foundation.lazy.items
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CardGiftcard
import androidx.compose.material.icons.filled.Close
import androidx.compose.material.icons.filled.Download
import androidx.compose.material.icons.filled.Home
import androidx.compose.material.icons.filled.Movie
import androidx.compose.material.icons.filled.Person
import androidx.compose.material.icons.filled.Star
import androidx.compose.material.icons.filled.Tv
import androidx.compose.material.icons.outlined.ChevronRight
import androidx.compose.material.icons.outlined.Download
import androidx.compose.material.icons.outlined.Home
import androidx.compose.material.icons.outlined.Movie
import androidx.compose.material.icons.outlined.Person
import androidx.compose.material.icons.outlined.Tv
import androidx.compose.material.icons.rounded.LocalMovies
import androidx.compose.material3.Button
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.IconButton
import androidx.compose.material3.MaterialTheme
import androidx.compose.material3.NavigationBar
import androidx.compose.material3.NavigationBarItem
import androidx.compose.material3.NavigationBarItemDefaults
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.OutlinedTextFieldDefaults
import androidx.compose.material3.Surface
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Brush
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.Dp
import androidx.compose.ui.unit.TextUnit
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.compose.ui.window.Dialog
import androidx.compose.ui.window.DialogProperties
import coil.compose.AsyncImage
import coil.request.CachePolicy
import coil.request.ImageRequest
import coil.size.Precision
import com.moviestream.app.R
import com.moviestream.app.data.model.MovieDto
import com.moviestream.app.ui.theme.MsBgPrimary
import com.moviestream.app.ui.theme.MsBgSecondary
import com.moviestream.app.ui.theme.MsBorder
import com.moviestream.app.ui.theme.MsCardBg
import com.moviestream.app.ui.theme.MsGold
import com.moviestream.app.ui.theme.MsRed
import com.moviestream.app.ui.theme.MsRedGradient
import com.moviestream.app.ui.theme.MsTextPrimary
import com.moviestream.app.ui.theme.MsTextSecondary
import com.moviestream.app.ui.tv.LocalIsTvMode
import com.moviestream.app.ui.tv.tvFocusable
import com.moviestream.app.util.ImageSizingPolicy
import com.moviestream.app.util.Validators
import java.util.Locale

private val PosterCardShape = RoundedCornerShape(12.dp)
private val PosterBadgeShape = RoundedCornerShape(6.dp)
private val PosterVjBadgeShape = RoundedCornerShape(5.dp)
private val PosterBottomScrimBrush = Brush.verticalGradient(
    colors = listOf(Color.Transparent, MsBgPrimary.copy(alpha = 0.82f))
)

fun formatUgx(amount: Int): String = Validators.formatUgx(amount)

/**
 * Movie Stream cinema emblem: vector obsidian dark-glass badge with crimson M film-ribbon
 * and luminous play triangle (matching the native splash screen & adaptive launcher icon).
 */
@Composable
fun MovieStreamPlayIcon(
    modifier: Modifier = Modifier,
    size: Dp = 64.dp
) {
    Image(
        painter = painterResource(id = R.drawable.ic_brand_logo),
        contentDescription = "Movie Stream logo",
        contentScale = ContentScale.Fit,
        modifier = modifier.size(size)
    )
}

/**
 * Movie Stream two-tone wordmark: "Movie" in crisp white, "Stream" in crimson red (#E50914).
 */
@Composable
fun MovieStreamWordmark(
    modifier: Modifier = Modifier,
    fontSize: TextUnit = 24.sp
) {
    Text(
        text = buildAnnotatedString {
            withStyle(SpanStyle(color = MsTextPrimary, fontWeight = FontWeight.Black)) {
                append("Movie")
            }
            withStyle(SpanStyle(color = MsRed, fontWeight = FontWeight.Black)) {
                append(" Stream")
            }
        },
        fontSize = fontSize,
        letterSpacing = (-0.5).sp,
        modifier = modifier
    )
}

/**
 * Signature Movie Stream crimson-gradient primary CTA button.
 */
@Composable
fun MovieRoomGradientButton(
    onClick: () -> Unit,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    height: Dp = 50.dp,
    shape: RoundedCornerShape = RoundedCornerShape(12.dp),
    content: @Composable RowScope.() -> Unit
) {
    Button(
        onClick = onClick,
        enabled = enabled,
        shape = shape,
        contentPadding = PaddingValues(0.dp),
        colors = ButtonDefaults.buttonColors(
            containerColor = Color.Transparent,
            disabledContainerColor = MsCardBg
        ),
        modifier = modifier.height(height)
    ) {
        Box(
            contentAlignment = Alignment.Center,
            modifier = Modifier
                .fillMaxSize()
                .background(
                    brush = if (enabled) MsRedGradient else Brush.horizontalGradient(listOf(MsCardBg, MsCardBg)),
                    shape = shape
                )
                .padding(horizontal = 16.dp)
        ) {
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.Center,
                content = content
            )
        }
    }
}

internal fun stableCoverCacheKey(cacheId: String?, title: String, posterUrl: String): String {
    val explicit = cacheId?.trim().orEmpty()
    if (explicit.isNotEmpty()) return "subject:$explicit:cover"
    val normalizedTitle = title.trim().lowercase(Locale.US).replace(Regex("[^a-z0-9]+"), "_")
    return if (normalizedTitle.isNotEmpty()) {
        "subject:$normalizedTitle:cover"
    } else {
        "subject:${posterUrl.hashCode()}:cover"
    }
}

@Composable
fun MoviePosterCard(
    title: String,
    posterUrl: String,
    rating: Double = 0.0,
    badge: String? = null,
    width: Dp? = 126.dp,
    cacheId: String? = null,
    onClick: () -> Unit
) {
    var isFocused by remember { mutableStateOf(false) }
    val isTvMode = LocalIsTvMode.current
    val context = LocalContext.current
    val density = LocalDensity.current.density
    val effectiveWidthDp = width?.value ?: 150f
    val (targetW, targetH) = remember(effectiveWidthDp, density, isTvMode) {
        ImageSizingPolicy.posterTargetPx(effectiveWidthDp, density, isTvMode)
    }
    val stableKey = remember(cacheId, title, posterUrl, targetW, targetH) {
        "${stableCoverCacheKey(cacheId, title, posterUrl)}:${targetW}x${targetH}"
    }
    val imageRequest = remember(posterUrl, stableKey, targetW, targetH, isTvMode) {
        ImageRequest.Builder(context)
            .data(posterUrl)
            .memoryCacheKey(stableKey)
            .diskCacheKey(stableKey)
            .size(targetW, targetH)
            .precision(Precision.INEXACT)
            .allowRgb565(isTvMode)
            .crossfade(!isTvMode)
            .memoryCachePolicy(CachePolicy.ENABLED)
            .diskCachePolicy(CachePolicy.ENABLED)
            .build()
    }

    val cardModifier = if (width != null) {
        Modifier.width(width)
    } else {
        Modifier.fillMaxWidth()
    }
    Column(
        modifier = cardModifier.tvFocusable(
            onClick = onClick,
            shape = PosterCardShape,
            focusedScale = 1.05f,
            focusedBorderColor = Color.Transparent,
            unfocusedBorderColor = Color.Transparent,
            onFocusedChange = { isFocused = it }
        )
    ) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .aspectRatio(2f / 3f)
                .clip(PosterCardShape)
                .background(MsCardBg)
                .border(
                    width = if (isFocused) 2.5.dp else 1.dp,
                    color = if (isFocused) MsTextPrimary else MsBorder,
                    shape = PosterCardShape
                )
        ) {
            AsyncImage(
                model = imageRequest,
                contentDescription = title,
                contentScale = ContentScale.Crop,
                modifier = Modifier.fillMaxSize()
            )
            // Subtle bottom gradient inside poster so badges stay legible
            Box(
                modifier = Modifier
                    .fillMaxWidth()
                    .height(48.dp)
                    .align(Alignment.BottomCenter)
                    .background(PosterBottomScrimBrush)
            )
            if (rating > 0.0) {
                val formattedRating = remember(rating) { String.format(Locale.US, "%.1f", rating) }
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .align(Alignment.TopStart)
                        .padding(6.dp)
                        .clip(PosterBadgeShape)
                        .background(MsBgPrimary.copy(alpha = 0.88f))
                        .border(0.5.dp, MsBorder, PosterBadgeShape)
                        .padding(horizontal = 5.dp, vertical = 2.dp)
                ) {
                    Icon(
                        imageVector = Icons.Filled.Star,
                        contentDescription = null,
                        tint = MsGold,
                        modifier = Modifier.size(11.dp)
                    )
                    Spacer(Modifier.width(2.dp))
                    Text(
                        text = formattedRating,
                        style = MaterialTheme.typography.labelSmall,
                        color = MsTextPrimary,
                        fontWeight = FontWeight.Bold
                    )
                }
            }
            if (!badge.isNullOrBlank()) {
                Text(
                    text = badge,
                    style = MaterialTheme.typography.labelSmall,
                    color = MsTextPrimary,
                    fontWeight = FontWeight.Bold,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                    modifier = Modifier
                        .align(Alignment.BottomStart)
                        .padding(6.dp)
                        .clip(PosterVjBadgeShape)
                        .background(MsRed)
                        .padding(horizontal = 6.dp, vertical = 2.dp)
                )
            }
        }
        Spacer(Modifier.height(6.dp))
        Text(
            text = title,
            style = MaterialTheme.typography.labelLarge,
            color = MsTextPrimary,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis
        )
    }
}

@Composable
fun ShimmerBox(modifier: Modifier = Modifier) {
    // On low-memory Android TV devices, render a crisp static placeholder to avoid running
    // multiple simultaneous 60fps infinite alpha animations while loading posters.
    if (LocalIsTvMode.current) {
        Box(modifier = modifier.background(MsCardBg.copy(alpha = 0.65f)))
        return
    }
    val transition = rememberInfiniteTransition(label = "shimmer")
    val alpha by transition.animateFloat(
        initialValue = 0.35f,
        targetValue = 0.75f,
        animationSpec = infiniteRepeatable(
            animation = tween(850, easing = LinearEasing),
            repeatMode = RepeatMode.Reverse
        ),
        label = "shimmerAlpha"
    )
    Box(
        modifier = modifier
            .background(MsCardBg.copy(alpha = alpha))
    )
}

@Composable
fun PosterSkeletonRow(modifier: Modifier = Modifier) {
    Column(modifier = modifier.fillMaxWidth()) {
        ShimmerBox(
            modifier = Modifier
                .padding(horizontal = 16.dp)
                .width(140.dp)
                .height(20.dp)
                .clip(RoundedCornerShape(6.dp))
        )
        Spacer(Modifier.height(10.dp))
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp),
            userScrollEnabled = false
        ) {
            items(4) {
                Column(modifier = Modifier.width(126.dp)) {
                    ShimmerBox(
                        modifier = Modifier
                            .fillMaxWidth()
                            .aspectRatio(2f / 3f)
                            .clip(RoundedCornerShape(12.dp))
                    )
                    Spacer(Modifier.height(6.dp))
                    ShimmerBox(
                        modifier = Modifier
                            .width(96.dp)
                            .height(14.dp)
                            .clip(RoundedCornerShape(4.dp))
                    )
                }
            }
        }
    }
}

@Composable
fun MovieRowSection(
    title: String,
    movies: List<MovieDto>,
    onSeeAll: (() -> Unit)? = null,
    onMovieClick: (MovieDto) -> Unit
) {
    if (movies.isEmpty()) return
    Column(modifier = Modifier.fillMaxWidth()) {
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 16.dp),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween
        ) {
            Text(
                text = title,
                style = MaterialTheme.typography.titleLarge,
                color = MsTextPrimary,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
                modifier = Modifier.weight(1f)
            )
            if (onSeeAll != null) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier
                        .clip(RoundedCornerShape(6.dp))
                        .clickable(onClick = onSeeAll)
                        .padding(horizontal = 4.dp, vertical = 4.dp)
                ) {
                    Text(
                        text = "See All",
                        style = MaterialTheme.typography.labelMedium,
                        color = MsRed,
                        fontWeight = FontWeight.SemiBold
                    )
                    Icon(
                        imageVector = Icons.Outlined.ChevronRight,
                        contentDescription = null,
                        tint = MsRed,
                        modifier = Modifier.size(16.dp)
                    )
                }
            }
        }
        Spacer(Modifier.height(10.dp))
        LazyRow(
            contentPadding = PaddingValues(horizontal = 16.dp),
            horizontalArrangement = Arrangement.spacedBy(12.dp)
        ) {
            items(movies, key = { it.id }, contentType = { "poster" }) { movie ->
                MoviePosterCard(
                    title = movie.title,
                    posterUrl = movie.posterUrl,
                    rating = movie.rating,
                    badge = movie.vjName.ifBlank { null },
                    onClick = { onMovieClick(movie) }
                )
            }
        }
    }
}

enum class BottomTab(
    val route: String,
    val label: String,
    val selectedIcon: ImageVector,
    val unselectedIcon: ImageVector
) {
    Home("home", "Home", Icons.Filled.Home, Icons.Outlined.Home),
    Movies("movies", "Movies", Icons.Filled.Movie, Icons.Outlined.Movie),
    Series("series", "Series", Icons.Filled.Tv, Icons.Outlined.Tv),
    Downloads("downloads", "Downloads", Icons.Filled.Download, Icons.Outlined.Download),
    Profile("profile", "Profile", Icons.Filled.Person, Icons.Outlined.Person)
}

@Composable
fun MovieStreamBottomBar(
    currentRoute: String?,
    onSelect: (BottomTab) -> Unit
) {
    Column(modifier = Modifier.fillMaxWidth()) {
        Box(
            modifier = Modifier
                .fillMaxWidth()
                .height(1.dp)
                .background(MsBorder)
        )
        NavigationBar(
            containerColor = MsBgPrimary,
            tonalElevation = 0.dp
        ) {
            BottomTab.entries.forEach { tab ->
                val selected = currentRoute == tab.route
                NavigationBarItem(
                    selected = selected,
                    onClick = { onSelect(tab) },
                    icon = {
                        Icon(
                            imageVector = if (selected) tab.selectedIcon else tab.unselectedIcon,
                            contentDescription = tab.label,
                            tint = if (selected) MsRed else MsTextSecondary
                        )
                    },
                    label = {
                        Text(
                            text = tab.label,
                            style = MaterialTheme.typography.labelSmall,
                            fontWeight = if (selected) FontWeight.Bold else FontWeight.Medium,
                            color = if (selected) MsRed else MsTextSecondary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    },
                    colors = NavigationBarItemDefaults.colors(
                        indicatorColor = MsRed.copy(alpha = 0.14f),
                        selectedIconColor = MsRed,
                        unselectedIconColor = MsTextSecondary,
                        selectedTextColor = MsRed,
                        unselectedTextColor = MsTextSecondary
                    )
                )
            }
        }
    }
}

/**
 * Screen H: Subscription Expiry Popup displayed when a non-subscriber reaches the
 * backend-enforced 2-minute free viewing limit OR when promotional access expires.
 */
@Composable
fun SubscriptionRequiredDialog(
    title: String? = null,
    variant: String = "preview-ended",
    onViewPlans: () -> Unit,
    onMaybeLater: () -> Unit
) {
    val isPromoExpired = variant == "promo-expired"
    Dialog(
        onDismissRequest = onMaybeLater,
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            shape = RoundedCornerShape(20.dp),
            color = MsBgSecondary,
            border = BorderStroke(1.dp, MsRed.copy(alpha = 0.6f)),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp)
        ) {
            Box(
                modifier = Modifier
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(MsRed.copy(alpha = 0.14f), MsBgSecondary)
                        )
                    )
                    .padding(22.dp)
            ) {
                IconButton(
                    onClick = onMaybeLater,
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .size(32.dp)
                ) {
                    Icon(
                        imageVector = Icons.Filled.Close,
                        contentDescription = "Close",
                        tint = MsTextSecondary
                    )
                }

                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 8.dp)
                ) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .size(66.dp)
                            .clip(RoundedCornerShape(18.dp))
                            .background(MsCardBg)
                            .border(1.5.dp, MsRed, RoundedCornerShape(18.dp))
                    ) {
                        Icon(
                            imageVector = Icons.Rounded.LocalMovies,
                            contentDescription = null,
                            tint = MsRed,
                            modifier = Modifier.size(34.dp)
                        )
                    }

                    Spacer(Modifier.height(16.dp))

                    Text(
                        text = buildAnnotatedString {
                            if (isPromoExpired) {
                                withStyle(SpanStyle(color = MsTextPrimary)) {
                                    append("Your Promotional Access\n")
                                }
                                withStyle(SpanStyle(color = MsRed)) {
                                    append("Has Expired")
                                }
                            } else {
                                withStyle(SpanStyle(color = MsTextPrimary)) {
                                    append("Your Free Preview\n")
                                }
                                withStyle(SpanStyle(color = MsRed)) {
                                    append("Has Ended")
                                }
                            }
                        },
                        style = MaterialTheme.typography.headlineMedium,
                        fontWeight = FontWeight.ExtraBold,
                        textAlign = TextAlign.Center
                    )

                    Spacer(Modifier.height(10.dp))

                    Text(
                        text = if (isPromoExpired) {
                            "Subscribe to continue enjoying premium movies and exclusive content on Movie Stream."
                        } else {
                            "Your 2-minute free viewing time has ended. Subscribe to Movie Stream for unlimited HD movies, series, and offline downloads."
                        },
                        style = MaterialTheme.typography.bodyMedium,
                        color = MsTextSecondary,
                        textAlign = TextAlign.Center
                    )

                    if (!title.isNullOrBlank()) {
                        Spacer(Modifier.height(8.dp))
                        Text(
                            text = "Continue watching \"$title\" without limits",
                            style = MaterialTheme.typography.labelLarge,
                            color = MsTextPrimary,
                            maxLines = 1,
                            overflow = TextOverflow.Ellipsis
                        )
                    }

                    Spacer(Modifier.height(22.dp))

                    MovieRoomGradientButton(
                        onClick = onViewPlans,
                        modifier = Modifier.fillMaxWidth(),
                        height = 50.dp
                    ) {
                        Text(
                            text = if (isPromoExpired) "Subscribe Now" else "View Subscription Plans",
                            style = MaterialTheme.typography.titleMedium,
                            color = MsTextPrimary,
                            fontWeight = FontWeight.Bold
                        )
                    }

                    Spacer(Modifier.height(10.dp))

                    OutlinedButton(
                        onClick = onMaybeLater,
                        border = BorderStroke(1.dp, MsBorder),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(48.dp)
                    ) {
                        Text(
                            text = "Maybe Later",
                            style = MaterialTheme.typography.labelLarge,
                            color = MsTextPrimary
                        )
                    }
                }
            }
        }
    }
}

/**
 * One-time Welcome Promo Code popup displayed after registration on first home load.
 * Never pre-fills or auto-applies any promo code; users must enter a code manually or Skip.
 */
@Composable
fun WelcomePromoDialog(
    isSubmitting: Boolean,
    errorMessage: String? = null,
    onRedeem: (String) -> Unit,
    onSkip: () -> Unit
) {
    var codeInput by remember { mutableStateOf("") }
    var localError by remember(errorMessage) { mutableStateOf(errorMessage) }

    Dialog(
        onDismissRequest = { if (!isSubmitting) onSkip() },
        properties = DialogProperties(usePlatformDefaultWidth = false)
    ) {
        Surface(
            shape = RoundedCornerShape(20.dp),
            color = MsBgSecondary,
            border = BorderStroke(1.dp, MsRed.copy(alpha = 0.55f)),
            modifier = Modifier
                .fillMaxWidth()
                .padding(horizontal = 20.dp)
        ) {
            Box(
                modifier = Modifier
                    .background(
                        Brush.verticalGradient(
                            colors = listOf(MsRed.copy(alpha = 0.14f), MsBgSecondary)
                        )
                    )
                    .padding(22.dp)
            ) {
                IconButton(
                    onClick = { if (!isSubmitting) onSkip() },
                    modifier = Modifier
                        .align(Alignment.TopEnd)
                        .size(32.dp)
                ) {
                    Icon(
                        imageVector = Icons.Filled.Close,
                        contentDescription = "Skip",
                        tint = MsTextSecondary
                    )
                }

                Column(
                    horizontalAlignment = Alignment.CenterHorizontally,
                    modifier = Modifier
                        .fillMaxWidth()
                        .padding(top = 8.dp)
                ) {
                    Box(
                        contentAlignment = Alignment.Center,
                        modifier = Modifier
                            .size(64.dp)
                            .clip(RoundedCornerShape(16.dp))
                            .background(MsCardBg)
                            .border(1.5.dp, MsRed, RoundedCornerShape(16.dp))
                    ) {
                        Icon(
                            imageVector = Icons.Filled.CardGiftcard,
                            contentDescription = null,
                            tint = MsGold,
                            modifier = Modifier.size(32.dp)
                        )
                    }

                    Spacer(Modifier.height(14.dp))

                    Text(
                        text = "Welcome to Movie Stream!",
                        style = MaterialTheme.typography.headlineMedium,
                        fontWeight = FontWeight.ExtraBold,
                        color = MsTextPrimary,
                        textAlign = TextAlign.Center
                    )

                    Spacer(Modifier.height(8.dp))

                    Text(
                        text = "Have a promo code? Enter it below to unlock premium access for a limited time.",
                        style = MaterialTheme.typography.bodyMedium,
                        color = MsTextSecondary,
                        textAlign = TextAlign.Center
                    )

                    Spacer(Modifier.height(16.dp))

                    OutlinedTextField(
                        value = codeInput,
                        onValueChange = {
                            codeInput = it.uppercase().filter { ch -> ch.isLetterOrDigit() || ch == '-' || ch == '_' }.take(24)
                            localError = null
                        },
                        placeholder = { Text("Enter promo code", color = MsTextSecondary) },
                        singleLine = true,
                        enabled = !isSubmitting,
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
                        modifier = Modifier.fillMaxWidth()
                    )

                    if (!localError.isNullOrBlank()) {
                        Spacer(Modifier.height(8.dp))
                        Text(
                            text = localError!!,
                            style = MaterialTheme.typography.bodySmall,
                            color = MsRed,
                            textAlign = TextAlign.Center
                        )
                    }

                    Spacer(Modifier.height(16.dp))

                    MovieRoomGradientButton(
                        onClick = {
                            val trimmed = codeInput.trim()
                            if (trimmed.isEmpty()) {
                                localError = "Please enter a promo code to redeem."
                            } else {
                                onRedeem(trimmed)
                            }
                        },
                        enabled = !isSubmitting,
                        height = 48.dp,
                        modifier = Modifier.fillMaxWidth()
                    ) {
                        if (isSubmitting) {
                            CircularProgressIndicator(
                                color = MsTextPrimary,
                                strokeWidth = 2.dp,
                                modifier = Modifier.size(20.dp)
                            )
                        } else {
                            Text(
                                text = "Redeem Code",
                                style = MaterialTheme.typography.titleMedium,
                                color = MsTextPrimary,
                                fontWeight = FontWeight.Bold
                            )
                        }
                    }

                    Spacer(Modifier.height(10.dp))

                    OutlinedButton(
                        onClick = onSkip,
                        enabled = !isSubmitting,
                        border = BorderStroke(1.dp, MsBorder),
                        shape = RoundedCornerShape(12.dp),
                        modifier = Modifier
                            .fillMaxWidth()
                            .height(46.dp)
                    ) {
                        Text(
                            text = "Skip",
                            style = MaterialTheme.typography.labelLarge,
                            color = MsTextSecondary
                        )
                    }
                }
            }
        }
    }
}

/**
 * Reusable Promo Code Redemption card shown in Profile and Subscription screens
 * so users can manually enter and redeem a promo code at any time.
 */
@Composable
fun PromoRedeemCard(
    isRedeeming: Boolean,
    onRedeem: (code: String, onResult: (Result<String>) -> Unit) -> Unit,
    modifier: Modifier = Modifier
) {
    var codeInput by remember { mutableStateOf("") }
    var feedbackError by remember { mutableStateOf<String?>(null) }
    var feedbackSuccess by remember { mutableStateOf<String?>(null) }

    Column(
        modifier = modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .background(MsBgSecondary)
            .border(1.dp, MsBorder, RoundedCornerShape(16.dp))
            .padding(16.dp)
    ) {
        Row(verticalAlignment = Alignment.CenterVertically) {
            Icon(
                imageVector = Icons.Filled.CardGiftcard,
                contentDescription = null,
                tint = MsGold,
                modifier = Modifier.size(20.dp)
            )
            Spacer(Modifier.width(8.dp))
            Text(
                text = "Have a Promo Code?",
                style = MaterialTheme.typography.titleMedium,
                color = MsTextPrimary,
                fontWeight = FontWeight.Bold
            )
        }
        Spacer(Modifier.height(4.dp))
        Text(
            text = "Enter a valid Movie Stream promo code to unlock promotional premium access or discounts.",
            style = MaterialTheme.typography.bodySmall,
            color = MsTextSecondary
        )
        Spacer(Modifier.height(12.dp))
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(8.dp),
            modifier = Modifier.fillMaxWidth()
        ) {
            OutlinedTextField(
                value = codeInput,
                onValueChange = {
                    codeInput = it.uppercase().filter { ch -> ch.isLetterOrDigit() || ch == '-' || ch == '_' }.take(24)
                    feedbackError = null
                    feedbackSuccess = null
                },
                placeholder = { Text("Enter promo code", color = MsTextSecondary) },
                singleLine = true,
                enabled = !isRedeeming,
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
                modifier = Modifier.weight(1f)
            )
            Button(
                onClick = {
                    val trimmed = codeInput.trim()
                    if (trimmed.isEmpty()) {
                        feedbackError = "Enter a promo code first."
                        return@Button
                    }
                    feedbackError = null
                    feedbackSuccess = null
                    onRedeem(trimmed) { result ->
                        result.onSuccess { msg ->
                            codeInput = ""
                            feedbackSuccess = msg
                        }.onFailure { err ->
                            feedbackError = err.message ?: "Invalid or expired promo code."
                        }
                    }
                },
                enabled = !isRedeeming && codeInput.isNotBlank(),
                shape = RoundedCornerShape(10.dp),
                colors = ButtonDefaults.buttonColors(containerColor = MsRed),
                contentPadding = PaddingValues(horizontal = 16.dp, vertical = 14.dp)
            ) {
                if (isRedeeming) {
                    CircularProgressIndicator(
                        color = MsTextPrimary,
                        strokeWidth = 2.dp,
                        modifier = Modifier.size(18.dp)
                    )
                } else {
                    Text("Redeem", color = MsTextPrimary, fontWeight = FontWeight.Bold)
                }
            }
        }
        if (!feedbackError.isNullOrBlank()) {
            Spacer(Modifier.height(8.dp))
            Text(
                text = feedbackError!!,
                style = MaterialTheme.typography.bodySmall,
                color = MsRed
            )
        }
        if (!feedbackSuccess.isNullOrBlank()) {
            Spacer(Modifier.height(8.dp))
            Text(
                text = feedbackSuccess!!,
                style = MaterialTheme.typography.bodySmall,
                color = Color(0xFF22C55E),
                fontWeight = FontWeight.SemiBold
            )
        }
    }
}

