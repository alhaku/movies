# MovieStream VIP — Android Mobile & Android TV Apps

MovieStream VIP is the dedicated **movies-only** Android Mobile (`:mobile`) and Android TV (`:tv`) companion suite powered by the MovieStream VidSrc catalog.

## Modules

- **`:core`** — Shared networking (`Retrofit`/`OkHttp`), encrypted session storage (`EncryptedSharedPreferences`), DataStore playback preferences, always-on `VipAdBlocker` (synced with `/api/public/ad-blocker-config`), strict premium-only VidSrc playback authorization, shared VIP Obsidian + Champagne Gold theme, and reusable ad-free `VipWebViewPlayer`.
- **`:mobile`** (`com.moviestream.vip`) — Clean dark cinema Android phone & tablet app with VidSrc Movies Dashboard, Search & Genre Discovery, Movie Details, Landscape Ad-Free VIP Player, Subscriptions (MTN/Airtel Mobile Money via MarzPay + Promo Codes), Profile, Device Sessions, and Settings.
- **`:tv`** (`com.moviestream.vip.tv`) — 10-foot Android TV Leanback app with D-Pad navigation rail, cinematic horizontal movie carousels (Trending, Popular, Top Rated, New Releases), TV Search, D-Pad Movie Details, Fullscreen Ad-Free TV Player, TV Subscriptions, Profile, and Settings.

## Key Guarantees

- **VidSrc Movies Only** — Fetches strictly from `GET /api/vidsrc/catalog` (`tab=movie`); TV shows and third-party tabs are excluded.
- **Always Ad-Free** — Built-in network + redirect + popup blocker is always active and automatically syncs admin policy rules from `/api/public/ad-blocker-config`. Users cannot disable ad protection.
- **Strict Premium-Only Streaming** — Calls `POST /api/vidsrc/play` with `requirePremium = true`. Free or expired accounts receive an upgrade paywall and cannot stream without an active VIP subscription.

## Building in Android Studio

1. Open `/android-vip` in **Android Studio** (JDK 17, Android SDK 35).
2. Optional: override the backend URL in `local.properties`:
   ```properties
   MOVIESTREAM_API_BASE_URL=https://moviestream.uk/
   ```
3. Build Mobile APK/AAB:
   ```bash
   ./gradlew :mobile:assembleDebug
   ./gradlew :mobile:bundleRelease
   ```
4. Build Android TV APK/AAB:
   ```bash
   ./gradlew :tv:assembleDebug
   ./gradlew :tv:bundleRelease
   ```
5. Run `:core` unit tests:
   ```bash
   ./gradlew :core:testDebugUnitTest
   ```
