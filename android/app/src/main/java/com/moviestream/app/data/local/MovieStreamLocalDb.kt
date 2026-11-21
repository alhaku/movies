package com.moviestream.app.data.local

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.google.gson.Gson
import com.google.gson.reflect.TypeToken
import com.moviestream.app.data.model.AccountResponse
import com.moviestream.app.data.model.CatalogResponse
import com.moviestream.app.data.model.CategoryDto
import com.moviestream.app.data.model.GenreDto
import com.moviestream.app.data.model.GenreSectionDto
import com.moviestream.app.data.model.MovieDto
import com.moviestream.app.data.model.SeriesDto
import com.moviestream.app.data.model.SubscriptionPlanDto

/**
 * Local SQLite cache backing the MovieStream Android app.
 * Persists catalog records (movies, series, genres, categories, plans) and the
 * signed-in user's account snapshot synced from the live Supabase PostgreSQL backend
 * so the app boots instantaneously and remains browsable across network blips.
 */
class MovieStreamLocalDb(context: Context) : SQLiteOpenHelper(
    context.applicationContext,
    DATABASE_NAME,
    null,
    DATABASE_VERSION
) {
    private val gson = Gson()

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS movies_cache (
                id TEXT PRIMARY KEY,
                slug TEXT NOT NULL,
                title TEXT NOT NULL,
                sort_index INTEGER NOT NULL DEFAULT 0,
                payload_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_movies_slug ON movies_cache(slug)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS series_cache (
                id TEXT PRIMARY KEY,
                slug TEXT NOT NULL,
                title TEXT NOT NULL,
                sort_index INTEGER NOT NULL DEFAULT 0,
                payload_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL("CREATE INDEX IF NOT EXISTS idx_series_slug ON series_cache(slug)")

        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS metadata_cache (
                cache_key TEXT PRIMARY KEY,
                payload_json TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS movies_cache")
        db.execSQL("DROP TABLE IF EXISTS series_cache")
        db.execSQL("DROP TABLE IF EXISTS metadata_cache")
        onCreate(db)
    }

    fun saveCatalog(catalog: CatalogResponse) {
        val now = System.currentTimeMillis()
        val db = writableDatabase
        db.beginTransaction()
        try {
            if (catalog.movies.isNotEmpty()) {
                db.delete("movies_cache", null, null)
                catalog.movies.forEachIndexed { index, movie ->
                    val cv = ContentValues().apply {
                        put("id", movie.id)
                        put("slug", movie.slug)
                        put("title", movie.title)
                        put("sort_index", index)
                        put("payload_json", gson.toJson(movie))
                        put("updated_at", now)
                    }
                    db.insertWithOnConflict("movies_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
                }
            }

            if (catalog.series.isNotEmpty()) {
                db.delete("series_cache", null, null)
                catalog.series.forEachIndexed { index, show ->
                    val cv = ContentValues().apply {
                        put("id", show.id)
                        put("slug", show.slug)
                        put("title", show.title)
                        put("sort_index", index)
                        put("payload_json", gson.toJson(show))
                        put("updated_at", now)
                    }
                    db.insertWithOnConflict("series_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
                }
            }

            if (catalog.genres.isNotEmpty()) {
                putMetadata(db, KEY_GENRES, gson.toJson(catalog.genres), now)
            }
            if (catalog.categories.isNotEmpty()) {
                putMetadata(db, KEY_CATEGORIES, gson.toJson(catalog.categories), now)
            }
            if (catalog.genreSections.isNotEmpty()) {
                putMetadata(db, KEY_GENRE_SECTIONS, gson.toJson(catalog.genreSections), now)
            }
            if (catalog.plans.isNotEmpty()) {
                putMetadata(db, KEY_PLANS, gson.toJson(catalog.plans), now)
            }
            putMetadata(db, KEY_CATALOG_SYNCED_AT, now.toString(), now)

            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun appendMovies(movies: List<MovieDto>, startOffset: Int) {
        if (movies.isEmpty()) return
        val now = System.currentTimeMillis()
        val db = writableDatabase
        db.beginTransaction()
        try {
            movies.forEachIndexed { idx, movie ->
                val cv = ContentValues().apply {
                    put("id", movie.id)
                    put("slug", movie.slug)
                    put("title", movie.title)
                    put("sort_index", startOffset + idx)
                    put("payload_json", gson.toJson(movie))
                    put("updated_at", now)
                }
                db.insertWithOnConflict("movies_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun appendSeries(series: List<SeriesDto>, startOffset: Int) {
        if (series.isEmpty()) return
        val now = System.currentTimeMillis()
        val db = writableDatabase
        db.beginTransaction()
        try {
            series.forEachIndexed { idx, show ->
                val cv = ContentValues().apply {
                    put("id", show.id)
                    put("slug", show.slug)
                    put("title", show.title)
                    put("sort_index", startOffset + idx)
                    put("payload_json", gson.toJson(show))
                    put("updated_at", now)
                }
                db.insertWithOnConflict("series_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun getCatalogLastUpdatedAt(): Long {
        val raw = readMetadata(readableDatabase, KEY_CATALOG_SYNCED_AT) ?: return 0L
        return raw.toLongOrNull() ?: 0L
    }

    fun isCatalogFresh(maxAgeMs: Long): Boolean {
        val updatedAt = getCatalogLastUpdatedAt()
        if (updatedAt <= 0L) return false
        return (System.currentTimeMillis() - updatedAt) < maxAgeMs
    }

    fun clearCatalogCache() {
        val db = writableDatabase
        db.beginTransaction()
        try {
            db.delete("movies_cache", null, null)
            db.delete("series_cache", null, null)
            db.delete(
                "metadata_cache",
                "cache_key IN (?, ?, ?, ?, ?)",
                arrayOf(KEY_GENRES, KEY_CATEGORIES, KEY_GENRE_SECTIONS, KEY_PLANS, KEY_CATALOG_SYNCED_AT)
            )
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun upsertMovie(movie: MovieDto) {
        val now = System.currentTimeMillis()
        val cv = ContentValues().apply {
            put("id", movie.id)
            put("slug", movie.slug)
            put("title", movie.title)
            put("sort_index", 0)
            put("payload_json", gson.toJson(movie))
            put("updated_at", now)
        }
        writableDatabase.insertWithOnConflict(
            "movies_cache",
            null,
            cv,
            SQLiteDatabase.CONFLICT_REPLACE
        )
    }

    fun upsertSeries(series: SeriesDto) {
        val now = System.currentTimeMillis()
        val cv = ContentValues().apply {
            put("id", series.id)
            put("slug", series.slug)
            put("title", series.title)
            put("sort_index", 0)
            put("payload_json", gson.toJson(series))
            put("updated_at", now)
        }
        writableDatabase.insertWithOnConflict(
            "series_cache",
            null,
            cv,
            SQLiteDatabase.CONFLICT_REPLACE
        )
    }

    fun loadCachedCatalog(): CatalogResponse? {
        val db = readableDatabase
        val movies = mutableListOf<MovieDto>()
        db.query(
            "movies_cache",
            arrayOf("payload_json"),
            null,
            null,
            null,
            null,
            "sort_index ASC"
        ).use { cursor ->
            while (cursor.moveToNext()) {
                val json = cursor.getString(0)
                runCatching { gson.fromJson(json, MovieDto::class.java) }
                    .getOrNull()
                    ?.let { movies.add(it) }
            }
        }

        val series = mutableListOf<SeriesDto>()
        db.query(
            "series_cache",
            arrayOf("payload_json"),
            null,
            null,
            null,
            null,
            "sort_index ASC"
        ).use { cursor ->
            while (cursor.moveToNext()) {
                val json = cursor.getString(0)
                runCatching { gson.fromJson(json, SeriesDto::class.java) }
                    .getOrNull()
                    ?.let { series.add(it) }
            }
        }

        if (movies.isEmpty() && series.isEmpty()) return null

        val genres: List<GenreDto> = readMetadata(db, KEY_GENRES)?.let { raw ->
            runCatching {
                gson.fromJson<List<GenreDto>>(raw, object : TypeToken<List<GenreDto>>() {}.type)
            }.getOrNull()
        } ?: emptyList()

        val categories: List<CategoryDto> = readMetadata(db, KEY_CATEGORIES)?.let { raw ->
            runCatching {
                gson.fromJson<List<CategoryDto>>(raw, object : TypeToken<List<CategoryDto>>() {}.type)
            }.getOrNull()
        } ?: emptyList()

        val genreSections: List<GenreSectionDto> = readMetadata(db, KEY_GENRE_SECTIONS)?.let { raw ->
            runCatching {
                gson.fromJson<List<GenreSectionDto>>(
                    raw,
                    object : TypeToken<List<GenreSectionDto>>() {}.type
                )
            }.getOrNull()
        } ?: emptyList()

        val plans: List<SubscriptionPlanDto> = readMetadata(db, KEY_PLANS)?.let { raw ->
            runCatching {
                gson.fromJson<List<SubscriptionPlanDto>>(
                    raw,
                    object : TypeToken<List<SubscriptionPlanDto>>() {}.type
                )
            }.getOrNull()
        } ?: emptyList()

        return CatalogResponse(
            movies = movies,
            series = series,
            genres = genres,
            categories = categories,
            genreSections = genreSections,
            plans = plans,
            totalMovies = movies.size,
            totalSeries = series.size
        )
    }

    fun getMovieBySlugOrId(slugOrId: String): MovieDto? {
        readableDatabase.query(
            "movies_cache",
            arrayOf("payload_json"),
            "slug = ? OR id = ?",
            arrayOf(slugOrId, slugOrId),
            null,
            null,
            null,
            "1"
        ).use { cursor ->
            if (cursor.moveToFirst()) {
                return runCatching { gson.fromJson(cursor.getString(0), MovieDto::class.java) }.getOrNull()
            }
        }
        return null
    }

    fun getSeriesBySlugOrId(slugOrId: String): SeriesDto? {
        readableDatabase.query(
            "series_cache",
            arrayOf("payload_json"),
            "slug = ? OR id = ?",
            arrayOf(slugOrId, slugOrId),
            null,
            null,
            null,
            "1"
        ).use { cursor ->
            if (cursor.moveToFirst()) {
                return runCatching { gson.fromJson(cursor.getString(0), SeriesDto::class.java) }.getOrNull()
            }
        }
        return null
    }

    fun saveAccount(account: AccountResponse) {
        val now = System.currentTimeMillis()
        putMetadata(writableDatabase, KEY_ACCOUNT, gson.toJson(account), now)
    }

    fun loadCachedAccount(): AccountResponse? {
        val raw = readMetadata(readableDatabase, KEY_ACCOUNT) ?: return null
        return runCatching { gson.fromJson(raw, AccountResponse::class.java) }.getOrNull()
    }

    fun isAccountFresh(maxAgeMs: Long): Boolean {
        val updatedAt = readMetadataUpdatedAt(readableDatabase, KEY_ACCOUNT)
        if (updatedAt <= 0L) return false
        return (System.currentTimeMillis() - updatedAt) < maxAgeMs
    }

    fun clearAccountCache() {
        writableDatabase.delete("metadata_cache", "cache_key = ?", arrayOf(KEY_ACCOUNT))
    }

    private fun putMetadata(db: SQLiteDatabase, key: String, json: String, now: Long) {
        val cv = ContentValues().apply {
            put("cache_key", key)
            put("payload_json", json)
            put("updated_at", now)
        }
        db.insertWithOnConflict("metadata_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    private fun readMetadata(db: SQLiteDatabase, key: String): String? {
        db.query(
            "metadata_cache",
            arrayOf("payload_json"),
            "cache_key = ?",
            arrayOf(key),
            null,
            null,
            null,
            "1"
        ).use { cursor ->
            if (cursor.moveToFirst()) {
                return cursor.getString(0)
            }
        }
        return null
    }

    private fun readMetadataUpdatedAt(db: SQLiteDatabase, key: String): Long {
        db.query(
            "metadata_cache",
            arrayOf("updated_at"),
            "cache_key = ?",
            arrayOf(key),
            null,
            null,
            null,
            "1"
        ).use { cursor ->
            if (cursor.moveToFirst()) {
                return cursor.getLong(0)
            }
        }
        return 0L
    }

    companion object {
        private const val DATABASE_NAME = "moviestream_local.db"
        private const val DATABASE_VERSION = 1
        private const val KEY_GENRES = "genres"
        private const val KEY_CATEGORIES = "categories"
        private const val KEY_GENRE_SECTIONS = "genre_sections"
        private const val KEY_PLANS = "plans"
        private const val KEY_ACCOUNT = "account_snapshot"
        private const val KEY_CATALOG_SYNCED_AT = "catalog_synced_at"
    }
}
