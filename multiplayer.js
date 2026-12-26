import { createClient } from "https://esm.sh/@supabase/supabase-js@2.120.0";
import { Chess } from "https://esm.sh/chess.js@1.4.0";

const SUPABASE_URL = "https://ggcajbvdpwjbykiluxnm.supabase.co";
const SUPABASE_KEY = "sb_publishable_rzoc2w_4nh2uJM1IKEDExA_zW034FVk";
const supabase = createClient(SUPABASE_URL, SUPABASE_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});
const $ = id => document.getElementById(id);
const pieces = { w:{k:"♔",q:"♕",r:"♖",b:"♗",n:"♘",p:"♙"}, b:{k:"♚",q:"♛",r:"♜",b:"♝",n:"♞",p:"♟"} };
const controls = new Set(["1+3","1+0","3+5","3+0","10+5","10+0","20+10","20+0"]);
const rank = n => n<=200?"Новичок":n<=350?"Пешка":n<=500?"Конь":n<=650?"Слон":n<=850?"Ладья":n<=1000?"Ферзь":n<=1400?"WM · WannaMaster":n<=1600?"BM · BetaMaster":n<=1800?"AM · AlphaMaster":n<=2000?"CM · CentaurMaster":"Мастер";
let user=null, matchState=null, matchChannel=null, selected=null, legalTargets=[], premove=null, boardAnimation=null, busy=false, queueActive=false, queueTimer=null, clockTimer=null, boardGame=null, onlineOpponent=false, timeoutCheckPending=false, lastTimeoutCheck=0;

function toast(message){$("toast").textContent=message||"";}
function setStatus(message){$("status").textContent=message;}
function setControlsReady(ready){for(const id of ["createRoom","randomMatch","joinRoom"])$(id).disabled=!ready;}
function timeText(ms){ms=Math.max(0,ms);const s=Math.ceil(ms/1000),m=Math.floor(s/60),r=s%60;return m+":"+String(r).padStart(2,"0");}
function ratingText(p){return p? p.rating+" Elo · "+rank(p.rating):"—";}
function getCode(){return new URL(location.href).searchParams.get("room")?.trim().toUpperCase()||"";}
function myColor(){return matchState?.my_color||"white";}
function isMyTurn(){return matchState?.match?.status==="active"&&((matchState.match.ply%2===0&&myColor()==="white")||(matchState.match.ply%2===1&&myColor()==="black"));}
function opponent(){return myColor()==="white"?matchState?.black:matchState?.white;}
function updatePlayerLabels(){
  if(!matchState)return;
  $("whiteName").textContent=(matchState.white?.display_name||"Белые")+(myColor()==="white"?" · ты":"");
  $("blackName").textContent=(matchState.black?.display_name||"Ожидание соперника")+(myColor()==="black"?" · ты":"");
  $("whiteRating").textContent=ratingText(matchState.white);
  $("blackRating").textContent=ratingText(matchState.black);
  const mine=myColor()==="white"?matchState.white:matchState.black;
  $("myRating").textContent=(mine?.display_name||"Гость")+" · "+(mine?.rating??500)+" Elo · "+rank(mine?.rating??500);
}
function displayClock(color){
  const m=matchState?.match;if(!m)return "—:—";
  let ms=color==="white"?m.white_time_ms:m.black_time_ms;
  if(m.status==="active"&&((m.ply%2===0&&color==="white")||(m.ply%2===1&&color==="black"))&&m.turn_started_at){
    ms-=Math.max(0,Date.now()-Date.parse(m.turn_started_at));
  }
  return timeText(ms);
}
function renderClocks(){
  if(!matchState)return;
  $("whiteClock").textContent=displayClock("white");
  $("blackClock").textContent=displayClock("black");
  $("whiteClock").classList.toggle("active",matchState.match.status==="active"&&matchState.match.ply%2===0);
  $("blackClock").classList.toggle("active",matchState.match.status==="active"&&matchState.match.ply%2===1);
}
function squareOrder(){
  const files=myColor()==="white"? "abcdefgh":"hgfedcba";
  const ranks=myColor()==="white"? "87654321":"12345678";
  return {files,ranks};
}
function renderBoard(){
  const el=$("board");el.innerHTML="";
  if(!boardGame){return;}
  const {files,ranks}=squareOrder();
  for(let ri=0;ri<8;ri++)for(let fi=0;fi<8;fi++){
    const sq=files[fi]+ranks[ri],piece=boardGame.get(sq),b=document.createElement("button");
    b.className="square "+(((files.charCodeAt(fi)-97)+Number(ranks[ri]))%2===0?"light":"dark");b.dataset.square=sq;
    if(selected===sq)b.classList.add("selected");
    if(legalTargets.includes(sq))b.classList.add(piece?"capture":"target");
    if(piece){const span=document.createElement("span");span.className="piece";span.textContent=pieces[piece.color][piece.type];b.appendChild(span);}
    if(fi===0){const c=document.createElement("span");c.className="coord";c.textContent=ranks[ri];b.appendChild(c);}
    if(ri===7){const c=document.createElement("span");c.className="coord";c.style.cssText="left:auto;right:4px;top:auto;bottom:2px";c.textContent=files[fi];b.appendChild(c);}
    b.disabled=matchState.match.status!=="active";
    b.addEventListener("click",()=>clickSquare(sq));
    el.appendChild(b);
  }
  if(premove){const from=el.querySelector('[data-square="'+premove.from+'"]'),to=el.querySelector('[data-square="'+premove.to+'"]');if(from)from.classList.add('premove-from');if(to)to.classList.add('premove-to');}
  if(boardAnimation){const a=boardAnimation;boardAnimation=null;const target=el.querySelector('[data-square="'+a.to+'"] .piece');if(target){const r=target.getBoundingClientRect(),dx=a.rect.left-r.left,dy=a.rect.top-r.top;try{target.animate([{transform:'translate('+dx+'px,'+dy+'px)'},{transform:'translate(0,0)'}],{duration:115,easing:'cubic-bezier(.2,.75,.25,1)'});}catch{}}}
}
function renderMoves(){
  const moves=matchState?.moves||[];
  if(!moves.length){$("moves").textContent="Партия ещё не началась.";return;}
  let out="";
  for(let i=0;i<moves.length;i+=2)out+=(Math.floor(i/2)+1)+". "+moves[i].san+(moves[i+1]?"   "+moves[i+1].san:"")+"\n";
  $("moves").textContent=out;
  $("moves").scrollTop=$("moves").scrollHeight;
}
function renderStatus(){
  if(!matchState)return;
  const m=matchState.match;
  if(m.status==="waiting"){setStatus("Комната создана. Ждём второго игрока по ссылке…");}
  else if(m.status==="finished"){
    const label=m.result==="1-0"?"Победили белые":m.result==="0-1"?"Победили чёрные":"Ничья";
    const reason={checkmate:"мат",stalemate:"пат",draw:"правило ничьей",timeout:"время вышло",resignation:"сдача"}[m.finish_reason]||"партия завершена";
    setStatus(label+" · "+reason+". Рейтинг обновлён по правилам WannaChess.");
  }else{
    setStatus(isMyTurn()?"Твой ход.":"Ход соперника. "+(onlineOpponent?"Соперник в сети.":"Соперник не в сети, ждём его возвращения."));
  }
  $("resign").disabled=m.status!=="active";
  $("copyPgn").disabled=!(matchState.moves||[]).length;
  $("newGame").disabled=false;
}
function render(){
  if(!matchState)return;
  boardGame=new Chess(matchState.match.fen);
  updatePlayerLabels();renderBoard();renderMoves();renderStatus();renderClocks();
}
function clickSquare(sq){
  if(!matchState||busy||matchState.match.status!=="active")return;
  const myTurn=isMyTurn(),myPieceColor=myColor()==="white"?"w":"b";
  const activeGame=myTurn?boardGame:new Chess(boardGame.fen().replace(/ [wb] /," "+myPieceColor+" "));
  const p=activeGame.get(sq);
  if(selected&&legalTargets.includes(sq)){
    const moves=activeGame.moves({square:selected,verbose:true}).filter(m=>m.to===sq);
    let chosen=moves[0];
    if(moves.some(m=>m.promotion)){
      const answer=prompt("Превращение пешки: q = ферзь, r = ладья, b = слон, n = конь","q");
      const promotion=["q","r","b","n"].includes((answer||"q").toLowerCase())?(answer||"q").toLowerCase():"q";
      chosen=moves.find(m=>m.promotion===promotion)||moves.find(m=>m.promotion==="q");
    }
    if(chosen){if(myTurn)sendMove(chosen);else{premove={from:chosen.from,to:chosen.to,promotion:chosen.promotion||""};toast("Премув сохранён: "+chosen.from+" → "+chosen.to);}}
    selected=null;legalTargets=[];renderBoard();return;
  }
  if(p&&p.color===myPieceColor){selected=sq;legalTargets=activeGame.moves({square:sq,verbose:true}).map(m=>m.to);if(myTurn)premove=null;}
  else{selected=null;legalTargets=[];if(!myTurn)premove=null;}
  renderBoard();
}
async function invoke(action,extra={}){
  const {data,error}=await supabase.functions.invoke("chess-multiplayer",{body:{action,...extra}});
  if(error)throw new Error(error.message||"Ошибка сервера");
  if(data?.error)throw new Error(data.error);
  return data;
}
async function loadState(id,quiet=false){
  const state=await invoke("state",{match_id:id});
  const oldPly=matchState?.match?.ply??-1;const last=(state.moves||[]).at(-1);if(state.match.ply>oldPly&&last){const uci=last.uci||last.move_uci;const from=last.from||(uci&&uci.slice(0,2)),to=last.to||(uci&&uci.slice(2,4));const source=from&&$("board").querySelector('[data-square="'+from+'"] .piece');if(source&&to)boardAnimation={rect:source.getBoundingClientRect(),to};}
  matchState=state;sessionStorage.setItem("wannaChessMatchId",id);
  render();
  if(!matchChannel)subscribeMatch(id);
  if(premove&&isMyTurn()){const queued=premove;premove=null;const candidate=boardGame.moves({square:queued.from,verbose:true}).find(m=>m.to===queued.to&&(!queued.promotion||m.promotion===queued.promotion));selected=null;legalTargets=[];renderBoard();if(candidate){toast("Премув выполнен.");sendMove(candidate);}else toast("Премув отменён: ход больше нелегален.");}
  return state;
}
async function subscribeMatch(id){
  if(matchChannel)await supabase.removeChannel(matchChannel);
  matchChannel=supabase.channel("match:"+id,{config:{presence:{key:user.id}}})
    .on("broadcast",{event:"match_update"},async()=>{try{await loadState(id,true);}catch(e){toast(e.message);}})
    .on("presence",{event:"sync"},()=>updatePresence())
    .subscribe(async status=>{
      if(status==="SUBSCRIBED"){
        await matchChannel.track({user_id:user.id,display_name:user.user_metadata?.display_name||"Гость",online_at:new Date().toISOString()});
        updatePresence();
      }
    });
}
function updatePresence(){
  if(!matchChannel||!matchState)return;
  const all=matchChannel.presenceState();
  const ids=Object.keys(all);
  const otherId=opponent()?.user_id;
  onlineOpponent=!!otherId&&ids.includes(otherId);
  renderStatus();
}
function inviteUrl(code){const u=new URL(location.href);u.searchParams.set("room",code);return u.toString();}
async function enterMatch(id,code){
  queueActive=false;clearInterval(queueTimer);queueTimer=null;
  $("cancelSearch").disabled=true;
  $("inviteArea").classList.toggle("hidden",!code);
  if(code){$("inviteLink").value=inviteUrl(code);$("roomCode").value=code;}
  await loadState(id);
  toast(code?"Комната готова. Ссылка скопируется по кнопке.":"Соперник найден!");
}
async function sendMove(move){
  const source=$("board").querySelector('[data-square="'+move.from+'"] .piece');
  const animation=source?{rect:source.getBoundingClientRect(),to:move.to}:null;
  busy=true;renderBoard();
  try{
    const uci=move.from+move.to+(move.promotion||"");
    const fresh=await invoke("move",{match_id:matchState.match.id,uci});
    boardAnimation=animation;matchState=fresh;selected=null;legalTargets=[];render();toast("");
  }catch(e){toast(e.message);try{await loadState(matchState.match.id,true);}catch{}}
  finally{busy=false;renderBoard();}
}
async function createRoom(){
  if(busy)return;busy=true;
  try{
    const result=await invoke("create_room",{time_control:$("timeControl").value});
    await enterMatch(result.match_id,result.invite_code);
    history.replaceState(null,"",inviteUrl(result.invite_code));
    $("inviteArea").classList.remove("hidden");
  }catch(e){toast(e.message);}
  finally{busy=false;}
}
async function joinRoom(code){
  code=(code||$("roomCode").value).trim().toUpperCase();
  if(!code){toast("Введи код комнаты.");return;}
  busy=true;
  try{
    const result=await invoke("join_room",{code});
    await enterMatch(result.match_id,code);
    history.replaceState(null,"",inviteUrl(code));
  }catch(e){toast(e.message);}
  finally{busy=false;}
}
async function randomMatch(){
  if(queueActive||busy)return;
  queueActive=true;$("cancelSearch").disabled=false;$("createRoom").disabled=true;$("randomMatch").disabled=true;
  $("joinRoom").disabled=true;setStatus("Ищем случайного соперника… Рейтинг не учитывается.");
  const search=async()=>{
    if(!queueActive)return;
    try{
      const result=await invoke("queue_join",{time_control:$("timeControl").value});
      if(result.matched){await enterMatch(result.match_id,result.invite_code);return;}
      setStatus("Поиск соперника… Подбираем любого доступного игрока с таким же контролем времени.");
    }catch(e){toast(e.message);cancelSearch();return;}
    if(queueActive)queueTimer=setTimeout(search,2500);
  };
  await search();
}
async function cancelSearch(){
  queueActive=false;clearTimeout(queueTimer);queueTimer=null;$("cancelSearch").disabled=true;
  try{await invoke("queue_leave");}catch(e){toast(e.message);}
  setStatus("Поиск отменён.");setControlsReady(!!user);
}
async function resign(){
  if(!matchState||matchState.match.status!=="active"||!confirm("Сдаться в этой партии?"))return;
  $("resign").disabled=true;
  try{await invoke("resign",{match_id:matchState.match.id});await loadState(matchState.match.id);}
  catch(e){toast(e.message);$("resign").disabled=false;}
}
async function copyPgn(){
  if(!matchState)return;
  try{
    const g=new Chess();for(const m of matchState.moves||[])g.move(m.san);
    const pgn=g.pgn({newline:"\n"});
    await navigator.clipboard.writeText(pgn);toast("PGN скопирован.");
  }catch(e){toast("Не удалось скопировать PGN: "+e.message);}
}
async function boot(){
  try{
    let {data,error}=await supabase.auth.getSession();if(error)throw error;
    if(!data.session){
      const guest=await supabase.auth.signInAnonymously();
      if(guest.error)throw new Error("Гостевой вход отключён в Supabase. Включи Authentication → Sign In / Providers → Anonymous Sign-Ins, затем обнови страницу.");
      data={session:guest.data.session};
    }
    user=data.session.user;
    setControlsReady(true);
    $("connection").textContent="Гостевой профиль подключён. Регистрация не нужна.";
    const code=getCode();
    if(code){await joinRoom(code);return;}
    const saved=sessionStorage.getItem("wannaChessMatchId");
    if(saved){try{await loadState(saved);return;}catch{sessionStorage.removeItem("wannaChessMatchId");}}
    setStatus("Выбери контроль времени, создай комнату или найди случайного соперника.");
  }catch(e){
    $("connection").textContent=e.message;
    setStatus("Не удалось подключиться к онлайн-сервису.");
  }
}
$("createRoom").addEventListener("click",createRoom);
$("joinRoom").addEventListener("click",()=>joinRoom());
$("randomMatch").addEventListener("click",randomMatch);
$("cancelSearch").addEventListener("click",cancelSearch);
$("resign").addEventListener("click",resign);
$("copyPgn").addEventListener("click",copyPgn);
$("copyInvite").addEventListener("click",async()=>{try{await navigator.clipboard.writeText($("inviteLink").value);toast("Ссылка скопирована.");}catch{toast("Скопируй ссылку вручную.");}});
$("roomCode").addEventListener("keydown",e=>{if(e.key==="Enter")joinRoom();});
$("newGame").addEventListener("click",async()=>{
  if(matchChannel){await supabase.removeChannel(matchChannel);matchChannel=null;}
  sessionStorage.removeItem("wannaChessMatchId");matchState=null;selected=null;legalTargets=[];boardGame=null;
  $("board").innerHTML="";$("moves").textContent="Партия ещё не началась.";$("inviteArea").classList.add("hidden");
  history.replaceState(null,"",location.pathname);setControlsReady(!!user);$("newGame").disabled=true;
  setStatus("Выбери контроль времени, создай комнату или найди случайного соперника.");toast("");
});
setInterval(async()=>{
  if(!matchState)return;
  renderClocks();
  const m=matchState.match;
  const activeColor=m.ply%2===0?"white":"black";
  if(m.status==="active"&&displayClock(activeColor)==="0:00"&&!timeoutCheckPending&&Date.now()-lastTimeoutCheck>1800){
    timeoutCheckPending=true;lastTimeoutCheck=Date.now();
    try{
      const result=await invoke("check_timeout",{match_id:m.id});
      if(result.status==="finished")await loadState(m.id,true);
    }catch(error){toast(error.message);}
    finally{timeoutCheckPending=false;}
  }
},250);
boot();
