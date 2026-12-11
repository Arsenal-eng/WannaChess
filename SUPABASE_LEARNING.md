# WannaChess WGE Learning: Supabase setup

The WGE Learning Center uses Supabase project `WannaChess-Learning`.

- Project ref: `ggcajbvdpwjbykiluxnm`
- Region: `eu-central-1` (Frankfurt)
- Project URL: `https://ggcajbvdpwjbykiluxnm.supabase.co`
- Browser key: Supabase **publishable** key only. It is designed to be public; Row Level Security protects user data.
- Never put a Supabase `service_role` or `sb_secret_...` key in this repository or browser code.

## One-time Auth URL configuration

In Supabase Dashboard open **Authentication → URL Configuration** and set:

- Site URL: `https://arsenal-eng.github.io/WannaChess/`
- Additional Redirect URL: `https://arsenal-eng.github.io/WannaChess/`

The Learning Center sends passwordless email links to this exact URL. Supabase requires the redirect URL to be allow-listed.

## Database

The migration creates:

- `wge_training_sessions`
- `wge_training_games`
- `wge_training_positions`
- `wge_training_patterns`
- `wge_engine_parameter_sets`

RLS is enabled on all five tables. Policies scope every operation to `auth.uid() = user_id`. The client uses the publishable key and the signed-in user's session.

## Storage

Private bucket: `wge-training-archives`

Each signed-in user can only read, upload, update, and delete objects under their own UUID folder. The app creates compressed JSON snapshots when a training batch ends and at least once every 24 hours when the user opens the app while signed in. A manual cloud archive button is also available.

The **Download copy** button exports the browser's local IndexedDB dataset as JSON (gzip-compressed where supported), so the owner can keep an independent copy outside Supabase.

## Sync behavior

- Local IndexedDB remains the first durable write.
- Cloud sync runs after each 10-ply checkpoint and completed game.
- Uploads use stable game IDs and unique (game, ply) keys, so retrying is idempotent.
- On sign-in, cloud sessions/games/positions are restored into local IndexedDB before pending local records are synced.
- Cloud errors do not stop local self-play; the local record remains available for a later retry.

## Backups and limitations

Supabase's scheduled daily database backups are a Pro/Team/Enterprise feature. On Free, use the app's cloud archive and download-copy controls regularly. Supabase database backups do **not** include Storage objects. The private archive bucket is in the same Supabase project, so a separate downloaded copy is the off-site backup if the whole project is lost.

Official backup guide: https://supabase.com/docs/guides/platform/backups
Official Auth redirect guide: https://supabase.com/docs/guides/auth/redirect-urls
