create table public.wge_training_sessions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  client_session_id text not null,
  status text not null default 'running'
    check (status = any (array['running','paused','complete','error']::text[])),
  worker_count smallint not null default 1
    check (worker_count >= 1 and worker_count <= 4),
  engine_version text,
  config jsonb not null default '{}'::jsonb,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint wge_training_sessions_id_user_id_key unique (id, user_id),
  constraint wge_training_sessions_user_id_client_session_id_key unique (user_id, client_session_id)
);

create table public.wge_training_games (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  session_id uuid not null,
  client_game_id text not null,
  worker_id smallint not null check (worker_id >= 1 and worker_id <= 4),
  game_no integer not null check (game_no > 0),
  status text not null default 'running'
    check (status = any (array['running','paused','complete','error']::text[])),
  current_fen text,
  plies integer not null default 0 check (plies >= 0),
  terminal text,
  result text,
  positions_count integer not null default 0 check (positions_count >= 0),
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz,
  constraint wge_training_games_id_user_id_key unique (id, user_id),
  constraint wge_training_games_session_id_user_id_fkey
    foreign key (session_id, user_id)
    references public.wge_training_sessions(id, user_id) on delete cascade,
  constraint wge_training_games_user_id_client_game_id_key unique (user_id, client_game_id)
);

create table public.wge_training_positions (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  game_id uuid not null,
  ply integer not null check (ply >= 0),
  fen text not null,
  move_uci text not null,
  score_cp integer,
  depth smallint,
  nodes bigint,
  created_at timestamptz not null default now(),
  constraint wge_training_positions_game_id_ply_key unique (game_id, ply),
  constraint wge_training_positions_game_id_user_id_fkey
    foreign key (game_id, user_id)
    references public.wge_training_games(id, user_id) on delete cascade
);

create table public.wge_training_patterns (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  pattern_key text not null,
  phase text check (phase = any (array['opening','middlegame','endgame','all']::text[])),
  occurrences bigint not null default 0 check (occurrences >= 0),
  success_rate numeric,
  stats jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now(),
  constraint wge_training_patterns_user_id_pattern_key_key unique (user_id, pattern_key)
);

create table public.wge_engine_parameter_sets (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  version text not null,
  parameters jsonb not null,
  fitness numeric,
  source text not null default 'manual'
    check (source = any (array['manual','self_play','external_games','tournament']::text[])),
  active boolean not null default false,
  created_at timestamptz not null default now(),
  constraint wge_engine_parameter_sets_user_id_version_key unique (user_id, version)
);

create index wge_sessions_user_updated_idx
  on public.wge_training_sessions (user_id, updated_at desc);
create index wge_games_user_session_idx
  on public.wge_training_games (user_id, session_id, game_no);
create index wge_games_user_status_idx
  on public.wge_training_games (user_id, status, updated_at desc);
create index wge_positions_user_game_ply_idx
  on public.wge_training_positions (user_id, game_id, ply);
create index wge_patterns_user_phase_idx
  on public.wge_training_patterns (user_id, phase);
create index wge_params_user_active_idx
  on public.wge_engine_parameter_sets (user_id, active);
