package com.moviestream.app.ui.viewmodel

import android.app.Application
import androidx.lifecycle.AndroidViewModel
import androidx.lifecycle.viewModelScope
import com.moviestream.app.MovieStreamApplication
import com.moviestream.app.data.model.AccountResponse
import com.moviestream.app.data.model.CatalogResponse
import com.moviestream.app.data.model.EpisodeDto
import com.moviestream.app.data.model.LocalDownloadItem
import com.moviestream.app.data.model.MovieDto
import com.moviestream.app.data.model.SeriesDto
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class PaymentFlowState(
    val activePlanCode: String? = null,
    val activePlanName: String? = null,
    val amountUgx: Int = 0,
    val paymentId: String? = null,
    val status: String = "idle", // idle | submitting | pending | successful | failed
    val message: String? = null
)

data class AppUiState(
    val isBooting: Boolean = true,
    val isAuthenticated: Boolean = false,
    val isLoadingCatalog: Boolean = false,
    val catalogError: String? = null,
    val catalog: CatalogResponse = CatalogResponse(),
    val account: AccountResponse = AccountResponse(),
    val watchlistIds: Set<String> = emptySet(),
    val downloads: List<LocalDownloadItem> = emptyList(),
    val paymentFlow: PaymentFlowState = PaymentFlowState(),
    val snackbarMessage: String? = null,
    val wifiOnlyDownloads: Boolean = true,
    val autoPlayNextEpisode: Boolean = true,
    val videoQuality: String = "Auto (HD)"
)

class AppViewModel(application: Application) : AndroidViewModel(application) {

    private val app = application as MovieStreamApplication
    val repository = app.repository
    val downloadRepository = app.downloadRepository
    private val tokenStore = app.tokenStore

    private val _uiState = MutableStateFlow(
        AppUiState(
            wifiOnlyDownloads = tokenStore.wifiOnlyDownloads,
            autoPlayNextEpisode = tokenStore.autoPlayNextEpisode,
            videoQuality = tokenStore.videoQuality
        )
    )
    val uiState: StateFlow<AppUiState> = _uiState.asStateFlow()

    private var paymentPollJob: Job? = null

    fun bootstrap(onComplete: (authenticated: Boolean) -> Unit) {
        viewModelScope.launch {
            _uiState.update { it.copy(isBooting = true) }
            val catalogJob = launch { refreshCatalog() }
            var loggedIn = false
            if (repository.isLoggedIn()) {
                val accRes = repository.loadAccount()
                if (accRes.isSuccess) {
                    val acc = accRes.getOrThrow()
                    loggedIn = true
                    _uiState.update {
                        it.copy(
                            isAuthenticated = true,
                            account = acc,
                            watchlistIds = acc.watchlist.map { w -> w.movieId }.toSet()
                        )
                    }
                } else {
                    tokenStore.clearSession()
                }
            }
            refreshDownloads()
            catalogJob.join()
            delay(900)
            _uiState.update { it.copy(isBooting = false, isAuthenticated = loggedIn) }
            onComplete(loggedIn)
        }
    }

    fun refreshCatalog(query: String? = null) {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingCatalog = true, catalogError = null) }
            repository.loadCatalog(query)
                .onSuccess { data ->
                    _uiState.update { it.copy(isLoadingCatalog = false, catalog = data) }
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            isLoadingCatalog = false,
                            catalogError = err.message ?: "Failed to load MovieStream catalogue"
                        )
                    }
                }
        }
    }

    fun refreshAccount() {
        if (!repository.isLoggedIn()) return
        viewModelScope.launch {
            repository.loadAccount().onSuccess { acc ->
                _uiState.update {
                    it.copy(
                        isAuthenticated = true,
                        account = acc,
                        watchlistIds = acc.watchlist.map { w -> w.movieId }.toSet()
                    )
                }
            }
        }
    }

    fun login(
        identifier: String,
        password: String,
        onResult: (Result<Unit>) -> Unit
    ) {
        viewModelScope.launch {
            repository.login(identifier, password)
                .onSuccess {
                    _uiState.update { it.copy(isAuthenticated = true) }
                    refreshAccount()
                    refreshCatalog()
                    onResult(Result.success(Unit))
                }
                .onFailure { err ->
                    onResult(Result.failure(err))
                }
        }
    }

    fun signUp(
        fullName: String,
        email: String,
        phone: String,
        password: String,
        onResult: (Result<Boolean>) -> Unit // Boolean = needsEmailConfirmation
    ) {
        viewModelScope.launch {
            repository.signUp(fullName, email, phone, password)
                .onSuccess { res ->
                    if (!res.needsEmailConfirmation && res.accessToken.isNotBlank()) {
                        _uiState.update { it.copy(isAuthenticated = true) }
                        refreshAccount()
                        refreshCatalog()
                    }
                    onResult(Result.success(res.needsEmailConfirmation))
                }
                .onFailure { err ->
                    onResult(Result.failure(err))
                }
        }
    }

    fun forgotPassword(identifier: String, onResult: (Result<String>) -> Unit) {
        viewModelScope.launch {
            onResult(repository.forgotPassword(identifier))
        }
    }

    fun logout(onDone: () -> Unit) {
        viewModelScope.launch {
            repository.logout()
            _uiState.update {
                it.copy(
                    isAuthenticated = false,
                    account = AccountResponse(),
                    watchlistIds = emptySet(),
                    paymentFlow = PaymentFlowState()
                )
            }
            onDone()
        }
    }

    fun toggleWatchlist(movie: MovieDto) {
        viewModelScope.launch {
            repository.toggleWatchlist(movie.id)
                .onSuccess { res ->
                    val added = res.inWatchlist == true
                    _uiState.update { state ->
                        val nextSet = if (added) state.watchlistIds + movie.id else state.watchlistIds - movie.id
                        state.copy(
                            watchlistIds = nextSet,
                            snackbarMessage = if (added) "Added \"${movie.title}\" to My List" else "Removed from My List"
                        )
                    }
                    refreshAccount()
                }
                .onFailure { err ->
                    showMessage(err.message ?: "Could not update My List")
                }
        }
    }

    fun updateProfile(fullName: String, phone: String) {
        viewModelScope.launch {
            repository.updateProfile(fullName, phone)
                .onSuccess {
                    showMessage("Profile updated")
                    refreshAccount()
                }
                .onFailure { err ->
                    showMessage(err.message ?: "Failed to update profile")
                }
        }
    }

    fun startDownloadForMovie(movie: MovieDto, onRequireSubscription: () -> Unit) {
        viewModelScope.launch {
            repository.authorizeDownload(movieId = movie.id)
                .onSuccess { res ->
                    if (res.ok && !res.url.isNullOrBlank()) {
                        downloadRepository.enqueueDownload(
                            contentId = movie.id,
                            isEpisode = false,
                            title = movie.title,
                            subtitle = "${movie.releaseYear} · ${movie.durationMinutes} min",
                            posterUrl = movie.posterUrl,
                            downloadUrl = res.url,
                            filename = res.filename ?: "${movie.slug}.mp4"
                        )
                        refreshDownloads()
                        showMessage("Downloading \"${movie.title}\"…")
                    } else if (res.reason == "premium-required") {
                        showMessage("Active premium subscription required for downloads")
                        onRequireSubscription()
                    } else {
                        showMessage("Download is not available for this title")
                    }
                }
                .onFailure { err ->
                    showMessage(err.message ?: "Could not start download")
                }
        }
    }

    fun startDownloadForEpisode(
        series: SeriesDto,
        episode: EpisodeDto,
        onRequireSubscription: () -> Unit
    ) {
        viewModelScope.launch {
            repository.authorizeDownload(episodeId = episode.id)
                .onSuccess { res ->
                    if (res.ok && !res.url.isNullOrBlank()) {
                        downloadRepository.enqueueDownload(
                            contentId = episode.id,
                            isEpisode = true,
                            title = "${series.title} · S${episode.seasonNumber}E${episode.episodeNumber}",
                            subtitle = episode.title,
                            posterUrl = episode.thumbnailUrl.ifBlank { series.posterUrl },
                            downloadUrl = res.url,
                            filename = res.filename ?: "${series.slug}-s${episode.seasonNumber}e${episode.episodeNumber}.mp4"
                        )
                        refreshDownloads()
                        showMessage("Downloading S${episode.seasonNumber}E${episode.episodeNumber}…")
                    } else if (res.reason == "premium-required") {
                        showMessage("Active premium subscription required for downloads")
                        onRequireSubscription()
                    } else {
                        showMessage("Download is not available for this episode")
                    }
                }
                .onFailure { err ->
                    showMessage(err.message ?: "Could not start download")
                }
        }
    }

    fun refreshDownloads() {
        val list = downloadRepository.refreshDownloads()
        _uiState.update { it.copy(downloads = list) }
    }

    fun removeDownload(item: LocalDownloadItem) {
        val list = downloadRepository.removeDownload(item)
        _uiState.update {
            it.copy(downloads = list, snackbarMessage = "Removed \"${item.title}\"")
        }
    }

    fun initiateSubscriptionPayment(planCode: String, planName: String, amountUgx: Int, phone: String) {
        paymentPollJob?.cancel()
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    paymentFlow = PaymentFlowState(
                        activePlanCode = planCode,
                        activePlanName = planName,
                        amountUgx = amountUgx,
                        status = "submitting",
                        message = "Sending Mobile Money prompt to $phone…"
                    )
                )
            }
            repository.initiatePayment(planCode, phone)
                .onSuccess { res ->
                    val pid = res.paymentId ?: ""
                    _uiState.update {
                        it.copy(
                            paymentFlow = it.paymentFlow.copy(
                                paymentId = pid,
                                status = "pending",
                                message = "Approve the Mobile Money PIN prompt on your phone."
                            )
                        )
                    }
                    startPaymentPolling(pid)
                }
                .onFailure { err ->
                    _uiState.update {
                        it.copy(
                            paymentFlow = it.paymentFlow.copy(
                                status = "failed",
                                message = err.message ?: "Payment request failed"
                            )
                        )
                    }
                }
        }
    }

    private fun startPaymentPolling(paymentId: String) {
        paymentPollJob?.cancel()
        paymentPollJob = viewModelScope.launch {
            repeat(40) { // Poll up to ~2 minutes
                delay(3000)
                val res = repository.pollPaymentStatus(paymentId).getOrNull() ?: return@repeat
                when (res.status) {
                    "successful" -> {
                        _uiState.update {
                            it.copy(
                                paymentFlow = it.paymentFlow.copy(
                                    status = "successful",
                                    message = "Payment confirmed! Your unlimited MovieStream subscription is now active."
                                )
                            )
                        }
                        refreshAccount()
                        return@launch
                    }
                    "failed" -> {
                        _uiState.update {
                            it.copy(
                                paymentFlow = it.paymentFlow.copy(
                                    status = "failed",
                                    message = res.reason ?: "Payment was declined or expired."
                                )
                            )
                        }
                        return@launch
                    }
                }
            }
            _uiState.update {
                it.copy(
                    paymentFlow = it.paymentFlow.copy(
                        status = "pending",
                        message = "Still waiting for Mobile Money confirmation. Pull to refresh your account once approved."
                    )
                )
            }
        }
    }

    fun resetPaymentFlow() {
        paymentPollJob?.cancel()
        _uiState.update { it.copy(paymentFlow = PaymentFlowState()) }
    }

    fun cancelSubscription() {
        viewModelScope.launch {
            repository.cancelSubscription()
                .onSuccess {
                    showMessage("Subscription cancelled. You keep access until the expiry date.")
                    refreshAccount()
                }
                .onFailure { err ->
                    showMessage(err.message ?: "Could not cancel subscription")
                }
        }
    }

    fun setWifiOnlyDownloads(enabled: Boolean) {
        tokenStore.wifiOnlyDownloads = enabled
        _uiState.update { it.copy(wifiOnlyDownloads = enabled) }
    }

    fun setAutoPlayNextEpisode(enabled: Boolean) {
        tokenStore.autoPlayNextEpisode = enabled
        _uiState.update { it.copy(autoPlayNextEpisode = enabled) }
    }

    fun setVideoQuality(quality: String) {
        tokenStore.videoQuality = quality
        _uiState.update { it.copy(videoQuality = quality) }
    }

    fun showMessage(msg: String) {
        _uiState.update { it.copy(snackbarMessage = msg) }
    }

    fun clearMessage() {
        _uiState.update { it.copy(snackbarMessage = null) }
    }

    fun findMovieBySlug(slug: String): MovieDto? =
        _uiState.value.catalog.movies.firstOrNull { it.slug == slug || it.id == slug }

    fun findSeriesBySlug(slug: String): SeriesDto? =
        _uiState.value.catalog.series.firstOrNull { it.slug == slug || it.id == slug }
}
