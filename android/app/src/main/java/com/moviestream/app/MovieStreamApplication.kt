package com.moviestream.app

import android.app.Application
import com.moviestream.app.data.downloads.DownloadRepository
import com.moviestream.app.data.local.TokenStore
import com.moviestream.app.data.remote.ApiClient
import com.moviestream.app.data.repository.MovieStreamRepository

class MovieStreamApplication : Application() {

    lateinit var tokenStore: TokenStore
        private set
    lateinit var repository: MovieStreamRepository
        private set
    lateinit var downloadRepository: DownloadRepository
        private set

    override fun onCreate() {
        super.onCreate()
        tokenStore = TokenStore(this)
        val client = ApiClient(tokenStore)
        repository = MovieStreamRepository(client.api, tokenStore)
        downloadRepository = DownloadRepository(this, tokenStore)
    }
}
