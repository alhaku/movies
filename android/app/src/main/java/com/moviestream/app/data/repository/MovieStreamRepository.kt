package com.moviestream.app.data.repository

import com.google.gson.Gson
import com.moviestream.app.data.local.MovieStreamLocalDb
import com.moviestream.app.data.local.TokenStore
import com.moviestream.app.data.model.AccountActionRequest
import com.moviestream.app.data.model.AccountActionResponse
import com.moviestream.app.data.model.AccountResponse
import com.moviestream.app.data.model.AuthRequest
import com.moviestream.app.data.model.AuthResponse
import com.moviestream.app.data.model.CatalogResponse
import com.moviestream.app.data.model.DownloadAuthResponse
import com.moviestream.app.data.model.HealthResponse
import com.moviestream.app.data.model.MovieDto
import com.moviestream.app.data.model.PaymentActionRequest
import com.moviestream.app.data.model.PaymentActionResponse
import com.moviestream.app.data.model.PreviewBeatRequest
import com.moviestream.app.data.model.PreviewBeatResponse
import com.moviestream.app.data.model.SeriesDto
import com.moviestream.app.data.model.StreamRequest
import com.moviestream.app.data.model.StreamResponse
import com.moviestream.app.data.model.ViewingAccessStatusDto
import com.moviestream.app.data.remote.MovieStreamApi
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext
import retrofit2.Response

class MovieStreamRepository(
    private val api: MovieStreamApi,
    private val tokenStore: TokenStore,
    private val localDb: MovieStreamLocalDb
) {
    private val gson = Gson()

    private fun extractError(response: Response<*>): String {
        val raw = runCatching { response.errorBody()?.string() }.getOrNull()
        if (!raw.isNullOrBlank()) {
            val map = runCatching { gson.fromJson(raw, Map::class.java) }.getOrNull()
            val err = map?.get("error") as? String ?: map?.get("message") as? String
            if (!err.isNullOrBlank()) return err
        }
        return "Request failed (HTTP ${response.code()})"
    }

    suspend fun checkHealth(): Result<HealthResponse> = runCatching {
        val res = api.getHealth()
        val body = res.body()
        if (!res.isSuccessful || body == null) error(extractError(res))
        body
    }

    suspend fun login(identifier: String, password: String): Result<AuthResponse> = runCatching {
        val res = api.auth(AuthRequest(action = "login", identifier = identifier.trim(), password = password))
        val body = res.body()
        if (!res.isSuccessful || body == null || body.accessToken.isBlank()) {
            error(body?.error ?: extractError(res))
        }
        tokenStore.saveSession(body.accessToken, body.refreshToken)
        body
    }

    suspend fun signUp(
        fullName: String,
        email: String,
        phone: String,
        password: String
    ): Result<AuthResponse> = runCatching {
        val res = api.auth(
            AuthRequest(
                action = "signup",
                fullName = fullName.trim(),
                email = email.trim(),
                phone = phone.trim(),
                password = password
            )
        )
        val body = res.body()
        if (!res.isSuccessful || body == null) {
            error(body?.error ?: extractError(res))
        }
        if (body.accessToken.isNotBlank()) {
            tokenStore.saveSession(body.accessToken, body.refreshToken)
        }
        body
    }

    suspend fun forgotPassword(identifier: String): Result<String> = runCatching {
        val res = api.auth(AuthRequest(action = "forgot-password", identifier = identifier.trim()))
        val body = res.body()
        if (!res.isSuccessful || body == null) error(body?.error ?: extractError(res))
        body.message ?: "If an account exists, a password reset link has been sent."
    }

    suspend fun changePassword(currentPassword: String, newPassword: String): Result<String> =
        runCatching {
            val res = api.auth(
                AuthRequest(
                    action = "change-password",
                    currentPassword = currentPassword,
                    newPassword = newPassword
                )
            )
            val body = res.body()
            if (!res.isSuccessful || body == null || !body.ok) {
                error(body?.error ?: extractError(res))
            }
            body.message ?: "Your password has been updated."
        }

    suspend fun logout() {
        runCatching { api.auth(AuthRequest(action = "logout")) }
        tokenStore.clearSession()
        withContext(Dispatchers.IO) {
            runCatching { localDb.clearAccountCache() }
        }
    }

    fun isLoggedIn(): Boolean = tokenStore.hasSession()

    suspend fun loadCachedCatalog(): CatalogResponse? = withContext(Dispatchers.IO) {
        runCatching { localDb.loadCachedCatalog() }.getOrNull()
    }

    suspend fun loadCachedAccount(): AccountResponse? = withContext(Dispatchers.IO) {
        runCatching { localDb.loadCachedAccount() }.getOrNull()
    }

    suspend fun loadCatalog(
        query: String? = null,
        genre: String? = null,
        category: String? = null
    ): Result<CatalogResponse> = runCatching {
        val isHome = query.isNullOrBlank() && genre.isNullOrBlank() && category.isNullOrBlank()
        val res = api.getCatalog(
            type = if (isHome) "home" else "search",
            query = query?.takeIf { it.isNotBlank() },
            genre = genre?.takeIf { it.isNotBlank() },
            category = category?.takeIf { it.isNotBlank() }
        )
        val body = res.body()
        if (!res.isSuccessful || body == null) error(extractError(res))
        if (isHome) {
            withContext(Dispatchers.IO) {
                runCatching { localDb.saveCatalog(body) }
            }
        }
        body
    }

    suspend fun loadMovieDetail(slugOrId: String): Result<MovieDto> = runCatching {
        val res = api.getMovieDetail(slug = slugOrId)
        val movie = res.body()?.movie
        if (res.isSuccessful && movie != null) {
            withContext(Dispatchers.IO) {
                runCatching { localDb.upsertMovie(movie) }
            }
            return@runCatching movie
        }
        val cached = withContext(Dispatchers.IO) {
            runCatching { localDb.getMovieBySlugOrId(slugOrId) }.getOrNull()
        }
        if (cached != null) return@runCatching cached
        error(res.body()?.error ?: extractError(res))
    }

    suspend fun loadSeriesDetail(slugOrId: String): Result<SeriesDto> = runCatching {
        val res = api.getSeriesDetail(slug = slugOrId)
        val show = res.body()?.series
        if (res.isSuccessful && show != null) {
            withContext(Dispatchers.IO) {
                runCatching { localDb.upsertSeries(show) }
            }
            return@runCatching show
        }
        val cached = withContext(Dispatchers.IO) {
            runCatching { localDb.getSeriesBySlugOrId(slugOrId) }.getOrNull()
        }
        if (cached != null) return@runCatching cached
        error(res.body()?.error ?: extractError(res))
    }

    suspend fun loadAccount(): Result<AccountResponse> = runCatching {
        val res = api.getAccount()
        val body = res.body()
        if (!res.isSuccessful || body == null) error(extractError(res))
        withContext(Dispatchers.IO) {
            runCatching { localDb.saveAccount(body) }
        }
        body
    }

    suspend fun getViewingAccess(): Result<ViewingAccessStatusDto> = runCatching {
        val res = api.getViewingAccess()
        val body = res.body()
        if (!res.isSuccessful || body == null) error(extractError(res))
        body
    }

    suspend fun authorizeStream(movieId: String? = null, episodeId: String? = null): Result<StreamResponse> =
        runCatching {
            val res = api.authorizeStream(StreamRequest(movieId = movieId, episodeId = episodeId))
            val body = res.body()
            if (body != null) return@runCatching body
            error(extractError(res))
        }

    suspend fun sendPreviewBeat(action: String): Result<PreviewBeatResponse> = runCatching {
        val res = api.previewBeat(PreviewBeatRequest(action = action))
        val body = res.body()
        if (!res.isSuccessful || body == null) error(extractError(res))
        body
    }

    suspend fun authorizeDownload(movieId: String? = null, episodeId: String? = null): Result<DownloadAuthResponse> =
        runCatching {
            val res = api.authorizeDownload(StreamRequest(movieId = movieId, episodeId = episodeId))
            val body = res.body()
            if (body != null) return@runCatching body
            error(extractError(res))
        }

    suspend fun toggleWatchlist(movieId: String): Result<AccountActionResponse> = runCatching {
        val res = api.accountAction(AccountActionRequest(action = "toggle-watchlist", movieId = movieId))
        val body = res.body()
        if (!res.isSuccessful || body == null) error(extractError(res))
        body
    }

    suspend fun saveProgress(
        movieId: String? = null,
        episodeId: String? = null,
        progressSeconds: Int,
        durationSeconds: Int
    ) {
        runCatching {
            api.accountAction(
                AccountActionRequest(
                    action = "save-progress",
                    movieId = movieId,
                    episodeId = episodeId,
                    progressSeconds = progressSeconds,
                    durationSeconds = durationSeconds
                )
            )
        }
    }

    suspend fun updateProfile(fullName: String, phone: String): Result<Unit> = runCatching {
        val res = api.accountAction(
            AccountActionRequest(action = "update-profile", fullName = fullName, phone = phone)
        )
        if (!res.isSuccessful) error(extractError(res))
    }

    suspend fun initiatePayment(planCode: String, phone: String): Result<PaymentActionResponse> =
        runCatching {
            val res = api.paymentAction(
                PaymentActionRequest(action = "initiate", planCode = planCode, phone = phone)
            )
            val body = res.body()
            if (!res.isSuccessful || body == null || body.paymentId.isNullOrBlank()) {
                error(body?.error ?: extractError(res))
            }
            body
        }

    suspend fun pollPaymentStatus(paymentId: String): Result<PaymentActionResponse> = runCatching {
        val res = api.paymentAction(PaymentActionRequest(action = "status", paymentId = paymentId))
        val body = res.body()
        if (!res.isSuccessful || body == null) error(extractError(res))
        body
    }

    suspend fun cancelSubscription(): Result<Unit> = runCatching {
        val res = api.paymentAction(PaymentActionRequest(action = "cancel"))
        if (!res.isSuccessful) error(extractError(res))
    }
}
