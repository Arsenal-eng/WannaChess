import { createClient } from "npm:@supabase/supabase-js@2";
import { Chess } from "npm:chess.js@1.4.0";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: cors });

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "POST only" }, 405);

  try {
    const url = Deno.env.get("SUPABASE_URL") ?? "";
    const anonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
    const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    if (!url || !anonKey || !serviceKey) throw new Error("Supabase function secrets are not configured");

    const authHeader = req.headers.get("Authorization") ?? "";
    const token = authHeader.replace(/^Bearer\s+/i, "");
    if (!token) return json({ error: "Нужна гостевая сессия. Перезагрузи страницу." }, 401);

    const authClient = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: { headers: { Authorization: `Bearer ${token}` } },
    });
    const { data: authData, error: authError } = await authClient.auth.getUser(token);
    if (authError || !authData.user) return json({ error: "Сессия недействительна. Войди заново." }, 401);
    const userId = authData.user.id;
    const admin = createClient(url, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const body = await req.json();
    const action = String(body.action ?? "");
    const call = async (name: string, args: Record<string, unknown>) => {
      const { data, error } = await admin.rpc(name, args);
      if (error) throw new Error(error.message);
      return data;
    };
    const broadcast = async (matchId: string, payload: unknown) => {
      const channel = admin.channel(`match:${matchId}`);
      try {
        await new Promise<void>((resolve, reject) => {
          const timeout = setTimeout(() => reject(new Error("Realtime subscribe timeout")), 4000);
          channel.subscribe((status: string) => {
            if (status === "SUBSCRIBED") { clearTimeout(timeout); resolve(); }
            if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
              clearTimeout(timeout); reject(new Error("Realtime channel unavailable"));
            }
          });
        });
        await channel.send({ type: "broadcast", event: "match_update", payload });
      } catch {
        // The database commit is authoritative; a transient Realtime failure
        // must never make a committed move or room creation look unsuccessful.
      } finally {
        try { await admin.removeChannel(channel); } catch { /* best effort cleanup */ }
      }
    };

    if (action === "create_room") {
      const result = await call("mp_create_room", {
        p_user_id: userId, p_time_control: body.time_control,
      });
      return json(result);
    }

    if (action === "join_room") {
      const result = await call("mp_join_room", {
        p_user_id: userId, p_code: body.code,
      });
      await broadcast(String(result.match_id), { kind: "joined" });
      return json(result);
    }

    if (action === "queue_join") {
      const result = await call("mp_queue_join", {
        p_user_id: userId, p_time_control: body.time_control,
      });
      if (result?.matched && result.match_id) {
        await broadcast(String(result.match_id), { kind: "matched" });
      }
      return json(result);
    }

    if (action === "queue_leave") {
      return json(await call("mp_queue_leave", { p_user_id: userId }));
    }

    if (action === "state") {
      const result = await call("mp_get_state", {
        p_user_id: userId, p_match_id: body.match_id,
      });
      return json(result);
    }

    if (action === "check_timeout") {
      const result = await call("mp_check_timeout", { p_match_id: body.match_id });
      if (result?.status === "finished") {
        await broadcast(String(body.match_id), { kind: "finished", reason: "timeout" });
      }
      return json(result);
    }

    if (action === "move") {
      const state = await call("mp_get_state", {
        p_user_id: userId, p_match_id: body.match_id,
      });
      const match = state.match;
      if (match.status !== "active") throw new Error("Партия уже завершена");
      const isWhite = match.white_user_id === userId;
      const isBlack = match.black_user_id === userId;
      if (!isWhite && !isBlack) throw new Error("Ты не участник этой партии");
      if ((match.ply % 2 === 0 && !isWhite) || (match.ply % 2 === 1 && !isBlack)) {
        throw new Error("Сейчас ход соперника");
      }
      if (typeof body.uci !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(body.uci)) {
        throw new Error("Некорректный формат хода");
      }
      // Rebuild the full move history so threefold repetition is evaluated
      // correctly instead of losing repetition state on every HTTP request.
      const chess = new Chess();
      for (const previous of (state.moves ?? [])) {
        const replayed = chess.move(previous.san);
        if (!replayed) throw new Error("История партии повреждена");
      }
      if (chess.fen() !== match.fen) throw new Error("Состояние партии не совпадает с историей");
      const uci = body.uci;
      const played = chess.move({
        from: uci.slice(0, 2),
        to: uci.slice(2, 4),
        ...(uci[4] ? { promotion: uci[4] } : {}),
      });
      if (!played) throw new Error("Недопустимый шахматный ход");
      let terminalResult: string | null = null;
      let finishReason: string | null = null;
      if (chess.isCheckmate()) {
        terminalResult = chess.turn() === "w" ? "0-1" : "1-0";
        finishReason = "checkmate";
      } else if (chess.isDraw()) {
        terminalResult = "1/2-1/2";
        finishReason = chess.isStalemate() ? "stalemate" : "draw";
      }
      const next = await call("mp_apply_move", {
        p_user_id: userId,
        p_match_id: body.match_id,
        p_expected_fen: match.fen,
        p_expected_ply: match.ply,
        p_uci: uci,
        p_san: played.san,
        p_new_fen: chess.fen(),
        p_terminal_result: terminalResult,
        p_finish_reason: finishReason,
      });
      await broadcast(String(body.match_id), { kind: "move", ply: next.ply, status: next.status });
      const fresh = await call("mp_get_state", {
        p_user_id: userId, p_match_id: body.match_id,
      });
      return json(fresh);
    }

    if (action === "resign") {
      const result = await call("mp_resign", {
        p_user_id: userId, p_match_id: body.match_id,
      });
      await broadcast(String(body.match_id), { kind: "finished" });
      return json(result);
    }

    return json({ error: "Неизвестное действие" }, 400);
  } catch (error) {
    return json({ error: error instanceof Error ? error.message : String(error) }, 400);
  }
});
