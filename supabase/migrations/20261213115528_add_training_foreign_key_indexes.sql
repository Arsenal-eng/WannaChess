create index if not exists wge_games_session_user_idx
  on public.wge_training_games (session_id, user_id);

create index if not exists wge_positions_game_user_idx
  on public.wge_training_positions (game_id, user_id);
