package com.moviestream.app.data.remote

import android.content.Context
import com.google.gson.Gson
import com.moviestream.app.BuildConfig
import com.moviestream.app.data.local.TokenStore
import com.moviestream.app.data.model.AuthRequest
import com.moviestream.app.data.model.AuthResponse
import okhttp3.Authenticator
import okhttp3.Cache
import okhttp3.CacheControl
import okhttp3.ConnectionPool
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
import java.io.File
import java.util.concurrent.TimeUnit

class ApiClient(
    context: Context,
    private val tokenStore: TokenStore
) {
    private val appContext = context.applicationContext
    private val gson = Gson()
    private val refreshLock = Any()

    // Dedicated HTTP disk cache for public catalog responses (ETag / 304 Not Modified revalidation).
    // Private endpoints are explicitly excluded via CacheControl.FORCE_NETWORK and no-store headers.
    private val apiHttpCache = Cache(
        File(appContext.cacheDir, "http_api_cache"),
        20L * 1024 * 1024 // 20 MB
    )

    // Dedicated HTTP cache for poster/backdrop/thumbnail image fetches used by Coil.
    private val imageHttpCache = Cache(
        File(appContext.cacheDir, "http_image_cache"),
        60L * 1024 * 1024 // 60 MB
    )

    private val sharedConnectionPool = ConnectionPool(8, 5, TimeUnit.MINUTES)

    // Dedicated client without Authenticator to execute token refresh safely without recursion
    private val refreshClient: OkHttpClient = OkHttpClient.Builder()
        .connectionPool(sharedConnectionPool)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(20, TimeUnit.SECONDS)
        .writeTimeout(15, TimeUnit.SECONDS)
        .build()

    private fun isPublicCatalogRequest(request: Request): Boolean {
        if (!request.method.equals("GET", ignoreCase = true)) return false
        val path = request.url.encodedPath
        return path.endsWith("/api/mobile/catalog")
    }

    private fun isPublicUnauthenticatedRoute(request: Request): Boolean {
        if (!request.method.equals("GET", ignoreCase = true)) return false
        val path = request.url.encodedPath
        return path.endsWith("/api/mobile/catalog") || path.endsWith("/api/mobile/health")
    }

    private val authInterceptor = Interceptor { chain ->
        val original = chain.request()
        val builder = original.newBuilder()
            .header("Accept", "application/json")
            .header("User-Agent", USER_AGENT)

        // Never attach Authorization headers to public catalog/health GET requests so HTTP caches
        // stay safe and user JWTs are only sent to authenticated endpoints.
        if (!isPublicUnauthenticatedRoute(original)) {
            val token = tokenStore.accessToken
            if (!token.isNullOrBlank() && original.header("Authorization").isNullOrBlank()) {
                builder.header("Authorization", "Bearer $token")
            }
        }

        // Enforce strict no-cache on all non-public/authenticated requests (auth, account,
        // subscription status, payments, stream tickets, download links, preview heartbeats).
        if (!isPublicCatalogRequest(original)) {
            builder.cacheControl(CacheControl.FORCE_NETWORK)
        }

        chain.proceed(builder.build())
    }

    /**
     * Network interceptor guaranteeing private/auth/payment/streaming responses are NEVER persisted
     * in OkHttp's HTTP disk cache, while allowing public GET /api/mobile/catalog responses to
     * leverage server Cache-Control + ETag / 304 Not Modified revalidation.
     */
    private val cachePolicyNetworkInterceptor = Interceptor { chain ->
        val request = chain.request()
        val response = chain.proceed(request)

        if (!isPublicCatalogRequest(request)) {
            return@Interceptor response.newBuilder()
                .header("Cache-Control", "private, no-store, no-cache, must-revalidate")
                .removeHeader("Pragma")
                .build()
        }

        response
    }

    /**
     * Automatically refreshes expired Supabase JWTs on HTTP 401 across every authenticated endpoint
     * (account, stream, preview beat, downloads, watchlist, progress, and MarzPay payments).
     */
    private val tokenAuthenticator = Authenticator { _: Route?, response: Response ->
        val path = response.request.url.encodedPath
        if (
            path.endsWith("/api/mobile/auth") ||
            isPublicUnauthenticatedRoute(response.request) ||
            response.request.header(HEADER_AUTH_RETRY) != null
        ) {
            return@Authenticator null
        }

        val failedToken = response.request.header("Authorization")?.removePrefix("Bearer ")?.trim()

        synchronized(refreshLock) {
            val currentToken = tokenStore.accessToken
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
                .header("User-Agent", USER_AGENT)
                .cacheControl(CacheControl.FORCE_NETWORK)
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
        .cache(apiHttpCache)
        .connectionPool(sharedConnectionPool)
        .addInterceptor(authInterceptor)
        .addNetworkInterceptor(cachePolicyNetworkInterceptor)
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

    /**
     * Public image HTTP client for Coil (posters, backdrops, episode thumbnails).
     * Never sends Authorization headers and caches CDN-backed images on disk.
     */
    val imageOkHttpClient: OkHttpClient = OkHttpClient.Builder()
        .cache(imageHttpCache)
        .connectionPool(sharedConnectionPool)
        .addInterceptor { chain ->
            val req = chain.request().newBuilder()
                .header("User-Agent", USER_AGENT)
                .header("Accept", "image/avif,image/webp,image/apng,image/*,*/*;q=0.8")
                .build()
            chain.proceed(req)
        }
        .followRedirects(true)
        .followSslRedirects(true)
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(25, TimeUnit.SECONDS)
        .build()

    /**
     * Streaming HTTP client used by Media3 ExoPlayer (supports HTTP Range requests,
     * cross-protocol CDN redirects, and generous read timeouts for mobile networks).
     */
    val mediaOkHttpClient: OkHttpClient = OkHttpClient.Builder()
        .connectionPool(sharedConnectionPool)
        .followRedirects(true)
        .followSslRedirects(true)
        .retryOnConnectionFailure(true)
        .connectTimeout(25, TimeUnit.SECONDS)
        .readTimeout(45, TimeUnit.SECONDS)
        .build()

    val api: MovieStreamApi = Retrofit.Builder()
        .baseUrl(BuildConfig.API_BASE_URL)
        .client(okHttpClient)
        .addConverterFactory(GsonConverterFactory.create())
        .build()
        .create(MovieStreamApi::class.java)

    fun clearHttpCache() {
        runCatching { apiHttpCache.evictAll() }
    }

    companion object {
        private const val HEADER_AUTH_RETRY = "X-MovieRoom-Auth-Retry"
        const val USER_AGENT = "MovieRoomAndroid/2.0 (Linux; Android)"
        private val JSON_MEDIA_TYPE = "application/json; charset=utf-8".toMediaType()
    }
}
