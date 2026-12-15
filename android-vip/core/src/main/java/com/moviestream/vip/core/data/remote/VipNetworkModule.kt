package com.moviestream.vip.core.data.remote

import com.google.gson.Gson
import com.google.gson.GsonBuilder
import com.moviestream.vip.core.BuildConfig
import com.moviestream.vip.core.data.local.VipTokenStore
import com.moviestream.vip.core.data.model.AuthResponse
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

object VipNetworkModule {

    val gson: Gson = GsonBuilder()
        .setLenient()
        .create()

    fun createApiService(
        tokenStore: VipTokenStore,
        userAgentTag: String = "MovieStreamVIP-Android",
        baseUrl: String = BuildConfig.API_BASE_URL,
    ): VipApiService {
        val authInterceptor = Interceptor { chain ->
            val builder = chain.request().newBuilder()
                .header("Accept", "application/json")
                .header("User-Agent", userAgentTag)
                .header("X-Device-Id", tokenStore.getOrCreateDeviceId())
            tokenStore.accessToken?.let { token ->
                builder.header("Authorization", "Bearer $token")
            }
            chain.proceed(builder.build())
        }

        val tokenAuthenticator = VipTokenAuthenticator(
            tokenStore = tokenStore,
            baseUrl = baseUrl,
            gson = gson,
        )

        val clientBuilder = OkHttpClient.Builder()
            .connectTimeout(20, TimeUnit.SECONDS)
            .readTimeout(25, TimeUnit.SECONDS)
            .writeTimeout(25, TimeUnit.SECONDS)
            .addInterceptor(authInterceptor)
            .authenticator(tokenAuthenticator)

        if (BuildConfig.DEBUG) {
            val logging = HttpLoggingInterceptor().apply {
                level = HttpLoggingInterceptor.Level.BASIC
                redactHeader("Authorization")
            }
            clientBuilder.addInterceptor(logging)
        }

        return Retrofit.Builder()
            .baseUrl(if (baseUrl.endsWith("/")) baseUrl else "$baseUrl/")
            .client(clientBuilder.build())
            .addConverterFactory(GsonConverterFactory.create(gson))
            .build()
            .create(VipApiService::class.java)
    }
}

private class VipTokenAuthenticator(
    private val tokenStore: VipTokenStore,
    private val baseUrl: String,
    private val gson: Gson,
) : Authenticator {
    private val refreshClient = OkHttpClient.Builder()
        .connectTimeout(15, TimeUnit.SECONDS)
        .readTimeout(15, TimeUnit.SECONDS)
        .build()

    override fun authenticate(route: Route?, response: Response): Request? {
        // Avoid infinite refresh loops
        if (responseCount(response) >= 2) return null
        val path = response.request.url.encodedPath
        if (path.endsWith("/api/mobile/auth")) return null

        val refreshToken = tokenStore.refreshToken ?: return null
        val payload = gson.toJson(
            mapOf(
                "action" to "refresh",
                "refreshToken" to refreshToken,
                "deviceId" to tokenStore.getOrCreateDeviceId(),
            )
        )

        val endpoint = (if (baseUrl.endsWith("/")) baseUrl else "$baseUrl/") + "api/mobile/auth"
        val refreshReq = Request.Builder()
            .url(endpoint)
            .post(payload.toRequestBody("application/json; charset=utf-8".toMediaType()))
            .header("X-Device-Id", tokenStore.getOrCreateDeviceId())
            .build()

        val refreshResp = runCatching { refreshClient.newCall(refreshReq).execute() }.getOrNull()
            ?: return null

        refreshResp.use { resp ->
            if (!resp.isSuccessful) {
                if (resp.code == 401 || resp.code == 403) {
                    tokenStore.clearSession()
                }
                return null
            }
            val parsed = runCatching {
                gson.fromJson(resp.body?.string().orEmpty(), AuthResponse::class.java)
            }.getOrNull()
            val newAccess = parsed?.accessToken ?: return null
            tokenStore.saveSession(newAccess, parsed.refreshToken ?: refreshToken, parsed.user?.email)
            return response.request.newBuilder()
                .header("Authorization", "Bearer $newAccess")
                .build()
        }
    }

    private fun responseCount(response: Response): Int {
        var count = 1
        var prior = response.priorResponse
        while (prior != null) {
            count++
            prior = prior.priorResponse
        }
        return count
    }
}
