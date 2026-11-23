# Keep Retrofit interfaces & Gson models intact for release APK/AAB builds
-keepattributes Signature, InnerClasses, EnclosingMethod
-keepattributes RuntimeVisibleAnnotations, RuntimeVisibleParameterAnnotations
-keepattributes *Annotation*

-keepclassmembers,allowshrinking,allowobfuscation interface * {
    @retrofit2.http.* <methods>;
}

# Keep Movie Room API DTOs and local DB models
-keep class com.moviestream.app.data.model.** { *; }

# Keep Gson TypeTokens and SerializedName fields
-keep class com.google.gson.reflect.TypeToken { *; }
-keep class * extends com.google.gson.reflect.TypeToken
-keepclassmembers class * {
    @com.google.gson.annotations.SerializedName <fields>;
}

# Media3 / ExoPlayer HLS & MP4 playback classes
-keep class androidx.media3.** { *; }
-dontwarn androidx.media3.**

# DataStore Preferences
-keepclassmembers class * extends androidx.datastore.preferences.protobuf.GeneratedMessageLite {
    <fields>;
}

# OkHttp / Retrofit / Coil / Coroutines
-dontwarn okhttp3.**
-dontwarn okio.**
-dontwarn retrofit2.**
-dontwarn coil.**
-dontwarn org.codehaus.mojo.animal_sniffer.**
-dontwarn javax.annotation.**
