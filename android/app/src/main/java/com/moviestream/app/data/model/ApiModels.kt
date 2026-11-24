package com.moviestream.app.data.model

import com.google.gson.annotations.SerializedName

data class HealthResponse(
    val ok: Boolean = false,
    val status: String = "",
    val timestamp: String? = null
)

data class AppUpdateResponse(
    val available: Boolean = false,
    val updateAvailable: Boolean = false,
    val packageName: String = "com.moviestream.app",
    val appName: String = "Movie Room",
    val versionName: String? = null,
    val versionCode: Int = 0,
    val releaseDate: String? = null,
    val apkFileSize: Long = 0L,
    val apkFileSizeFormatted: String? = null,
    val releaseNotes: String = "",
    val installationInstructions: String = "",
    val downloadUrl: String? = null,
    val downloadPageUrl: String? = null,
    val updatedAt: String? = null
)

data class AuthRequest(
    val action: String,
    val identifier: String? = null,
    val email: String? = null,
    val phone: String? = null,
    val password: String? = null,
    val fullName: String? = null,
    val refreshToken: String? = null,
    val currentPassword: String? = null,
    val newPassword: String? = null
)

data class AuthResponse(
    val ok: Boolean = false,
    val accessToken: String = "",
    val refreshToken: String = "",
    val needsEmailConfirmation: Boolean = false,
    val message: String? = null,
    val error: String? = null
)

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
    @SerializedName("release_year") val releaseYear: Int = 0,
    @SerializedName("duration_minutes") val durationMinutes: Int = 0,
    @SerializedName("age_rating") val ageRating: String = "",
    val rating: Double = 0.0,
    @SerializedName("vj_name") val vjName: String = "",
    @SerializedName("cast_members") val castMembers: List<String> = emptyList(),
    val director: String = "",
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
    @SerializedName("duration_minutes") val durationMinutes: Int = 0,
    @SerializedName("thumbnail_url") val thumbnailUrl: String = ""
)

data class SeriesDto(
    val id: String = "",
    val slug: String = "",
    val title: String = "",
    val description: String = "",
    @SerializedName("release_year") val releaseYear: Int = 0,
    @SerializedName("age_rating") val ageRating: String = "",
    val rating: Double = 0.0,
    val genre: String = "",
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
    @SerializedName("price_ugx") val priceUgx: Int = 0,
    @SerializedName("duration_days") val durationDays: Int = 0,
    @SerializedName("is_recommended") val isRecommended: Boolean = false,
    val features: List<String> = emptyList()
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
    val hasMoreSeries: Boolean = false
)

data class MovieDetailResponse(
    val movie: MovieDto? = null,
    val error: String? = null
)

data class SeriesDetailResponse(
    val series: SeriesDto? = null,
    val error: String? = null
)

data class ProfileDto(
    val id: String = "",
    val email: String = "",
    @SerializedName("full_name") val fullName: String = "",
    val phone: String = "",
    @SerializedName("avatar_url") val avatarUrl: String? = null
)

data class ViewingAccessStatusDto(
    val hasUnlimitedAccess: Boolean = false,
    val reason: String = "none",
    val planName: String? = null,
    val expiresAt: String? = null,
    val previewRemaining: Int? = null,
    val previewLimitSeconds: Int = 120
)

data class WatchHistoryEntryDto(
    val id: String = "",
    @SerializedName("movie_id") val movieId: String? = null,
    @SerializedName("episode_id") val episodeId: String? = null,
    @SerializedName("progress_seconds") val progressSeconds: Int = 0,
    @SerializedName("duration_seconds") val durationSeconds: Int = 0,
    val title: String = "",
    val subtitle: String? = null,
    @SerializedName("poster_url") val posterUrl: String = "",
    val slug: String? = null
)

data class WatchlistEntryDto(
    val id: String = "",
    @SerializedName("movie_id") val movieId: String = "",
    val movie: MovieDto? = null
)

data class PaymentRecordDto(
    val id: String = "",
    val reference: String = "",
    @SerializedName("plan_name") val planName: String = "",
    @SerializedName("amount_ugx") val amountUgx: Int = 0,
    val phone: String = "",
    val status: String = "",
    @SerializedName("created_at") val createdAt: String = ""
)

data class AccountResponse(
    val profile: ProfileDto = ProfileDto(),
    val subscription: ViewingAccessStatusDto = ViewingAccessStatusDto(),
    val watchHistory: List<WatchHistoryEntryDto> = emptyList(),
    val watchlist: List<WatchlistEntryDto> = emptyList(),
    val payments: List<PaymentRecordDto> = emptyList()
)

data class StreamRequest(
    val movieId: String? = null,
    val episodeId: String? = null
)

data class StreamResponse(
    val ok: Boolean = false,
    val url: String? = null,
    val embedUrl: String? = null,
    val bunnyLibraryId: String? = null,
    val bunnyVideoId: String? = null,
    val fallbackUrl: String? = null,
    val subtitleUrl: String? = null,
    val subtitleLabel: String? = null,
    val previewRemaining: Int? = null,
    val resumePosition: Int? = null,
    val provider: String? = null,
    val reason: String? = null,
    val message: String? = null
)

data class PreviewBeatRequest(
    val action: String
)

data class PreviewBeatResponse(
    val remaining: Int = 0,
    val unlimited: Boolean = false
)

data class DownloadAuthResponse(
    val ok: Boolean = false,
    val url: String? = null,
    val filename: String? = null,
    val sizeBytes: Long? = null,
    val resumable: Boolean = false,
    val reason: String? = null,
    val message: String? = null,
    val error: String? = null
)

data class AccountActionRequest(
    val action: String,
    val movieId: String? = null,
    val episodeId: String? = null,
    val progressSeconds: Int? = null,
    val durationSeconds: Int? = null,
    val fullName: String? = null,
    val phone: String? = null
)

data class AccountActionResponse(
    val ok: Boolean = false,
    val inWatchlist: Boolean? = null,
    val message: String? = null,
    val error: String? = null
)

data class PaymentActionRequest(
    val action: String,
    val planCode: String? = null,
    val phone: String? = null,
    val paymentId: String? = null
)

data class PaymentActionResponse(
    val ok: Boolean = false,
    val paymentId: String? = null,
    val reference: String? = null,
    val amountUgx: Int = 0,
    val planName: String? = null,
    val status: String? = null,
    val reason: String? = null,
    val message: String? = null,
    val error: String? = null
)

data class LocalDownloadItem(
    val id: String = "",
    val contentId: String = "",
    val isEpisode: Boolean = false,
    val title: String = "",
    val subtitle: String = "",
    val posterUrl: String = "",
    val filename: String = "",
    val downloadManagerId: Long = -1L,
    val status: String = "downloading",
    val progressPercent: Int = 0,
    val totalBytes: Long = 0L,
    val localUri: String? = null,
    val failureReason: String? = null
)
