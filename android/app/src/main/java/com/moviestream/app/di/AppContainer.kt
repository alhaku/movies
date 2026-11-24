package com.moviestream.app.di

import android.app.Application
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import com.moviestream.app.data.downloads.DownloadRepository
import com.moviestream.app.data.local.DeviceIdentityProvider
import com.moviestream.app.data.local.MovieStreamLocalDb
import com.moviestream.app.data.local.TokenStore
import com.moviestream.app.data.local.UserPreferencesStore
import com.moviestream.app.data.media.VideoSegmentCache
import com.moviestream.app.data.remote.ApiClient
import com.moviestream.app.data.repository.MovieStreamRepository
import com.moviestream.app.ui.viewmodel.AppViewModel
import kotlinx.coroutines.flow.MutableSharedFlow
import kotlinx.coroutines.flow.asSharedFlow

/**
 * Application-scoped dependency container providing single instances of storage,
 * networking, repositories, and ViewModel factories with clean separation of concerns.
 */
class AppContainer(private val application: Application) {

    val tokenStore: TokenStore by lazy { TokenStore(application) }

    val deviceIdentityProvider: DeviceIdentityProvider by lazy { DeviceIdentityProvider(application) }

    val userPreferencesStore: UserPreferencesStore by lazy { UserPreferencesStore(application) }

    val localDb: MovieStreamLocalDb by lazy { MovieStreamLocalDb(application) }

    private val _deviceRevokedEvents = MutableSharedFlow<String>(extraBufferCapacity = 2)
    val deviceRevokedEvents = _deviceRevokedEvents.asSharedFlow()

    val apiClient: ApiClient by lazy {
        ApiClient(
            context = application,
            tokenStore = tokenStore,
            deviceIdentityProvider = deviceIdentityProvider,
            onDeviceRevoked = { message ->
                _deviceRevokedEvents.tryEmit(message)
            }
        )
    }

    val repository: MovieStreamRepository by lazy {
        MovieStreamRepository(
            api = apiClient.api,
            tokenStore = tokenStore,
            localDb = localDb,
            deviceIdentityProvider = deviceIdentityProvider,
            clearHttpCache = { apiClient.clearHttpCache() }
        )
    }

    val downloadRepository: DownloadRepository by lazy {
        DownloadRepository(application, tokenStore)
    }

    val videoSegmentCache: VideoSegmentCache by lazy {
        VideoSegmentCache(application)
    }

    val appViewModelFactory: ViewModelProvider.Factory by lazy {
        object : ViewModelProvider.Factory {
            @Suppress("UNCHECKED_CAST")
            override fun <T : ViewModel> create(modelClass: Class<T>): T {
                if (modelClass.isAssignableFrom(AppViewModel::class.java)) {
                    return AppViewModel(
                        application = application,
                        repository = repository,
                        downloadRepository = downloadRepository,
                        tokenStore = tokenStore,
                        preferencesStore = userPreferencesStore,
                        mediaOkHttpClient = apiClient.mediaOkHttpClient,
                        videoSegmentCache = videoSegmentCache,
                        deviceRevokedEvents = deviceRevokedEvents
                    ) as T
                }
                throw IllegalArgumentException("Unknown ViewModel class: ${modelClass.name}")
            }
        }
    }
}
