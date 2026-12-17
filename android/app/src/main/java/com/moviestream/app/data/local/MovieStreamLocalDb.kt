package com.moviestream.app.data.local

import android.content.ContentValues
import android.content.Context
import android.database.sqlite.SQLiteDatabase
import android.database.sqlite.SQLiteOpenHelper
import com.google.gson.Gson
import com.moviestream.app.data.model.AccountResponse
import com.moviestream.app.data.model.CatalogResponse
import com.moviestream.app.data.model.MovieDto
import com.moviestream.app.data.model.SeriesDto

/**
 * Lightweight SQLite cache for Movie Room public catalog and recent account snapshot.
 * Private payment/stream/download links are never stored here.
 */
class MovieStreamLocalDb(context: Context) : SQLiteOpenHelper(
    context.applicationContext,
    DB_NAME,
    null,
    DB_VERSION
) {
    private val gson = Gson()

    override fun onCreate(db: SQLiteDatabase) {
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS kv_cache (
                cache_key TEXT PRIMARY KEY,
                payload TEXT NOT NULL,
                updated_at INTEGER NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS movies_cache (
                id TEXT PRIMARY KEY,
                slug TEXT NOT NULL,
                sort_order INTEGER NOT NULL,
                payload TEXT NOT NULL
            )
            """.trimIndent()
        )
        db.execSQL(
            """
            CREATE TABLE IF NOT EXISTS series_cache (
                id TEXT PRIMARY KEY,
                slug TEXT NOT NULL,
                sort_order INTEGER NOT NULL,
                payload TEXT NOT NULL
            )
            """.trimIndent()
        )
    }

    override fun onUpgrade(db: SQLiteDatabase, oldVersion: Int, newVersion: Int) {
        db.execSQL("DROP TABLE IF EXISTS kv_cache")
        db.execSQL("DROP TABLE IF EXISTS movies_cache")
        db.execSQL("DROP TABLE IF EXISTS series_cache")
        onCreate(db)
    }

    private fun catalogCacheKey(catalogue: String): String {
        val normalized = catalogue.trim().lowercase().ifBlank { "translated" }
        return "${KEY_CATALOG}_$normalized"
    }

    fun saveCatalog(catalog: CatalogResponse, catalogue: String = "translated") {
        val db = writableDatabase
        val now = System.currentTimeMillis()
        val cacheKey = catalogCacheKey(catalogue)
        db.beginTransaction()
        try {
            val kv = ContentValues().apply {
                put("cache_key", cacheKey)
                put("payload", gson.toJson(catalog))
                put("updated_at", now)
            }
            db.insertWithOnConflict("kv_cache", null, kv, SQLiteDatabase.CONFLICT_REPLACE)

            catalog.movies.forEachIndexed { idx, movie ->
                upsertMovieInternal(db, movie, idx)
            }
            catalog.series.forEachIndexed { idx, show ->
                upsertSeriesInternal(db, show, idx)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun loadCachedCatalog(catalogue: String = "translated"): CatalogResponse? {
        val raw = readKv(catalogCacheKey(catalogue))?.first ?: return null
        return runCatching { gson.fromJson(raw, CatalogResponse::class.java) }.getOrNull()
    }

    fun isCatalogFresh(maxAgeMs: Long, catalogue: String = "translated"): Boolean {
        val updatedAt = readKv(catalogCacheKey(catalogue))?.second ?: return false
        return (System.currentTimeMillis() - updatedAt) in 0..maxAgeMs
    }

    fun appendMovies(movies: List<MovieDto>, offset: Int) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            movies.forEachIndexed { idx, movie ->
                upsertMovieInternal(db, movie, offset + idx)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun appendSeries(series: List<SeriesDto>, offset: Int) {
        val db = writableDatabase
        db.beginTransaction()
        try {
            series.forEachIndexed { idx, show ->
                upsertSeriesInternal(db, show, offset + idx)
            }
            db.setTransactionSuccessful()
        } finally {
            db.endTransaction()
        }
    }

    fun upsertMovie(movie: MovieDto) {
        upsertMovieInternal(writableDatabase, movie, 0)
    }

    fun upsertSeries(series: SeriesDto) {
        upsertSeriesInternal(writableDatabase, series, 0)
    }

    fun getMovieBySlugOrId(slugOrId: String): MovieDto? {
        readableDatabase.rawQuery(
            "SELECT payload FROM movies_cache WHERE slug = ? OR id = ? LIMIT 1",
            arrayOf(slugOrId, slugOrId)
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            return runCatching { gson.fromJson(cursor.getString(0), MovieDto::class.java) }.getOrNull()
        }
    }

    fun getSeriesBySlugOrId(slugOrId: String): SeriesDto? {
        readableDatabase.rawQuery(
            "SELECT payload FROM series_cache WHERE slug = ? OR id = ? LIMIT 1",
            arrayOf(slugOrId, slugOrId)
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            return runCatching { gson.fromJson(cursor.getString(0), SeriesDto::class.java) }.getOrNull()
        }
    }

    fun saveAccount(account: AccountResponse) {
        val kv = ContentValues().apply {
            put("cache_key", KEY_ACCOUNT)
            put("payload", gson.toJson(account))
            put("updated_at", System.currentTimeMillis())
        }
        writableDatabase.insertWithOnConflict("kv_cache", null, kv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    fun loadCachedAccount(): AccountResponse? {
        val raw = readKv(KEY_ACCOUNT)?.first ?: return null
        return runCatching { gson.fromJson(raw, AccountResponse::class.java) }.getOrNull()
    }

    fun clearAccountCache() {
        writableDatabase.delete("kv_cache", "cache_key = ?", arrayOf(KEY_ACCOUNT))
    }

    private fun readKv(key: String): Pair<String, Long>? {
        readableDatabase.rawQuery(
            "SELECT payload, updated_at FROM kv_cache WHERE cache_key = ? LIMIT 1",
            arrayOf(key)
        ).use { cursor ->
            if (!cursor.moveToFirst()) return null
            return cursor.getString(0) to cursor.getLong(1)
        }
    }

    private fun upsertMovieInternal(db: SQLiteDatabase, movie: MovieDto, sortOrder: Int) {
        val cv = ContentValues().apply {
            put("id", movie.id)
            put("slug", movie.slug)
            put("sort_order", sortOrder)
            put("payload", gson.toJson(movie))
        }
        db.insertWithOnConflict("movies_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    private fun upsertSeriesInternal(db: SQLiteDatabase, show: SeriesDto, sortOrder: Int) {
        val cv = ContentValues().apply {
            put("id", show.id)
            put("slug", show.slug)
            put("sort_order", sortOrder)
            put("payload", gson.toJson(show))
        }
        db.insertWithOnConflict("series_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE)
    }

    companion object {
        private const val DB_NAME = "moviestream_cache.db"
        private const val DB_VERSION = 1
        private const val KEY_CATALOG = "catalog_home"
        private const val KEY_ACCOUNT = "account_snapshot"
    }
}
