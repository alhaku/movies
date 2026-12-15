package com.moviestream.vip.tv

import android.app.Application
import com.moviestream.vip.core.data.local.VipPreferences
import com.moviestream.vip.core.data.local.VipTokenStore
import com.moviestream.vip.core.data.remote.VipNetworkModule
import com.moviestream.vip.core.data.repository.VipRepository

class MovieStreamVipTvApp : Application() {

    lateinit var tokenStore: VipTokenStore
        private set
    lateinit var preferences: VipPreferences
        private set
    lateinit var repository: VipRepository
        private set

    override fun onCreate() {
        super.onCreate()
        tokenStore = VipTokenStore(this, devicePrefix = "vip-tv")
        preferences = VipPreferences(this)
        val api = VipNetworkModule.createApiService(
            tokenStore = tokenStore,
            userAgentTag = "MovieStreamVIP-AndroidTV/${BuildConfig.VERSION_NAME}",
        )
        repository = VipRepository(
            api = api,
            tokenStore = tokenStore,
            deviceTypeLabel = "Android TV",
        )
    }
}
