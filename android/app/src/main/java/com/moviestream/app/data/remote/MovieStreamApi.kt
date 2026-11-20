package com.moviestream.app.data.remote

import com.moviestream.app.data.model.AccountActionRequest
import com.moviestream.app.data.model.AccountActionResponse
import com.moviestream.app.data.model.AccountResponse
import com.moviestream.app.data.model.AuthRequest
import com.moviestream.app.data.model.AuthResponse
import com.moviestream.app.data.model.CatalogResponse
import com.moviestream.app.data.model.DownloadAuthResponse
import com.moviestream.app.data.model.PaymentActionRequest
import com.moviestream.app.data.model.PaymentActionResponse
import com.moviestream.app.data.model.PreviewBeatRequest
import com.moviestream.app.data.model.PreviewBeatResponse
import com.moviestream.app.data.model.StreamRequest
import com.moviestream.app.data.model.StreamResponse
import com.moviestream.app.data.model.ViewingAccessStatusDto
import retrofit2.Response
import retrofit2.http.Body
import retrofit2.http.GET
import retrofit2.http.POST
import retrofit2.http.Query

interface MovieStreamApi {

    @POST("api/mobile/auth")
    suspend fun auth(@Body body: AuthRequest): Response<AuthResponse>

    @GET("api/mobile/catalog")
    suspend fun getCatalog(
        @Query("type") type: String = "home",
        @Query("q") query: String? = null
    ): Response<CatalogResponse>

    @GET("api/mobile/account")
    suspend fun getAccount(): Response<AccountResponse>

    @POST("api/mobile/account")
    suspend fun accountAction(@Body body: AccountActionRequest): Response<AccountActionResponse>

    @GET("api/mobile/stream")
    suspend fun getViewingAccess(): Response<ViewingAccessStatusDto>

    @POST("api/mobile/stream")
    suspend fun authorizeStream(@Body body: StreamRequest): Response<StreamResponse>

    @POST("api/preview/beat")
    suspend fun previewBeat(@Body body: PreviewBeatRequest): Response<PreviewBeatResponse>

    @POST("api/mobile/download")
    suspend fun authorizeDownload(@Body body: StreamRequest): Response<DownloadAuthResponse>

    @POST("api/mobile/payments")
    suspend fun paymentAction(@Body body: PaymentActionRequest): Response<PaymentActionResponse>
}
