package com.moviestream.vip.mobile.viewmodel

import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import androidx.lifecycle.viewModelScope
import com.moviestream.vip.core.data.local.VipPreferences
import com.moviestream.vip.core.data.local.VipUserSettings
import com.moviestream.vip.core.data.model.AccountResponse
import com.moviestream.vip.core.data.model.DeviceItemDto
import com.moviestream.vip.core.data.model.SubscriptionPlanDto
import com.moviestream.vip.core.data.model.VidSrcCategoryDto
import com.moviestream.vip.core.data.model.VidSrcGenreDto
import com.moviestream.vip.core.data.model.VidSrcMovieDto
import com.moviestream.vip.core.data.model.VipEntitlementGate
import com.moviestream.vip.core.data.model.VipPlaybackDecision
import com.moviestream.vip.core.data.repository.VipRepository
import com.moviestream.vip.core.data.repository.VipResult
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.flow.update
import kotlinx.coroutines.launch

data class VipMobileUiState(
    val isSignedIn: Boolean = false,
    val isAuthBusy: Boolean = false,
    val authError: String? = null,
    val authNotice: String? = null,

    // Account & Subscription
    val account: AccountResponse? = null,
    val isAccountLoading: Boolean = false,
    val plans: List<SubscriptionPlanDto> = emptyList(),
    val devices: List<DeviceItemDto> = emptyList(),
    val maxDevices: Int = 3,

    // VidSrc Movies-Only Dashboard
    val selectedCategory: String = "trending",
    val selectedGenre: String = "",
    val categories: List<VidSrcCategoryDto> = defaultCategories,
    val genres: List<VidSrcGenreDto> = emptyList(),
    val movies: List<VidSrcMovieDto> = emptyList(),
    val page: Int = 1,
    val hasMorePages: Boolean = false,
    val isCatalogLoading: Boolean = false,
    val catalogError: String? = null,

    // Search
    val searchQuery: String = "",
    val searchResults: List<VidSrcMovieDto> = emptyList(),
    val isSearching: Boolean = false,

    // Selected Movie & Playback
    val selectedMovie: VidSrcMovieDto? = null,
    val isAuthorizingPlayback: Boolean = false,
    val activeEmbedUrl: String? = null,
    val paywallMessage: String? = null,
    val playbackError: String? = null,

    // Payments & Promo
    val isPaymentBusy: Boolean = false,
    val paymentStatusMessage: String? = null,
    val paymentError: String? = null,
    val activePaymentId: String? = null,
    val profileBannerMessage: String? = null,
) {
    val isVipSubscriber: Boolean
        get() = VipEntitlementGate.canStreamLocally(account?.subscription)

    val featuredMovie: VidSrcMovieDto?
        get() = movies.firstOrNull { !it.backdropUrl.isNullOrBlank() } ?: movies.firstOrNull()
}

private val defaultCategories = listOf(
    VidSrcCategoryDto("trending", "Trending", "Most watched right now"),
    VidSrcCategoryDto("popular", "Popular", "Global movie favorites"),
    VidSrcCategoryDto("top_rated", "Top Rated", "Highest rated cinema"),
    VidSrcCategoryDto("new_releases", "New Releases", "Fresh movie premieres"),
)

class VipMobileViewModel(
    private val repository: VipRepository,
    private val preferences: VipPreferences,
) : ViewModel() {

    private val _uiState = MutableStateFlow(
        VipMobileUiState(isSignedIn = repository.isSignedIn())
    )
    val uiState: StateFlow<VipMobileUiState> = _uiState.asStateFlow()

    val settings: StateFlow<VipUserSettings> = preferences.settingsFlow.stateIn(
        scope = viewModelScope,
        started = SharingStarted.WhileSubscribed(5_000),
        initialValue = VipUserSettings(),
    )

    private var paymentPollJob: Job? = null

    init {
        viewModelScope.launch {
            repository.syncAdBlockerPolicy()
        }
        if (repository.isSignedIn()) {
            bootstrapSignedInData()
        }
    }

    private fun bootstrapSignedInData() {
        refreshAccount()
        loadPlans()
        loadDevices()
        loadMovies(category = _uiState.value.selectedCategory, genre = "", page = 1, append = false)
    }

    // ---- Auth ----

    fun signIn(identifier: String, password: String) {
        if (identifier.isBlank() || password.isBlank()) {
            _uiState.update { it.copy(authError = "Enter your email/phone and password.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isAuthBusy = true, authError = null, authNotice = null) }
            when (val res = repository.signIn(identifier, password)) {
                is VipResult.Success -> {
                    _uiState.update { it.copy(isAuthBusy = false, isSignedIn = true, authError = null) }
                    bootstrapSignedInData()
                }
                is VipResult.Error -> {
                    _uiState.update { it.copy(isAuthBusy = false, authError = res.message) }
                }
            }
        }
    }

    fun signUp(fullName: String, email: String, phone: String, password: String) {
        if (fullName.isBlank() || email.isBlank() || password.length < 6) {
            _uiState.update { it.copy(authError = "Provide your full name, valid email, and a 6+ character password.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isAuthBusy = true, authError = null, authNotice = null) }
            when (val res = repository.signUp(fullName, email, phone, password)) {
                is VipResult.Success -> {
                    _uiState.update { it.copy(isAuthBusy = false, isSignedIn = true, authError = null) }
                    bootstrapSignedInData()
                }
                is VipResult.Error -> {
                    _uiState.update { it.copy(isAuthBusy = false, authError = res.message) }
                }
            }
        }
    }

    fun requestPasswordReset(email: String) {
        if (email.isBlank()) {
            _uiState.update { it.copy(authError = "Enter your account email first.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isAuthBusy = true, authError = null, authNotice = null) }
            when (val res = repository.requestPasswordReset(email)) {
                is VipResult.Success -> _uiState.update { it.copy(isAuthBusy = false, authNotice = res.data) }
                is VipResult.Error -> _uiState.update { it.copy(isAuthBusy = false, authError = res.message) }
            }
        }
    }

    fun signOut() {
        paymentPollJob?.cancel()
        viewModelScope.launch {
            repository.signOut()
            _uiState.value = VipMobileUiState(isSignedIn = false)
        }
    }

    // ---- Account, Plans & Devices ----

    fun refreshAccount() {
        viewModelScope.launch {
            _uiState.update { it.copy(isAccountLoading = true) }
            when (val res = repository.fetchAccount()) {
                is VipResult.Success -> _uiState.update {
                    it.copy(account = res.data, isAccountLoading = false)
                }
                is VipResult.Error -> _uiState.update { it.copy(isAccountLoading = false) }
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
            when (val res = repository.removeDevice(recordId)) {
                is VipResult.Success -> {
                    _uiState.update { it.copy(profileBannerMessage = "Device removed from your VIP account.") }
                    loadDevices()
                }
                is VipResult.Error -> _uiState.update { it.copy(profileBannerMessage = res.message) }
            }
        }
    }

    fun updateProfile(fullName: String, phone: String) {
        viewModelScope.launch {
            when (val res = repository.updateProfile(fullName, phone)) {
                is VipResult.Success -> {
                    _uiState.update { it.copy(profileBannerMessage = "Profile updated.") }
                    refreshAccount()
                }
                is VipResult.Error -> _uiState.update { it.copy(profileBannerMessage = res.message) }
            }
        }
    }

    fun clearProfileMessage() {
        _uiState.update { it.copy(profileBannerMessage = null) }
    }

    // ---- VidSrc Movies-Only Catalog ----

    fun selectCategory(category: String) {
        loadMovies(category = category, genre = _uiState.value.selectedGenre, page = 1, append = false)
    }

    fun selectGenre(genreSlug: String) {
        val nextGenre = if (_uiState.value.selectedGenre == genreSlug) "" else genreSlug
        loadMovies(category = _uiState.value.selectedCategory, genre = nextGenre, page = 1, append = false)
    }

    fun loadNextPage() {
        val state = _uiState.value
        if (state.isCatalogLoading || !state.hasMorePages) return
        loadMovies(
            category = state.selectedCategory,
            genre = state.selectedGenre,
            page = state.page + 1,
            append = true,
        )
    }

    fun refreshDashboard() {
        refreshAccount()
        loadMovies(
            category = _uiState.value.selectedCategory,
            genre = _uiState.value.selectedGenre,
            page = 1,
            append = false,
        )
    }

    private fun loadMovies(category: String, genre: String, page: Int, append: Boolean) {
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    selectedCategory = category,
                    selectedGenre = genre,
                    isCatalogLoading = true,
                    catalogError = null,
                )
            }
            when (val res = repository.fetchVidSrcMovies(category = category, genre = genre, page = page)) {
                is VipResult.Success -> {
                    val data = res.data
                    _uiState.update { cur ->
                        val merged = if (append) {
                            (cur.movies + data.items).distinctBy { it.preferredMediaId }
                        } else {
                            data.items
                        }
                        cur.copy(
                            movies = merged,
                            page = data.page,
                            hasMorePages = data.hasMorePages,
                            categories = data.categories.ifEmpty { cur.categories },
                            genres = data.genres.ifEmpty { cur.genres },
                            isCatalogLoading = false,
                        )
                    }
                }
                is VipResult.Error -> {
                    _uiState.update { it.copy(isCatalogLoading = false, catalogError = res.message) }
                }
            }
        }
    }

    // ---- Search ----

    fun updateSearchQuery(query: String) {
        _uiState.update { it.copy(searchQuery = query) }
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
                is VipResult.Success -> _uiState.update {
                    it.copy(searchResults = res.data.items, isSearching = false)
                }
                is VipResult.Error -> _uiState.update { it.copy(isSearching = false) }
            }
        }
    }

    // ---- Movie Detail & Strict VIP Playback ----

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

    fun requestVipMoviePlayback(movie: VidSrcMovieDto, onAuthorized: () -> Unit) {
        viewModelScope.launch {
            _uiState.update {
                it.copy(
                    selectedMovie = movie,
                    isAuthorizingPlayback = true,
                    paywallMessage = null,
                    playbackError = null,
                )
            }
            val currentSettings = settings.value
            when (
                val decision = repository.authorizeMoviePlayback(
                    movie = movie,
                    autoplay = currentSettings.autoplayEnabled,
                    subtitleLang = currentSettings.subtitleLanguage,
                )
            ) {
                is VipPlaybackDecision.Authorized -> {
                    _uiState.update {
                        it.copy(
                            isAuthorizingPlayback = false,
                            activeEmbedUrl = decision.embedUrl,
                            paywallMessage = null,
                        )
                    }
                    onAuthorized()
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

    fun clearActivePlayback() {
        _uiState.update { it.copy(activeEmbedUrl = null) }
    }

    // ---- Payments & Promo Redemption ----

    fun initiatePlanPayment(planCode: String, phone: String) {
        if (phone.trim().length < 9) {
            _uiState.update { it.copy(paymentError = "Enter a valid MTN or Airtel Uganda phone number.") }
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
                        it.copy(
                            activePaymentId = paymentId,
                            paymentStatusMessage = "Approve the Mobile Money PIN prompt on your phone to activate VIP.",
                        )
                    }
                    startPollingPayment(paymentId)
                }
                is VipResult.Error -> {
                    _uiState.update {
                        it.copy(
                            isPaymentBusy = false,
                            paymentError = res.message,
                            paymentStatusMessage = null,
                        )
                    }
                }
            }
        }
    }

    private fun startPollingPayment(paymentId: String) {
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
                                        activePaymentId = null,
                                        paymentError = null,
                                        paymentStatusMessage = "Payment confirmed! Your MovieStream VIP subscription is now active.",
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
                                        activePaymentId = null,
                                        paymentStatusMessage = null,
                                        paymentError = res.data.reason ?: "Payment was not completed.",
                                    )
                                }
                                return@launch
                            }
                        }
                    }
                    is VipResult.Error -> Unit
                }
            }
            _uiState.update {
                it.copy(
                    isPaymentBusy = false,
                    paymentStatusMessage = "Still waiting for confirmation. Pull to refresh once you approve the prompt.",
                )
            }
        }
    }

    fun redeemPromo(code: String) {
        if (code.trim().length < 3) {
            _uiState.update { it.copy(paymentError = "Enter a valid VIP promo code.") }
            return
        }
        viewModelScope.launch {
            _uiState.update { it.copy(isPaymentBusy = true, paymentError = null, paymentStatusMessage = null) }
            when (val res = repository.redeemPromoCode(code)) {
                is VipResult.Success -> {
                    _uiState.update {
                        it.copy(
                            isPaymentBusy = false,
                            paymentStatusMessage = res.data.message ?: "VIP promo code activated!",
                            paywallMessage = null,
                        )
                    }
                    refreshAccount()
                }
                is VipResult.Error -> {
                    _uiState.update { it.copy(isPaymentBusy = false, paymentError = res.message) }
                }
            }
        }
    }

    fun cancelSubscription() {
        viewModelScope.launch {
            _uiState.update { it.copy(isPaymentBusy = true, paymentError = null) }
            when (val res = repository.cancelSubscription()) {
                is VipResult.Success -> {
                    _uiState.update {
                        it.copy(
                            isPaymentBusy = false,
                            paymentStatusMessage = "Auto-renewal cancelled. You keep VIP access until expiry.",
                        )
                    }
                    refreshAccount()
                }
                is VipResult.Error -> {
                    _uiState.update { it.copy(isPaymentBusy = false, paymentError = res.message) }
                }
            }
        }
    }

    // ---- Settings ----

    fun setAutoplay(enabled: Boolean) {
        viewModelScope.launch { preferences.setAutoplay(enabled) }
    }

    fun setSubtitleLanguage(lang: String) {
        viewModelScope.launch { preferences.setSubtitleLanguage(lang) }
    }

    fun setDataSaver(enabled: Boolean) {
        viewModelScope.launch { preferences.setDataSaver(enabled) }
    }

    class Factory(
        private val repository: VipRepository,
        private val preferences: VipPreferences,
    ) : ViewModelProvider.Factory {
        @Suppress("UNCHECKED_CAST")
        override fun <T : ViewModel> create(modelClass: Class<T>): T {
            return VipMobileViewModel(repository, preferences) as T
        }
    }
}
