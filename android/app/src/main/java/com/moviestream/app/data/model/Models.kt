package com.moviestream.app.data.model

import com.google.gson.annotations.SerializedName

// --- Health & Connectivity ---

data class HealthCountsDto(
    val movies: Int = 0,
    val series: Int = 0,
    val plans: Int = 0,
    val genres: Int = 0
)

data class HealthResponse(
    val ok: Boolean = false,
    val databaseConnected: Boolean = false,
    val authConfigured: Boolean = false,
    val yocinemaConfigured: Boolean = false,
    val marzpayConfigured: Boolean = false,
    val counts: HealthCountsDto = HealthCountsDto(),
    val latencyMs: Long = 0L,
    val serverTime: String = ""
)

// --- Auth ---

data class AuthRequest(
    val action: String,
    val identifier: String? = null,
    val email: String? = null,
    val password: String? = null,
    val currentPassword: String? = null,
    val newPassword: String? = null,
    val fullName: String? = null,
    val phone: String? = null,
    val refreshToken: String? = null
)

data class AuthUserDto(
    val id: String = "",
    val email: String = "",
    val fullName: String = "",
    val phone: String = "",
    val avatarUrl: String? = null
)

data class AuthResponse(
    val accessToken: String = "",
    val refreshToken: String = "",
    val expiresIn: Long = 3600,
    val needsEmailConfirmation: Boolean = false,
    val ok: Boolean = false,
    val message: String? = null,
    val error: String? = null,
    val user: AuthUserDto? = null
)

// --- Catalog ---

data class GenreDto(
    val id: String = "",
    val name: String = "",
    val slug: String = "",
    val count: Int = 0
)

data class CategoryDto(
    val id: String = "",
    val name: String = "",
    val slug: String = ""
)

data class GenreSectionDto(
    val id: String = "",
    val name: String = "",
    val slug: String = "",
    val count: Int = 0,
    val movies: List<MovieDto> = emptyList()
)

data class MovieDto(
    val id: String = "",
    val slug: String = "",
    val title: String = "",
    val description: String = "",
    @SerializedName("release_year") val releaseYear: Int = 2024,
    @SerializedName("duration_minutes") val durationMinutes: Int = 0,
    @SerializedName("age_rating") val ageRating: String = "PG-13",
    val rating: Double = 0.0,
    @SerializedName("imdb_rating_count") val imdbRatingCount: Int? = null,
    val country: String = "",
    @SerializedName("vj_name") val vjName: String = "",
    val director: String = "",
    @SerializedName("cast_members") val castMembers: List<String> = emptyList(),
    @SerializedName("poster_url") val posterUrl: String = "",
    @SerializedName("backdrop_url") val backdropUrl: String = "",
    @SerializedName("trailer_url") val trailerUrl: String = "",
    val qualities: List<String> = emptyList(),
    @SerializedName("is_featured") val isFeatured: Boolean = false,
    @SerializedName("view_count") val viewCount: Int = 0,
    val genres: List<GenreDto> = emptyList(),
    val categories: List<CategoryDto> = emptyList()
)

data class EpisodeDto(
    val id: String = "",
    @SerializedName("series_id") val seriesId: String = "",
    @SerializedName("season_number") val seasonNumber: Int = 1,
    @SerializedName("episode_number") val episodeNumber: Int = 1,
    val title: String = "",
    val description: String = "",
    @SerializedName("duration_minutes") val durationMinutes: Int = 45,
    @SerializedName("thumbnail_url") val thumbnailUrl: String = ""
)

data class SeriesDto(
    val id: String = "",
    val slug: String = "",
    val title: String = "",
    val description: String = "",
    @SerializedName("release_year") val releaseYear: Int = 2024,
    @SerializedName("age_rating") val ageRating: String = "PG-13",
    val rating: Double = 0.0,
    val genre: String = "",
    @SerializedName("vj_name") val vjName: String? = null,
    @SerializedName("cast_members") val castMembers: List<String> = emptyList(),
    @SerializedName("poster_url") val posterUrl: String = "",
    @SerializedName("backdrop_url") val backdropUrl: String = "",
    @SerializedName("trailer_url") val trailerUrl: String = "",
    @SerializedName("is_featured") val isFeatured: Boolean = false,
    val episodes: List<EpisodeDto> = emptyList()
)

data class SubscriptionPlanDto(
    val id: String = "",
    val code: String = "",
    val name: String = "",
    val description: String = "",
    @SerializedName("price_ugx") val priceUgx: Int = 0,
    @SerializedName("duration_days") val durationDays: Int = 30,
    val features: List<String> = emptyList(),
    @SerializedName("is_recommended") val isRecommended: Boolean = false,
    val active: Boolean = true
)

data class CatalogResponse(
    val movies: List<MovieDto> = emptyList(),
    val series: List<SeriesDto> = emptyList(),
    val genres: List<GenreDto> = emptyList(),
    val categories: List<CategoryDto> = emptyList(),
    val genreSections: List<GenreSectionDto> = emptyList(),
    val plans: List<SubscriptionPlanDto> = emptyList(),
    val totalMovies: Int = 0,
    val totalSeries: Int = 0,
    val hasMoreMovies: Boolean = false,
    val hasMoreSeries: Boolean = false,
    val page: Int = 1,
    val limit: Int = 30
)

data class MovieDetailResponse(
    val movie: MovieDto? = null,
    val error: String? = null
)

data class SeriesDetailResponse(
    val series: SeriesDto? = null,
    val error: String? = null
)

// --- Streaming & 2-Minute Viewing Restriction ---

data class StreamRequest(
    val movieId: String? = null,
    val episodeId: String? = null
)

data class StreamResponse(
    val ok: Boolean = false,
    val url: String? = null,
    val fallbackUrl: String? = null,
    val subtitleUrl: String? = null,
    val subtitleLabel: String? = null,
    val previewRemaining: Int? = null,
    val provider: String? = null,
    val reason: String? = null,
    val message: String? = null
)

data class ViewingAccessStatusDto(
    val hasUnlimitedAccess: Boolean = false,
    val reason: String = "none",
    val planName: String? = null,
    val expiresAt: String? = null,
    val previewRemaining: Int? = 120,
    val previewLimitSeconds: Int = 120
)

data class PreviewBeatRequest(
    val action: String = "tick"
)

data class PreviewBeatResponse(
    val remaining: Int = 0,
    val unlimited: Boolean = false
)

// --- Downloads ---

data class DownloadAuthResponse(
    val ok: Boolean = false,
    val url: String? = null,
    val resumable: Boolean = false,
    val filename: String? = null,
    val sizeBytes: Long? = null,
    val reason: String? = null,
    val message: String? = null,
    val error: String? = null
)

data class LocalDownloadItem(
    val id: String,
    val contentId: String,
    val isEpisode: Boolean,
    val title: String,
    val subtitle: String,
    val posterUrl: String,
    val filename: String,
    val downloadManagerId: Long,
    val localUri: String? = null,
    val status: String = "downloading", // downloading | completed | failed | paused
    val progressPercent: Int = 0,
    val totalBytes: Long = 0L,
    val failureReason: String? = null
)

// --- Payments & Account ---

data class PaymentActionRequest(
    val action: String,
    val planCode: String? = null,
    val phone: String? = null,
    val paymentId: String? = null
)

data class PaymentActionResponse(
    val paymentId: String? = null,
    val reference: String? = null,
    val amountUgx: Int? = null,
    val planName: String? = null,
    val status: String? = null,
    val reason: String? = null,
    val ok: Boolean = false,
    val error: String? = null
)

data class ProfileDto(
    val id: String = "",
    val email: String = "",
    @SerializedName("full_name") val fullName: String = "",
    val phone: String = "",
    @SerializedName("avatar_url") val avatarUrl: String? = null
)

data class SubscriptionSummaryDto(
    val hasUnlimitedAccess: Boolean = false,
    val reason: String = "none",
    val planName: String? = null,
    val expiresAt: String? = null,
    val cancelledAt: String? = null,
    val previewRemaining: Int? = 120,
    val previewLimitSeconds: Int = 120
)

data class WatchlistEntryDto(
    val id: String = "",
    @SerializedName("movie_id") val movieId: String = "",
    val movie: MovieDto? = null
)

data class WatchHistoryEntryDto(
    val id: String = "",
    @SerializedName("movie_id") val movieId: String? = null,
    @SerializedName("episode_id") val episodeId: String? = null,
    @SerializedName("progress_seconds") val progressSeconds: Int = 0,
    @SerializedName("duration_seconds") val durationSeconds: Int = 0,
    @SerializedName("updated_at") val updatedAt: String = "",
    val title: String = "",
    val subtitle: String? = null,
    val slug: String = "",
    @SerializedName("poster_url") val posterUrl: String = "",
    @SerializedName("backdrop_url") val backdropUrl: String = ""
)

data class PaymentHistoryEntryDto(
    val id: String = "",
    @SerializedName("amount_ugx") val amountUgx: Int = 0,
    val phone: String = "",
    val reference: String = "",
    val status: String = "pending",
    @SerializedName("plan_name") val planName: String = "",
    @SerializedName("created_at") val createdAt: String = ""
)

data class AccountResponse(
    val profile: ProfileDto = ProfileDto(),
    val subscription: SubscriptionSummaryDto = SubscriptionSummaryDto(),
    val watchlist: List<WatchlistEntryDto> = emptyList(),
    val watchHistory: List<WatchHistoryEntryDto> = emptyList(),
    val payments: List<PaymentHistoryEntryDto> = emptyList()
)

data class AccountActionRequest(
    val action: String,
    val fullName: String? = null,
    val phone: String? = null,
    val movieId: String? = null,
    val episodeId: String? = null,
    val progressSeconds: Int? = null,
    val durationSeconds: Int? = null
)

data class AccountActionResponse(
    val ok: Boolean = false,
    val inWatchlist: Boolean? = null,
    val error: String? = null
)
