# MovieStream – build plan

A premium dark streaming platform (black/charcoal, deep red accents, white type) built in phases so each one works for real before the next.

## Phase 1 – Look, catalogue and browsing
- Design system: dark theme, red accent, display font (e.g. Bebas Neue + Manrope), rounded cards, smooth hover/loading animations.
- MovieStream logo (play-button mark).
- Pages: Home (cinematic hero + horizontal rows: Trending, Latest, Most Watched, Action, Comedy, Romance, Horror, African, Recommended), Movies, Series, Categories, Search (title/genre/year/actor/category, filters, sorting, empty state), Movie details (backdrop, poster, synopsis, cast, trailer, similar).
- Footer pages: About, Contact, Terms, Privacy, Help, Plans.
- Sample movies seeded into the database with generated artwork and public-domain/sample video clips, easily replaceable by an admin.

## Phase 2 – Accounts (Lovable Cloud)
- Register (name, email, phone, password + confirm), login, password toggle, forgot/reset password, logout, profile.
- User dashboard: account info, subscription + expiry, payment history, edit profile, change password, watch history, continue watching, watchlist.

## Phase 3 – Player and paid access
- Real HTML5/HLS player: play/pause, volume, fullscreen, progress, speed, 480p/720p quality, subtitles, resume position, next episode.
- Full movie streams only for users with an active subscription, checked on the server (signed, short-lived video links). Trailers free.

## Phase 4 – Plans and MarzPay
- Pricing page: Weekly UGX 3,000 / 7 days, Monthly UGX 12,000 / 30 days (Recommended), Yearly UGX 100,000 / 365 days.
- Checkout: shows plan and amount, starts payment through MarzPay on the server, shows pending/success/failed.
- Webhook endpoint verifies payment with MarzPay before activating a subscription; all transactions stored.
- Needs from you: MarzPay API credentials (stored as secrets, never in the page).

## Phase 5 – Admin dashboard
- Admin-only area (role checked on the server): totals for users, active/expired subscribers, revenue, charts.
- Manage movies (create/edit/delete, poster/backdrop/video uploads to file storage, featured flag), categories, series & episodes, users, plans, payments.

## Technical details
- TanStack Start + Lovable Cloud (Postgres, auth, storage). Tables: profiles, user_roles, genres, categories, movies, movie_genres, series, episodes, subscription_plans, subscriptions, payments, watch_history, watchlist.
- RLS on every table; admin via `has_role` security-definer function; server functions for payments and signed video URLs; `/api/public/marzpay/webhook` verifies the caller.
- Large videos in storage buckets (private), never in the database.
