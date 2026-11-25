// Server-side Drizzle ORM PostgreSQL schema matching drizzle/migrations/0003_yocinema_integration.sql.
// Do not import into browser components.
import { sql } from "drizzle-orm";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgEnum,
  pgSchema,
  pgTable,
  primaryKey,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

const authSchema = pgSchema("auth");

export const authUsers = authSchema.table("users", {
  id: uuid("id").primaryKey(),
});

export const appRoleEnum = pgEnum("app_role", ["admin", "user"]);

export const userRoles = pgTable(
  "user_roles",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id")
      .notNull()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    role: appRoleEnum("role").notNull(),
  },
  (t) => [
    unique("user_roles_user_id_role_key").on(t.userId, t.role),
    index("user_roles_user_id_idx").on(t.userId),
  ],
);

export const profiles = pgTable(
  "profiles",
  {
    id: uuid("id")
      .primaryKey()
      .references(() => authUsers.id, { onDelete: "cascade" }),
    fullName: text("full_name").notNull().default(""),
    phone: text("phone").notNull().default(""),
    email: text("email").notNull().default(""),
    avatarUrl: text("avatar_url"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("profiles_email_idx").on(t.email)],
);

export const genres = pgTable("genres", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  slug: text("slug").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const categories = pgTable("categories", {
  id: uuid("id").primaryKey().defaultRandom(),
  name: text("name").notNull().unique(),
  slug: text("slug").notNull().unique(),
  description: text("description").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const movies = pgTable(
  "movies",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    releaseYear: integer("release_year").notNull().default(2024),
    durationMinutes: integer("duration_minutes").notNull().default(90),
    ageRating: text("age_rating").notNull().default("PG-13"),
    rating: numeric("rating", { precision: 3, scale: 1 }).notNull().default("7.0"),
    imdbRatingCount: integer("imdb_rating_count").notNull().default(0),
    country: text("country").notNull().default(""),
    vjName: text("vj_name").notNull().default(""),
    castMembers: text("cast_members").array().notNull().default(sql`'{}'::text[]`),
    castDetails: jsonb("cast_details").notNull().default(sql`'[]'::jsonb`),
    crew: jsonb("crew").notNull().default(sql`'{}'::jsonb`),
    director: text("director").notNull().default(""),
    posterUrl: text("poster_url").notNull().default(""),
    backdropUrl: text("backdrop_url").notNull().default(""),
    stillsUrl: text("stills_url").notNull().default(""),
    trailerUrl: text("trailer_url").notNull().default(""),
    qualities: text("qualities").array().notNull().default(sql`'{480p,720p}'::text[]`),
    isFeatured: boolean("is_featured").notNull().default(false),
    viewCount: integer("view_count").notNull().default(0),
    published: boolean("published").notNull().default(true),
    yocinemaId: text("yocinema_id").unique(),
    yocinemaSyncedAt: timestamp("yocinema_synced_at", { withTimezone: true }),
    munowatchId: text("munowatch_id"),
    munowatchSeriesCode: text("munowatch_series_code"),
    munowatchSection: text("munowatch_section").notNull().default(""),
    munowatchQuality: text("munowatch_quality").notNull().default(""),
    munowatchSize: text("munowatch_size").notNull().default(""),
    munowatchSyncedAt: timestamp("munowatch_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("movies_yocinema_id_uq")
      .on(t.yocinemaId)
      .where(sql`${t.yocinemaId} IS NOT NULL`),
    uniqueIndex("movies_munowatch_id_uq")
      .on(t.munowatchId)
      .where(sql`${t.munowatchId} IS NOT NULL`),
    index("movies_published_created_idx").on(t.published, t.createdAt),
    index("movies_vj_name_idx")
      .on(t.vjName)
      .where(sql`${t.vjName} <> ''`),
    index("movies_featured_idx")
      .on(t.isFeatured)
      .where(sql`${t.isFeatured} = true`),
  ],
);

export const movieGenres = pgTable(
  "movie_genres",
  {
    movieId: uuid("movie_id")
      .notNull()
      .references(() => movies.id, { onDelete: "cascade" }),
    genreId: uuid("genre_id")
      .notNull()
      .references(() => genres.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.movieId, t.genreId] }),
    index("movie_genres_genre_id_idx").on(t.genreId),
  ],
);

export const movieCategories = pgTable(
  "movie_categories",
  {
    movieId: uuid("movie_id")
      .notNull()
      .references(() => movies.id, { onDelete: "cascade" }),
    categoryId: uuid("category_id")
      .notNull()
      .references(() => categories.id, { onDelete: "cascade" }),
  },
  (t) => [
    primaryKey({ columns: [t.movieId, t.categoryId] }),
    index("movie_categories_category_id_idx").on(t.categoryId),
  ],
);

export const series = pgTable(
  "series",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    slug: text("slug").notNull().unique(),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    releaseYear: integer("release_year").notNull().default(2024),
    ageRating: text("age_rating").notNull().default("PG-13"),
    rating: numeric("rating", { precision: 3, scale: 1 }).notNull().default("7.0"),
    imdbRatingCount: integer("imdb_rating_count").notNull().default(0),
    genre: text("genre").notNull().default("Drama"),
    country: text("country").notNull().default(""),
    vjName: text("vj_name").notNull().default(""),
    castMembers: text("cast_members").array().notNull().default(sql`'{}'::text[]`),
    castDetails: jsonb("cast_details").notNull().default(sql`'[]'::jsonb`),
    crew: jsonb("crew").notNull().default(sql`'{}'::jsonb`),
    posterUrl: text("poster_url").notNull().default(""),
    backdropUrl: text("backdrop_url").notNull().default(""),
    trailerUrl: text("trailer_url").notNull().default(""),
    isFeatured: boolean("is_featured").notNull().default(false),
    published: boolean("published").notNull().default(true),
    yocinemaId: text("yocinema_id").unique(),
    yocinemaSyncedAt: timestamp("yocinema_synced_at", { withTimezone: true }),
    munowatchId: text("munowatch_id"),
    munowatchSeriesCode: text("munowatch_series_code"),
    munowatchSyncedAt: timestamp("munowatch_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("series_yocinema_id_uq")
      .on(t.yocinemaId)
      .where(sql`${t.yocinemaId} IS NOT NULL`),
    uniqueIndex("series_munowatch_id_uq")
      .on(t.munowatchId)
      .where(sql`${t.munowatchId} IS NOT NULL`),
    index("series_published_created_idx").on(t.published, t.createdAt),
  ],
);

export const seasons = pgTable(
  "seasons",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    seasonNumber: integer("season_number").notNull(),
    title: text("title").notNull().default(""),
    description: text("description").notNull().default(""),
    posterUrl: text("poster_url").notNull().default(""),
    releaseYear: integer("release_year"),
    yocinemaSeasonId: text("yocinema_season_id"),
    yocinemaSyncedAt: timestamp("yocinema_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("seasons_series_id_season_number_key").on(t.seriesId, t.seasonNumber),
    uniqueIndex("seasons_yocinema_season_id_uq")
      .on(t.yocinemaSeasonId)
      .where(sql`${t.yocinemaSeasonId} IS NOT NULL`),
    index("seasons_series_id_idx").on(t.seriesId, t.seasonNumber),
    check("seasons_season_number_check", sql`${t.seasonNumber} >= 1`),
  ],
);

export const episodes = pgTable(
  "episodes",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    seriesId: uuid("series_id")
      .notNull()
      .references(() => series.id, { onDelete: "cascade" }),
    seasonId: uuid("season_id").references(() => seasons.id, { onDelete: "set null" }),
    seasonNumber: integer("season_number").notNull().default(1),
    episodeNumber: integer("episode_number").notNull().default(1),
    title: text("title").notNull(),
    description: text("description").notNull().default(""),
    durationMinutes: integer("duration_minutes").notNull().default(45),
    thumbnailUrl: text("thumbnail_url").notNull().default(""),
    yocinemaEpisodeId: text("yocinema_episode_id"),
    yocinemaSyncedAt: timestamp("yocinema_synced_at", { withTimezone: true }),
    munowatchEpisodeId: text("munowatch_episode_id"),
    munowatchSeriesCode: text("munowatch_series_code"),
    munowatchSize: text("munowatch_size").notNull().default(""),
    munowatchSyncedAt: timestamp("munowatch_synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("episodes_series_id_season_number_episode_number_key").on(
      t.seriesId,
      t.seasonNumber,
      t.episodeNumber,
    ),
    uniqueIndex("episodes_yocinema_episode_id_uq")
      .on(t.yocinemaEpisodeId)
      .where(sql`${t.yocinemaEpisodeId} IS NOT NULL`),
    uniqueIndex("episodes_munowatch_episode_id_uq")
      .on(t.munowatchEpisodeId)
      .where(sql`${t.munowatchEpisodeId} IS NOT NULL`),
    index("episodes_series_season_idx").on(t.seriesId, t.seasonNumber, t.episodeNumber),
    index("episodes_season_id_idx").on(t.seasonId),
    check("episodes_season_number_check", sql`${t.seasonNumber} >= 1`),
    check("episodes_episode_number_check", sql`${t.episodeNumber} >= 1`),
  ],
);

export const mediaSources = pgTable(
  "media_sources",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    movieId: uuid("movie_id")
      .unique()
      .references(() => movies.id, { onDelete: "cascade" }),
    episodeId: uuid("episode_id")
      .unique()
      .references(() => episodes.id, { onDelete: "cascade" }),
    videoUrl: text("video_url"),
    videoPath: text("video_path"),
    subtitleUrl: text("subtitle_url"),
    subtitleLabel: text("subtitle_label").default("English"),
    bunnyVideoId: text("bunny_video_id"),
    bunnyStatus: text("bunny_status"),
    bunnyEncodeProgress: integer("bunny_encode_progress"),
    bunnyThumbnailUrl: text("bunny_thumbnail_url"),
    bunnyDurationSeconds: integer("bunny_duration_seconds"),
    yocinemaMovieId: text("yocinema_movie_id"),
    yocinemaSeason: integer("yocinema_season"),
    yocinemaEpisode: integer("yocinema_episode"),
    munowatchMovieId: text("munowatch_movie_id"),
    munowatchSeriesCode: text("munowatch_series_code"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("media_sources_yocinema_movie_idx")
      .on(t.yocinemaMovieId)
      .where(sql`${t.yocinemaMovieId} IS NOT NULL`),
    index("media_sources_munowatch_movie_idx")
      .on(t.munowatchMovieId)
      .where(sql`${t.munowatchMovieId} IS NOT NULL`),
    check(
      "media_sources_target_check",
      sql`(${t.movieId} IS NOT NULL) <> (${t.episodeId} IS NOT NULL)`,
    ),
  ],
);

export const subscriptionPlans = pgTable("subscription_plans", {
  id: uuid("id").primaryKey().defaultRandom(),
  code: text("code").notNull().unique(),
  name: text("name").notNull(),
  priceUgx: integer("price_ugx").notNull(),
  durationDays: integer("duration_days").notNull(),
  description: text("description").notNull().default(""),
  features: text("features").array().notNull().default(sql`'{}'::text[]`),
  isRecommended: boolean("is_recommended").notNull().default(false),
  active: boolean("active").notNull().default(true),
  sortOrder: integer("sort_order").notNull().default(0),
});

export const payments = pgTable(
  "payments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    planId: uuid("plan_id")
      .notNull()
      .references(() => subscriptionPlans.id),
    amountUgx: integer("amount_ugx").notNull(),
    phone: text("phone").notNull().default(""),
    reference: uuid("reference").notNull().unique().defaultRandom(),
    provider: text("provider").notNull().default("marzpay"),
    providerUuid: text("provider_uuid"),
    providerReference: text("provider_reference"),
    status: text("status").notNull().default("pending"),
    failureReason: text("failure_reason"),
    raw: jsonb("raw"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("payments_user_created_idx").on(t.userId, t.createdAt),
    index("payments_status_idx").on(t.status),
    index("payments_provider_uuid_idx")
      .on(t.providerUuid)
      .where(sql`${t.providerUuid} IS NOT NULL`),
    check("payments_status_check", sql`${t.status} IN ('pending', 'successful', 'failed')`),
  ],
);

export const subscriptions = pgTable(
  "subscriptions",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    planId: uuid("plan_id")
      .notNull()
      .references(() => subscriptionPlans.id),
    paymentId: uuid("payment_id")
      .unique()
      .references(() => payments.id),
    planName: text("plan_name").notNull().default(""),
    priceUgx: integer("price_ugx").notNull().default(0),
    durationDays: integer("duration_days").notNull().default(0),
    startsAt: timestamp("starts_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("subscriptions_user_expires_idx").on(t.userId, t.expiresAt)],
);

export const freePreviews = pgTable(
  "free_previews",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    contentKey: text("content_key").notNull(),
    secondsUsed: integer("seconds_used").notNull().default(0),
    lastBeatAt: timestamp("last_beat_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique("free_previews_user_id_content_key_key").on(t.userId, t.contentKey)],
);

export const watchHistory = pgTable(
  "watch_history",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    movieId: uuid("movie_id").references(() => movies.id, { onDelete: "cascade" }),
    episodeId: uuid("episode_id").references(() => episodes.id, { onDelete: "cascade" }),
    positionSeconds: integer("position_seconds").notNull().default(0),
    durationSeconds: integer("duration_seconds").notNull().default(0),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("watch_history_movie_uq")
      .on(t.userId, t.movieId)
      .where(sql`${t.movieId} IS NOT NULL`),
    uniqueIndex("watch_history_episode_uq")
      .on(t.userId, t.episodeId)
      .where(sql`${t.episodeId} IS NOT NULL`),
    index("watch_history_user_updated_idx").on(t.userId, t.updatedAt),
    check(
      "watch_history_target_check",
      sql`(${t.movieId} IS NOT NULL) <> (${t.episodeId} IS NOT NULL)`,
    ),
  ],
);

export const watchlist = pgTable(
  "watchlist",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull(),
    movieId: uuid("movie_id")
      .notNull()
      .references(() => movies.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique("watchlist_user_id_movie_id_key").on(t.userId, t.movieId),
    index("watchlist_user_created_idx").on(t.userId, t.createdAt),
  ],
);

export const yocinemaSyncLogs = pgTable(
  "yocinema_sync_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: text("status").notNull().default("running"),
    triggerType: text("trigger_type").notNull().default("manual"),
    moviesSynced: integer("movies_synced").notNull().default(0),
    seriesSynced: integer("series_synced").notNull().default(0),
    seasonsSynced: integer("seasons_synced").notNull().default(0),
    episodesSynced: integer("episodes_synced").notNull().default(0),
    newlyAdded: integer("newly_added").notNull().default(0),
    errors: jsonb("errors").notNull().default(sql`'[]'::jsonb`),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("yocinema_sync_logs_started_idx").on(t.startedAt),
    index("yocinema_sync_logs_status_idx").on(t.status),
    check(
      "yocinema_sync_logs_status_check",
      sql`${t.status} IN ('running', 'success', 'partial', 'failed')`,
    ),
    check(
      "yocinema_sync_logs_trigger_check",
      sql`${t.triggerType} IN ('manual', 'scheduled')`,
    ),
  ],
);

export const yocinemaErrorLogs = pgTable(
  "yocinema_error_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    syncLogId: uuid("sync_log_id").references(() => yocinemaSyncLogs.id, { onDelete: "set null" }),
    endpoint: text("endpoint").notNull(),
    httpStatus: integer("http_status"),
    errorCode: text("error_code"),
    message: text("message").notNull(),
    context: jsonb("context").notNull().default(sql`'{}'::jsonb`),
    occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("yocinema_error_logs_occurred_idx").on(t.occurredAt),
    index("yocinema_error_logs_sync_log_idx")
      .on(t.syncLogId)
      .where(sql`${t.syncLogId} IS NOT NULL`),
  ],
);

export const yocinemaApiConfig = pgTable(
  "yocinema_api_config",
  {
    id: text("id").primaryKey().default("default"),
    provider: text("provider").notNull().default("yocinema"),
    baseUrl: text("base_url").notNull().default("https://api.yocinema.cc.cd/api/v1"),
    syncEnabled: boolean("sync_enabled").notNull().default(true),
    syncIntervalMinutes: integer("sync_interval_minutes").notNull().default(360),
    defaultAudioType: text("default_audio_type").notNull().default("translated"),
    rateLimitMax: integer("rate_limit_max"),
    rateLimitRemaining: integer("rate_limit_remaining"),
    rateLimitUpdatedAt: timestamp("rate_limit_updated_at", { withTimezone: true }),
    lastConnectedAt: timestamp("last_connected_at", { withTimezone: true }),
    lastSyncAt: timestamp("last_sync_at", { withTimezone: true }),
    lastSyncStatus: text("last_sync_status"),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    check("yocinema_api_config_interval_check", sql`${t.syncIntervalMinutes} >= 15`),
    check(
      "yocinema_api_config_audio_check",
      sql`${t.defaultAudioType} IN ('translated', 'original')`,
    ),
  ],
);

export const munowatchSyncLogs = pgTable(
  "munowatch_sync_logs",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    status: text("status").notNull().default("running"),
    triggerType: text("trigger_type").notNull().default("manual"),
    moviesSynced: integer("movies_synced").notNull().default(0),
    seriesSynced: integer("series_synced").notNull().default(0),
    seasonsSynced: integer("seasons_synced").notNull().default(0),
    episodesSynced: integer("episodes_synced").notNull().default(0),
    channelsSynced: integer("channels_synced").notNull().default(0),
    newlyAdded: integer("newly_added").notNull().default(0),
    newTitles: jsonb("new_titles").notNull().default(sql`'[]'::jsonb`),
    statsSnapshot: jsonb("stats_snapshot").notNull().default(sql`'{}'::jsonb`),
    errors: jsonb("errors").notNull().default(sql`'[]'::jsonb`),
    lastError: text("last_error"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("munowatch_sync_logs_started_idx").on(t.startedAt),
    check(
      "munowatch_sync_logs_status_check",
      sql`${t.status} IN ('running', 'success', 'partial', 'failed')`,
    ),
    check(
      "munowatch_sync_logs_trigger_check",
      sql`${t.triggerType} IN ('manual', 'scheduled', 'boot', 'search')`,
    ),
  ],
);

export const munowatchLiveChannels = pgTable("munowatch_live_channels", {
  id: uuid("id").primaryKey().defaultRandom(),
  externalId: text("external_id").notNull().unique(),
  name: text("name").notNull(),
  category: text("category").notNull().default(""),
  bitrate: text("bitrate").notNull().default(""),
  resolution: text("resolution").notNull().default(""),
  currentShow: text("current_show").notNull().default(""),
  vjName: text("vj_name").notNull().default(""),
  viewers: text("viewers").notNull().default(""),
  thumbnailUrl: text("thumbnail_url").notNull().default(""),
  playingUrl: text("playing_url").notNull().default(""),
  syncedAt: timestamp("synced_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});
