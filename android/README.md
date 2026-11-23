# Movie Room — Native Android Application (Kotlin + Jetpack Compose)

Native Android movie and TV series streaming application for **Movie Room**, built with **Kotlin**, **Jetpack Compose**, **Material 3**, **Navigation Compose**, **Coroutines & Flow**, **Retrofit + OkHttp**, **Media3 ExoPlayer**, **Coil**, **Jetpack DataStore Preferences**, **SQLite local caching**, and **Android Keystore `EncryptedSharedPreferences`**.

## Preserved Production Backend

This Android client connects directly to the live **Movie Room** production backend deployed at:

```
https://movie-room-2.vercel.app/
```

It preserves and reuses your existing services without creating a second backend:
- **Vercel**: API hosting (`https://movie-room-2.vercel.app/api/mobile/*`)
- **Supabase**: Authentication & PostgreSQL database (`movies`, `series`, `episodes`, `genres`, `categories`, `profiles`, `subscriptions`, `subscription_plans`, `payments`, `watchlist`, `watch_history`, `media_sources`, `preview_usage`)
- **YoCinema API**: Movie & series catalogue, metadata, and streaming/download source resolution via your backend
- **MarzPay**: Ugandan MTN & Airtel Mobile Money UGX subscription checkout & server-side settlement

### Connected Backend Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /api/mobile/health` | Verifies Supabase PostgreSQL connectivity and catalogue counts |
| `POST /api/mobile/auth` | `login` (email or Uganda phone), `signup`, `refresh`, `forgot-password`, `change-password`, `logout` |
| `GET /api/mobile/catalog` | Live movies, series, episodes, genres, categories, `genreSections`, live `subscription_plans` (`type=plans`), search (`?q=`), pagination & detail (`type=movie`, `type=series-detail`) |
| `GET / POST /api/mobile/account` | Profile, verified subscription status, My List (`watchlist`), Continue Watching (`watch_history`), payment history, `update-profile`, `toggle-watchlist`, `save-progress` |
| `GET / POST /api/mobile/stream` | Server-verified viewing access and authorized stream URLs (`url`, `fallbackUrl`, `subtitleUrl`, `previewRemaining`) |
| `POST /api/preview/beat` | Server-enforced 2-minute (120-second) free viewing countdown (`start`, `tick`, `pause`) |
| `POST /api/mobile/download` | Server-verified premium full-movie & episode download tickets (`/api/download?ticket=...`) |
| `POST /api/mobile/payments` | MarzPay UGX checkout (`initiate`, `status` polling, `cancel`) |

### Backend Boundaries & Notes
- **Subscription Pricing**: Plans and UGX prices are loaded dynamically from the Supabase `subscription_plans` table (`GET /api/mobile/catalog?type=plans`), never hardcoded in the app. Update prices in Supabase to reflect across both web and Android immediately.
- **Google Sign-In**: The existing `/api/mobile/auth` endpoint currently supports email/phone + password login, signup, refresh, forgot-password, change-password, and logout (no Google OAuth token exchange endpoint is present yet). No fake Google button is shown.
- **Notifications**: Because no FCM push backend exists yet, the Home notifications button opens an in-app **Activity & Status** sheet showing live subscription status, download progress/completions, and recent payments.

## Architecture Overview

```
android/
├── gradle/libs.versions.toml                  # Centralized compatible dependency versions
├── app/build.gradle.kts                       # AGP 8.7.3, Kotlin 2.1.0, Compose, Media3, DataStore, R8
└── app/src/main/java/com/moviestream/app/
    ├── MovieStreamApplication.kt              # Application + global Coil ImageLoader (120 MB disk cache)
    ├── MainActivity.kt                        # Edge-to-edge Compose entry point
    ├── di/AppContainer.kt                     # Dependency container & ViewModelProvider.Factory
    ├── util/Validators.kt                     # UG phone normalization, email, URL & byte formatters
    ├── data/
    │   ├── model/Models.kt                    # Gson DTOs matching live backend contracts
    │   ├── remote/MovieStreamApi.kt           # Retrofit service interface
    │   ├── remote/ApiClient.kt                # OkHttp client, 401 JWT refresh, public ETag cache, Media3 client
    │   ├── local/TokenStore.kt                # EncryptedSharedPreferences (JWTs & download index)
    │   ├── local/UserPreferencesStore.kt      # Jetpack DataStore (Wi-Fi only, autoplay, quality, notifications)
    │   ├── local/MovieStreamLocalDb.kt        # SQLite catalog & account snapshot cache
    │   ├── downloads/DownloadRepository.kt    # Android DownloadManager + file integrity verification
    │   └── repository/MovieStreamRepository.kt
    └── ui/
        ├── theme/{Color,Type,Theme}.kt        # Dark cinema black & crimson red-gradient theme
        ├── components/Branding.kt             # Movie Room emblem, wordmark, gradient button, shimmers, Screen H popup
        ├── navigation/MovieStreamNavHost.kt   # Navigation Compose routes & bottom bar
        ├── viewmodel/AppViewModel.kt          # Reactive StateFlow MVVM state holder
        └── screens/
            ├── SplashScreen.kt                # Screen A: Animated Movie Room splash + session bootstrap
            ├── AuthScreen.kt                  # Screen B: Sign In, Create Account, Forgot Password
            ├── HomeScreen.kt                  # Screen C: Featured carousel, Continue Watching, YoCinema rows, Activity sheet
            ├── BrowseScreens.kt               # Movies & Series grids (pagination/filters) + live Search
            ├── DetailScreens.kt               # Screen D: Movie Details (About/Trailers/Similar) & Series Details
            ├── VideoPlayerScreen.kt           # Screen E: Media3 ExoPlayer (tracks, speed, fullscreen, 2-min gate)
            ├── SubscriptionScreen.kt          # Screen F: Live plans + MarzPay checkout (Pending/Success/Failed)
            ├── DownloadsScreen.kt             # Real background downloads with progress, verify & retry
            └── ProfileScreen.kt               # Screen G: Profile, Watch History, Payments, DataStore Settings, Logout
```

## Opening & Building in Android Studio

1. Open **Android Studio** (Ladybug 2024.2+ recommended, **JDK 17**, **Android SDK 35**).
2. Choose **Open** and select the `android/` folder.
3. Let Gradle sync (`Gradle 8.11.1`, `AGP 8.7.3`, `Kotlin 2.1.0`).
4. Run the `app` configuration on an emulator or Android device (`minSdk 24`, `targetSdk 35`).

### Override Backend URL (Optional)
Default: `https://movie-room-2.vercel.app/`

Override via `android/local.properties` or CLI without changing source code:
```properties
# android/local.properties
MOVIEROOM_API_BASE_URL=https://movie-room-2.vercel.app
```
For local emulator testing against `npm run dev` on port `3000`:
```properties
MOVIEROOM_API_BASE_URL=http://10.0.2.2:3000
```

### Command-Line Builds & Unit Tests

```bash
cd android

# Run JVM unit tests (Validators & JSON contract tests)
./gradlew testDebugUnitTest

# Build Debug APK -> app/build/outputs/apk/debug/app-debug.apk
./gradlew assembleDebug

# Build Signed Release APK (after configuring android/keystore.properties)
./gradlew assembleRelease

# Build Signed Google Play App Bundle (AAB)
./gradlew bundleRelease
```

### Release Signing Setup
1. Generate a private upload keystore (never commit `.jks` or `keystore.properties`):
   ```bash
   keytool -genkey -v -keystore android/release-keystore.jks \
     -alias movieroom -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Copy `android/keystore.properties.example` to `android/keystore.properties` and set `storeFile`, `storePassword`, `keyAlias`, and `keyPassword`.
