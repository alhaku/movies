package com.moviestream.app.data.remote

import com.google.gson.Gson
import com.moviestream.app.BuildConfig
import com.moviestream.app.data.local.TokenStore
import com.moviestream.app.data.model.AuthRequest
import com.moviestream.app.data.model.AuthResponse
import okhttp3.Authenticator
import okhttp3.Interceptor
import okhttp3.MediaType.Companion.toMediaType
import okhttp3.OkHttpClient
import okhttp3.Request
import okhttp3.RequestBody.Companion.toRequestBody
import okhttp3.Response
import okhttp3.Route
import okhttp3.logging.HttpLoggingInterceptor
import retrofit2.Retrofit
import retrofit2.converter.gson.GsonConverterFactory
import java.util.concurrent.TimeUnit

class ApiClient(private val tokenStore: TokenStore) {

    private val gson = Gson()
    private val refreshLock = Any()

    // Dedicated client without Authenticator to execute token refresh safely without recursion
    private val refreshClient: OkHttpClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private val authInterceptor = Interceptor { chain ->
        val token = tokenStore.accessToken
        val req = chain.request().newBuilder().apply {
            header("Accept", "application/json")
            if (!token.isNullOrBlank() && chain.request().header("Authorization").isNullOrBlank()) {
                header("Authorization", "Bearer $token")
            }
        }.build()
        chain.proceed(req)
    }

    /**
     * Automatically refreshes expired Supabase JWTs on HTTP 401 across every authenticated endpoint
     * (account, stream, preview beat, downloads, watchlist, progress, and MarzPay payments).
     */
    private val tokenAuthenticator = Authenticator { _: Route?, response: Response ->
        val path = response.request.url.encodedPath
        // Never intercept auth endpoints or retry more than once per request
        if (path.endsWith("/api/mobile/auth") || response.request.header(HEADER_AUTH_RETRY) != null) {
            return@Authenticator null
        }

        val failedToken = response.request.header("Authorization")?.removePrefix("Bearer ")?.trim()

        synchronized(refreshLock) {
            val currentToken = tokenStore.accessToken
            // Another concurrent request already refreshed the token
            if (!currentToken.isNullOrBlank() && currentToken != failedToken) {
                return@synchronized response.request.newBuilder()
                    .header("Authorization", "Bearer $currentToken")
                    .header(HEADER_AUTH_RETRY, "1")
                    .build()
            }

            val refreshToken = tokenStore.refreshToken
            if (refreshToken.isNullOrBlank()) {
                return@synchronized null
            }

            val newToken = performTokenRefresh(refreshToken)
            if (newToken.isNullOrBlank()) {
                return@synchronized null
            }

            response.request.newBuilder()
                .header("Authorization", "Bearer $newToken")
                .header(HEADER_AUTH_RETRY, "1")
                .build()
        }
    }

    private fun performTokenRefresh(refreshToken: String): String? {
        return runCatching {
            val payload = gson.toJson(AuthRequest(action = "refresh", refreshToken = refreshToken))
            val req = Request.Builder()
                .url("${BuildConfig.API_BASE_URL}api/mobile/auth")
                .header("Accept", "application/json")
                .post(payload.toRequestBody(JSON_MEDIA_TYPE))
                .build()

            refreshClient.newCall(req).execute().use { res ->
                if (!res.isSuccessful) {
                    if (res.code == 401) {
                        tokenStore.clearSession()
                    }
                    return null
                }
                val body = res.body?.string() ?: return null
                val parsed = gson.fromJson(body, AuthResponse::class.java)
                if (parsed != null && parsed.accessToken.isNotBlank()) {
                    tokenStore.saveSession(parsed.accessToken, parsed.refreshToken.ifBlank { refreshToken })
                    parsed.accessToken
                } else {
                    null
                }
            }
        }.getOrNull()
    }

    private val okHttpClient: OkHttpClient = OkHttpClient.Builder()
        .addInterceptor(authInterceptor)
        .authenticator(tokenAuthenticator)
        .apply {
            if (BuildConfig.DEBUG) {
                addInterceptor(HttpLoggingInterceptor().apply {
                    level = HttpLoggingInterceptor.Level.BASIC
                })
            }
        }
        .connectTimeout(20, TimeUnit.SECONDS)
        .readTimeout(30, TimeUnit.SECONDS)
        .writeTimeout(20, TimeUnit.SECONDS)
        .build()

    val api: MovieStreamApi = Retrofit.Builder()
        .baseUrl(BuildConfig.API_BASE_URL)
        .client(okHttpClient)
        .addConverterFactory(GsonConverterFactory.create())
        .build()
        .create(MovieStreamApi::class.java)

    companion object {
        private const val HEADER_AUTH_RETRY = "X-MovieStream-Auth-Retry"
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
