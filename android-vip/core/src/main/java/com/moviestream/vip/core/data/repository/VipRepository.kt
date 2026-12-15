package com.moviestream.vip.core.data.repository

import android.os.Build
import com.moviestream.vip.core.adblock.VipAdBlocker
import com.moviestream.vip.core.data.local.VipTokenStore
import com.moviestream.vip.core.data.model.AccountResponse
import com.moviestream.vip.core.data.model.AuthResponse
import com.moviestream.vip.core.data.model.BasicActionResponse
import com.moviestream.vip.core.data.model.DeviceListResponse
import com.moviestream.vip.core.data.model.PaymentInitiateResponse
import com.moviestream.vip.core.data.model.PaymentStatusResponse
import com.moviestream.vip.core.data.model.SubscriptionPlanDto
import com.moviestream.vip.core.data.model.VidSrcCatalogResponse
import com.moviestream.vip.core.data.model.VidSrcMovieDto
import com.moviestream.vip.core.data.model.VidSrcPlayRequest
import com.moviestream.vip.core.data.model.VidSrcPlayResponse
import com.moviestream.vip.core.data.model.VipEntitlementGate
import com.moviestream.vip.core.data.model.VipPlaybackDecision
import com.moviestream.vip.core.data.remote.VipApiService
import com.moviestream.vip.core.data.remote.VipNetworkModule
import retrofit2.Response

sealed class VipResult<out T> {
    data class Success<T>(val data: T) : VipResult<T>()
    data class Error(val message: String, val code: String? = null) : VipResult<Nothing>()
}

class VipRepository(
    private val api: VipApiService,
    val tokenStore: VipTokenStore,
    private val deviceTypeLabel: String = "Android",
) {
    private val deviceName: String =
        listOf(Build.MANUFACTURER, Build.MODEL)
            .filter { !it.isNullOrBlank() }
            .joinToString(" ")
            .ifBlank { "MovieStream VIP Device" }

    fun isSignedIn(): Boolean = tokenStore.isSignedIn()

    // ---- Sync Admin Ad-Blocker Rules ----
    suspend fun syncAdBlockerPolicy() {
        runCatching {
            val resp = api.getAdBlockerConfig()
            resp.body()?.let { VipAdBlocker.applyRemoteConfig(it) }
        }
    }

    // ---- Auth ----
    suspend fun signIn(identifier: String, password: String): VipResult<AuthResponse> {
        return safeCall {
            val resp = api.authAction(
                mapOf(
                    "action" to "login",
                    "identifier" to identifier.trim(),
                    "password" to password,
                    "deviceId" to tokenStore.getOrCreateDeviceId(),
                    "deviceName" to deviceName,
                    "deviceType" to deviceTypeLabel,
                )
            )
            val body = parseBodyOrError(resp)
            if (resp.isSuccessful && body != null && !body.accessToken.isNullOrBlank()) {
                tokenStore.saveSession(body.accessToken, body.refreshToken, body.user?.email ?: identifier)
                VipResult.Success(body)
            } else {
                VipResult.Error(body?.error ?: "Invalid email/phone or password.", body?.code)
            }
        }
    }

    suspend fun signUp(
        fullName: String,
        email: String,
        phone: String,
        password: String,
    ): VipResult<AuthResponse> {
        return safeCall {
            val resp = api.authAction(
                mapOf(
                    "action" to "signup",
                    "fullName" to fullName.trim(),
                    "email" to email.trim(),
                    "phone" to phone.trim(),
                    "password" to password,
                    "deviceId" to tokenStore.getOrCreateDeviceId(),
                    "deviceName" to deviceName,
                    "deviceType" to deviceTypeLabel,
                )
            )
            val body = parseBodyOrError(resp)
            if (resp.isSuccessful && body != null && !body.accessToken.isNullOrBlank()) {
                tokenStore.saveSession(body.accessToken, body.refreshToken, body.user?.email ?: email)
                VipResult.Success(body)
            } else {
                VipResult.Error(body?.error ?: "Could not create your MovieStream VIP account.", body?.code)
            }
        }
    }

    suspend fun requestPasswordReset(email: String): VipResult<String> {
        return safeCall {
            val resp = api.authAction(
                mapOf(
                    "action" to "forgot-password",
                    "email" to email.trim(),
                )
            )
            val body = parseBodyOrError(resp)
            if (resp.isSuccessful) {
                VipResult.Success(body?.message ?: "Password reset instructions sent if the account exists.")
            } else {
                VipResult.Error(body?.error ?: "Unable to process password reset.")
            }
        }
    }

    suspend fun signOut() {
        runCatching {
            api.authAction(
                mapOf(
                    "action" to "logout",
                    "deviceId" to tokenStore.getOrCreateDeviceId(),
                )
            )
        }
        tokenStore.clearSession()
    }

    // ---- Account, Profile & Promo ----
    suspend fun fetchAccount(): VipResult<AccountResponse> {
        return safeCall {
            val resp = api.getAccount()
            val body = parseBodyOrError(resp)
            if (resp.isSuccessful && body != null) {
                VipResult.Success(body)
            } else {
                VipResult.Error(body?.error ?: "Unable to load account details.")
            }
        }
    }

    suspend fun updateProfile(fullName: String, phone: String): VipResult<BasicActionResponse> {
        return safeCall {
            val resp = api.accountAction(
                mapOf(
                    "action" to "update-profile",
                    "fullName" to fullName.trim(),
                    "phone" to phone.trim(),
                )
            )
            val body = parseBodyOrError(resp)
            if (resp.isSuccessful && body?.ok == true) {
                VipResult.Success(body)
            } else {
                VipResult.Error(body?.error ?: "Could not update profile.")
            }
        }
    }

    suspend fun redeemPromoCode(code: String): VipResult<BasicActionResponse> {
        return safeCall {
            val resp = api.accountAction(
                mapOf(
                    "action" to "redeem-promo",
                    "code" to code.trim().uppercase(),
                )
            )
            val body = parseBodyOrError(resp)
            if (resp.isSuccessful && body?.ok == true) {
                VipResult.Success(body)
            } else {
                VipResult.Error(body?.error ?: body?.message ?: "Promo code could not be redeemed.")
            }
        }
    }

    // ---- Subscription Plans & Mobile Money Payments ----
    suspend fun fetchPlans(): VipResult<List<SubscriptionPlanDto>> {
        return safeCall {
            val resp = api.getPlans("plans")
            if (resp.isSuccessful) {
                VipResult.Success(resp.body()?.plans.orEmpty())
            } else {
                VipResult.Error("Unable to load VIP subscription plans.")
            }
        }
    }

    suspend fun initiateMobileMoneyPayment(planCode: String, phone: String): VipResult<PaymentInitiateResponse> {
        return safeCall {
            val resp = api.initiatePayment(
                mapOf(
                    "action" to "initiate",
                    "planCode" to planCode,
                    "phone" to phone.trim(),
                )
            )
            val body = parseBodyOrError(resp)
            if (resp.isSuccessful && body != null && !body.paymentId.isNullOrBlank()) {
                VipResult.Success(body)
            } else {
                VipResult.Error(body?.error ?: "Could not initiate Mobile Money payment.")
            }
        }
    }

    suspend fun pollPaymentStatus(paymentId: String): VipResult<PaymentStatusResponse> {
        return safeCall {
            val resp = api.checkPaymentStatus(
                mapOf(
                    "action" to "status",
                    "paymentId" to paymentId,
                )
            )
            val body = parseBodyOrError(resp)
            if (resp.isSuccessful && body != null) {
                VipResult.Success(body)
            } else {
                VipResult.Error(body?.error ?: "Unable to verify payment status.")
            }
        }
    }

    suspend fun cancelSubscription(): VipResult<BasicActionResponse> {
        return safeCall {
            val resp = api.cancelSubscription(mapOf("action" to "cancel"))
            val body = parseBodyOrError(resp)
            if (resp.isSuccessful && body?.ok == true) {
                VipResult.Success(body)
            } else {
                VipResult.Error(body?.error ?: "Could not cancel subscription.")
            }
        }
    }

    // ---- Devices ----
    suspend fun fetchDevices(): VipResult<DeviceListResponse> {
        return safeCall {
            val resp = api.getDevices()
            if (resp.isSuccessful && resp.body() != null) {
                VipResult.Success(resp.body()!!)
            } else {
                VipResult.Error("Unable to load registered devices.")
            }
        }
    }

    suspend fun removeDevice(deviceRecordId: String): VipResult<BasicActionResponse> {
        return safeCall {
            val resp = api.deviceAction(
                mapOf(
                    "action" to "remove",
                    "deviceRecordId" to deviceRecordId,
                )
            )
            val body = parseBodyOrError(resp)
            if (resp.isSuccessful && body?.ok == true) {
                VipResult.Success(body)
            } else {
                VipResult.Error(body?.error ?: "Could not remove device.")
            }
        }
    }

    // ---- VidSrc Movies-Only Catalog ----
    suspend fun fetchVidSrcMovies(
        category: String = "trending",
        genre: String = "",
        query: String = "",
        page: Int = 1,
    ): VipResult<VidSrcCatalogResponse> {
        return safeCall {
            val resp = api.getVidSrcMoviesCatalog(
                category = category,
                genre = genre,
                query = query,
                page = page,
            )
            val body = parseBodyOrError(resp)
            if (resp.isSuccessful && body != null) {
                // Double-enforce movies-only at client boundary
                val filtered = body.copy(items = body.items.filter { it.isMovie })
                VipResult.Success(filtered)
            } else {
                VipResult.Error(body?.error ?: "Could not load VidSrc movies catalog.")
            }
        }
    }

    // ---- Strict Premium-Only VidSrc Playback Authorization ----
    suspend fun authorizeMoviePlayback(
        movie: VidSrcMovieDto,
        autoplay: Boolean = true,
        subtitleLang: String = "en",
    ): VipPlaybackDecision {
        return runCatching {
            val resp = api.authorizeVidSrcPlayback(
                VidSrcPlayRequest(
                    type = "movie",
                    id = movie.preferredMediaId,
                    tmdbId = movie.tmdbId,
                    imdbId = movie.imdbId,
                    autoplay = autoplay,
                    dsLang = subtitleLang.takeIf { it.isNotBlank() },
                    requirePremium = true,
                    vipOnly = true,
                )
            )
            val body = parseBodyOrError(resp)
            if (body != null) {
                VipEntitlementGate.evaluateServerResponse(body)
            } else if (resp.code() == 403) {
                VipPlaybackDecision.PremiumRequired(
                    "An active MovieStream VIP subscription is required to stream movies."
                )
            } else {
                VipPlaybackDecision.Error("Unable to authorize movie stream (HTTP ${resp.code()}).")
            }
        }.getOrElse { err ->
            VipPlaybackDecision.Error(err.localizedMessage ?: "Network error while preparing stream.")
        }
    }

    private inline fun <reified T> parseBodyOrError(response: Response<T>): T? {
        response.body()?.let { return it }
        val errJson = runCatching { response.errorBody()?.string() }.getOrNull() ?: return null
        return runCatching { VipNetworkModule.gson.fromJson(errJson, T::class.java) }.getOrNull()
    }

    private suspend fun <T> safeCall(block: suspend () -> VipResult<T>): VipResult<T> {
        return runCatching { block() }.getOrElse { err ->
            VipResult.Error(err.localizedMessage ?: "Network error. Please check your connection.")
        }
    }
}
