package com.moviestream.vip.core.data.model

import com.google.gson.annotations.SerializedName

// ---- Authentication ----

data class AuthUserDto(
    val id: String = "",
    val email: String = "",
    val fullName: String? = null,
    val phone: String? = null,
    val avatarUrl: String? = null,
)

data class AuthResponse(
    val accessToken: String? = null,
    val refreshToken: String? = null,
    val expiresIn: Long? = null,
    val user: AuthUserDto? = null,
    val message: String? = null,
    val error: String? = null,
    val code: String? = null,
)

// ---- Account & Subscription ----

data class ProfileDto(
    val id: String = "",
    val email: String = "",
    @SerializedName("full_name") val fullName: String = "",
    val phone: String = "",
    @SerializedName("avatar_url") val avatarUrl: String? = null,
)

data class SubscriptionStatusDto(
    val hasUnlimitedAccess: Boolean = false,
    val reason: String = "none",
    val accessType: String = "none",
    val accountState: String = "free",
    val planName: String? = null,
    val promoCode: String? = null,
    val expiresAt: String? = null,
    val cancelledAt: String? = null,
    val previewRemaining: Int? = null,
    val previewLimitSeconds: Int = 0,
) {
    /**
     * MovieStream VIP strictly requires an active unlimited subscription
     * (paid plan, active promotional VIP pass, or admin entitlement).
     * Free previews are never permitted in MovieStream VIP.
     */
    val isVipSubscriber: Boolean
        get() = hasUnlimitedAccess
}

data class PaymentRecordDto(
    val id: String = "",
    @SerializedName("amount_ugx") val amountUgx: Long = 0L,
    val phone: String = "",
    val reference: String = "",
    val status: String = "pending",
    @SerializedName("plan_name") val planName: String = "VIP Plan",
    @SerializedName("created_at") val createdAt: String = "",
)

data class AccountResponse(
    val profile: ProfileDto = ProfileDto(),
    val subscription: SubscriptionStatusDto = SubscriptionStatusDto(),
    val payments: List<PaymentRecordDto> = emptyList(),
    val error: String? = null,
)

data class BasicActionResponse(
    val ok: Boolean = false,
    val message: String? = null,
    val error: String? = null,
    val promoCode: String? = null,
    val accessExpiresAt: String? = null,
)

// ---- Subscription Plans & MarzPay Mobile Money ----

data class SubscriptionPlanDto(
    val id: String = "",
    val code: String = "",
    val name: String = "",
    val description: String? = null,
    @SerializedName("price_ugx") val priceUgx: Long = 0L,
    @SerializedName("duration_days") val durationDays: Int = 30,
    val features: List<String>? = null,
    @SerializedName("is_popular") val isPopular: Boolean = false,
)

data class PlansResponse(
    val plans: List<SubscriptionPlanDto> = emptyList(),
)

data class PaymentInitiateResponse(
    val paymentId: String? = null,
    val reference: String? = null,
    val amountUgx: Long = 0L,
    val planName: String? = null,
    val status: String? = null,
    val error: String? = null,
)

data class PaymentStatusResponse(
    val status: String = "pending",
    val reason: String? = null,
    val error: String? = null,
)

// ---- Devices ----

data class DeviceItemDto(
    val id: String = "",
    @SerializedName("device_id") val deviceId: String = "",
    @SerializedName("device_name") val deviceName: String? = null,
    @SerializedName("device_type") val deviceType: String? = null,
    val platform: String? = null,
    val status: String = "active",
    @SerializedName("last_active_at") val lastActiveAt: String? = null,
    val isCurrentDevice: Boolean = false,
)

data class DeviceListResponse(
    val devices: List<DeviceItemDto> = emptyList(),
    val activeCount: Int = 0,
    val maxDevices: Int = 3,
)

// ---- VidSrc Movies-Only Catalog ----

data class VidSrcCategoryDto(
    val id: String = "",
    val label: String = "",
    val description: String = "",
)

data class VidSrcGenreDto(
    val id: Int = 0,
    val slug: String = "",
    val name: String = "",
)

data class VidSrcMovieDto(
    val id: String = "",
    val itemKind: String = "movie",
    val mediaType: String = "movie",
    val title: String = "",
    val imdbId: String? = null,
    val tmdbId: String? = null,
    @SerializedName(value = "releaseYear", alternate = ["year"]) val year: Int? = null,
    val rating: Double? = null,
    val quality: String? = null,
    val overview: String = "",
    val genres: List<String> = emptyList(),
    val posterUrl: String? = null,
    val backdropUrl: String? = null,
    val timeAdded: String? = null,
) {
    val preferredMediaId: String
        get() = tmdbId?.takeIf { it.isNotBlank() }
            ?: imdbId?.takeIf { it.isNotBlank() }
            ?: id

    val isMovie: Boolean
        get() = mediaType.equals("movie", ignoreCase = true) &&
            itemKind.equals("movie", ignoreCase = true)
}

data class VidSrcCatalogResponse(
    val page: Int = 1,
    val hasMorePages: Boolean = false,
    val category: String = "trending",
    val genre: String = "",
    val items: List<VidSrcMovieDto> = emptyList(),
    val categories: List<VidSrcCategoryDto> = emptyList(),
    val genres: List<VidSrcGenreDto> = emptyList(),
    val error: String? = null,
)

// ---- VidSrc Strict VIP Playback Authorization ----

data class VidSrcPlayRequest(
    val type: String = "movie",
    val id: String? = null,
    val tmdbId: String? = null,
    val imdbId: String? = null,
    val autoplay: Boolean = true,
    @SerializedName("ds_lang") val dsLang: String? = null,
    val requirePremium: Boolean = true,
    val vipOnly: Boolean = true,
)

data class VidSrcPlayResponse(
    val success: Boolean = false,
    val provider: String = "vidsrc",
    val code: String? = null,
    val error: String? = null,
    val embedUrl: String? = null,
    val isPremium: Boolean = false,
    val id: String? = null,
    val tmdbId: String? = null,
    val imdbId: String? = null,
)

// ---- Admin-Controlled Ad Blocker Policy ----

data class AdBlockerConfigResponse(
    val enabled: Boolean = true,
    val protectionLevel: String = "strict",
    val customBlockedDomains: List<String> = emptyList(),
    val customAllowedDomains: List<String> = emptyList(),
    val updatedAt: String? = null,
)

// ---- Strict VIP Gate Helper ----

sealed class VipPlaybackDecision {
    data class Authorized(val embedUrl: String) : VipPlaybackDecision()
    data class PremiumRequired(val message: String) : VipPlaybackDecision()
    data class Error(val message: String) : VipPlaybackDecision()
}

object VipEntitlementGate {
    fun canStreamLocally(subscription: SubscriptionStatusDto?): Boolean {
        return subscription?.isVipSubscriber == true
    }

    fun evaluateServerResponse(response: VidSrcPlayResponse): VipPlaybackDecision {
        if (response.success && response.isPremium && !response.embedUrl.isNullOrBlank()) {
            val url = response.embedUrl.trim()
            if (url.startsWith("https://")) {
                return VipPlaybackDecision.Authorized(url)
            }
            return VipPlaybackDecision.Error("Playback link must use HTTPS.")
        }

        val code = response.code.orEmpty()
        if (code == "PREMIUM_REQUIRED" || code == "PREVIEW_USED" || code == "PROMO_EXPIRED" || !response.isPremium) {
            return VipPlaybackDecision.PremiumRequired(
                response.error ?: "An active MovieStream VIP subscription is required to stream movies."
            )
        }
        return VipPlaybackDecision.Error(response.error ?: "Unable to start movie playback right now.")
    }
}
