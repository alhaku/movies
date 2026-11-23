package com.moviestream.app.di

import android.app.Application
import androidx.lifecycle.ViewModel
import androidx.lifecycle.ViewModelProvider
import com.moviestream.app.data.downloads.DownloadRepository
import com.moviestream.app.data.local.MovieStreamLocalDb
import com.moviestream.app.data.local.TokenStore
import com.moviestream.app.data.local.UserPreferencesStore
import com.moviestream.app.data.remote.ApiClient
import com.moviestream.app.data.repository.MovieStreamRepository
import com.moviestream.app.ui.viewmodel.AppViewModel

/**
 * Application-scoped dependency container providing single instances of storage,
 * networking, repositories, and ViewModel factories with clean separation of concerns.
 */
class AppContainer(private val application: Application) {

    val tokenStore: TokenStore by lazy { TokenStore(application) }

    val userPreferencesStore: UserPreferencesStore by lazy { UserPreferencesStore(application) }

    val localDb: MovieStreamLocalDb by lazy { MovieStreamLocalDb(application) }

    val apiClient: ApiClient by lazy { ApiClient(application, tokenStore) }

    val repository: MovieStreamRepository by lazy {
        MovieStreamRepository(
            api = apiClient.api,
            tokenStore = tokenStore,
            localDb = localDb,
            clearHttpCache = { apiClient.clearHttpCache() }
        )
    }

    val downloadRepository: DownloadRepository by lazy {
        DownloadRepository(application, tokenStore)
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
                        mediaOkHttpClient = apiClient.mediaOkHttpClient
                    ) as T
                }
                throw IllegalArgumentException("Unknown ViewModel class: ${modelClass.name}")
            }
        }
    }
}
