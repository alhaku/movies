# Movie Stream — Native Android Application (Kotlin + Jetpack Compose)

Native Android movie and TV series streaming application for **Movie Stream**, built with **Kotlin**, **Jetpack Compose**, **Material 3**, **Navigation Compose**, **Coroutines & Flow**, **Retrofit + OkHttp**, **Media3 ExoPlayer**, **Coil**, **Jetpack DataStore Preferences**, **SQLite local caching**, and **Android Keystore `EncryptedSharedPreferences`**.

## Preserved Production Backend

This Android client connects directly to the live **Movie Stream** production backend deployed at:

```
https://moviestream.uk/
```

It stays 100% in sync with the website without creating a second backend:
- **Unified API**: `/api/mobile/*` endpoints backed by the exact same catalog, promo code, subscription, device limit, and referral services as the website.
- **Database & Auth**: Supabase Authentication & PostgreSQL (`movies`, `series`, `episodes`, `genres`, `categories`, `profiles`, `subscriptions`, `subscription_plans`, `promo_codes`, `promo_redemptions`, `payments`, `watchlist`, `watch_history`, `media_sources`, `preview_usage`, `user_devices`).
- **Media & Streaming**: MunoWatch / YoCinema / Bunny Stream proxy & high-speed delivery with dark cinema loading skeleton overlay.
- **MarzPay**: Ugandan MTN & Airtel Mobile Money UGX subscription checkout & server-side settlement.

### Connected Backend Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /api/mobile/health` | Verifies PostgreSQL connectivity and catalogue counts |
| `POST /api/mobile/auth` | `login` (email or Uganda phone), `signup` (triggers one-time promo onboarding), `refresh`, `forgot-password`, `change-password`, `logout` |
| `GET /api/mobile/catalog` | Full paginated movies & series, genres, counted categories, VJs, release years, `genreSections`, live `subscription_plans` (`type=plans`), unified search (`?q=`) across movies & series, and detail (`type=movie`, `type=series-detail`) |
| `GET / POST /api/mobile/account` | Profile, verified subscription & promo status (`paid_subscription`, `promotional_access`, `expired_promo`, `free`), My List (`watchlist`), Continue Watching (`watch_history`), payment history, `update-profile`, `toggle-watchlist`, `save-progress`, `redeem-promo`, `dismiss-promo-popup` |
| `GET / POST /api/mobile/stream` | Server-verified viewing access (`paid`, `promotional`, `promo-expired`, `preview-used`) and authorized stream URLs (`url`, `fallbackUrl`, `subtitleUrl`, `previewRemaining`) |
| `POST /api/mobile/preview-heartbeat` | Server-enforced 2-minute (120-second) free viewing countdown (`start`, `tick`, `pause`) |
| `POST /api/mobile/download` | Server-verified premium full-movie & episode download tickets (`/api/download?ticket=...`) |
| `POST /api/mobile/payments` | MarzPay UGX checkout (`initiate`, `status` polling, `cancel`) |
| `GET / POST /api/mobile/devices` | 3-device session limit management & remote logout |
| `GET / POST /api/mobile/referrals` | Refer & Earn dashboard, code sharing, and withdrawal requests |
| `GET /api/mobile/app-update` | In-app official APK release checker |

### Synced Features & Behavior
- **App Name & Storage**: Branded **Movie Stream** (`Downloads/MovieStream` & `Movies/MovieStream`, with automatic fallback detection for previously saved `MovieRoom` downloads).
- **Promo Code & Free Trial System**: New users see a one-time welcome popup after registration where they can manually enter a promo code or Skip (never pre-filled or auto-applied). Users can also redeem promo codes anytime in **Profile** or **Subscription Plans**. Paid subscriptions always take priority over promotional access, and expired promotional access prompts a subscription upgrade.
- **Unified Search & Taxonomy**: Search matches movies and series by title, description, genre, category, VJ, cast, director, or release year. Browse screens include synced Genre, Category, VJ, Release Year, and Sort filters.
- **Video Player Skeleton**: Displays a dark cinema loading/buffering skeleton overlay while resolving or buffering streams.
- **Live TV Removed**: Live TV has been removed from both the website and Android app.

## Opening & Building in Android Studio

1. Open **Android Studio** (Ladybug 2024.2+ recommended, **JDK 17**, **Android SDK 35**).
2. Choose **Open** and select the `android/` folder.
3. Let Gradle sync (`Gradle 8.11.1`, `AGP 8.7.3`, `Kotlin 2.1.0`).
4. Run the `app` configuration on an emulator or Android device (`minSdk 24`, `targetSdk 35`).

### Override Backend URL (Optional)
Default: `https://moviestream.uk`

Override via `android/local.properties` or CLI without changing source code:
```properties
# android/local.properties
MOVIESTREAM_API_BASE_URL=https://moviestream.uk
```
For local emulator testing against `npm run dev` on port `3000`:
```properties
MOVIESTREAM_API_BASE_URL=http://10.0.2.2:3000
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
     -alias moviestream -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Copy `android/keystore.properties.example` to `android/keystore.properties` and set `storeFile`, `storePassword`, `keyAlias`, and `keyPassword`.
