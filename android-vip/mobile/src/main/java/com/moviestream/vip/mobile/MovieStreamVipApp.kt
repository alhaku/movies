package com.moviestream.vip.mobile

import android.app.Application
import com.moviestream.vip.core.data.local.VipPreferences
import com.moviestream.vip.core.data.local.VipTokenStore
import com.moviestream.vip.core.data.remote.VipNetworkModule
import com.moviestream.vip.core.data.repository.VipRepository

class MovieStreamVipApp : Application() {

    lateinit var tokenStore: VipTokenStore
        private set
    lateinit var preferences: VipPreferences
        private set
    lateinit var repository: VipRepository
        private set

    override fun onCreate() {
        super.onCreate()
        tokenStore = VipTokenStore(this, devicePrefix = "vip-mobile")
        preferences = VipPreferences(this)
        val api = VipNetworkModule.createApiService(
            tokenStore = tokenStore,
            userAgentTag = "MovieStreamVIP-Mobile/${BuildConfig.VERSION_NAME}",
        )
        repository = VipRepository(
            api = api,
            tokenStore = tokenStore,
            deviceTypeLabel = "Android Mobile",
        )
    }
}
