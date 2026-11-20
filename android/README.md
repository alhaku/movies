# MovieStream Android App (Kotlin + Jetpack Compose)

Native Android movie-streaming application for **MovieStream**, built with Kotlin, Jetpack Compose, Material 3, Navigation Compose, Media3 ExoPlayer, Retrofit, Coil, and Android Keystore `EncryptedSharedPreferences`.

## Backend Synchronization

This Android project connects directly to your existing **MovieStream** web backend (`/api/mobile/*` and `/api/preview/beat`) and shares the exact same Supabase PostgreSQL database, Supabase Auth accounts, YOCINEMA/Bunny streaming pipeline, MarzPay UGX mobile money checkout, and server-side 2-minute free viewing rule.

### Configure the Backend URL

By default, `app/build.gradle.kts` points `BuildConfig.API_BASE_URL` to your MovieStream backend URL. You can override it at build time without editing code:

```bash
./gradlew assembleDebug -PMOVIESTREAM_API_BASE_URL=https://your-moviestream-domain.com
```

## Opening in Android Studio

1. Open **Android Studio** (Ladybug 2024.2+ recommended, JDK 17, Android SDK 35).
2. Select **Open** and choose the `android/` directory in this repository.
3. Let Gradle sync download dependencies (`Compose BOM 2024.12.01`, `Media3 1.5.0`, `Retrofit 2.11.0`, `Coil 2.7.0`, `Security-Crypto`).
4. Run the `app` configuration on an emulator or physical Android device (API 24+).

## Stage 8: Building a Signed Release APK

1. Generate a release upload keystore (keep this file private — never commit it):
   ```bash
   keytool -genkey -v -keystore android/release-keystore.jks \
     -alias moviestream -keyalg RSA -keysize 2048 -validity 10000
   ```
2. Copy `android/keystore.properties.example` to `android/keystore.properties` and fill in your keystore password, alias, and key password.
3. Build the signed release APK from Android Studio (**Build → Generate Signed App Bundle / APK**) or via CLI:
   ```bash
   cd android
   ./gradlew assembleRelease -PMOVIESTREAM_API_BASE_URL=https://your-production-domain.com
   ```
4. The signed release APK will be output at:
   `android/app/build/outputs/apk/release/app-release.apk`
