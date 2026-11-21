# MovieStream Android App (Kotlin + Jetpack Compose)

Native Android movie-streaming application for **MovieStream**, built with Kotlin, Jetpack Compose, Material 3, Navigation Compose, Media3 ExoPlayer, Retrofit + OkHttp automatic JWT refresh, Coil, local SQLite caching (`MovieStreamLocalDb`), and Android Keystore `EncryptedSharedPreferences`.

## Real Database & Backend Integration

This Android app connects directly to the live **MovieStream** backend and shares the exact same **Supabase PostgreSQL** database (`movies`, `series`, `episodes`, `genres`, `categories`, `profiles`, `subscriptions`, `subscription_plans`, `payments`, `watchlist`, `watch_history`, `media_sources`, `preview_usage`), **Supabase Auth** accounts, **YOCINEMA / Bunny** streaming & full-movie download pipeline, **MarzPay** UGX mobile money checkout, and server-side 2-minute free viewing rule.

### Connected Backend Endpoints

| Endpoint | Purpose |
|---|---|
| `GET /api/mobile/health` | Verifies live Supabase PostgreSQL connectivity and published catalogue counts |
| `POST /api/mobile/auth` | `login` (email or Uganda phone), `signup`, `refresh`, `forgot-password`, `change-password`, `logout` |
| `GET /api/mobile/catalog` | Live movies, series, episodes, genres, categories, plans, server-side search (`?q=`), genre/category filters, and single-title detail (`type=movie` / `type=series-detail`) |
| `GET / POST /api/mobile/account` | Profile, verified subscription status, My List (`watchlist`), Continue Watching (`watch_history`), payment history |
| `GET / POST /api/mobile/stream` | Server-verified viewing access and authorized movie/episode stream URLs |
| `POST /api/preview/beat` | Server-side 2-minute free preview countdown enforcement |
| `POST /api/mobile/download` | Server-verified premium full-movie & episode download authorization (returns signed `/api/download?ticket=...` URL) |
| `POST /api/mobile/payments` | MarzPay UGX mobile money checkout (`initiate`, `status`, `cancel`) |

### Configure the Backend URL

By default, `app/build.gradle.kts` points `BuildConfig.API_BASE_URL` to your deployed MovieStream preview backend. You can override it in `android/local.properties` or via a Gradle property without modifying source code:

```properties
# android/local.properties
MOVIESTREAM_API_BASE_URL=https://your-moviestream-domain.com
```

For local Android Emulator testing against `npm run dev` on port `3000` (cleartext HTTP is permitted only for `10.0.2.2`, `localhost`, and `127.0.0.1` via `network_security_config.xml`):

```properties
# android/local.properties
MOVIESTREAM_API_BASE_URL=http://10.0.2.2:3000
```

Or pass it directly via CLI:

```bash
./gradlew assembleDebug -PMOVIESTREAM_API_BASE_URL=https://your-moviestream-domain.com
```

## Opening in Android Studio

1. Open **Android Studio** (Ladybug 2024.2+ recommended, JDK 17, Android SDK 35).
2. Select **Open** and choose the `android/` directory in this repository.
3. Let Gradle sync download dependencies (`Compose BOM 2024.12.01`, `Media3 1.5.0`, `Retrofit 2.11.0`, `Coil 2.7.0`, `Security-Crypto`).
4. Run the `app` configuration on an emulator or physical Android device (API 24+).

## Building APK & Play Store App Bundle (AAB)

This project includes the complete Gradle `8.11.1` wrapper (`gradlew`, `gradlew.bat`, `gradle/wrapper/gradle-wrapper.jar`, `gradle/wrapper/gradle-wrapper.properties`) configured for **AGP 8.7.3**, **Kotlin 2.1.0**, **Java 17**, and **Android SDK 35** (`minSdk 24`).

### 1. Debug APK (for testing on devices & emulators)
```bash
cd android
./gradlew assembleDebug
```
Output: `android/app/build/outputs/apk/debug/app-debug.apk`

### 2. Signed Release APK & Play Store AAB
1. Generate a release upload keystore (keep this file private — never commit it):
   ```bash
   keytool -genkey -v -keystore android/release-keystore.jks \
     -alias moviestream -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Copy `android/keystore.properties.example` to `android/keystore.properties` and fill in your keystore path, password, alias, and key password.
3. Build a signed **Release APK**:
   ```bash
   cd android
   ./gradlew assembleRelease -PMOVIESTREAM_API_BASE_URL=https://your-production-domain.com
   ```
   Output: `android/app/build/outputs/apk/release/app-release.apk`
4. Build a signed **Google Play App Bundle (AAB)**:
   ```bash
   cd android
   ./gradlew bundleRelease -PMOVIESTREAM_API_BASE_URL=https://your-production-domain.com
   ```
   Output: `android/app/build/outputs/bundle/release/app-release.aab`
