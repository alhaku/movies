package com.moviestream.vip.core.data.remote

import com.moviestream.vip.core.data.model.AccountResponse
import com.moviestream.vip.core.data.model.AdBlockerConfigResponse
import com.moviestream.vip.core.data.model.AuthResponse
import com.moviestream.vip.core.data.model.BasicActionResponse
import com.moviestream.vip.core.data.model.DeviceListResponse
import com.moviestream.vip.core.data.model.PaymentInitiateResponse
import com.moviestream.vip.core.data.model.PaymentStatusResponse
import com.moviestream.vip.core.data.model.PlansResponse
import com.moviestream.vip.core.data.model.VidSrcCatalogResponse
import com.moviestream.vip.core.data.model.VidSrcPlayRequest
import com.moviestream.vip.core.data.model.VidSrcPlayResponse
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Query

interface VipApiService {

    // ---- Auth ----
    @POST("api/mobile/auth")
    suspend fun authAction(@Body body: Map<String, @JvmSuppressWildcards Any?>): Response<AuthResponse>

    // ---- Account, Profile & Promo ----
    @GET("api/mobile/account")
    suspend fun getAccount(): Response<AccountResponse>

    @POST("api/mobile/account")
    suspend fun accountAction(@Body body: Map<String, @JvmSuppressWildcards Any?>): Response<BasicActionResponse>

    // ---- Subscription Plans & MarzPay Mobile Money ----
    @GET("api/mobile/catalog")
    suspend fun getPlans(@Query("type") type: String = "plans"): Response<PlansResponse>

    @POST("api/mobile/payments")
    suspend fun initiatePayment(@Body body: Map<String, @JvmSuppressWildcards Any?>): Response<PaymentInitiateResponse>

    @POST("api/mobile/payments")
    suspend fun checkPaymentStatus(@Body body: Map<String, @JvmSuppressWildcards Any?>): Response<PaymentStatusResponse>

    @POST("api/mobile/payments")
    suspend fun cancelSubscription(@Body body: Map<String, @JvmSuppressWildcards Any?>): Response<BasicActionResponse>

    // ---- Device Sessions ----
    @GET("api/mobile/devices")
    suspend fun getDevices(): Response<DeviceListResponse>

    @POST("api/mobile/devices")
    suspend fun deviceAction(@Body body: Map<String, @JvmSuppressWildcards Any?>): Response<BasicActionResponse>

    // ---- VidSrc Movies-Only Catalog & Strict Premium Playback ----
    @GET("api/vidsrc/catalog")
    suspend fun getVidSrcMoviesCatalog(
        @Query("category") category: String = "trending",
        @Query("genre") genre: String = "",
        @Query("query") query: String = "",
        @Query("page") page: Int = 1,
    ): Response<VidSrcCatalogResponse>

    @POST("api/vidsrc/play")
    suspend fun authorizeVidSrcPlayback(@Body body: VidSrcPlayRequest): Response<VidSrcPlayResponse>

    // ---- Admin-Controlled Ad-Blocker Policy ----
    @GET("api/public/ad-blocker-config")
    suspend fun getAdBlockerConfig(): Response<AdBlockerConfigResponse>
}
