# WannaChess Multiplayer · setup

The online 1v1 page is `multiplayer.html` and uses the existing Supabase project `WannaChess-Learning`.

## One-time Supabase setup

1. In Supabase Dashboard open **Authentication → Sign In / Providers → Anonymous Sign-Ins** and enable anonymous sign-ins. This is guest identity, not email/password registration.
2. Apply the migration `supabase/migrations/20261220170000_add_multiplayer.sql` to project `ggcajbvdpwjbykiluxnm`.
3. Deploy the Edge Function `chess-multiplayer` with JWT verification enabled. The function uses the server-side `SUPABASE_SERVICE_ROLE_KEY`; never expose that key in the browser.
4. Publish the GitHub Pages site. The online page is available at `/WannaChess/multiplayer.html`.

## Design and rules

- Classic chess only for the first multiplayer release.
- Guest identities are created automatically with Supabase Auth anonymous sign-in.
- Create-room links use a short random invite code.
- Random matchmaking selects a random waiting player with the same time control. Rating is deliberately not a filter.
- Supported controls: 1+3, 1+0, 3+5, 3+0, 10+5, 10+0, 20+10, 20+0.
- Every move is validated on the Edge Function with chess.js. The database checks turn ownership, expected FEN/ply, and server-side clock expiry inside row-locked RPC transactions.
- Clocks and increments are server-authoritative. The UI clock is only a display estimate.
- Rating starts at 500. Win +10, loss −15, draw 0. Rating is clamped to 100–4000.
- Realtime Broadcast synchronizes match changes; Presence reports whether the opponent is online.
- Match and move data are inaccessible directly to browser roles. The Edge Function uses the service key and checks the caller's JWT before invoking restricted database functions.

## Important operational note

The multiplayer database migration could not be applied automatically during implementation because the Supabase database connection repeatedly timed out. The migration is committed in this branch, but the Edge Function expects those tables and RPC functions to exist. Until the migration is applied, the multiplayer UI will report a backend error. No existing WGE learning tables or data are modified.
