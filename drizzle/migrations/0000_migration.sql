
create type public.app_role as enum ('admin', 'user');

create table public.user_roles (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users(id) on delete cascade not null,
  role public.app_role not null,
  unique (user_id, role)
);
grant select on public.user_roles to authenticated;
grant insert, update, delete on public.user_roles to authenticated;
grant all on public.user_roles to service_role;
alter table public.user_roles enable row level security;

create or replace function public.has_role(_user_id uuid, _role public.app_role)
returns boolean language sql stable security definer set search_path = public
as $$ select exists (select 1 from public.user_roles where user_id = _user_id and role = _role) $$;

create policy "Users read own roles" on public.user_roles for select to authenticated
  using (user_id = auth.uid() or public.has_role(auth.uid(), 'admin'));
create policy "Admins manage roles" on public.user_roles for all to authenticated
  using (public.has_role(auth.uid(), 'admin')) with check (public.has_role(auth.uid(), 'admin'));

create table public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text not null default '',
  phone text not null default '',
  email text not null default '',
  avatar_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select, insert, update on public.profiles to authenticated;
grant all on public.profiles to service_role;
alter table public.profiles enable row level security;
create policy "Read own profile or admin" on public.profiles for select to authenticated
  using (id = auth.uid() or public.has_role(auth.uid(), 'admin'));
create policy "Update own profile" on public.profiles for update to authenticated
  using (id = auth.uid()) with check (id = auth.uid());
create policy "Insert own profile" on public.profiles for insert to authenticated
  with check (id = auth.uid());

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public
as $$
begin
  insert into public.profiles (id, full_name, phone, email)
  values (new.id,
          coalesce(new.raw_user_meta_data->>'full_name', new.raw_user_meta_data->>'name', ''),
          coalesce(new.raw_user_meta_data->>'phone', ''),
          coalesce(new.email, ''));
  insert into public.user_roles (user_id, role) values (new.id, 'user');
  if not exists (select 1 from public.user_roles where role = 'admin') then
    insert into public.user_roles (user_id, role) values (new.id, 'admin');
  end if;
  return new;
end; $$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

create table public.genres (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique
);
create table public.categories (
  id uuid primary key default gen_random_uuid(),
  name text not null unique,
  slug text not null unique,
  description text not null default ''
);
create table public.movies (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  description text not null default '',
  release_year int not null default 2024,
  duration_minutes int not null default 90,
  age_rating text not null default 'PG-13',
  rating numeric(3,1) not null default 7.0,
  cast_members text[] not null default '{}',
  director text not null default '',
  poster_url text not null default '',
  backdrop_url text not null default '',
  trailer_url text not null default '',
  qualities text[] not null default '{480p,720p}',
  is_featured boolean not null default false,
  view_count int not null default 0,
  published boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table public.movie_genres (
  movie_id uuid not null references public.movies(id) on delete cascade,
  genre_id uuid not null references public.genres(id) on delete cascade,
  primary key (movie_id, genre_id)
);
create table public.movie_categories (
  movie_id uuid not null references public.movies(id) on delete cascade,
  category_id uuid not null references public.categories(id) on delete cascade,
  primary key (movie_id, category_id)
);
create table public.series (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique,
  title text not null,
  description text not null default '',
  release_year int not null default 2024,
  age_rating text not null default 'PG-13',
  rating numeric(3,1) not null default 7.0,
  genre text not null default 'Drama',
  cast_members text[] not null default '{}',
  poster_url text not null default '',
  backdrop_url text not null default '',
  trailer_url text not null default '',
  is_featured boolean not null default false,
  published boolean not null default true,
  created_at timestamptz not null default now()
);
create table public.episodes (
  id uuid primary key default gen_random_uuid(),
  series_id uuid not null references public.series(id) on delete cascade,
  season_number int not null default 1,
  episode_number int not null default 1,
  title text not null,
  description text not null default '',
  duration_minutes int not null default 45,
  thumbnail_url text not null default '',
  created_at timestamptz not null default now(),
  unique (series_id, season_number, episode_number)
);
create table public.media_sources (
  id uuid primary key default gen_random_uuid(),
  movie_id uuid unique references public.movies(id) on delete cascade,
  episode_id uuid unique references public.episodes(id) on delete cascade,
  video_url text,
  video_path text,
  subtitle_url text,
  subtitle_label text default 'English',
  created_at timestamptz not null default now(),
  check ((movie_id is not null) <> (episode_id is not null))
);

grant select on public.genres, public.categories, public.movies, public.movie_genres, public.movie_categories, public.series, public.episodes to anon, authenticated;
grant insert, update, delete on public.genres, public.categories, public.movies, public.movie_genres, public.movie_categories, public.series, public.episodes, public.media_sources to authenticated;
grant select on public.media_sources to authenticated;
grant all on public.genres, public.categories, public.movies, public.movie_genres, public.movie_categories, public.series, public.episodes, public.media_sources to service_role;

alter table public.genres enable row level security;
alter table public.categories enable row level security;
alter table public.movies enable row level security;
alter table public.movie_genres enable row level security;
alter table public.movie_categories enable row level security;
alter table public.series enable row level security;
alter table public.episodes enable row level security;
alter table public.media_sources enable row level security;

create policy "Public read genres" on public.genres for select to anon, authenticated using (true);
create policy "Public read categories" on public.categories for select to anon, authenticated using (true);
create policy "Public read movies" on public.movies for select to anon, authenticated using (published or public.has_role(auth.uid(), 'admin'));
create policy "Public read movie_genres" on public.movie_genres for select to anon, authenticated using (true);
create policy "Public read movie_categories" on public.movie_categories for select to anon, authenticated using (true);
create policy "Public read series" on public.series for select to anon, authenticated using (published or public.has_role(auth.uid(), 'admin'));
create policy "Public read episodes" on public.episodes for select to anon, authenticated using (true);

create policy "Admin write genres" on public.genres for all to authenticated using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));
create policy "Admin write categories" on public.categories for all to authenticated using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));
create policy "Admin write movies" on public.movies for all to authenticated using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));
create policy "Admin write movie_genres" on public.movie_genres for all to authenticated using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));
create policy "Admin write movie_categories" on public.movie_categories for all to authenticated using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));
create policy "Admin write series" on public.series for all to authenticated using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));
create policy "Admin write episodes" on public.episodes for all to authenticated using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));
create policy "Admin all media_sources" on public.media_sources for all to authenticated using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));

create table public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  price_ugx int not null,
  duration_days int not null,
  features text[] not null default '{}',
  is_recommended boolean not null default false,
  active boolean not null default true,
  sort_order int not null default 0
);
grant select on public.subscription_plans to anon, authenticated;
grant insert, update, delete on public.subscription_plans to authenticated;
grant all on public.subscription_plans to service_role;
alter table public.subscription_plans enable row level security;
create policy "Public read plans" on public.subscription_plans for select to anon, authenticated using (active or public.has_role(auth.uid(),'admin'));
create policy "Admin write plans" on public.subscription_plans for all to authenticated using (public.has_role(auth.uid(),'admin')) with check (public.has_role(auth.uid(),'admin'));

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  plan_id uuid not null references public.subscription_plans(id),
  amount_ugx int not null,
  phone text not null default '',
  reference uuid not null unique default gen_random_uuid(),
  provider text not null default 'marzpay',
  provider_uuid text,
  provider_reference text,
  status text not null default 'pending' check (status in ('pending','successful','failed')),
  failure_reason text,
  raw jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
grant select on public.payments to authenticated;
grant all on public.payments to service_role;
alter table public.payments enable row level security;
create policy "Read own payments or admin" on public.payments for select to authenticated
  using (user_id = auth.uid() or public.has_role(auth.uid(),'admin'));

create table public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  plan_id uuid not null references public.subscription_plans(id),
  payment_id uuid unique references public.payments(id),
  starts_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index on public.subscriptions (user_id, expires_at desc);
grant select on public.subscriptions to authenticated;
grant all on public.subscriptions to service_role;
alter table public.subscriptions enable row level security;
create policy "Read own subscriptions or admin" on public.subscriptions for select to authenticated
  using (user_id = auth.uid() or public.has_role(auth.uid(),'admin'));

create table public.watch_history (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  movie_id uuid references public.movies(id) on delete cascade,
  episode_id uuid references public.episodes(id) on delete cascade,
  position_seconds int not null default 0,
  duration_seconds int not null default 0,
  updated_at timestamptz not null default now(),
  check ((movie_id is not null) <> (episode_id is not null))
);
create unique index watch_history_movie_uq on public.watch_history (user_id, movie_id) where movie_id is not null;
create unique index watch_history_episode_uq on public.watch_history (user_id, episode_id) where episode_id is not null;
grant select, insert, update, delete on public.watch_history to authenticated;
grant all on public.watch_history to service_role;
alter table public.watch_history enable row level security;
create policy "Own watch history" on public.watch_history for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create table public.watchlist (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null,
  movie_id uuid not null references public.movies(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (user_id, movie_id)
);
grant select, insert, delete on public.watchlist to authenticated;
grant all on public.watchlist to service_role;
alter table public.watchlist enable row level security;
create policy "Own watchlist" on public.watchlist for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

create policy "Public read artwork" on storage.objects for select to anon, authenticated using (bucket_id = 'artwork');
create policy "Admin write artwork" on storage.objects for insert to authenticated with check (bucket_id = 'artwork' and public.has_role(auth.uid(),'admin'));
create policy "Admin update artwork" on storage.objects for update to authenticated using (bucket_id = 'artwork' and public.has_role(auth.uid(),'admin'));
create policy "Admin delete artwork" on storage.objects for delete to authenticated using (bucket_id = 'artwork' and public.has_role(auth.uid(),'admin'));
create policy "Admin read videos" on storage.objects for select to authenticated using (bucket_id = 'videos' and public.has_role(auth.uid(),'admin'));
create policy "Admin write videos" on storage.objects for insert to authenticated with check (bucket_id = 'videos' and public.has_role(auth.uid(),'admin'));
create policy "Admin update videos" on storage.objects for update to authenticated using (bucket_id = 'videos' and public.has_role(auth.uid(),'admin'));
create policy "Admin delete videos" on storage.objects for delete to authenticated using (bucket_id = 'videos' and public.has_role(auth.uid(),'admin'));

insert into public.subscription_plans (code, name, price_ugx, duration_days, features, is_recommended, sort_order) values
 ('weekly','Weekly',3000,7,'{"Access to the movie library","HD streaming where available","Valid for 7 days"}',false,1),
 ('monthly','Monthly',12000,30,'{"Access to the movie library","HD streaming where available","Valid for 30 days"}',true,2),
 ('yearly','Yearly',100000,365,'{"Access to the movie library","HD streaming where available","Valid for 365 days"}',false,3);

insert into public.genres (name, slug) values
 ('Action','action'),('Comedy','comedy'),('Romance','romance'),('Horror','horror'),('Drama','drama'),('Sci-Fi','sci-fi'),('Thriller','thriller');

insert into public.categories (name, slug, description) values
 ('African Movies','african','Stories from across the continent'),
 ('Trending','trending','What everyone is watching right now'),
 ('Staff Picks','staff-picks','Hand-picked by the MovieStream team');

insert into public.movies (slug,title,description,release_year,duration_minutes,age_rating,rating,cast_members,director,poster_url,backdrop_url,trailer_url,is_featured,view_count) values
 ('nightfall','Nightfall','When a blackout swallows Kampala, a disgraced detective has one night to stop a syndicate that controls the city from the shadows.',2025,118,'16+',8.4,'{"Daniel Okello","Amara Nansubuga","Victor Ssali"}','Grace Atim','/images/backdrop-nightfall.jpg','/images/backdrop-nightfall.jpg','https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',true,5400),
 ('red-savannah','Red Savannah','A young warrior takes up her mother''s ancient blade to defend her people against raiders sweeping across the plains.',2024,126,'16+',8.1,'{"Nalule Kirabo","Joseph Mugisha","Esther Akello"}','Tom Kasozi','/images/poster-red-savannah.jpg','/images/poster-red-savannah.jpg','https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',false,4200),
 ('the-hollow','The Hollow','A family inherits a colonial-era mansion, but the red light in the attic window never goes out.',2023,101,'18+',7.3,'{"Sarah Namirembe","Peter Wasswa"}','Moses Lubega','/images/poster-the-hollow.jpg','/images/poster-the-hollow.jpg','https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerMeltdowns.mp4',false,2100),
 ('lakeside-hearts','Lakeside Hearts','Two strangers meet at a Lake Victoria night market and spend one unforgettable summer together.',2025,104,'PG',7.8,'{"Brenda Achieng","Ivan Kato"}','Patience Auma','/images/poster-lakeside-hearts.jpg','/images/poster-lakeside-hearts.jpg','https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4',false,3600),
 ('boda-run','Taxi Park Chaos','Three broke friends, one borrowed minibus and a delivery that could make them rich — if they survive the traffic.',2024,96,'PG-13',7.5,'{"Eddie Kenzo Jr","Kansiime Mary","Raymond Ssekitto"}','Allan Mugerwa','/images/poster-boda-run.jpg','/images/poster-boda-run.jpg','https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4',false,4800),
 ('zero-hour','Zero Hour','An elite agent races against the clock to stop a bombing that could topple governments across three continents.',2025,132,'16+',8.0,'{"Marcus Hale","Lina Mwangi","Omar Said"}','Kevin Bright','/images/poster-zero-hour.jpg','/images/poster-zero-hour.jpg','https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerBlazes.mp4',false,6100),
 ('red-orbit','Red Orbit','Stranded above a dying planet, the last astronaut of a failed mission must choose between home and humanity.',2024,121,'PG-13',8.2,'{"Aisha Kintu","Leo Grant"}','Simon Ochieng','/images/poster-red-orbit.jpg','/images/poster-red-orbit.jpg','https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',false,3900),
 ('fireside','Fireside','A village elder tells one last story — and the children realise it is about them.',2023,98,'PG',8.6,'{"Paul Ochola","Grace Nakato","Brian Opio"}','Ruth Nabukenya','/images/poster-fireside.jpg','/images/poster-fireside.jpg','https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4',false,2700),
 ('night-eyes','Night Eyes','A camping trip turns into a hunt when the forest begins to watch back.',2025,94,'18+',6.9,'{"Chloe Adams","Ronald Mutebi"}','Henry Ssempa','/images/poster-night-eyes.jpg','/images/poster-night-eyes.jpg','https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerMeltdowns.mp4',false,3300),
 ('kitchen-chaos','Kitchen Chaos','A temperamental chef and a clumsy waiter must save a failing restaurant on the night of the city''s biggest food review.',2024,99,'PG',7.1,'{"Marco Bellini","James Otim"}','Linda Kwagala','/images/poster-kitchen-chaos.jpg','/images/poster-kitchen-chaos.jpg','https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerFun.mp4',false,2500),
 ('rain-dance','Rain Dance','A dance instructor and a city lawyer find each other in the rain — and learn love doesn''t keep schedules.',2025,108,'PG-13',7.6,'{"Sofia Reyes","Daniel Kim"}','Annet Nalwoga','/images/poster-rain-dance.jpg','/images/poster-rain-dance.jpg','https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerJoyrides.mp4',false,4100);

insert into public.movie_genres (movie_id, genre_id)
select m.id, g.id from (values
 ('nightfall','action'),('nightfall','thriller'),('red-savannah','action'),('red-savannah','drama'),
 ('the-hollow','horror'),('lakeside-hearts','romance'),('boda-run','comedy'),('zero-hour','action'),('zero-hour','thriller'),
 ('red-orbit','sci-fi'),('red-orbit','drama'),('fireside','drama'),('night-eyes','horror'),('night-eyes','thriller'),
 ('kitchen-chaos','comedy'),('rain-dance','romance')
) v(ms, gs) join public.movies m on m.slug = v.ms join public.genres g on g.slug = v.gs;

insert into public.movie_categories (movie_id, category_id)
select m.id, c.id from (values
 ('nightfall','african'),('red-savannah','african'),('lakeside-hearts','african'),('boda-run','african'),('fireside','african'),
 ('nightfall','trending'),('zero-hour','trending'),('boda-run','trending'),('red-savannah','trending'),('rain-dance','trending'),
 ('fireside','staff-picks'),('red-orbit','staff-picks'),('lakeside-hearts','staff-picks')
) v(ms, cs) join public.movies m on m.slug = v.ms join public.categories c on c.slug = v.cs;

insert into public.media_sources (movie_id, video_url, subtitle_url)
select id, case (row_number() over (order by slug)) % 3
  when 0 then 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
  when 1 then 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8'
  else 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8' end,
  null
from public.movies;

insert into public.series (slug,title,description,release_year,age_rating,rating,genre,cast_members,poster_url,backdrop_url,trailer_url,is_featured) values
 ('the-empire','The Empire','Power, money and family secrets collide as a Kampala business dynasty fights over who will inherit the throne.',2025,'16+',8.3,'Drama','{"Juliet Zawedde","Charles Ssebunya","Ivan Mukasa"}','/images/poster-the-empire.jpg','/images/poster-the-empire.jpg','https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/ForBiggerEscapes.mp4',true);

insert into public.episodes (series_id, season_number, episode_number, title, description, duration_minutes, thumbnail_url)
select s.id, 1, v.n, v.t, v.d, v.m, '/images/poster-the-empire.jpg' from public.series s,
 (values (1,'The Will','The patriarch''s sudden death leaves a will no one expected.',48),
         (2,'Blood Lines','A hidden heir arrives at the funeral.',46),
         (3,'Boardroom','The siblings go to war over the company.',51)) v(n,t,d,m)
where s.slug = 'the-empire';

insert into public.media_sources (episode_id, video_url)
select e.id, case e.episode_number
  when 1 then 'https://test-streams.mux.dev/x36xhzz/x36xhzz.m3u8'
  when 2 then 'https://bitdash-a.akamaihd.net/content/sintel/hls/playlist.m3u8'
  else 'https://demo.unified-streaming.com/k8s/features/stable/video/tears-of-steel/tears-of-steel.ism/.m3u8' end
from public.episodes e;
