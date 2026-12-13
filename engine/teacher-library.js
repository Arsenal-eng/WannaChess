// PGN ingestion and source-specific style memory for WGE.
// Imported moves are examples, not commands: they are never copied blindly
// into the opening book or evaluation function.
const SOURCES = new Set(['Stockfish 19','Mittens','Torch']);

export function normalizeTeacherSource(value) {
  const text=String(value||'').trim().toLowerCase();
  if(text.includes('mittens'))return 'Mittens';
  if(text.includes('torch'))return 'Torch';
  if(text.includes('stockfish'))return 'Stockfish 19';
  return null;
}

function stableHash(text) {
  let hash=2166136261;
  for(let i=0;i<text.length;i++) {
    hash^=text.charCodeAt(i);
    hash=Math.imul(hash,16777619);
  }
  return (hash>>>0).toString(16).padStart(8,'0');
}

function stripMovetext(text) {
  return String(text||'')
    .replace(/\{[^}]*\}/gs,' ')
    .replace(/;[^\r\n]*/g,' ')
    .replace(/\([^()]*\)/g,' ')
    .replace(/\$\d+/g,' ')
    .replace(/\d+\.(\.\.)?/g,' ')
    .replace(/\s+/g,' ')
    .trim();
}

function sanToUci(engine,fen,rawSan) {
  let san=String(rawSan||'').replace(/[!?]+/g,'').replace(/[+#]+$/,'');
  san=san.replace(/e\.p\.?$/i,'').trim();
  const legal=engine.legalMoves(fen);
  if(/^O-O(-O)?$/i.test(san)||/^0-0(-0)?$/i.test(san)) {
    const queen=san.toLowerCase().includes('-o-o')||san.toLowerCase().includes('0-0-0');
    const move=legal.find(item=>item.flags===(queen?'castleQ':'castleK'));
    return move?.uci||null;
  }
  const promotion=san.match(/=([QRBN])$/i)?.[1]?.toLowerCase()||null;
  san=san.replace(/=[QRBN]$/i,'');
  const match=san.match(/^([KQRBN])?([a-h]?[1-8]?)(x?)([a-h][1-8])$/);
  if(!match)return null;
  const [,piece='P',disambiguation,capture,destination]=match;
  const targetFile='abcdefgh'.indexOf(destination[0]);
  const targetRank=Number(destination[1]);
  const isCapture=!!capture;
  const position=engine.position(fen);
  const candidates=legal.filter(move=>{
    const fromPiece=position.board[move.from];
    if(!fromPiece||fromPiece==='.'||fromPiece.toUpperCase()!==piece.toUpperCase())return false;
    const file=move.to&7,rank=8-(move.to>>4);
    if(file!==targetFile||rank!==targetRank)return false;
    if((move.promo||null)!==promotion)return false;
    const captured=position.board[move.to]!=='.'||move.flags==='ep';
    if(captured!==isCapture)return false;
    const fromFile='abcdefgh'[move.from&7],fromRank=8-(move.from>>4);
    if(disambiguation.length===1&&/[a-h]/.test(disambiguation)&&fromFile!==disambiguation)return false;
    if(disambiguation.length===1&&/[1-8]/.test(disambiguation)&&fromRank!==Number(disambiguation))return false;
    if(disambiguation.length===2&&(fromFile+fromRank)!==disambiguation)return false;
    return true;
  });
  return candidates.length===1?candidates[0].uci:null;
}

function materialBalance(engine,fen,color) {
  const board=engine.position(fen).board;
  const values={p:1,n:3.2,b:3.35,r:5,q:9,k:0};
  let score=0;
  for(let i=0;i<board.length;i++) {
    if((i&0x88)!==0)continue;
    const piece=board[i];
    if(piece==='.')continue;
    const value=values[piece.toLowerCase()]||0;
    score+=(piece===piece.toUpperCase()?1:-1)*value;
  }
  return color==='w'?score:-score;
}

function classifyPhase(engine,fen) {
  const phase=engine.endgameInfo(fen).phase;
  const fullmove=Number(fen.split(' ')[5])||1;
  return phase<=8?'endgame':fullmove<=10?'opening':'middlegame';
}

function inferPlayerSide(headers,source) {
  const white=String(headers.White||'').toLowerCase();
  const black=String(headers.Black||'').toLowerCase();
  if(white.includes(source.toLowerCase()))return 'w';
  if(black.includes(source.toLowerCase()))return 'b';
  return null;
}

export function parseTeacherPgn(engine,pgn,sourceOverride=null,options={}) {
  if(!engine||typeof engine.legalMoves!=='function')throw new TypeError('A WGE-compatible engine is required');
  const text=String(pgn||'').trim();
  if(!text)throw new Error('PGN is empty');
  const chunks=text.split(/(?=\s*\[Event\s+")/).map(x=>x.trim()).filter(Boolean);
  const blocks=chunks.length?chunks:[text];
  const games=[],errors=[];
  const maxGames=Math.max(1,Math.min(500,Number(options.maxGames)||100));
  for(let gameIndex=0;gameIndex<blocks.length&&games.length<maxGames;gameIndex++) {
    const block=blocks[gameIndex],headers={},gameHash=stableHash(block);
    for(const match of block.matchAll(/\[([A-Za-z0-9_]+)\s+"((?:[^"\\]|\\.)*)"\]/g))
      headers[match[1]]=match[2].replace(/\\(["\\])/g,'$1');
    const source=normalizeTeacherSource(sourceOverride)||normalizeTeacherSource(
      [headers.White,headers.Black,headers.Event,headers.Site].filter(Boolean).join(' ')
    );
    if(!source||!SOURCES.has(source)) {
      errors.push({game:gameIndex+1,error:'Unknown teacher source; choose Stockfish 19, Mittens or Torch.'});
      continue;
    }
    const sourceSide=inferPlayerSide(headers,source);
    if(!sourceSide) {
      errors.push({game:gameIndex+1,error:'Could not identify which color belongs to '+source+'.'});
      continue;
    }
    const movetext=block.replace(/\s*\[[A-Za-z0-9_]+\s+"(?:[^"\\]|\\.)*"\]\s*/g,' ');
    const tokens=stripMovetext(movetext).split(' ').filter(Boolean);
    const startFen=headers.SetUp==='1'&&typeof headers.FEN==='string'
      ? headers.FEN : engine.startFEN;
    let fen=startFen,plies=0;
    const positions=[],history=[];
    let failed=null;
    for(const token of tokens) {
      if(['1-0','0-1','1/2-1/2','*'].includes(token))break;
      if(/^(1-0|0-1|1\/2-1\/2|\*)$/.test(token)||/^\.{3}$/.test(token))continue;
      const positionFen=fen;
      const side=fen.split(' ')[1];
      const move=sanToUci(engine,fen,token);
      if(!move){failed='Could not resolve SAN "'+token+'" at ply '+(plies+1);break;}
      if(side===sourceSide) {
        const tactical=engine.analyzeTactics(fen,move);
        const motifs=tactical?.motifs||{};
        const signals=[];
        if((motifs.fork||[]).length)signals.push('fork');
        if((motifs.discoveredAttacks||[]).length)signals.push('discovered-attack');
        if((motifs.pins||[]).length)signals.push('pin');
        if((motifs.deflections||[]).length)signals.push('deflection');
        if(motifs.givesCheck)signals.push('forcing-check');
        const next=engine.play(fen,move);
        if(!next){failed='Engine rejected resolved move '+move;break;}
        const after=engine.toFEN(next);
        const beforeMaterial=materialBalance(engine,fen,sourceSide);
        const afterMaterial=materialBalance(engine,after,sourceSide);
        const moveTo=move.slice(2,4);
        const pressure=engine.analyzeTacticalStatus(after).pressured.find(item=>item.square===moveTo&&item.side===sourceSide);
        if(pressure?.status==='undefended'||pressure?.status==='overloaded-defense')signals.push('exposed-piece');
        const beforePlan=engine.analyzeMiddlegamePlan(fen)[sourceSide==='w'?'white':'black'].score;
        const afterPlan=engine.analyzeMiddlegamePlan(after)[sourceSide==='w'?'white':'black'].score;
        const planDelta=afterPlan-beforePlan;
        if(planDelta>=8)signals.push('positional-improvement');
        if(planDelta<=-8)signals.push('positional-concession');
        const fromFile='abcdefgh'.indexOf(move[0]),fromRank=Number(move[1]);
        const toFile='abcdefgh'.indexOf(move[2]),toRank=Number(move[3]);
        const enemyKing=engine.position(after).board.findIndex(piece=>piece===(sourceSide==='w'?'k':'K'));
        if(enemyKing>=0) {
          const enemyFile=enemyKing&7,enemyRank=8-(enemyKing>>4);
          const beforeDistance=Math.abs(fromFile-enemyFile)+Math.abs(fromRank-enemyRank);
          const afterDistance=Math.abs(toFile-enemyFile)+Math.abs(toRank-enemyRank);
          if(afterDistance<beforeDistance)signals.push('kingward-maneuver');
        }
        const fromSquare=(8-fromRank)*16+fromFile;
        const movingPiece=engine.position(fen).board[fromSquare];
        if(movingPiece?.toLowerCase()==='p'&&toFile>=2&&toFile<=5&&toRank>=3&&toRank<=6)
          signals.push('central-pawn-break');
        positions.push({id:source.toLowerCase().replace(/\s+/g,'-')+'-g'+(gameIndex+1)+'-p'+plies,
          source,sourceSide,fen,move,phase:classifyPhase(engine,fen),
          motifs:signals,materialBefore:beforeMaterial,materialAfter:afterMaterial,planDelta,
          history:history.slice(-150)});
        fen=after;
      } else {
        const next=engine.play(fen,move);
        if(!next){failed='Engine rejected move '+move;break;}
        fen=engine.toFEN(next);
      }
      history.push(positionFen);
      plies++;
    }
    if(failed){errors.push({game:gameIndex+1,source,error:failed});continue;}
    games.push({id:source.toLowerCase().replace(/\s+/g,'-')+'-game-'+(gameIndex+1),
      source,white:headers.White||'?',black:headers.Black||'?',
      event:headers.Event||'?',date:headers.Date||'?',result:headers.Result||'*',
      plies,sourceSide,positions});
  }
  return {games,errors,positions:games.flatMap(game=>game.positions)};
}

export function createTeacherLibrary(input={}) {
  input=input&&typeof input==='object'?input:{};
  const games=Array.isArray(input.games)?input.games.slice(-500):[];
  const known=new Set();
  const clean=[];
  for(const game of games) {
    const source=normalizeTeacherSource(game?.source);
    if(!source||!Array.isArray(game.positions))continue;
    const id=String(game.id||'');
    if(!id||known.has(id))continue;
    known.add(id);
    const positions=game.positions
      .filter(item=>item&&typeof item==='object'&&!Array.isArray(item))
      .slice(0,250);
    clean.push({...game,source,positions});
  }
  return {schemaVersion:1,updatedAt:input.updatedAt||null,games:clean};
}

export function addTeacherGames(libraryInput,games) {
  const library=createTeacherLibrary(libraryInput);
  const known=new Set(library.games.map(game=>game.id));
  for(const game of games||[]) {
    if(!game||!normalizeTeacherSource(game.source)||!Array.isArray(game.positions))continue;
    const normalized=createTeacherLibrary({games:[game]});
    const clean=normalized.games[0];
    if(!clean||!clean.id||known.has(clean.id))continue;
    library.games.push(clean);
    known.add(clean.id);
  }
  library.games=library.games.slice(-500);
  library.updatedAt=new Date().toISOString();
  return library;
}

export function summarizeTeacherLibrary(libraryInput) {
  const library=createTeacherLibrary(libraryInput);
  const sources={};
  for(const game of library.games) {
    const stats=sources[game.source]||={games:0,positions:0,phases:{opening:0,middlegame:0,endgame:0},motifs:{},exposedPieces:0,positionalImprovements:0,kingwardManeuvers:0,centralPawnBreaks:0,planDeltaTotal:0,planDeltaCount:0};
    stats.games++;
    for(const item of game.positions||[]) {
      stats.positions++;
      if(Object.hasOwn(stats.phases,item.phase))stats.phases[item.phase]++;
      for(const motif of item.motifs||[])stats.motifs[motif]=(stats.motifs[motif]||0)+1;
      if((item.motifs||[]).includes('exposed-piece'))stats.exposedPieces++;
      if((item.motifs||[]).includes('positional-improvement'))stats.positionalImprovements++;
      if((item.motifs||[]).includes('kingward-maneuver'))stats.kingwardManeuvers++;
      if((item.motifs||[]).includes('central-pawn-break'))stats.centralPawnBreaks++;
      if(Number.isFinite(item.planDelta)){stats.planDeltaTotal+=item.planDelta;stats.planDeltaCount++;}
    }
  }
  for(const stats of Object.values(sources)) {
    stats.averagePlanDelta=stats.planDeltaCount?Number((stats.planDeltaTotal/stats.planDeltaCount).toFixed(2)):null;
    delete stats.planDeltaTotal;delete stats.planDeltaCount;
    stats.topMotifs=Object.entries(stats.motifs).map(([motif,count])=>({motif,count}))
      .sort((a,b)=>b.count-a.count||a.motif.localeCompare(b.motif)).slice(0,8);
  }
  return {games:library.games.length,positions:Object.values(sources).reduce((sum,item)=>sum+item.positions,0),sources};
}
