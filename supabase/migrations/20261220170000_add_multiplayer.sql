create table if not exists public.mp_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  rating integer not null default 500 check (rating between 100 and 4000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.mp_matches (
  id uuid primary key default gen_random_uuid(),
  invite_code text not null unique,
  created_by uuid not null references auth.users(id),
  white_user_id uuid not null references auth.users(id),
  black_user_id uuid references auth.users(id),
  status text not null default 'waiting' check (status in ('waiting','active','finished')),
  time_control text not null check (time_control in ('1+3','1+0','3+5','3+0','10+5','10+0','20+10','20+0')),
  initial_time_ms integer not null,
  increment_ms integer not null,
  white_time_ms integer not null,
  black_time_ms integer not null,
  turn_started_at timestamptz,
  fen text not null default 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
  ply integer not null default 0,
  result text check (result in ('1-0','0-1','1/2-1/2')),
  finish_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.mp_moves (
  id bigint generated always as identity primary key,
  match_id uuid not null references public.mp_matches(id) on delete cascade,
  ply integer not null,
  user_id uuid not null references auth.users(id),
  uci text not null,
  san text not null,
  fen_after text not null,
  white_time_ms integer not null,
  black_time_ms integer not null,
  created_at timestamptz not null default now(),
  unique (match_id, ply)
);

create table if not exists public.mp_queue (
  user_id uuid primary key references auth.users(id) on delete cascade,
  time_control text not null check (time_control in ('1+3','1+0','3+5','3+0','10+5','10+0','20+10','20+0')),
  joined_at timestamptz not null default now()
);

create index if not exists mp_matches_white_idx on public.mp_matches(white_user_id, updated_at desc);
create index if not exists mp_matches_black_idx on public.mp_matches(black_user_id, updated_at desc);
create index if not exists mp_queue_control_idx on public.mp_queue(time_control, joined_at);

create or replace function public.mp_profile_on_signup()
returns trigger language plpgsql security definer set search_path = public, pg_temp as $$
begin
  insert into public.mp_profiles(user_id, display_name, rating)
  values (new.id, 'Игрок-' || upper(substr(replace(new.id::text,'-',''),1,6)), 500)
  on conflict (user_id) do nothing;
  return new;
end;
$$;
drop trigger if exists mp_create_profile on auth.users;
create trigger mp_create_profile after insert on auth.users
for each row execute function public.mp_profile_on_signup();

insert into public.mp_profiles(user_id, display_name, rating)
select id, 'Игрок-' || upper(substr(replace(id::text,'-',''),1,6)), 500
from auth.users on conflict (user_id) do nothing;

alter table public.mp_profiles enable row level security;
alter table public.mp_matches enable row level security;
alter table public.mp_moves enable row level security;
alter table public.mp_queue enable row level security;

revoke all on public.mp_profiles, public.mp_matches, public.mp_moves, public.mp_queue from anon, authenticated;
grant all on public.mp_profiles, public.mp_matches, public.mp_moves, public.mp_queue to service_role;
revoke all on function public.mp_profile_on_signup() from public, anon, authenticated;

create or replace function public.mp_create_room(p_user_id uuid, p_time_control text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_id uuid; v_code text; v_base integer; v_inc integer;
begin
  if p_time_control not in ('1+3','1+0','3+5','3+0','10+5','10+0','20+10','20+0') then
    raise exception 'Неверный контроль времени';
  end if;
  insert into public.mp_profiles(user_id, display_name, rating)
  values (p_user_id, 'Игрок-' || upper(substr(replace(p_user_id::text,'-',''),1,6)), 500)
  on conflict (user_id) do nothing;
  v_base := split_part(p_time_control,'+',1)::integer * 60000;
  v_inc := split_part(p_time_control,'+',2)::integer * 1000;
  v_code := upper(substr(encode(gen_random_bytes(8),'hex'),1,10));
  insert into public.mp_matches(invite_code,created_by,white_user_id,time_control,initial_time_ms,increment_ms,white_time_ms,black_time_ms)
  values(v_code,p_user_id,p_user_id,p_time_control,v_base,v_inc,v_base,v_base)
  returning id into v_id;
  return jsonb_build_object('match_id',v_id,'invite_code',v_code,'status','waiting');
end;
$$;

create or replace function public.mp_join_room(p_user_id uuid, p_code text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.mp_matches%rowtype;
begin
  select * into v from public.mp_matches where invite_code=upper(trim(p_code)) for update;
  if not found then raise exception 'Комната не найдена'; end if;
  if v.white_user_id=p_user_id then return jsonb_build_object('match_id',v.id,'status',v.status); end if;
  if v.status <> 'waiting' or v.black_user_id is not null then
    if v.black_user_id=p_user_id then return jsonb_build_object('match_id',v.id,'status',v.status); end if;
    raise exception 'Комната уже занята или партия завершена';
  end if;
  insert into public.mp_profiles(user_id,display_name,rating)
  values(p_user_id,'Игрок-'||upper(substr(replace(p_user_id::text,'-',''),1,6)),500)
  on conflict(user_id) do nothing;
  update public.mp_matches set black_user_id=p_user_id,status='active',turn_started_at=now(),updated_at=now()
  where id=v.id;
  return jsonb_build_object('match_id',v.id,'status','active');
end;
$$;

create or replace function public.mp_queue_join(p_user_id uuid, p_time_control text)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v_opponent uuid; v_id uuid; v_code text; v_base integer; v_inc integer;
begin
  if p_time_control not in ('1+3','1+0','3+5','3+0','10+5','10+0','20+10','20+0') then
    raise exception 'Неверный контроль времени';
  end if;
  insert into public.mp_profiles(user_id,display_name,rating)
  values(p_user_id,'Игрок-'||upper(substr(replace(p_user_id::text,'-',''),1,6)),500)
  on conflict(user_id) do nothing;
  select id,invite_code into v_id,v_code from public.mp_matches
  where status='active' and (white_user_id=p_user_id or black_user_id=p_user_id)
  order by updated_at desc limit 1;
  if v_id is not null then
    return jsonb_build_object('matched',true,'match_id',v_id,'invite_code',v_code,'status','active');
  end if;
  delete from public.mp_queue where joined_at < now() - interval '30 seconds';
  delete from public.mp_queue where user_id=p_user_id;
  select user_id into v_opponent
  from public.mp_queue
  where time_control=p_time_control and user_id<>p_user_id and joined_at > now() - interval '30 seconds'
  order by random()
  limit 1 for update skip locked;
  if v_opponent is null then
    insert into public.mp_queue(user_id,time_control) values(p_user_id,p_time_control)
    on conflict(user_id) do update set time_control=excluded.time_control,joined_at=now();
    return jsonb_build_object('matched',false,'status','searching');
  end if;
  delete from public.mp_queue where user_id=v_opponent;
  v_base:=split_part(p_time_control,'+',1)::integer*60000;
  v_inc:=split_part(p_time_control,'+',2)::integer*1000;
  v_code:=upper(substr(encode(gen_random_bytes(8),'hex'),1,10));
  insert into public.mp_matches(invite_code,created_by,white_user_id,black_user_id,status,time_control,initial_time_ms,increment_ms,white_time_ms,black_time_ms,turn_started_at)
  values(v_code,v_opponent,v_opponent,p_user_id,'active',p_time_control,v_base,v_inc,v_base,v_base,now())
  returning id into v_id;
  return jsonb_build_object('matched',true,'match_id',v_id,'invite_code',v_code,'status','active');
end;
$$;

create or replace function public.mp_queue_leave(p_user_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
begin delete from public.mp_queue where user_id=p_user_id; return jsonb_build_object('left',true); end;
$$;

create or replace function public.mp_get_state(p_user_id uuid, p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.mp_matches%rowtype; v_white jsonb; v_black jsonb; v_moves jsonb;
begin
  select * into v from public.mp_matches where id=p_match_id;
  if not found or (v.white_user_id<>p_user_id and v.black_user_id is distinct from p_user_id) then
    raise exception 'Партия не найдена';
  end if;
  select jsonb_build_object('user_id',user_id,'display_name',display_name,'rating',rating) into v_white from public.mp_profiles where user_id=v.white_user_id;
  if v.black_user_id is not null then
    select jsonb_build_object('user_id',user_id,'display_name',display_name,'rating',rating) into v_black from public.mp_profiles where user_id=v.black_user_id;
  end if;
  select coalesce(jsonb_agg(jsonb_build_object('ply',ply,'uci',uci,'san',san,'fen',fen_after,'white_time_ms',white_time_ms,'black_time_ms',black_time_ms) order by ply),'[]'::jsonb)
  into v_moves from public.mp_moves where match_id=v.id;
  return jsonb_build_object('match',to_jsonb(v),'white',v_white,'black',v_black,'moves',v_moves,'my_color',case when v.white_user_id=p_user_id then 'white' else 'black' end);
end;
$$;

create or replace function public.mp_apply_move(
  p_user_id uuid,p_match_id uuid,p_expected_fen text,p_expected_ply integer,
  p_uci text,p_san text,p_new_fen text,p_terminal_result text default null,p_finish_reason text default null
) returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.mp_matches%rowtype; v_color text; v_elapsed integer; v_white integer; v_black integer; v_result text;
begin
  select * into v from public.mp_matches where id=p_match_id for update;
  if not found or v.status<>'active' then raise exception 'Партия не активна'; end if;
  if v.ply<>p_expected_ply or v.fen<>p_expected_fen then raise exception 'Позиция уже изменилась. Обнови партию.'; end if;
  if v.white_user_id=p_user_id then v_color:='white';
  elsif v.black_user_id=p_user_id then v_color:='black';
  else raise exception 'Ты не участник этой партии'; end if;
  if (v.ply%2=0 and v_color<>'white') or (v.ply%2=1 and v_color<>'black') then raise exception 'Сейчас ход соперника'; end if;
  v_elapsed:=greatest(0,floor(extract(epoch from (now()-v.turn_started_at))*1000)::integer);
  v_white:=v.white_time_ms; v_black:=v.black_time_ms;
  if v_color='white' then v_white:=v_white-v_elapsed; else v_black:=v_black-v_elapsed; end if;
  if (v_color='white' and v_white<=0) or (v_color='black' and v_black<=0) then
    v_result:=case when v_color='white' then '0-1' else '1-0' end;
    update public.mp_matches set status='finished',result=v_result,finish_reason='timeout',white_time_ms=greatest(0,v_white),black_time_ms=greatest(0,v_black),turn_started_at=null,updated_at=now() where id=v.id;
    if v_result='1-0' then
      update public.mp_profiles set rating=least(4000,rating+10),updated_at=now() where user_id=v.white_user_id;
      update public.mp_profiles set rating=greatest(100,rating-15),updated_at=now() where user_id=v.black_user_id;
    else
      update public.mp_profiles set rating=least(4000,rating+10),updated_at=now() where user_id=v.black_user_id;
      update public.mp_profiles set rating=greatest(100,rating-15),updated_at=now() where user_id=v.white_user_id;
    end if;
    return jsonb_build_object('status','finished','result',v_result,'reason','timeout');
  end if;
  if v_color='white' then v_white:=v_white+v.increment_ms; else v_black:=v_black+v.increment_ms; end if;
  if p_terminal_result is not null then v_result:=p_terminal_result; end if;
  update public.mp_matches set fen=p_new_fen,ply=ply+1,white_time_ms=v_white,black_time_ms=v_black,
    turn_started_at=case when v_result is null then now() else null end,
    status=case when v_result is null then 'active' else 'finished' end,
    result=v_result,finish_reason=case when v_result is null then null else coalesce(p_finish_reason,'game_over') end,
    updated_at=now() where id=v.id;
  insert into public.mp_moves(match_id,ply,user_id,uci,san,fen_after,white_time_ms,black_time_ms)
  values(v.id,v.ply+1,p_user_id,p_uci,p_san,p_new_fen,v_white,v_black);
  if v_result in ('1-0','0-1') then
    if v_result='1-0' then
      update public.mp_profiles set rating=least(4000,rating+10),updated_at=now() where user_id=v.white_user_id;
      update public.mp_profiles set rating=greatest(100,rating-15),updated_at=now() where user_id=v.black_user_id;
    else
      update public.mp_profiles set rating=least(4000,rating+10),updated_at=now() where user_id=v.black_user_id;
      update public.mp_profiles set rating=greatest(100,rating-15),updated_at=now() where user_id=v.white_user_id;
    end if;
  end if;
  return jsonb_build_object('status',case when v_result is null then 'active' else 'finished' end,'result',v_result,'fen',p_new_fen,'ply',v.ply+1);
end;
$$;

create or replace function public.mp_resign(p_user_id uuid,p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.mp_matches%rowtype; v_result text;
begin
  select * into v from public.mp_matches where id=p_match_id for update;
  if not found or v.status<>'active' then raise exception 'Партия не активна'; end if;
  if v.white_user_id=p_user_id then v_result:='0-1';
  elsif v.black_user_id=p_user_id then v_result:='1-0';
  else raise exception 'Ты не участник этой партии'; end if;
  update public.mp_matches set status='finished',result=v_result,finish_reason='resignation',turn_started_at=null,updated_at=now() where id=v.id;
  if v_result='1-0' then
    update public.mp_profiles set rating=least(4000,rating+10),updated_at=now() where user_id=v.white_user_id;
    update public.mp_profiles set rating=greatest(100,rating-15),updated_at=now() where user_id=v.black_user_id;
  else
    update public.mp_profiles set rating=least(4000,rating+10),updated_at=now() where user_id=v.black_user_id;
    update public.mp_profiles set rating=greatest(100,rating-15),updated_at=now() where user_id=v.white_user_id;
  end if;
  return jsonb_build_object('status','finished','result',v_result,'reason','resignation');
end;
$$;

revoke all on function public.mp_create_room(uuid,text) from public,anon,authenticated;
revoke all on function public.mp_join_room(uuid,text) from public,anon,authenticated;
revoke all on function public.mp_queue_join(uuid,text) from public,anon,authenticated;
revoke all on function public.mp_queue_leave(uuid) from public,anon,authenticated;
revoke all on function public.mp_get_state(uuid,uuid) from public,anon,authenticated;
revoke all on function public.mp_apply_move(uuid,uuid,text,integer,text,text,text,text,text) from public,anon,authenticated;
revoke all on function public.mp_resign(uuid,uuid) from public,anon,authenticated;
grant execute on function public.mp_create_room(uuid,text) to service_role;
grant execute on function public.mp_join_room(uuid,text) to service_role;
grant execute on function public.mp_queue_join(uuid,text) to service_role;
grant execute on function public.mp_queue_leave(uuid) to service_role;
grant execute on function public.mp_get_state(uuid,uuid) to service_role;
grant execute on function public.mp_apply_move(uuid,uuid,text,integer,text,text,text,text,text) to service_role;
grant execute on function public.mp_resign(uuid,uuid) to service_role;

create or replace function public.mp_check_timeout(p_match_id uuid)
returns jsonb language plpgsql security definer set search_path = public, pg_temp as $$
declare v public.mp_matches%rowtype; v_elapsed integer; v_left integer; v_result text;
begin
  select * into v from public.mp_matches where id=p_match_id for update;
  if not found then raise exception 'Партия не найдена'; end if;
  if v.status<>'active' or v.turn_started_at is null then
    return jsonb_build_object('status',v.status,'result',v.result);
  end if;
  v_elapsed:=greatest(0,floor(extract(epoch from (now()-v.turn_started_at))*1000)::integer);
  v_left:=case when v.ply%2=0 then v.white_time_ms-v_elapsed else v.black_time_ms-v_elapsed end;
  if v_left>0 then return jsonb_build_object('status','active','remaining_ms',v_left); end if;
  v_result:=case when v.ply%2=0 then '0-1' else '1-0' end;
  update public.mp_matches set status='finished',result=v_result,finish_reason='timeout',
    white_time_ms=case when v.ply%2=0 then 0 else v.white_time_ms end,
    black_time_ms=case when v.ply%2=1 then 0 else v.black_time_ms end,
    turn_started_at=null,updated_at=now() where id=v.id;
  if v_result='1-0' then
    update public.mp_profiles set rating=least(4000,rating+10),updated_at=now() where user_id=v.white_user_id;
    update public.mp_profiles set rating=greatest(100,rating-15),updated_at=now() where user_id=v.black_user_id;
  else
    update public.mp_profiles set rating=least(4000,rating+10),updated_at=now() where user_id=v.black_user_id;
    update public.mp_profiles set rating=greatest(100,rating-15),updated_at=now() where user_id=v.white_user_id;
  end if;
  return jsonb_build_object('status','finished','result',v_result,'reason','timeout');
end;
$$;
revoke all on function public.mp_check_timeout(uuid) from public,anon,authenticated;
grant execute on function public.mp_check_timeout(uuid) to service_role;
