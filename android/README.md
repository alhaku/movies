# MovieStream — Unified Android Mobile & Android TV Application (Kotlin + Jetpack Compose)

Native Android movie and TV series streaming application for **MovieStream**, supporting **Android smartphones**, **Android tablets**, **Android TV**, **Google TV**, and **Android TV emulators** from a single shared Kotlin + Jetpack Compose codebase.

## Unified Architecture (Mobile + Android TV)

Both Android Mobile and Android TV share **100%** of the MovieStream backend (`https://moviestream.uk/`), Supabase authentication, accounts, Continue Watching sync, My List watchlists, subscription status, catalogue repository, and Media3 playback engine:

- **`mobile` flavor (`com.moviestream.app`)**: Smartphones & tablets (portrait & landscape, adaptive poster grids, touch gestures, fullscreen player, offline downloads). Automatically adapts to TV UI if installed on an Android TV device.
- **`tv` flavor (`com.moviestream.app.tv`)**: Dedicated Android TV / Google TV Leanback build locked to landscape with Leanback launcher banner (`tv_banner.xml`), persistent left navigation rail, horizontal movie/series carousels, animated D-pad focus rings, on-screen remote keyboard search, and fullscreen-by-default remote-controlled player.

## Android TV Remote Controls

| Remote Button | Browsing / Menus | Video Player (Overlay Hidden) | Video Player (Overlay Visible) |
|---|---|---|---|
| **D-Pad Up / Down / Left / Right** | Navigate rail, hero, carousels, and filters | Up/Down shows controls; Left/Right seeks `-10s` / `+10s` | Navigate rewind, play/pause, forward, quality, audio, subtitles, speed |
| **OK / Select / Enter** | Open movie/series details, toggle My List, select key | Toggle Play / Pause | Activate focused control |
| **Play / Pause / Space** | — | Toggle Play / Pause | Toggle Play / Pause |
| **Fast Forward / Rewind** | — | Seek `+10s` / `-10s` | Seek `+10s` / `-10s` |
| **Back** | Return to previous screen | Close player and save progress | Close dialog or return |

## Command-Line Builds & Installation

```bash
cd android

# Run JVM unit tests for Mobile & TV flavors
./gradlew testMobileDebugUnitTest testTvDebugUnitTest

# Build Android Mobile Debug APK -> app/build/outputs/apk/mobile/debug/app-mobile-debug.apk
./gradlew assembleMobileDebug

# Build Android TV Debug APK -> app/build/outputs/apk/tv/debug/app-tv-debug.apk
./gradlew assembleTvDebug

# Build Signed Release APKs & Google Play App Bundles (after setting android/keystore.properties)
./gradlew assembleMobileRelease assembleTvRelease
./gradlew bundleMobileRelease bundleTvRelease
```

### Install on Android Phone / Tablet
```bash
adb install -r app/build/outputs/apk/mobile/debug/app-mobile-debug.apk
```

### Install on Android TV / Google TV / Android TV Emulator
```bash
adb install -r app/build/outputs/apk/tv/debug/app-tv-debug.apk
adb shell monkey -p com.moviestream.app.tv.debug -c android.intent.category.LEANBACK_LAUNCHER 1
```
For a physical Android TV / Google TV over Wi-Fi: enable Developer Options → Network debugging, then run `adb connect <TV_IP>:5555` followed by `adb install -r app/build/outputs/apk/tv/release/app-tv-release.apk`.
