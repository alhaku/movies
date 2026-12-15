package com.moviestream.vip.tv.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.moviestream.vip.core.data.local.VipPreferences
import com.moviestream.vip.core.data.local.VipUserSettings
import com.moviestream.vip.core.data.model.AccountResponse
import com.moviestream.vip.core.data.model.DeviceItemDto
import com.moviestream.vip.core.data.model.SubscriptionPlanDto
import com.moviestream.vip.core.data.model.VidSrcMovieDto
import com.moviestream.vip.core.data.model.VipEntitlementGate
import com.moviestream.vip.core.data.model.VipPlaybackDecision
import com.moviestream.vip.core.data.repository.VipRepository
import com.moviestream.vip.core.data.repository.VipResult
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class TvMovieRail(
    val id: String,
    val title: String,
    val movies: List<VidSrcMovieDto>,
)

data class VipTvUiState(
    val isSignedIn: Boolean = false,
    val isAuthBusy: Boolean = false,
    val authError: String? = null,

    // Account, Plans, Devices
    val account: AccountResponse? = null,
    val plans: List<SubscriptionPlanDto> = emptyList(),
    val devices: List<DeviceItemDto> = emptyList(),
    val maxDevices: Int = 3,

    // Movies-Only VidSrc TV Carousels
    val rails: List<TvMovieRail> = emptyList(),
    val focusedMovie: VidSrcMovieDto? = null,
    val isLoadingRails: Boolean = false,
    val catalogError: String? = null,

    // Search
    val searchQuery: String = "",
    val searchResults: List<VidSrcMovieDto> = emptyList(),
    val isSearching: Boolean = false,

    // Detail & Playback
    val selectedMovie: VidSrcMovieDto? = null,
    val activeEmbedUrl: String? = null,
    val isAuthorizingPlayback: Boolean = false,
    val paywallMessage: String? = null,
    val playbackError: String? = null,

    // Payments & Promo
    val isPaymentBusy: Boolean = false,
    val paymentStatusMessage: String? = null,
    val paymentError: String? = null,
) {
    val isVipSubscriber: Boolean
        get() = VipEntitlementGate.canStreamLocally(account?.subscription)

    val heroMovie: VidSrcMovieDto?
        get() = focusedMovie ?: rails.firstOrNull()?.movies?.firstOrNull()
}

class VipTvViewModel(
    private val repository: VipRepository,
    private val preferences: VipPreferences,
) : ViewModel() {

    private val _uiState = MutableStateFlow(VipTvUiState(isSignedIn = repository.isSignedIn()))
    val uiState: StateFlow<VipTvUiState> = _uiState.asStateFlow()

    val settings: StateFlow<VipUserSettings> = preferences.settingsFlow.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5_000),
        initialValue = VipUserSettings(),
    )

    private var paymentPollJob: Job? = null

    init {
        viewModelScope.launch { repository.syncAdBlockerPolicy() }
        if (repository.isSignedIn()) {
            bootstrapTvData()
        }
    }

    private fun bootstrapTvData() {
        refreshAccount()
        loadPlans()
        loadDevices()
        loadTvMovieRails()
    }

    fun signIn(identifier: String, password: String) {
        if (identifier.isBlank() || password.isBlank()) {
            _uiState.update { it.copy(authError = "Enter your email/phone and password.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isAuthBusy = true, authError = null) }
            when (val res = repository.signIn(identifier, password)) {
                is VipResult.Success -> {
                    _uiState.update { it.copy(isAuthBusy = false, isSignedIn = true, authError = null) }
                    bootstrapTvData()
                }
                is VipResult.Error -> _uiState.update { it.copy(isAuthBusy = false, authError = res.message) }
            }
        }
    }

    fun signUp(fullName: String, email: String, phone: String, password: String) {
        if (fullName.isBlank() || email.isBlank() || password.length < 6) {
            _uiState.update { it.copy(authError = "Enter full name, email, and a 6+ character password.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isAuthBusy = true, authError = null) }
            when (val res = repository.signUp(fullName, email, phone, password)) {
                is VipResult.Success -> {
                    _uiState.update { it.copy(isAuthBusy = false, isSignedIn = true, authError = null) }
                    bootstrapTvData()
                }
                is VipResult.Error -> _uiState.update { it.copy(isAuthBusy = false, authError = res.message) }
            }
        }
    }

    fun signOut() {
        paymentPollJob?.cancel()
        viewModelScope.launch {
            repository.signOut()
            _uiState.value = VipTvUiState(isSignedIn = false)
        }
    }

    fun refreshAccount() {
        viewModelScope.launch {
            when (val res = repository.fetchAccount()) {
                is VipResult.Success -> _uiState.update { it.copy(account = res.data) }
                is VipResult.Error -> Unit
            }
        }
    }

    fun loadPlans() {
        viewModelScope.launch {
            when (val res = repository.fetchPlans()) {
                is VipResult.Success -> _uiState.update { it.copy(plans = res.data) }
                is VipResult.Error -> Unit
            }
        }
    }

    fun loadDevices() {
        viewModelScope.launch {
            when (val res = repository.fetchDevices()) {
                is VipResult.Success -> _uiState.update {
                    it.copy(devices = res.data.devices, maxDevices = res.data.maxDevices)
                }
                is VipResult.Error -> Unit
            }
        }
    }

    fun removeDevice(recordId: String) {
        viewModelScope.launch {
            if (repository.removeDevice(recordId) is VipResult.Success) {
                loadDevices()
            }
        }
    }

    fun loadTvMovieRails() {
        viewModelScope.launch {
            _uiState.update { it.copy(isLoadingRails = true, catalogError = null) }
            val trendingDeferred = async { repository.fetchVidSrcMovies(category = "trending", page = 1) }
            val popularDeferred = async { repository.fetchVidSrcMovies(category = "popular", page = 1) }
            val topRatedDeferred = async { repository.fetchVidSrcMovies(category = "top_rated", page = 1) }
            val newReleasesDeferred = async { repository.fetchVidSrcMovies(category = "new_releases", page = 1) }

            val trending = (trendingDeferred.await() as? VipResult.Success)?.data?.items.orEmpty()
            val popular = (popularDeferred.await() as? VipResult.Success)?.data?.items.orEmpty()
            val topRated = (topRatedDeferred.await() as? VipResult.Success)?.data?.items.orEmpty()
            val newReleases = (newReleasesDeferred.await() as? VipResult.Success)?.data?.items.orEmpty()

            val rails = listOf(
                TvMovieRail("trending", "Trending Movies", trending),
                TvMovieRail("new_releases", "New Releases", newReleases),
                TvMovieRail("popular", "Popular Movies", popular),
                TvMovieRail("top_rated", "Top Rated Cinema", topRated),
            ).filter { it.movies.isNotEmpty() }

            _uiState.update {
                it.copy(
                    rails = rails,
                    focusedMovie = it.focusedMovie ?: rails.firstOrNull()?.movies?.firstOrNull(),
                    isLoadingRails = false,
                    catalogError = if (rails.isEmpty()) "Could not load VidSrc movies catalog." else null,
                )
            }
        }
    }

    fun onMovieFocused(movie: VidSrcMovieDto) {
        _uiState.update { it.copy(focusedMovie = movie) }
    }

    fun openMovieDetail(movie: VidSrcMovieDto) {
        _uiState.update {
            it.copy(
                selectedMovie = movie,
                activeEmbedUrl = null,
                paywallMessage = null,
                playbackError = null,
            )
        }
    }

    fun closeMovieDetail() {
        _uiState.update { it.copy(selectedMovie = null, activeEmbedUrl = null) }
    }

    fun updateSearchQuery(q: String) {
        _uiState.update { it.copy(searchQuery = q) }
    }

    fun executeSearch() {
        val q = _uiState.value.searchQuery.trim()
        if (q.isEmpty()) {
            _uiState.update { it.copy(searchResults = emptyList(), isSearching = false) }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isSearching = true) }
            when (val res = repository.fetchVidSrcMovies(query = q, page = 1)) {
                is VipResult.Success -> _uiState.update { it.copy(searchResults = res.data.items, isSearching = false) }
                is VipResult.Error -> _uiState.update { it.copy(isSearching = false) }
            }
        }
    }

    fun requestVipPlayback(movie: VidSrcMovieDto) {
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    selectedMovie = movie,
                    isAuthorizingPlayback = true,
                    paywallMessage = null,
                    playbackError = null,
                )
            }
            val s = settings.value
            when (
                val decision = repository.authorizeMoviePlayback(
                    movie = movie,
                    autoplay = s.autoplayEnabled,
                    subtitleLang = s.subtitleLanguage,
                )
            ) {
                is VipPlaybackDecision.Authorized -> {
                    _uiState.update {
                        it.copy(
                            isAuthorizingPlayback = false,
                            activeEmbedUrl = decision.embedUrl,
                        )
                    }
                }
                is VipPlaybackDecision.PremiumRequired -> {
                    _uiState.update {
                        it.copy(
                            isAuthorizingPlayback = false,
                            activeEmbedUrl = null,
                            paywallMessage = decision.message,
                        )
                    }
                    refreshAccount()
                }
                is VipPlaybackDecision.Error -> {
                    _uiState.update {
                        it.copy(
                            isAuthorizingPlayback = false,
                            activeEmbedUrl = null,
                            playbackError = decision.message,
                        )
                    }
                }
            }
        }
    }

    fun exitPlayer() {
        _uiState.update { it.copy(activeEmbedUrl = null) }
    }

    fun initiatePlanPayment(planCode: String, phone: String) {
        if (phone.trim().length < 9) {
            _uiState.update { it.copy(paymentError = "Enter a valid MTN or Airtel Uganda number.") }
            return
        }
        paymentPollJob?.cancel()
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    isPaymentBusy = true,
                    paymentError = null,
                    paymentStatusMessage = "Sending Mobile Money prompt to your phone...",
                )
            }
            when (val res = repository.initiateMobileMoneyPayment(planCode, phone)) {
                is VipResult.Success -> {
                    val paymentId = res.data.paymentId.orEmpty()
                    _uiState.update {
                        it.copy(paymentStatusMessage = "Confirm the Mobile Money PIN on your phone to unlock TV VIP.")
                    }
                    pollPayment(paymentId)
                }
                is VipResult.Error -> _uiState.update {
                    it.copy(isPaymentBusy = false, paymentError = res.message, paymentStatusMessage = null)
                }
            }
        }
    }

    private fun pollPayment(paymentId: String) {
        paymentPollJob?.cancel()
        paymentPollJob = viewModelScope.launch {
            repeat(24) {
                delay(4_000)
                when (val res = repository.pollPaymentStatus(paymentId)) {
                    is VipResult.Success -> {
                        when (res.data.status.lowercase()) {
                            "completed", "paid", "successful", "success" -> {
                                _uiState.update {
                                    it.copy(
                                        isPaymentBusy = false,
                                        paymentError = null,
                                        paymentStatusMessage = "VIP subscription activated on your TV!",
                                        paywallMessage = null,
                                    )
                                }
                                refreshAccount()
                                return@launch
                            }
                            "failed", "cancelled", "rejected" -> {
                                _uiState.update {
                                    it.copy(
                                        isPaymentBusy = false,
                                        paymentStatusMessage = null,
                                        paymentError = res.data.reason ?: "Payment failed.",
                                    )
                                }
                                return@launch
                            }
                        }
                    }
                    is VipResult.Error -> Unit
                }
            }
            _uiState.update { it.copy(isPaymentBusy = false) }
        }
    }

    fun redeemPromo(code: String) {
        if (code.trim().length < 3) {
            _uiState.update { it.copy(paymentError = "Enter a valid promo code.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isPaymentBusy = true, paymentError = null, paymentStatusMessage = null) }
            when (val res = repository.redeemPromoCode(code)) {
                is VipResult.Success -> {
                    _uiState.update {
                        it.copy(
                            isPaymentBusy = false,
                            paymentStatusMessage = res.data.message ?: "Promo code applied!",
                            paywallMessage = null,
                        )
                    }
                    refreshAccount()
                }
                is VipResult.Error -> _uiState.update { it.copy(isPaymentBusy = false, paymentError = res.message) }
            }
        }
    }

    fun setAutoplay(enabled: Boolean) {
        viewModelScope.launch { preferences.setAutoplay(enabled) }
    }

    fun setSubtitleLanguage(lang: String) {
        viewModelScope.launch { preferences.setSubtitleLanguage(lang) }
    }

    class Factory(
        private val repository: VipRepository,
        private val preferences: VipPreferences,
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return VipTvViewModel(repository, preferences) as T
        }
    }
}
