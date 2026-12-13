alter table public.wge_training_sessions enable row level security;
alter table public.wge_training_games enable row level security;
alter table public.wge_training_positions enable row level security;
alter table public.wge_training_patterns enable row level security;
alter table public.wge_engine_parameter_sets enable row level security;

grant all on table
  public.wge_training_sessions,
  public.wge_training_games,
  public.wge_training_positions,
  public.wge_training_patterns,
  public.wge_engine_parameter_sets
to authenticated;

create policy "Users manage their own WGE sessions"
  on public.wge_training_sessions
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users manage their own WGE games"
  on public.wge_training_games
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users manage their own WGE positions"
  on public.wge_training_positions
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users manage their own WGE patterns"
  on public.wge_training_patterns
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "Users manage their own WGE parameter sets"
  on public.wge_engine_parameter_sets
  for all to authenticated
  using ((select auth.uid()) = user_id)
  with check ((select auth.uid()) = user_id);

create policy "WGE archive owner can upload"
  on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'wge-training-archives'
    and (storage.foldername(name))[1] = ((select auth.uid()))::text
  );

create policy "WGE archive owner can read"
  on storage.objects
  for select to authenticated
  using (
    bucket_id = 'wge-training-archives'
    and (storage.foldername(name))[1] = ((select auth.uid()))::text
  );

create policy "WGE archive owner can update"
  on storage.objects
  for update to authenticated
  using (
    bucket_id = 'wge-training-archives'
    and (storage.foldername(name))[1] = ((select auth.uid()))::text
  )
  with check (
    bucket_id = 'wge-training-archives'
    and (storage.foldername(name))[1] = ((select auth.uid()))::text
  );

create policy "WGE archive owner can delete"
  on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'wge-training-archives'
    and (storage.foldername(name))[1] = ((select auth.uid()))::text
  );
