import { BLACK_OPENING_LINES } from './black-openings.js';
import { generateStrategicGoalCandidates, reconcileStrategicGoalState, createStrategicSearchContext } from './strategic-goals.js';
import { WGE_TRAINED_PARAMS } from './wge-trained-params.js';
/*
 * WannaChess Gambit Engine (WGE) - independent classical chess core
 * Original implementation; no Stockfish source or NNUE weights used.
 * API: import { WGE } from './wge.js'
 */
const FILES = 'abcdefgh';
const VALUES = { p:100, n:320, b:335, r:500, q:900, k:0 };
const START_FEN = 'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1';

const EVALUATION_PARAMETER_DEFAULTS = Object.freeze({
  middlegamePlan: 1, pawnStructure: 1, minorActivity: 1,
  tacticalSafety: 1, kingShelter: 1
});
let EVALUATION_PARAMETERS = normalizeEvaluationParameters(WGE_TRAINED_PARAMS);
function normalizeEvaluationParameters(input={}) {
  const clean={};
  for(const key of Object.keys(EVALUATION_PARAMETER_DEFAULTS)) {
    const value=Number(input[key]);
    clean[key]=Number.isFinite(value)?Math.max(0.65,Math.min(1.35,value)):EVALUATION_PARAMETER_DEFAULTS[key];
  }
  return clean;
}
function setEvaluationParameters(input={}) {
  EVALUATION_PARAMETERS=normalizeEvaluationParameters(input);
  return {...EVALUATION_PARAMETERS};
}
function getEvaluationParameters() { return {...EVALUATION_PARAMETERS}; }
const KNIGHT = [-33,-31,-18,-14,14,18,31,33];
const BISHOP = [-17,-15,15,17];
const ROOK = [-16,-1,1,16];
const KING = [...BISHOP, ...ROOK];
const inside = s => (s & 0x88) === 0;
const colorOf = p => p === '.' ? null : p === p.toUpperCase() ? 'w' : 'b';
const enemy = c => c === 'w' ? 'b' : 'w';
const sqName = s => FILES[s & 7] + (8 - (s >> 4));
const parseSq = s => (8 - Number(s[1])) * 16 + FILES.indexOf(s[0]);

function position(fen = START_FEN) {
  const [placement, turn, castle, ep, half, full] = fen.split(' ');
  const board = Array(128).fill('.');
  placement.split('/').forEach((rank, r) => {
    let f = 0;
    for (const ch of rank) {
      if (/\d/.test(ch)) f += Number(ch);
      else board[r * 16 + f++] = ch;
    }
  });
  return { board, turn, castle: castle === '-' ? '' : castle,
    ep: ep === '-' ? -1 : parseSq(ep), half: +half || 0, full: +full || 1 };
}
function clone(p) { return { board:p.board.slice(), turn:p.turn, castle:p.castle, ep:p.ep, half:p.half, full:p.full }; }
function attacked(p, sq, by) {
  const b = p.board;
  const pawnSource = by === 'w' ? 16 : -16;
  for (const d of [-1,1]) { const s=sq+pawnSource+d; if (inside(s) && b[s] === (by==='w'?'P':'p')) return true; }
  for (const d of KNIGHT) { const s=sq+d; if (inside(s) && b[s] === (by==='w'?'N':'n')) return true; }
  for (const [dirs, chars] of [[BISHOP,'bq'],[ROOK,'rq']]) for (const d of dirs) {
    for (let s=sq+d; inside(s); s+=d) {
      const pc=b[s]; if (pc!=='.') { if (colorOf(pc)===by && chars.includes(pc.toLowerCase())) return true; break; }
    }
  }
  for (const d of KING) { const s=sq+d; if (inside(s) && b[s] === (by==='w'?'K':'k')) return true; }
  return false;
}
function attackersTo(p,sq,by) {
  const b=p.board,found=[],pawnSource=by==='w'?16:-16;
  const add=from=>{
    if(inside(from)){
      const piece=b[from];
      if(piece!=='.'&&colorOf(piece)===by)found.push({square:from,piece:piece.toLowerCase()});
    }
  };
  for(const df of [-1,1]) {
    const from=sq+pawnSource+df;
    if(inside(from)&&b[from]===(by==='w'?'P':'p'))add(from);
  }
  for(const d of KNIGHT) {
    const from=sq-d;
    if(inside(from)&&b[from]===(by==='w'?'N':'n'))add(from);
  }
  for(const d of KING) {
    const from=sq-d;
    if(inside(from)&&b[from]===(by==='w'?'K':'k'))add(from);
  }
  for(const [dirs,chars] of [[BISHOP,'bq'],[ROOK,'rq']]) {
    for(const d of dirs) {
      for(let from=sq+d;inside(from);from+=d) {
        const pc=b[from];
        if(pc==='.')continue;
        if(colorOf(pc)===by&&chars.includes(pc.toLowerCase()))add(from);
        break;
      }
    }
  }
  return found;
}
function kingSquare(p, c) { return p.board.findIndex(x => x === (c==='w'?'K':'k')); }
function inCheck(p,c=p.turn) { const k=kingSquare(p,c); return k>=0 && attacked(p,k,enemy(c)); }

function pseudo(p, capturesOnly=false) {
  const b=p.board, c=p.turn, out=[];
  const add=(from,to,promo=null,flags='')=>out.push({from,to,promo,flags});
  for (let s=0;s<128;s++) {
    if (!inside(s)) { s+=7; continue; }
    const pc=b[s]; if (pc==='.' || colorOf(pc)!==c) continue;
    const t=pc.toLowerCase(), dir=c==='w'?-16:16;
    if (t==='p') {
      for (const df of [-1,1]) {
        const to=s+dir+df;
        if (inside(to) && ((b[to]!=='.' && colorOf(b[to])!==c) || to===p.ep)) {
          const promo=(to>>4)===(c==='w'?0:7);
          for (const pr of (promo?['q','r','b','n']:[null])) add(s,to,pr,to===p.ep?'ep':'');
        }
      }
      if (!capturesOnly && b[s+dir]==='.') {
        const to=s+dir, promo=(to>>4)===(c==='w'?0:7);
        for (const pr of (promo?['q','r','b','n']:[null])) add(s,to,pr);
        const two=s+2*dir;
        if ((s>>4)===(c==='w'?6:1) && b[two]==='.') add(s,two,null,'double');
      }
    } else {
      const dirs=t==='n'?KNIGHT:t==='b'?BISHOP:t==='r'?ROOK:t==='q'?[...BISHOP,...ROOK]:KING;
      for (const d of dirs) {
        let to=s+d;
        while(inside(to)) {
          if (b[to]==='.') { if(!capturesOnly) add(s,to); }
          else { if(colorOf(b[to])!==c&&b[to].toLowerCase()!=='k') add(s,to); break; }
          if(t==='n'||t==='k') break;
          to+=d;
        }
      }
      if (t==='k' && !capturesOnly && !inCheck(p,c)) {
        const home=c==='w'?116:4, rank=c==='w'?112:0;
        if (s===home && p.castle.includes(c==='w'?'K':'k') && b[rank+5]==='.' && b[rank+6]==='.' && b[rank+7]===(c==='w'?'R':'r') && !attacked(p,rank+5,enemy(c)) && !attacked(p,rank+6,enemy(c))) add(s,rank+6,null,'castleK');
        if (s===home && p.castle.includes(c==='w'?'Q':'q') && b[rank+1]==='.' && b[rank+2]==='.' && b[rank+3]==='.' && b[rank]===(c==='w'?'R':'r') && !attacked(p,rank+3,enemy(c)) && !attacked(p,rank+2,enemy(c))) add(s,rank+2,null,'castleQ');
      }
    }
  }
  return out;
}
function make(p,m) {
  const n=clone(p), b=n.board, pc=b[m.from], target=b[m.to], c=p.turn;
  b[m.from]='.'; b[m.to]=m.promo ? (c==='w'?m.promo.toUpperCase():m.promo) : pc;
  if(m.flags==='ep') b[m.to+(c==='w'?16:-16)]='.';
  if(m.flags==='castleK') { const r=c==='w'?112:0; b[r+5]=b[r+7]; b[r+7]='.'; }
  if(m.flags==='castleQ') { const r=c==='w'?112:0; b[r+3]=b[r]; b[r]='.'; }
  if(pc.toLowerCase()==='k') n.castle=n.castle.replace(c==='w'?/[KQ]/g:/[kq]/g,'');
  if(m.from===112||m.to===112) n.castle=n.castle.replace('Q','');
  if(m.from===119||m.to===119) n.castle=n.castle.replace('K','');
  if(m.from===0||m.to===0) n.castle=n.castle.replace('q','');
  if(m.from===7||m.to===7) n.castle=n.castle.replace('k','');
  n.ep=m.flags==='double'?(m.from+m.to)>>1:-1;
  n.half=(pc.toLowerCase()==='p'||target!=='.'||m.flags==='ep')?0:p.half+1;
  n.full=p.full+(c==='b'?1:0); n.turn=enemy(c);
  return n;
}
function legal(p) {
  // Legal-move filtering only needs the board occupancy and the moving side's
  // king safety. Avoid cloning the full position for every pseudo-legal move:
  // temporarily apply the move to the board, test check, then restore exactly.
  const moves=pseudo(p), board=p.board, side=p.turn, foe=enemy(side), result=[];
  for(const move of moves) {
    const moving=board[move.from], captured=board[move.to];
    const epSquare=move.flags==='ep'?move.to+(side==='w'?16:-16):-1;
    const epCaptured=epSquare>=0?board[epSquare]:null;
    let rookFrom=-1,rookTo=-1,rookPiece=null;
    if(move.flags==='castleK'||move.flags==='castleQ') {
      const rank=side==='w'?112:0;
      rookFrom=rank+(move.flags==='castleK'?7:0);
      rookTo=rank+(move.flags==='castleK'?5:3);
      rookPiece=board[rookFrom];
    }
    board[move.from]='.';
    board[move.to]=move.promo?(side==='w'?move.promo.toUpperCase():move.promo):moving;
    if(epSquare>=0)board[epSquare]='.';
    if(rookFrom>=0) {
      board[rookFrom]='.';
      board[rookTo]=rookPiece;
    }
    const king=moving.toLowerCase()==='k'?move.to:kingSquare(p,side);
    const safe=king<0||!attacked(p,king,foe);
    // Restore in reverse order, including en-passant and castling rook squares.
    if(rookFrom>=0) {
      board[rookTo]='.';
      board[rookFrom]=rookPiece;
    }
    if(epSquare>=0)board[epSquare]=epCaptured;
    board[move.to]=captured;
    board[move.from]=moving;
    if(safe)result.push(move);
  }
  return result;
}
function uci(m) { return sqName(m.from)+sqName(m.to)+(m.promo||''); }
function insufficientMaterial(p) {
  let pawns=0,rooks=0,queens=0,knights=0,bishops=0,bishopColor=null,sameBishopColor=true;
  const knightsBySide={w:0,b:0};
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc==='.')continue;
    const type=pc.toLowerCase();
    if(type==='p')pawns++;
    else if(type==='r')rooks++;
    else if(type==='q')queens++;
    else if(type==='n'){knights++;knightsBySide[colorOf(pc)]++;}
    else if(type==='b') {
      bishops++;
      const color=((sq&7)+(sq>>4))&1;
      if(bishopColor===null)bishopColor=color;
      else if(color!==bishopColor)sameBishopColor=false;
    }
  }
  if(pawns||rooks||queens)return false;
  const minors=knights+bishops;
  if(minors<=1)return true;
  // K+NN versus a bare king is a dead position: no legal sequence can
  // produce checkmate, even though many engines forget this edge case.
  if(knights===2&&bishops===0&&(knightsBySide.w===2||knightsBySide.b===2))return true;
  return knights===0&&sameBishopColor;
}
function gamePhase(p) {
  let phase=0, queens=0, rooks=0, minors=0;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc==='.')continue;
    const type=pc.toLowerCase();
    if(type==='q'){phase+=4;queens++;}
    else if(type==='r'){phase+=2;rooks++;}
    else if(type==='b'||type==='n'){phase++;minors++;}
  }
  return {phase:Math.min(24,phase),queens,rooks,minors};
}
function zugzwangSensitive(p) {
  const info=gamePhase(p);
  return info.queens===0 && info.rooks<=2 && info.minors<=4;
}
function minorMobilityProfile(p,from) {
  const pc=p.board[from];
  if(pc==='.' || (pc.toLowerCase()!=='n' && pc.toLowerCase()!=='b'))return null;
  const color=colorOf(pc), type=pc.toLowerCase();
  const dirs=type==='n'?KNIGHT:BISHOP;
  const profile={square:sqName(from),piece:type,color,raw:0,safe:0,defended:0,unsafe:0,weighted:0,central:0};
  for(const d of dirs) {
    let target=from+d;
    while(inside(target)) {
      const occupant=p.board[target];
      if(occupant==='.' || colorOf(occupant)!==color) {
        if(occupant.toLowerCase()!=='k') {
          const moving=p.board[from],captured=p.board[target];
          p.board[from]='.';
          p.board[target]=moving;
          const enemyAttack=attacked(p,target,enemy(color));
          const friendlyDefense=enemyAttack && attacked(p,target,color);
          p.board[from]=moving;
          p.board[target]=captured;
          const weight=!enemyAttack?1:friendlyDefense?0.45:0.10;
          profile.raw++;
          if(!enemyAttack)profile.safe++;
          else if(friendlyDefense)profile.defended++;
          else profile.unsafe++;
          profile.weighted+=weight;
          const df=Math.abs((target&7)-3.5),dr=Math.abs((target>>4)-3.5);
          if(df<=1.5&&dr<=1.5) {
            const core=(df<=0.5&&dr<=0.5)?3:1.5;
            profile.central+=core*(occupant==='.'?1:0.65)*weight;
          }
        }
      }
      if(occupant!=='.'||type==='n')break;
      target+=d;
    }
  }
  return profile;
}
function analyzeMinorActivity(fen) {
  const p=typeof fen==='string'?position(fen):clone(fen);
  const pieces=[];
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc==='.' || (pc.toLowerCase()!=='n'&&pc.toLowerCase()!=='b'))continue;
    pieces.push(minorMobilityProfile(p,sq));
  }
  return {side:p.turn,pieces};
}

function pawnStructureProfile(p,color) {
  const own=color==='w'?'P':'p';
  const squares=[];
  const files=Array(8).fill(0);
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    if(p.board[sq]===own) { squares.push(sq); files[sq&7]++; }
  }
  let doubled=0,isolated=0,connected=0,islands=0;
  let previousFile=-2;
  for(let file=0;file<8;file++) if(files[file]) {
    if(file!==previousFile+1)islands++;
    previousFile=file;
  }
  for(const sq of squares) {
    const file=sq&7,row=sq>>4;
    if(files[file]>1 && !squares.some(other=>other<sq && (other&7)===file)) doubled+=files[file]-1;
    const hasNeighborFile=(file>0&&files[file-1]>0)||(file<7&&files[file+1]>0);
    if(!hasNeighborFile) isolated++;
    if(squares.some(other=>other!==sq && Math.abs((other&7)-file)===1 && Math.abs((other>>4)-row)<=1)) connected++;
  }
  const score=-14*doubled-12*isolated-4*Math.max(0,islands-1)+7*connected;
  return {color,pawns:squares.length,fileCounts:files,doubled,isolated,connected,islands,score,squares:squares.map(sqName)};
}
function analyzePawnStructure(fen) {
  const p=typeof fen==='string'?position(fen):clone(fen);
  return {white:pawnStructureProfile(p,'w'),black:pawnStructureProfile(p,'b')};
}
function middlegamePlanProfile(p,color) {
  const ownPawn=color==='w'?'P':'p', enemyPawn=color==='w'?'p':'P';
  const pieces=[];let bishops=0,rooks=0,outposts=0,openRookFiles=0,seventhRankRooks=0;
  let rookSquares=[],centerControl=0,space=0;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];if(pc==='.'||colorOf(pc)!==color)continue;
    const type=pc.toLowerCase(),row=sq>>4,file=sq&7;
    if(type==='b')bishops++;
    if(type==='r'){rooks++;rookSquares.push(sq);}
    if(type==='n'||type==='b') {
      const advanced=color==='w'?row>=2&&row<=4:row>=3&&row<=5;
      let supported=false,challengeable=false;
      for(const df of [-1,1]) {
        const support=sq+(color==='w'?16:-16)+df;
        const enemySource=sq+(color==='w'?-16:16)+df;
        if(inside(support)&&p.board[support]===ownPawn)supported=true;
        if(inside(enemySource)&&p.board[enemySource]===enemyPawn)challengeable=true;
      }
      if(advanced&&file>=2&&file<=5&&supported&&!challengeable) {
        const bonus=type==='n'?22:15;outposts+=bonus;
        pieces.push({square:sqName(sq),piece:type,outpost:true,bonus});
      }
    }
    if(row>=2&&row<=5&&file>=2&&file<=5)centerControl+=type==='n'?2:type==='b'?1.5:type==='p'?1:0.5;
    if((color==='w'?row<=3:row>=4)&&type!=='k')space++;
  }
  for(const sq of rookSquares) {
    const file=sq&7,row=sq>>4;let own=false,foe=false;
    for(let r=0;r<8;r++){const pc=p.board[r*16+file];if(pc===ownPawn)own=true;if(pc===enemyPawn)foe=true;}
    if(!own)openRookFiles+=foe?1:1.6;
    if(color==='w'?row===1:row===6)seventhRankRooks++;
  }
  let connectedRooks=0;
  for(let i=0;i<rookSquares.length;i++)for(let j=i+1;j<rookSquares.length;j++) {
    const a=rookSquares[i],b=rookSquares[j];
    if((a&7)===(b&7)||(a>>4)===(b>>4)) {
      const step=(a&7)===(b&7)?(b>a?16:-16):(b>a?1:-1);let clear=true;
      for(let x=a+step;x!==b;x+=step)if(p.board[x]!=='.'){clear=false;break;}
      if(clear)connectedRooks++;
    }
  }
  const bishopPair=bishops>=2?30:0,rookFileBonus=Math.round(openRookFiles*13);
  const seventhBonus=seventhRankRooks*13,connectedBonus=Math.min(24,connectedRooks*12);
  const spaceBonus=Math.min(18,Math.max(0,space-3)*2),centerBonus=Math.min(16,Math.round(centerControl*1.5));
  const score=bishopPair+outposts+rookFileBonus+seventhBonus+connectedBonus+spaceBonus+centerBonus;
  return {color,bishops,rooks,bishopPair,outposts,openRookFiles,seventhRankRooks,connectedRooks,space,centerControl,score,pieces};
}
function strategicPlanMoveAudit(before,after,move,historyMoves=[]) {
  const side=before.turn, type=before.board[move.from].toLowerCase();
  const prior=middlegamePlanProfile(before,side),next=middlegamePlanProfile(after,side);
  const delta={
    outposts:next.outposts-prior.outposts,
    rookActivity:(next.openRookFiles-prior.openRookFiles)*13+
      (next.seventhRankRooks-prior.seventhRankRooks)*13+
      (next.connectedRooks-prior.connectedRooks)*12,
    centerControl:next.centerControl-prior.centerControl,
    space:next.space-prior.space,
    score:next.score-prior.score
  };
  let plan='piece-reposition';
  const to=move.to,from=move.from,row=to>>4,file=to&7;
  if(type==='k'&&(file===2||file===6))plan='king-safety';
  else if(delta.outposts>0)plan='outpost-occupation';
  else if(delta.rookActivity>0)plan='rook-activity';
  else if(type==='p'&&[2,3,4,5].includes(file)&&[2,3,4,5].includes(from&7))
    plan='central-pawn-break';
  else if(delta.centerControl>=0.5)plan='central-control';
  else if(delta.space>0)plan='space-expansion';
  else if((type==='n'||type==='b')&&
    ((side==='w'?(from>>4)===7:(from>>4)===0))&&
    (side==='w'?row<7:row>0))plan='minor-development';
  else if(type==='r')plan='rook-maneuver';
  else if(type==='q')plan='queen-activity';
  const recent=historyMoves.filter(item=>item.color===side&&item.plan).slice(-6);
  const repeatCount=recent.filter(item=>item.plan===plan).length;
  return {plan,repeatCount,repeatCostCp:Math.min(30,repeatCount*12),delta,
    recentPlans:recent.map(item=>item.plan)};
}


function endgamePlanProfile(p,color) {
  const sign=color==='w'?1:-1, own=color==='w'?'P':'p', foe=color==='w'?'p':'P';
  const king=kingSquare(p,color), enemyKing=kingSquare(p,enemy(color));
  const pawns=[], passed=[], files=Array(8).fill(0), enemyFiles=Array(8).fill(0);
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc===own){pawns.push(sq);files[sq&7]++;}
    else if(pc===foe)enemyFiles[sq&7]++;
  }
  for(const sq of pawns) {
    const row=sq>>4,file=sq&7;
    let isPassed=true;
    for(let other=0;other<128;other++) {
      if(!inside(other)){other+=7;continue;}
      if(p.board[other]!==foe)continue;
      if(Math.abs((other&7)-file)<=1 && (color==='w'?(other>>4)<=row:(other>>4)>=row)){isPassed=false;break;}
    }
    if(isPassed)passed.push(sq);
  }
  let kingActivity=0, kingPawnDistance=0, opposition=0;
  if(king>=0) {
    const center=Math.abs((king&7)-3.5)+Math.abs((king>>4)-3.5);
    kingActivity=Math.max(-2,4-center)*5;
    if(passed.length) {
      const nearest=Math.min(...passed.map(sq=>Math.max(Math.abs((king&7)-(sq&7)),Math.abs((king>>4)-(sq>>4)))));
      kingPawnDistance=Math.max(0,5-nearest)*5;
    }
  }
  if(king>=0&&enemyKing>=0) {
    const df=Math.abs((king&7)-(enemyKing&7)),dr=Math.abs((king>>4)-(enemyKing>>4));
    const distance=Math.max(df,dr);
    const sameLine=df===0||dr===0;
    // Direct/distant opposition: kings on the same rank/file with an even
    // distance, leaving an odd number of squares between them.
    if(sameLine&&distance>=2&&distance%2===0) {
      const sideWithMove=p.turn;
      opposition=(sideWithMove===color?-1:1)*Math.max(1,5-distance)*4;
    }
  }
  let majority=0;
  for(const [lo,hi] of [[0,3],[4,7]]) {
    let ownCount=0,enemyCount=0;
    for(let file=lo;file<=hi;file++){ownCount+=files[file];enemyCount+=enemyFiles[file];}
    if(ownCount>enemyCount)majority+=Math.min(3,ownCount-enemyCount)*5;
  }
  let connectedPassers=0,outsidePasser=0,blockadePenalty=0,escort=0,keySquareAccess=0;
  const keySquareDetails=[];
  for(let i=0;i<passed.length;i++) {
    const sq=passed[i],row=sq>>4,file=sq&7;
    const advance=color==='w'?6-row:row-1;
    // In a pure pawn ending, the king's access to the three squares
    // immediately in front of a passer often decides whether it promotes.
    const keyRow=row+(color==='w'?-1:1);
    const keySquares=[file-1,file,file+1].filter(f=>f>=0&&f<8)
      .map(f=>keyRow*16+f).filter(k=>inside(k));
    if(king>=0&&keySquares.length) {
      const ownDistance=Math.min(...keySquares.map(k=>Math.max(Math.abs((king&7)-(k&7)),Math.abs((king>>4)-(k>>4)))));
      const enemyDistanceToKeys=enemyKing<0?99:Math.min(...keySquares.map(k=>Math.max(Math.abs((enemyKing&7)-(k&7)),Math.abs((enemyKing>>4)-(k>>4)))));
      const tempo=p.turn===color?0:1;
      const access=ownDistance+tempo<enemyDistanceToKeys?18:
        ownDistance+tempo===enemyDistanceToKeys?7:0;
      keySquareAccess+=access;
      keySquareDetails.push({pawn:sqName(sq),keySquares:keySquares.map(sqName),
        ownDistance,enemyDistance:enemyDistanceToKeys,access});
    }
    for(let j=i+1;j<passed.length;j++) {
      const other=passed[j];
      if(Math.abs((other&7)-file)===1&&Math.abs((other>>4)-row)<=1)connectedPassers+=12;
    }
    const enemyDistance=enemyKing<0?99:Math.max(Math.abs((enemyKing&7)-file),Math.abs((enemyKing>>4)-(color==='w'?0:7)));
    const movesToPromote=color==='w'?row:7-row;
    const defenderMoves=p.turn===enemy(color)?movesToPromote-1:movesToPromote;
    if(enemyDistance>defenderMoves)outsidePasser+=Math.min(28,10+advance*3);
    if(enemyKing>=0&&Math.abs((enemyKing&7)-file)<=1) {
      const front= sq+(color==='w'?-16:16);
      if(inside(front)&&Math.max(Math.abs((enemyKing&7)-(front&7)),Math.abs((enemyKing>>4)-(front>>4)))<=1)
        blockadePenalty+=Math.max(0,18-advance*3);
    }
    if(king>=0) {
      const d=Math.max(Math.abs((king&7)-file),Math.abs((king>>4)-row));
      if(d<=2)escort+=Math.max(0,12-d*4);
    }
  }
  const score=kingActivity+kingPawnDistance+opposition+majority+connectedPassers+outsidePasser+escort+keySquareAccess-blockadePenalty;
  return {color,king:king<0?null:sqName(king),enemyKing:enemyKing<0?null:sqName(enemyKing),
    kingActivity,kingPawnDistance,opposition,majority,passedPawns:passed.map(sqName),
    connectedPassers,outsidePasser,escort,keySquareAccess,keySquareDetails,blockadePenalty,score};
}
function analyzeEndgamePlan(fen) {
  const p=typeof fen==='string'?position(fen):clone(fen);
  const phase=gamePhase(p);
  return {phase,white:endgamePlanProfile(p,'w'),black:endgamePlanProfile(p,'b'),
    pawnEnding:phase.queens===0&&phase.rooks===0&&phase.minors===0};
}


function minorPieceComparisonProfile(p,color) {
  const ownPawn=color==='w'?'P':'p', enemyPawn=color==='w'?'p':'P';
  const knights=[],bishops=[],bishopColors={light:0,dark:0};
  let ownPawns=0,enemyPawns=0,closedFiles=0;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc===ownPawn)ownPawns++;
    if(pc===enemyPawn)enemyPawns++;
  }
  for(const file of [2,3,4,5]) {
    let own=false,foe=false;
    for(let row=0;row<8;row++) {
      const pc=p.board[row*16+file];
      if(pc===ownPawn)own=true;
      if(pc===enemyPawn)foe=true;
    }
    if(own&&foe)closedFiles++;
  }
  const centerClosed=closedFiles>=2;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc==='.'||colorOf(pc)!==color)continue;
    const type=pc.toLowerCase(),row=sq>>4,file=sq&7;
    if(type==='n') {
      const mobility=minorMobilityProfile(p,sq);
      let pawnAttackers=0,enemyPawnChallenge=false,supported=false,valuableTargets=0;
      for(let from=0;from<128;from++) {
        if(!inside(from)){from+=7;continue;}
        if(p.board[from]===enemyPawn&&pieceAttacksSquare(p.board,from,sq,enemyPawn))pawnAttackers++;
        if(p.board[from]===ownPawn&&pieceAttacksSquare(p.board,from,sq,ownPawn))supported=true;
      }
      for(const d of [-1,1]) {
        const source=sq+(color==='w'?-16:16)+d;
        if(inside(source)&&p.board[source]===enemyPawn)enemyPawnChallenge=true;
      }
      for(const d of KNIGHT) {
        const target=sq+d;
        if(inside(target)&&p.board[target]!=='.'&&colorOf(p.board[target])!==color&&
          ['q','r','b','n'].includes(p.board[target].toLowerCase()))valuableTargets++;
      }
      const advanced=color==='w'?row<=4:row>=3;
      const stableOutpost=advanced&&file>=1&&file<=6&&supported&&!enemyPawnChallenge;
      const attackedNow=attacked(p,sq,enemy(color));
      const defended=attackedNow&&attacked(p,sq,color);
      const center= Math.max(0,4-(Math.abs(file-3.5)+Math.abs(row-3.5)));
      const score=mobility.weighted*2.0+center*3+(stableOutpost?16:0)+
        valuableTargets*5+(centerClosed?7:0)-
        (pawnAttackers?pawnAttackers*(defended?5:13):0)-
        (attackedNow&&!defended?12:0);
      knights.push({square:sqName(sq),score:Math.round(score),safeMobility:mobility.safe,
        weightedMobility:Math.round(mobility.weighted*10)/10,stableOutpost,
        pawnAttackers,enemyPawnChallenge,attacked:attackedNow,defended,valuableTargets});
    } else if(type==='b') {
      let mobility=0,centralReach=0,openLongDiagonal=0,blockedByOwnPawn=0;
      const squareColor=((file+row)&1)===0?'light':'dark';
      let sameColorOwnPawns=0,sameColorEnemyPawns=0;
      for(let target=0;target<128;target++) {
        if(!inside(target)){target+=7;continue;}
        const targetPc=p.board[target];
        if(((target&7)+(target>>4))%2!==((sq&7)+(sq>>4))%2)continue;
        if(targetPc===ownPawn)sameColorOwnPawns++;
        if(targetPc===enemyPawn)sameColorEnemyPawns++;
      }
      for(const d of BISHOP) {
        let first=true,rayLength=0;
        for(let target=sq+d;inside(target);target+=d) {
          const occupant=p.board[target];
          if(occupant==='.') {
            mobility++;
            rayLength++;
            const tr=target>>4,tf=target&7;
            if(tf>=2&&tf<=5&&tr>=2&&tr<=5)centralReach++;
          } else {
            if(colorOf(occupant)!==color) {
              mobility++;
              const v=occupant.toLowerCase();
              if(['q','r','n','b'].includes(v))centralReach+=0.5;
            } else if(first&&occupant===ownPawn)blockedByOwnPawn++;
            break;
          }
          first=false;
        }
        // Count a genuinely open long ray, not merely a bishop's distance
        // from the board edge. The old test counted all four diagonals even
        // when a pawn or piece blocked them immediately.
        if(rayLength>=3)openLongDiagonal++;
      }
      const attackedNow=attacked(p,sq,enemy(color));
      const defended=attackedNow&&attacked(p,sq,color);
      const score=mobility*1.35+centralReach*2+openLongDiagonal*1.5+
        sameColorEnemyPawns*3.5-sameColorOwnPawns*2.2-blockedByOwnPawn*5+
        (!centerClosed?5:0)-(attackedNow&&!defended?14:0);
      const item={square:sqName(sq),score:Math.round(score),squareColor,
        mobility,centralReach:Math.round(centralReach*10)/10,openLongDiagonal,
        sameColorOwnPawns,sameColorEnemyPawns,blockedByOwnPawn,attacked:attackedNow,defended};
      bishops.push(item);
      bishopColors[squareColor]+=score;
    }
  }
  const knightScore=knights.reduce((sum,item)=>sum+item.score,0);
  const bishopScore=bishops.reduce((sum,item)=>sum+item.score,0);
  // Compare average piece quality, not the sum of all pieces of each type.
  // Otherwise two mediocre knights automatically outweigh one strong bishop.
  const knightAverage=knights.length?knightScore/knights.length:0;
  const bishopAverage=bishops.length?bishopScore/bishops.length:0;
  const total=Math.max(-120,Math.min(120,Math.round(
    (knightAverage+bishopAverage)*0.22)));
  const preference=knights.length&&bishops.length
    ?knightAverage>bishopAverage+12?'knight':
      bishopAverage>knightAverage+12?'bishop':'balanced'
    :'balanced';
  return {color,knightScore,bishopScore,knightAverage:Math.round(knightAverage*10)/10,
    bishopAverage:Math.round(bishopAverage*10)/10,knightCount:knights.length,
    bishopCount:bishops.length,preference,lightSquareBishopScore:Math.round(bishopColors.light),
    darkSquareBishopScore:Math.round(bishopColors.dark),centerClosed,
    knights,bishops,total};
}
function analyzeMinorPieceComparison(fen) {
  const p=typeof fen==='string'?position(fen):clone(fen);
  const white=minorPieceComparisonProfile(p,'w'),black=minorPieceComparisonProfile(p,'b');
  return {phase:gamePhase(p),white,black,
    sideToMove:p.turn,
    verdict:{white: white.preference,black:black.preference,
      whiteKnightVsBishop: white.knightScore-white.bishopScore,
      blackKnightVsBishop:black.knightScore-black.bishopScore}};
}
function openingFamilyForLine(line) {
  const prefix=(line.moves||[]).slice(0,3).join(' ');
  if(prefix==='d2d4 d7d5 c2c4')return "Queen's Gambit";
  if(/^King's Gambit/i.test(String(line.name||'')))return "King's Gambit";
  if(line.family) {
    const known={
      Alekhine:'Alekhine Defense',Sicilian:'Sicilian Defense',
      Scandinavian:'Scandinavian Defense',Dutch:'Dutch Defense',
      French:'French Defense','Caro-Kann':'Caro-Kann Defense',
      'King\'s Indian':'King\'s Indian Defense',
      Slav:'Slav Defense',Pirc:'Pirc Defense',Modern:'Modern Defense',
      'Queen\'s Gambit Declined':'Queen\'s Gambit Declined',
      Tarrasch:'Tarrasch Defense',Nimzo:'Nimzo-Indian Defense'
    };
    return known[line.family]||line.family;
  }
  const name=String(line.name||'other');
  if(/^King's Indian$/i.test(name))return "King's Indian Defense";
  if(/^Queen's Gambit/i.test(name))return "Queen's Gambit";
  if(/^King's Gambit/i.test(name)||/^(Falkbeer Countergambit|Muzio Gambit)/i.test(name))
    return "King's Gambit";
  if(/Giuoco|Evans Gambit|Fried Liver|Traxler Counterattack/i.test(name))
    return /Traxler|Fried Liver|Two Knights/i.test(name)?'Two Knights Defense':'Italian Game';
  if(/^Halloween Gambit/i.test(name))return 'Halloween Gambit';
  if(/^Tennison Gambit/i.test(name))return 'Tennison Gambit';
  if(/^Danish Gambit/i.test(name))return 'Danish Gambit';
  if(/^Vienna Gambit/i.test(name))return 'Vienna Game';
  return name;
}
function inferOpeningRecordFromHistory(current,history=[]) {
  if(!Array.isArray(history)||history.length<2)return {
    eco:null,family:'unknown',name:null,matchedPlies:0,confidence:0,
    source:'insufficient-history',positionPhase:strategicPhaseProfile(current).phase,
    positionConsistent:false,alternatives:[]
  };
  const positions=[];
  for(const item of history){try{positions.push(typeof item==='string'?position(item):clone(item));}catch{}}
  if(!positions.length)return {
    eco:null,family:'unknown',name:null,matchedPlies:0,confidence:0,
    source:'insufficient-history',positionPhase:strategicPhaseProfile(current).phase,
    positionConsistent:false,alternatives:[]
  };
  if(!samePositionIdentity(positions[positions.length-1],current)) {
    const last=positions[positions.length-1],target=bookKey(current);
    const connects=legal(last).some(candidate=>bookKey(make(last,candidate))===target);
    if(!connects)return {
      eco:null,family:'other',name:null,matchedPlies:0,confidence:0,
      source:'history-position-mismatch',positionPhase:strategicPhaseProfile(current).phase,
      positionConsistent:false,alternatives:[]
    };
    positions.push(clone(current));
  }
  const moves=[];
  for(let i=0;i<positions.length-1;i++){
    const from=positions[i],to=positions[i+1],target=bookKey(to);
    if(from.turn===to.turn)return {
      eco:null,family:'other',name:null,matchedPlies:moves.length,confidence:0,
      source:'invalid-history-transition',positionPhase:strategicPhaseProfile(current).phase,
      positionConsistent:false,alternatives:[]
    };
    const move=legal(from).find(candidate=>bookKey(make(from,candidate))===target);
    if(!move)return {
      eco:null,family:'other',name:null,matchedPlies:moves.length,confidence:0,
      source:'invalid-history-transition',positionPhase:strategicPhaseProfile(current).phase,
      positionConsistent:false,alternatives:[]
    };
    moves.push(uci(move));
  }
  if(moves.length<2)return {
    eco:null,family:'unknown',name:null,matchedPlies:moves.length,confidence:0,
    source:'insufficient-legal-history',positionPhase:strategicPhaseProfile(current).phase,
    positionConsistent:false,alternatives:[]
  };
  let bestLength=0;
  const matches=[];
  for(const line of OPENING_LINES) {
    const lineMoves=line.moves||[];
    const shared=Math.min(moves.length,lineMoves.length);
    let matched=0;
    while(matched<shared&&moves[matched]===lineMoves[matched])matched++;
    if(matched!==shared||shared<2||shared<bestLength)continue;
    if(shared>bestLength){bestLength=shared;matches.length=0;}
    matches.push(line);
  }
  if(!matches.length)return {
    eco:null,family:'other',name:null,matchedPlies:0,confidence:0.15,
    source:'legal-history-no-catalog-match',positionPhase:strategicPhaseProfile(current).phase,
    positionConsistent:true,alternatives:[]
  };
  matches.sort((a,b)=>(a.priority??99)-(b.priority??99)||
    // Prefer the least-specific line that fully explains the observed prefix.
    // With only 1.e4 Nf6, do not claim a later Alekhine variation's ECO code.
    (a.moves?.length||0)-(b.moves?.length||0)||
    String(a.name||'').localeCompare(String(b.name||'')));
  const best=matches[0];
  const families=[...new Set(matches.map(openingFamilyForLine))];
  const family=openingFamilyForLine(best);
  const positionPhase=strategicPhaseProfile(current).phase;
  const exactLine=moves.length===best.moves.length;
  const depthConfidence=bestLength>=8?0.98:bestLength>=6?0.93:bestLength>=4?0.86:0.76;
  const ambiguityPenalty=families.length>1?Math.min(0.25,(families.length-1)*0.04):0;
  const phaseAdjustment=positionPhase==='opening'?0.02:positionPhase==='endgame'?-0.08:0;
  const confidence=Math.max(0.35,Math.min(0.99,depthConfidence+(exactLine?0.01:0)+phaseAdjustment-ambiguityPenalty));
  return {
    eco:best.eco||null,
    family:family==='Alekhine'?'Alekhine Defense':
      family==='Sicilian'?'Sicilian Defense':
      family==='Scandinavian'?'Scandinavian Defense':
      family==='Dutch'?'Dutch Defense':
      family==='French'?'French Defense':
      family==='Caro-Kann'?'Caro-Kann Defense':family,
    name:best.name||family,
    matchedPlies:bestLength,
    confidence:Math.round(confidence*1000)/1000,
    source:best.eco?'eco+uci-history+position':'uci-history+position',
    positionPhase,positionConsistent:true,
    alternatives:matches.slice(0,8).map(line=>({eco:line.eco||null,
      family:openingFamilyForLine(line),name:line.name||null}))
  };
}
function inferOpeningFamilyFromHistory(current,history=[]) {
  return inferOpeningRecordFromHistory(current,history).family;
}
function analyzeKnightDeployment(fen,color=null,history=[]) {
  const original=typeof fen==='string'?position(fen):clone(fen);
  const side=color||original.turn;
  const p=clone(original);p.turn=side;
  const enemySide=enemy(side),results=[];
  for(let from=0;from<128;from++) {
    if(!inside(from)){from+=7;continue;}
    const pc=p.board[from];
    if(pc!==(side==='w'?'N':'n'))continue;
    const candidates=legal(p).filter(move=>move.from===from).map(move=>{
      const child=make(p,move),to=move.to;
      const legalAttackers=legalAttackersTo(child,to,enemySide);
      const legalDefenders=legalDefendersOf(child,to,side);
      const attackedNow=legalAttackers.length>0;
      const defended=legalDefenders.length>0;
      const pawnAttackers=legalAttackers.filter(attacker=>attacker.piece==='p').length;
      const activity=minorMobilityProfile(child,to);
      let valuableTargets=0;
      for(const d of KNIGHT) {
        const target=to+d;
        if(inside(target)&&child.board[target]!=='.'&&colorOf(child.board[target])===enemySide&&
          ['q','r','b','n'].includes(child.board[target].toLowerCase()))valuableTargets++;
      }
      const risk=(pawnAttackers*(defended?5:18))+
        (attackedNow&&!defended?22:0)+(activity.safe===0?10:0);
      const activityScore=activity.weighted*3+valuableTargets*8;
      return {move:uci(move),destination:sqName(to),risk,activityScore,
        pawnAttackers,attacked:attackedNow,defended,safeMobility:activity.safe,
        valuableTargets,netScore:Math.round(activityScore-risk)};
    }).sort((a,b)=>b.netScore-a.netScore);
    const currentAttackers=legalAttackersTo(p,from,enemySide);
    const currentAttacked=currentAttackers.length>0;
    const currentPawnAttackers=currentAttackers.filter(attacker=>attacker.piece==='p').length;
    const safest=candidates[0]||null;
    const active=candidates.slice().sort((a,b)=>b.activityScore-a.activityScore)[0]||null;
    const recommendation=currentPawnAttackers>0?'retreat-or-counterattack':
      active&&active.netScore>=8?'develop-to-active-square':'hold-if-no-concrete-gain';
    results.push({square:sqName(from),underAttack:currentAttacked,
      pawnAttackers:currentPawnAttackers,safestMove:safest,mostActiveMove:active,
      candidates:candidates.slice(0,8),recommendation});
  }
  return {side,opening:isOpeningPhase(p),phase:gamePhase(p),
    openingFamily:inferOpeningFamilyFromHistory(original,history),knights:results,
    note:'Candidate moves are legal and compared using legal attackers/defenders, pawn pressure, safe mobility and tactical targets. Recommendations are positional heuristics, not forced multi-ply proofs.'};
}

function analyzeOpeningPiecePlacement(fen,history=[],color=null) {
  const original=typeof fen==='string'?position(fen):clone(fen);
  const family=inferOpeningFamilyFromHistory(original,history);
  const sides=color?[color]:['w','b'],sideReports={};
  for(const side of sides){
    const p=clone(original);p.turn=side;
    const enemySide=enemy(side),bishops=[];
    for(let from=0;from<128;from++){
      if(!inside(from)){from+=7;continue;}
      if(p.board[from]!==(side==='w'?'B':'b'))continue;
      const candidates=legal(p).filter(move=>move.from===from).map(move=>{
        const child=make(p,move),to=move.to;
        const attackers=legalAttackersTo(child,to,enemySide),defenders=legalDefendersOf(child,to,side);
        const pawnAttackers=attackers.filter(item=>item.piece==='p').length;
        const activity=minorMobilityProfile(child,to);
        const risk=pawnAttackers*(defenders.length?6:20)+(attackers.length&&!defenders.length?24:0)+(activity.safe===0?10:0);
        const activityScore=activity.weighted*3+activity.central*2+Math.min(4,activity.safe);
        return {move:uci(move),destination:sqName(to),pawnAttackers,attacked:attackers.length>0,
          defended:defenders.length>0,safeMobility:activity.safe,activityScore,risk,netScore:Math.round(activityScore-risk)};
      }).sort((a,b)=>b.netScore-a.netScore);
      const attackers=legalAttackersTo(p,from,enemySide),pawnAttackers=attackers.filter(item=>item.piece==='p').length;
      const safest=candidates[0]||null,mostActive=candidates.slice().sort((a,b)=>b.activityScore-a.activityScore)[0]||null;
      const squareColor=((from&7)+(from>>4))%2===0?'light':'dark';
      bishops.push({square:sqName(from),squareColor,underAttack:attackers.length>0,pawnAttackers,
        safestMove:safest,mostActiveMove:mostActive,candidates:candidates.slice(0,6),
        recommendation:pawnAttackers>0?'move-or-calculate-a-tactical-response':
          mostActive&&mostActive.netScore>=8?'develop-if-it-improves-coordination':'hold-if-no-concrete-gain'});
    }
    const knights=analyzeKnightDeployment(original,side,history);
    sideReports[side]={knights:knights.knights,bishops,comparison:minorPieceComparisonProfile(original,side)};
  }
  const guidance=family==='Alekhine Defense'
    ?'Alekhine: after ...Nf6 and e5, compare legal knight moves such as ...Nd5, ...Nd7, ...Ne4 and sometimes ...Ng8. Do not retreat automatically to the starting square; judge the centre and tactics.'
    :family==='Sicilian Defense'
      ?'Sicilian: compare ...Nc6 and ...Nd7 for the b8-knight. The g8-knight’s ...Nf6 is active when safe, but delay it if e5 gains tempo or a tactical pin makes it vulnerable.'
      :'Opening identity is inferred only from supplied legal FEN history. Without history, no named opening is guessed.';
  return {openingFamily:family,phase:gamePhase(original),sideToMove:original.turn,sides:sideReports,guidance,
    note:'Compares legal development options, legal attackers and defenders, safe mobility and bishop colour-complex activity. Heuristics do not replace full search.'};
}
function legalTacticalSafetyProfile(p,side,pinMaps=null) {
  const foe=enemy(side),vulnerable=[],defenderLoads=new Map();
  const ownPins=pinMaps?.[side]||pinnedRayMap(p,side);
  const enemyPins=pinMaps?.[foe]||pinnedRayMap(p,foe);
  let risk=0,pseudoOnlyAttacks=0;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc==='.'||colorOf(pc)!==side||pc.toLowerCase()==='p'||pc.toLowerCase()==='k')continue;
    const pseudoAttackers=attackersTo(p,sq,foe);
    if(!pseudoAttackers.length)continue;
    const attackers=legalAttackersFromCandidates(p,sq,foe,pseudoAttackers,enemyPins);
    if(!attackers.length){pseudoOnlyAttacks++;continue;}
    const pseudoDefenders=attackersTo(p,sq,side).filter(item=>item.square!==sq);
    const defenders=legalAttackersFromCandidates(p,sq,side,pseudoDefenders,ownPins);
    const value=VALUES[pc.toLowerCase()];
    const leastAttacker=Math.min(...attackers.map(item=>VALUES[item.piece]||0));
    const leastDefender=defenders.length?Math.min(...defenders.map(item=>VALUES[item.piece]||0)):Infinity;
    let pieceRisk=0;
    if(!defenders.length)pieceRisk=leastAttacker<=value?value*0.30:value*0.12;
    else if(attackers.length>=defenders.length&&leastAttacker<value)
      pieceRisk=leastAttacker<=leastDefender?value*0.20:value*0.14;
    else if(leastAttacker<value)pieceRisk=value*0.06;
    pieceRisk=Math.min(340,Math.round(pieceRisk));
    risk+=pieceRisk;
    const item={square:sqName(sq),piece:pc.toLowerCase(),value,attackers,defenders,
      leastAttacker,leastDefender,risk:pieceRisk};
    vulnerable.push(item);
    for(const defender of defenders) {
      if(!defenderLoads.has(defender.square))
        defenderLoads.set(defender.square,{square:defender.square,piece:defender.piece,targets:[]});
      defenderLoads.get(defender.square).targets.push({square:item.square,value});
    }
  }
  const overloadedDefenders=[...defenderLoads.values()].filter(item=>item.targets.length>1)
    .map(item=>({...item,load:item.targets.reduce((sum,target)=>sum+target.value,0),
      penalty:Math.min(90,Math.round(item.targets.reduce((sum,target)=>sum+target.value*0.035,0)))}));
  const sharedLoadPenalty=overloadedDefenders.reduce((sum,item)=>sum+item.penalty,0);
  risk+=sharedLoadPenalty;
  return {side,risk,vulnerable,overloadedDefenders,pseudoOnlyAttacks};
}

function evaluate(p,strategicGoalEvalTargets=null) {
  if(insufficientMaterial(p))return 0;
  let score=0;
  const phaseInfo=gamePhase(p), phase=phaseInfo.phase, endgameWeight=(24-phase)/24;
  const developed={w:0,b:0};
  const minorActivity={w:0,b:0};
  const centralInfluence={w:0,b:0};
  const centralPawns={w:[],b:[]};
  const pawns={w:[],b:[]};
  const knightOutposts={w:0,b:0},bishopColorComplex={w:0,b:0};
  let closedCenter=false;
  for(const c of ['w','b']) {
    const dir=c==='w'?-16:16;
    for(const file of [3,4]) for(let row=2;row<=5;row++) {
      const pc=p.board[row*16+file];
      if(pc===(c==='w'?'P':'p') && p.board[row*16+file+dir]===(c==='w'?'p':'P')) closedCenter=true;
    }
  }
  for(let s=0;s<128;s++) {
    if(!inside(s)){s+=7;continue;}
    const pc=p.board[s]; if(pc==='.')continue;
    const c=colorOf(pc), sign=c==='w'?1:-1, t=pc.toLowerCase(), row=s>>4, file=s&7;
    const advance=c==='w'?6-row:row-1;
    let positional=0;
    if(t==='p') {
      positional=advance*3-Math.abs(3.5-file)*1.5;
      if((file===3||file===4)&&(row===3||row===4)) {
        positional+=36; centralPawns[c].push(s);
      } else if((file===2||file===5)&&(row===3||row===4)) positional+=9;
      if(file===0||file===7) positional-=Math.max(0,advance-1)*(closedCenter?9:5);
      else if(file===1||file===6) positional-=Math.max(0,advance-2)*(closedCenter?5:2);
      pawns[c].push({file,advance});
    }
    if(t==='n'||t==='b') {
      positional=12-(Math.abs(3.5-file)+Math.abs(3.5-(7-row)))*2;
      const home=c==='w'?(t==='n'?[113,118]:[114,117]):(t==='n'?[1,6]:[2,5]);
      if(!home.includes(s)) { positional+=t==='n'?5:7; developed[c]++; }
      // In the opening, knights on the a/h files are usually misplaced.
      // Scale the penalty out as the position enters the endgame.
      if(t==='n' && (file===0 || file===7))
        positional-=24*phase/24;
      // A developed knight is especially useful when it directly protects a
      // threatened central pawn. This is a functional bonus, not a generic
      // preference for knights over bishops.
      if(t==='n' && !home.includes(s)) {
        const protectedPawn=KNIGHT.some(d=>{
          const target=s+d;
          return inside(target) &&
            p.board[target]===(c==='w'?'P':'p') &&
            [3,4].includes(target&7) &&
            [3,4].includes(target>>4) &&
            attacked(p,target,enemy(c));
        });
        if(protectedPawn) positional+=20;
      }
    }
    if(t==='r') positional=advance;
    if(t==='q') positional=5-(Math.abs(3.5-file)+Math.abs(3.5-(7-row)))*1.5;
    score+=sign*(VALUES[t]+positional);

    // Minor-piece activity now rewards safe destinations more than merely
    // geometric reach. Attacked but defended squares retain partial value.
    if(t==='n'||t==='b') {
      const activity=minorMobilityProfile(p,s);
      minorActivity[c]+=Math.min(10,activity.weighted);
      centralInfluence[c]+=activity.central;
      if(t==='n') {
        const supportRow=row+(c==='w'?1:-1);
        const challengeRow=row+(c==='w'?-1:1);
        let supported=false,challenged=false;
        for(const df of [-1,1]) {
          const supportFile=file+df,challengeFile=file+df;
          if(supportRow>=0&&supportRow<8&&supportFile>=0&&supportFile<8&&
            p.board[supportRow*16+supportFile]===(c==='w'?'P':'p'))supported=true;
          if(challengeRow>=0&&challengeRow<8&&challengeFile>=0&&challengeFile<8&&
            p.board[challengeRow*16+challengeFile]===(c==='w'?'p':'P'))challenged=true;
        }
        const advanced=c==='w'?row<=4:row>=3;
        if(advanced&&supported&&!challenged)knightOutposts[c]+=10;
      } else {
        // Judge this bishop by the diagonals it can actually see. A pawn on
        // the bishop's colour complex is not automatically a target if a
        // chain of pieces blocks every route to it.
        let reachableEnemyPawns=0,ownPawnBlocks=0,openLongRays=0;
        for(const d of BISHOP) {
          let clearSquares=0;
          for(let target=s+d;inside(target);target+=d) {
            const occupant=p.board[target];
            if(occupant==='.') { clearSquares++; continue; }
            if(colorOf(occupant)!==c) {
              if(occupant.toLowerCase()==='p')reachableEnemyPawns++;
            } else if(occupant.toLowerCase()==='p'&&clearSquares===0) {
              ownPawnBlocks++;
            }
            break;
          }
          if(clearSquares>=3)openLongRays++;
        }
        bishopColorComplex[c]+=reachableEnemyPawns*2.0-ownPawnBlocks*2.5+
          openLongRays*0.75;
      }
    }
  }
  // Lightweight contextual comparison: the detailed per-piece report remains
  // available on demand, while evaluation uses cheap pawn-colour counts and
  // stable knight outposts so search speed is not consumed by duplicate scans.
  for(const c of ['w','b']) {
    const sign=c==='w'?1:-1;
    score+=sign*(knightOutposts[c]*0.25+bishopColorComplex[c]*0.2)*
      EVALUATION_PARAMETERS.minorActivity;
  }
  // Strategic middlegame plans: bishop pair, stable outposts, rook files,
  // seventh-rank activity, connected rooks, space and central coordination.
  const plans={w:middlegamePlanProfile(p,'w'),b:middlegamePlanProfile(p,'b')};
  for(const c of ['w','b'])score+=(c==='w'?1:-1)*plans[c].score*(0.35+0.65*phase/24)*EVALUATION_PARAMETERS.middlegamePlan;
  // Penalize durable pawn-structure weaknesses and reward connected chains.
  for(const c of ['w','b']) score+=(c==='w'?1:-1)*pawnStructureProfile(p,c).score*EVALUATION_PARAMETERS.pawnStructure;
  // Reward a central pawn that is under attack but adequately defended.
  // This helps the search value real support rather than random piece shuffling.
  for(const c of ['w','b']) {
    const sign=c==='w'?1:-1;
    for(const psq of centralPawns[c]) {
      if(attacked(p,psq,enemy(c))) score+=sign*(attacked(p,psq,c)?9:-18);
    }
    if(centralPawns[c].length>=2) score+=sign*12;
    score+=sign*Math.min(20,developed[c]*4);
    // Useful minor-piece mobility and control of the four central squares.
    // The effect is phase-scaled so it does not distort simplified endings.
    const activityScale=0.35+0.65*phase/24;
    score+=sign*(minorActivity[c]*1.35+centralInfluence[c]*2.1)*activityScale*EVALUATION_PARAMETERS.minorActivity;
    for(const q of pawns[c]) if((q.file===0||q.file===7)&&q.advance>=3) {
      if(!pawns[c].some(x=>Math.abs(x.file-q.file)===1)) score-=sign*4;
    }
  }
  // Tactical safety is based on legal captures and legal recaptures.
  // Pinned pieces cannot pretend to protect a general they cannot save.
  const pinMaps={w:pinnedRayMap(p,'w'),b:pinnedRayMap(p,'b')};
  const whiteSafety=legalTacticalSafetyProfile(p,'w',pinMaps);
  const blackSafety=legalTacticalSafetyProfile(p,'b',pinMaps);
  score+=(blackSafety.risk-whiteSafety.risk)*EVALUATION_PARAMETERS.tacticalSafety;
  // Reward knights that create a real multi-piece fork threat.
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc!=='N' && pc!=='n') continue;
    const c=colorOf(pc), sign=c==='w'?1:-1;
    let targets=0;
    for(let target=0;target<128;target++) {
      if(!inside(target)){target+=7;continue;}
      const victim=p.board[target];
      if(victim==='.' || colorOf(victim)!==enemy(c)) continue;
      const v=victim.toLowerCase();
      if((v==='q'||v==='r'||v==='b'||v==='n') && pieceAttacksSquare(p.board,sq,target,pc)) targets++;
    }
    if(targets>=2) score+=sign*(targets>=3?32:18);
  }
  // Development lead matters: active minor pieces are more valuable when
  // the opponent is still undeveloped. Kept modest to avoid empty shuffling.
  score += (developed.w - developed.b) * 8 * phase/24;
  // Small penalty when castling leaves the king's file without friendly pawns.
  for(const c of ['w','b']) {
    const sign=c==='w'?1:-1, ksq=kingSquare(p,c);
    if(ksq<0) continue;
    const row=ksq>>4, file=ksq&7, homeRow=c==='w'?7:0;
    const noCastleRights=!(c==='w'?(p.castle.includes('K')||p.castle.includes('Q')):(p.castle.includes('k')||p.castle.includes('q')));
    if(row===homeRow && (file===2||file===6) && noCastleRights) {
      let ownPawn=false, enemyPawn=false;
      for(let r=0;r<8;r++) { const pc=p.board[r*16+file]; if(pc===(c==='w'?'P':'p')) ownPawn=true; if(pc===(c==='w'?'p':'P')) enemyPawn=true; }
      if(!ownPawn) score += sign*(enemyPawn?-5:-12);
    }
  }
  // King shelter: when a king has castled or moved to a flank, nearby
  // pawns are a real defensive resource. Reward an intact two-rank shelter
  // modestly, scaled down as the position enters the endgame.
  for(const c of ['w','b']) {
    const sign=c==='w'?1:-1, ksq=kingSquare(p,c);
    if(ksq<0)continue;
    const row=ksq>>4, file=ksq&7;
    const backRank=c==='w'?row>=6:row<=1;
    if(!backRank || (file!==2 && file!==6))continue;
    const forward=c==='w'?-1:1, firstRow=row+forward, secondRow=row+2*forward;
    let shelterPenalty=0;
    for(let df=-1;df<=1;df++) {
      const f=file+df;
      if(f<0||f>7)continue;
      const first=firstRow>=0&&firstRow<8&&p.board[firstRow*16+f]===(c==='w'?'P':'p');
      const second=secondRow>=0&&secondRow<8&&p.board[secondRow*16+f]===(c==='w'?'P':'p');
      if(!first&&!second)shelterPenalty+=9;
      else if(!first)shelterPenalty+=3;
    }
    score-=sign*shelterPenalty*phase/24*EVALUATION_PARAMETERS.kingShelter;
  }
  // Passed pawns: phase-scaled value, king support and rule of the square.
  const passedBonus=[0,0,5,10,20,36,60,75];
  for(const c of ['w','b']) {
    const sign=c==='w'?1:-1;
    const ownKing=kingSquare(p,c), enemyKing=kingSquare(p,enemy(c));
    for(let sq=0;sq<128;sq++) {
      if(!inside(sq)){sq+=7;continue;}
      if(p.board[sq] !== (c==='w'?'P':'p')) continue;
      const row=sq>>4,file=sq&7;
      let passed=true;
      for(let enemySq=0;enemySq<128;enemySq++) {
        if(!inside(enemySq)){enemySq+=7;continue;}
        if(p.board[enemySq] !== (c==='w'?'p':'P')) continue;
        const er=enemySq>>4, ef=enemySq&7;
        if(Math.abs(ef-file)<=1 && (c==='w'?er<=row:er>=row)){passed=false;break;}
      }
      if(!passed)continue;
      const advance=Math.min(7,c==='w'?6-row:row-1);
      score+=sign*passedBonus[advance]*(1+endgameWeight*0.65);
      const promotionSq=c==='w'?file:112+file;
      const steps=c==='w'?row:7-row;
      const enemyDistance=enemyKing<0?99:Math.max(Math.abs((enemyKing&7)-file),Math.abs((enemyKing>>4)-(promotionSq>>4)));
      const enemyMovesBeforePromotion=p.turn===c?steps-1:steps;
      if(enemyDistance>enemyMovesBeforePromotion)
        score+=sign*(28+advance*5)*endgameWeight;
      if(ownKing>=0) {
        const kingToPawn=Math.max(Math.abs((ownKing&7)-file),Math.abs((ownKing>>4)-row));
        if(kingToPawn<=3)score+=sign*(4-kingToPawn)*5*endgameWeight;
      }
    }
  }
  // Endgame plan: king activity, opposition, pawn majorities, connected
  // passers, escort distance and king blockades. Scaled out in middlegames.
  // Endgame planning is expensive and has no influence in a full-material
  // opening. Skip the profile entirely until its phase-scaled weight matters.
  let endgamePlans=null;
  if(phase<=18) {
    endgamePlans={w:endgamePlanProfile(p,'w'),b:endgamePlanProfile(p,'b')};
    for(const c of ['w','b']) score+=(c==='w'?1:-1)*endgamePlans[c].score*endgameWeight*0.8;
  }
  // Rooks and queens gain value from files cleared of friendly pawns.
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq], type=pc.toLowerCase();
    if(pc==='.' || (type!=='r'&&type!=='q')) continue;
    const c=colorOf(pc), sign=c==='w'?1:-1, file=sq&7, row=sq>>4;
    let ownPawn=false, enemyPawn=false;
    for(let r=0;r<8;r++) {
      const onFile=p.board[r*16+file];
      if(onFile===(c==='w'?'P':'p')) ownPawn=true;
      if(onFile===(c==='w'?'p':'P')) enemyPawn=true;
    }
    if(!ownPawn) score+=sign*(type==='r'?(enemyPawn?12:22):(enemyPawn?3:6));
    if(type==='r' && (c==='w'?row===1:row===6)) score+=sign*10;
  }
  // King-zone danger: score attacks on the king's 3x3 zone, open
  // approach files and missing pawn cover. Scale down as queens/rooks leave.
  for(const c of ['w','b']) {
    const sign=c==='w'?1:-1, ksq=kingSquare(p,c);
    if(ksq<0)continue;
    const kr=ksq>>4,kf=ksq&7,foe=enemy(c);
    let zonePressure=0,zoneSquares=0,openApproaches=0;
    for(let dr=-1;dr<=1;dr++)for(let df=-1;df<=1;df++) {
      const target=(kr+dr)*16+(kf+df);
      if(!inside(target))continue;
      zoneSquares++;
      const local=attackersTo(p,target,foe).reduce((sum,unit)=>
        sum+(unit.piece==='q'?5:unit.piece==='r'?4:
          (unit.piece==='b'||unit.piece==='n')?3:1),0);
      zonePressure+=Math.min(7,local);
    }
    for(const df of [-1,0,1]) {
      const file=kf+df;
      if(file<0||file>7)continue;
      let ownPawn=false,enemyPawn=false;
      for(let row=0;row<8;row++) {
        const unit=p.board[row*16+file];
        if(unit===(c==='w'?'P':'p'))ownPawn=true;
        if(unit===(c==='w'?'p':'P'))enemyPawn=true;
      }
      if(!ownPawn)openApproaches+=enemyPawn?1:0.65;
    }
    let shelter=0;
    const forward=c==='w'?-1:1;
    for(let df=-1;df<=1;df++) {
      const file=kf+df,row=kr+forward;
      if(file<0||file>7||row<0||row>7)continue;
      if(p.board[row*16+file]!== (c==='w'?'P':'p'))shelter++;
    }
    const phaseScale=phase/24;
    const danger=(zonePressure*2.2+openApproaches*5+shelter*2.5)*phaseScale;
    score-=sign*Math.min(105,Math.round(danger));
  }
  const side=p.turn, k=kingSquare(p,enemy(side));
  if(k>=0) {
    let pressure=0;
    for(const m of pseudo(p,true)) if(Math.abs((m.to&7)-(k&7))<=2 && Math.abs((m.to>>4)-(k>>4))<=2) pressure+=3;
    score+=(side==='w'?1:-1)*Math.min(18,pressure)*phase/24;
  }
  // Goal-conditioned evaluation is deliberately small. It rewards progress
  // against the immutable root snapshot, but cannot outweigh material or tactics.
  if(strategicGoalEvalTargets) {
    for(const side of ['w','b']) {
      const targets=strategicGoalEvalTargets[side];
      if(!targets)continue;
      const sign=side==='w'?1:-1;
      if(targets.developMinors)
        score+=sign*(developed[side]/4-targets.developMinors.baseline)*targets.developMinors.weight;
      if(targets.contestCenter)
        score+=sign*(centralPawns[side].length/2-targets.contestCenter.baseline)*targets.contestCenter.weight;
      if(targets.castleKing) {
        const king=kingSquare(p,side),homeRank=side==='w'?7:0;
        const castled=king>=0&&(king>>4)===homeRank&&((king&7)===2||(king&7)===6);
        score+=sign*((castled?1:0)-targets.castleKing.baseline)*targets.castleKing.weight;
      }
      if(targets.occupyOutpost)
        score+=sign*(Math.min(1,(plans[side].outposts||0)/22)-targets.occupyOutpost.baseline)*targets.occupyOutpost.weight;
      if(targets.activateRooks) {
        const progress=Math.min(1,plans[side].rooks?plans[side].openRookFiles/plans[side].rooks:0);
        score+=sign*(progress-targets.activateRooks.baseline)*targets.activateRooks.weight;
      }
      if(targets.improveCenterControl)
        score+=sign*(Math.min(1,plans[side].centerControl/3)-targets.improveCenterControl.baseline)*targets.improveCenterControl.weight;
      if(targets.gainSpace)
        score+=sign*(Math.min(1,plans[side].space/4)-targets.gainSpace.baseline)*targets.gainSpace.weight;
      if(targets.advancePassedPawn&&endgamePlans) {
        const squares=endgamePlans[side].passedPawns;
        let progress=0;
        if(squares.length) {
          let advanceTotal=0;
          for(const square of squares)advanceTotal+=side==='w'?Number(square[1])-1:8-Number(square[1]);
          progress=Math.min(1,advanceTotal/(squares.length*6));
        }
        score+=sign*(progress-targets.advancePassedPawn.baseline)*targets.advancePassedPawn.weight;
      }
      if(targets.activateKing&&endgamePlans) {
        const progress=Math.max(0,Math.min(1,endgamePlans[side].kingActivity/12));
        score+=sign*(progress-targets.activateKing.baseline)*targets.activateKing.weight;
      }
      if(targets.createPasser&&endgamePlans) {
        const progress=Math.min(1,endgamePlans[side].passedPawns.length/2);
        score+=sign*(progress-targets.createPasser.baseline)*targets.createPasser.weight;
      }
    }
  }
  return p.turn==='w'?score:-score;
}
const MATE=30000;
function scoreToTT(score,ply=0) {
  if(score>MATE-1000)return score+ply;
  if(score<-MATE+1000)return score-ply;
  return score;
}
function scoreFromTT(score,ply=0) {
  if(score>MATE-1000)return score-ply;
  if(score<-MATE+1000)return score+ply;
  return score;
}
function hash(p) {
  // Halfmove clock affects the 50-move draw rule, so it belongs in the TT key.
  return p.board.join('')+' '+p.turn+' '+p.castle+' '+p.ep+' '+p.half;
}
const TT_MAX_ENTRIES=50000;
function storeTT(tt,key,entry) {
  // Preserve a deeper result when a reduced/shallow search reaches the same
  // position. At equal depth, an exact score is more useful than a bound.
  const previous=tt.get(key);
  if(previous) {
    if(previous.depth>entry.depth)return;
    if(previous.depth===entry.depth && previous.flag==='exact' && entry.flag!=='exact') {
      // Refresh its FIFO position without weakening the stored information.
      tt.delete(key);
      tt.set(key,previous);
      return;
    }
    tt.delete(key);
  }
  tt.set(key,entry);
  if(tt.size>TT_MAX_ENTRIES) tt.delete(tt.keys().next().value);
}
function hasNullMoveMaterial(p) {
  let minors=0;
  for(let i=0;i<128;i++) {
    if(!inside(i)){i+=7;continue;}
    const pc=p.board[i];
    if(pc==='.'||colorOf(pc)!==p.turn) continue;
    const type=pc.toLowerCase();
    if(type==='q'||type==='r') return true;
    if(type==='b'||type==='n') minors++;
  }
  return minors>=2;
}
function makeNull(p) {
  const n=clone(p);
  n.turn=enemy(p.turn);
  n.ep=-1;
  n.half=p.half+1;
  return n;
}
function searchTick(ctx) {
  // Enforce the node ceiling before incrementing. The old code counted the
  // rejected tick and reported maxNodes + 1 even though that node was not searched.
  if(ctx.nodes >= ctx.maxNodes) throw new Error('WGE_SEARCH_LIMIT');
  ctx.nodes++;
  if(ctx.onProgress && (ctx.nodes===1 || (ctx.nodes & 511)===0)) {
    ctx.onProgress({nodes:ctx.nodes,depth:ctx.depth||0});
  }
  // Check the wall-clock budget every 128 nodes rather than every 1024.
  // Expensive move generation/evaluation can otherwise overshoot short limits
  // by a noticeable amount before the search notices its deadline.
  if((ctx.nodes & 127) === 0 && Date.now() >= ctx.deadline) {
    throw new Error('WGE_SEARCH_LIMIT');
  }
}
function repetitionKey(p) {
  // FIDE repetition identity excludes move counters; retain castling rights
  // and en-passant only when a pawn could actually capture en-passant.
  let ep=-1;
  if(p.ep>=0) {
    const sourceRow=p.ep>>4;
    const pawnRow=sourceRow+(p.turn==='w'?1:-1);
    const capturedSquare=p.ep+(p.turn==='w'?16:-16);
    for(const df of [-1,1]) {
      const from=pawnRow*16+(p.ep&7)+df;
      if(!inside(from)||p.board[from]!==(p.turn==='w'?'P':'p')||
         p.board[capturedSquare] !== (p.turn==='w'?'p':'P'))continue;
      // FIDE repetition identity includes the en-passant square only when
      // an en-passant capture is actually legal, not merely geometrically
      // available. A pinned pawn cannot create a distinct position identity.
      const after=make(p,{from,to:p.ep,promo:null,flags:'ep'});
      if(!inCheck(after,p.turn)){ep=p.ep;break;}
    }
  }
  return p.board.join('')+' '+p.turn+' '+p.castle+' '+ep;
}
function gameStatus(fen, history=[]) {
  const p=typeof fen==='string'?position(fen):clone(fen);
  const moves=legal(p), checked=inCheck(p);
  if(!moves.length) {
    if(checked)return {status:'checkmate',terminal:true,winner:enemy(p.turn),reason:'checkmate',claimableDraws:[],repetitionCount:1,halfmoveClock:p.half};
    return {status:'stalemate',terminal:true,winner:null,reason:'stalemate',claimableDraws:[],repetitionCount:1,halfmoveClock:p.half};
  }
  if(insufficientMaterial(p))return {status:'draw',terminal:true,winner:null,reason:'insufficient-material',claimableDraws:[],repetitionCount:1,halfmoveClock:p.half};
  const key=repetitionKey(p);
  let repetitions=1;
  for(const previousFen of history) {
    const previous=typeof previousFen==='string'?position(previousFen):clone(previousFen);
    if(repetitionKey(previous)===key)repetitions++;
  }
  if(repetitions>=5)return {status:'draw',terminal:true,winner:null,reason:'fivefold-repetition',claimableDraws:[],repetitionCount:repetitions,halfmoveClock:p.half};
  if(p.half>=150)return {status:'draw',terminal:true,winner:null,reason:'seventy-five-move-rule',claimableDraws:[],repetitionCount:repetitions,halfmoveClock:p.half};
  const claimableDraws=[];
  if(repetitions>=3)claimableDraws.push('threefold-repetition');
  if(p.half>=100)claimableDraws.push('fifty-move-rule');
  return {status:'ongoing',terminal:false,winner:null,reason:null,claimableDraws,repetitionCount:repetitions,halfmoveClock:p.half};
}
function withRepetitionGuard(p,ctx,run) {
  const key=repetitionKey(p), count=ctx.pathCounts.get(key)||0;
  // A second occurrence on the current search path is treated as a draw
  // heuristic, preventing the engine from endlessly shuffling into a cycle.
  if(count>=2) { ctx.repetitionHits++; return 0; }
  ctx.pathCounts.set(key,count+1);
  try { return run(); }
  finally {
    if(count)ctx.pathCounts.set(key,count);
    else ctx.pathCounts.delete(key);
  }
}
function threatSeverity(risk) {
  return risk==='hanging'?4:risk==='overloaded'?3:risk==='pressured'?2:risk==='contested'?1:0;
}
function hasPotentialValuableAttack(p,side) {
  const foe=enemy(side);
  for(let square=0;square<128;square++) {
    if(!inside(square)){square+=7;continue;}
    const piece=p.board[square];
    if(piece==='.'||colorOf(piece)!==side||piece.toLowerCase()==='p'||piece.toLowerCase()==='k')continue;
    if((VALUES[piece.toLowerCase()]||0)<300)continue;
    if(attackersTo(p,square,foe).length)return true;
  }
  return false;
}
function resolvesExistingValuableThreat(before,after,move,side,beforeItems=[]) {
  if(!beforeItems.length)return 0;
  const key=side==='w'?'white':'black';
  const afterItems=analyzeDefensiveIntegrity(after,side)[key]?.vulnerable||[];
  const from=sqName(move.from),to=sqName(move.to);
  let bestImprovement=0;
  for(const item of beforeItems) {
    const severity=threatSeverity(item.risk);
    if(severity<2)continue;
    const target=item.square===from?to:item.square;
    const next=afterItems.find(candidate=>candidate.square===target);
    const improvement=severity-(next?threatSeverity(next.risk):0);
    bestImprovement=Math.max(bestImprovement,improvement);
  }
  return bestImprovement;
}
function quiescence(p,alpha,beta,ply=0,ctx,absolutePly=0) {
  return withRepetitionGuard(p,ctx,()=>quiescenceNode(p,alpha,beta,ply,ctx,absolutePly));
}
function quiescenceNode(p,alpha,beta,ply=0,ctx,absolutePly=0) {
  searchTick(ctx);
  const checked=inCheck(p);
  // Terminal positions take precedence over move-count draws.
  const allLegal=legal(p);
  if(!allLegal.length)return checked?-MATE+absolutePly:0;
  if(insufficientMaterial(p)||p.half>=150)return 0;
  const canClaimFifty=p.half>=100;
  // Apply goal progress once at the entry to each quiescence leaf. Recursive
  // tactical continuations use neutral evaluation to keep qsearch inexpensive.
  const goalEvalTargets=ply===0?ctx?.strategicGoalEvalTargets:null;
  const stand=evaluate(p,goalEvalTargets);
  if(canClaimFifty)alpha=Math.max(alpha,0);
  if(!checked){
    const baseline=canClaimFifty?Math.max(0,stand):stand;
    if(baseline>=beta) {
      // A stand-pat cutoff must not hide a one-move checkmate. This matters
      // most in lost positions: a large material advantage can otherwise
      // cause q-search to return before it even tests a forcing mate.
      for(const move of allLegal) {
        const child=make(p,move);
        if(!inCheck(child,child.turn))continue;
        if(!legal(child).length)return MATE-absolutePly-1;
      }
      return beta;
    }
    if(baseline>alpha)alpha=baseline;
  }
  // Never stand pat while in check. At the hard q-search limit, resolve the
  // check with one legal evasion before returning a static leaf score.
  if(ply>=12) {
    if(!checked)return alpha;
    let best=canClaimFifty?0:-Infinity;
    for(const m of allLegal) {
      const child=make(p,m), replies=legal(child);
      const score=!replies.length?(inCheck(child)?MATE-absolutePly-1:0):-evaluate(child,goalEvalTargets);
      best=Math.max(best,score);
    }
    return best;
  }
  // Quiescence includes captures/promotions, checks and a tightly bounded
  // set of quiet forcing moves. A zwischenzug that attacks a queen/rook or
  // deflects its sole defender must not disappear merely because it is quiet.
  let candidates=allLegal;
  if(!checked) {
    const forcing=[],captures=[],defensiveCandidates=[];
    let intermezzoCount=0,defenseInspections=0;
    const potentialThreat=ply<3&&hasPotentialValuableAttack(p,p.turn);
    const existingThreats=potentialThreat?
      (analyzeDefensiveIntegrity(p,p.turn)[p.turn==='w'?'white':'black']?.vulnerable||[]):[];
    if(potentialThreat)ctx.quiescenceDefenseAudits=(ctx.quiescenceDefenseAudits||0)+1;
    const threatenedSquares=existingThreats.filter(item=>threatSeverity(item.risk)>=2);
    const hasExistingValuableThreat=threatenedSquares.length>0;
    // The threatened-piece/attacker relationships are position-wide and do
    // not change between candidate moves. Build them once per q-node.
    const intermezzoSources=exchangeIntermezzoSources(p,p.turn);
    const quietMoves=hasExistingValuableThreat?
      allLegal.filter(move=>p.board[move.to]==='.'&&move.flags!=='ep'&&!move.promo):[];
    // Inspect a bounded, threat-aware sample. Moving the threatened piece is
    // considered first; the best three improvements are retained, not merely
    // the first three legal moves encountered.
    quietMoves.sort((a,b)=>{
      const aThreatened=threatenedSquares.some(item=>item.square===sqName(a.from))?1:0;
      const bThreatened=threatenedSquares.some(item=>item.square===sqName(b.from))?1:0;
      return bThreatened-aThreatened;
    });
    if(hasExistingValuableThreat&&ply<3) {
      for(const move of quietMoves) {
        if(defenseInspections>=16)break;
        defenseInspections++;
        const child=make(p,move);
        if(inCheck(child,enemy(p.turn)))continue;
        const improvement=resolvesExistingValuableThreat(p,child,move,p.turn,existingThreats);
        if(improvement>0)defensiveCandidates.push({move,improvement});
      }
      defensiveCandidates.sort((a,b)=>b.improvement-a.improvement||
        uci(a.move).localeCompare(uci(b.move)));
      const selectedDefenses=defensiveCandidates.slice(0,3);
      ctx.quiescenceDefenseMaxInspectionsPerNode=Math.max(ctx.quiescenceDefenseMaxInspectionsPerNode||0,defenseInspections);
      ctx.quiescenceDefenseMaxMovesPerNode=Math.max(ctx.quiescenceDefenseMaxMovesPerNode||0,selectedDefenses.length);
      for(const candidate of selectedDefenses) {
        forcing.push(candidate.move);
        ctx.quiescenceDefenseMoves=(ctx.quiescenceDefenseMoves||0)+1;
        if(!ctx.quiescenceDefenseSamples)ctx.quiescenceDefenseSamples=[];
        if(ctx.quiescenceDefenseSamples.length<24)
          ctx.quiescenceDefenseSamples.push({move:uci(candidate.move),improvement:candidate.improvement,
            threats:threatenedSquares.map(item=>({square:item.square,piece:item.piece,risk:item.risk}))});
      }
      ctx.quiescenceDefenseInspections=(ctx.quiescenceDefenseInspections||0)+defenseInspections;
    }
    for(const move of allLegal) {
      const capture=p.board[move.to]!=='.'||move.flags==='ep'||!!move.promo;
      if(capture) { captures.push(move); continue; }
      if(ply>=3)continue;
      const child=make(p,move);
      if(inCheck(child,enemy(p.turn))) { forcing.push(move); continue; }
      if(defensiveCandidates.some(candidate=>candidate.move.from===move.from&&candidate.move.to===move.to))continue;
      // Quiet intermezzos can attack the very pawn/minor/major piece that
      // currently threatens one of our valuable pieces. Search must be allowed
      // to test this tempo before resuming the exchange sequence.
      if(intermezzoCount<2) {
        const targets=exchangeIntermezzoTargets(p,child,p.turn,intermezzoSources);
        if(targets.length) {
          forcing.push(move);
          intermezzoCount++;
          ctx.quiescenceIntermezzoMoves=(ctx.quiescenceIntermezzoMoves||0)+1;
          if(!ctx.quiescenceIntermezzoSamples)ctx.quiescenceIntermezzoSamples=[];
          if(ctx.quiescenceIntermezzoSamples.length<24)
            ctx.quiescenceIntermezzoSamples.push({move:uci(move),targets});
          continue;
        }
      }
      // Keep other quiet threat expansion bounded: full search decides
      // whether these tactical ideas work.
      if(forcing.length<4 &&
        (createsForcingThreat(p,child,p.turn)||deflectionTargets(p,child,p.turn).length>0)) {
        forcing.push(move);
        ctx.quiescenceThreatMoves=(ctx.quiescenceThreatMoves||0)+1;
      }
    }
    candidates=[...captures,...forcing];
  }
  candidates=orderMoves(p,candidates,ctx,Math.min(ply,ctx.killers.length-1),null,true);
  for(const m of candidates) {
    const child=make(p,m);
    const isCapture=p.board[m.to]!=='.'||m.flags==='ep';
    // Conservative delta + legal-SEE pruning. Never prune while in check,
    // on promotions, or when the capture itself gives check.
    if(!checked&&isCapture&&!m.promo&&!inCheck(child,child.turn)) {
      const victim=m.flags==='ep'?(p.turn==='w'?'p':'P'):p.board[m.to];
      const victimValue=victim==='.'?0:VALUES[victim.toLowerCase()];
      if(stand+victimValue+120<alpha) {
        const exchange=legalStaticExchange(p,m);
        if(exchange < -150) {
          ctx.quiescenceSeePruned=(ctx.quiescenceSeePruned||0)+1;
          if(!ctx.quiescenceSeeSamples)ctx.quiescenceSeeSamples=[];
          if(ctx.quiescenceSeeSamples.length<24)
            ctx.quiescenceSeeSamples.push({move:uci(m),see:exchange,victimValue,
              standPat:stand,alpha});
          continue;
        }
      }
    }
    const score=-quiescence(child,-beta,-alpha,ply+1,ctx,absolutePly+1);
    if(score>=beta)return beta; if(score>alpha)alpha=score;
  }
  return alpha;
}
function moveId(m) { return m.from*128+m.to; }
function pieceAttacksSquare(board,from,to,pc) {
  const type=pc.toLowerCase(), delta=to-from, df=(to&7)-(from&7), dr=(to>>4)-(from>>4);
  if(type==='p') return Math.abs(df)===1 && dr===(pc==='P'?-1:1);
  if(type==='n') return KNIGHT.includes(delta);
  if(type==='k') return KING.includes(delta);
  let dirs=type==='b'?BISHOP:type==='r'?ROOK:[...BISHOP,...ROOK];
  for(const d of dirs) {
    for(let sq=from+d;inside(sq);sq+=d) {
      if(sq===to) return true;
      if(board[sq]!=='.') break;
    }
  }
  return false;
}
function leastAttacker(board,target,side) {
  let best=-1, bestValue=Infinity;
  for(let from=0;from<128;from++) {
    if(!inside(from)){from+=7;continue;}
    const pc=board[from];
    if(pc==='.' || colorOf(pc)!==side || !pieceAttacksSquare(board,from,target,pc)) continue;
    const value=VALUES[pc.toLowerCase()];
    if(value<bestValue){best=from;bestValue=value;}
  }
  return best;
}
// Static Exchange Evaluation: estimates the material balance of a capture
// by replaying the least-valuable-attacker sequence on the target square.
function see(p,m) {
  const moving=p.board[m.from];
  let victim=m.flags==='ep'?(p.turn==='w'?'p':'P'):p.board[m.to];
  if(victim==='.' && !m.promo) return 0;
  const board=p.board.slice();
  const gains=[victim==='.'?0:VALUES[victim.toLowerCase()]];
  if(m.promo) gains[0]+=VALUES[m.promo]-VALUES.p;
  board[m.from]='.';
  if(m.flags==='ep') board[m.to+(p.turn==='w'?16:-16)]='.';
  board[m.to]=m.promo?(p.turn==='w'?m.promo.toUpperCase():m.promo):moving;
  let occupant=board[m.to], side=enemy(p.turn), depth=0;
  while(depth<30) {
    const from=leastAttacker(board,m.to,side);
    if(from<0) break;
    depth++;
    gains[depth]=VALUES[occupant.toLowerCase()]-gains[depth-1];
    const attacker=board[from];
    board[from]='.';
    board[m.to]=attacker;
    occupant=attacker;
    side=enemy(side);
  }
  while(depth>0) {
    gains[depth-1]=-Math.max(-gains[depth-1],gains[depth]);
    depth--;
  }
  return gains[0];
}
// Legal-move SEE for selective quiescence pruning. Every recapture is generated
// legally, so pinned attackers and illegal king captures cannot falsely justify
// throwing away a capture.
// Bounded minimax SEE. Unlike the old least-attacker line, this explores
// alternative legal recaptures and lets each side decline an unfavourable
// continuation. This matters when several pieces attack the same square.
function legalExchangeContinuation(p,target,occupantValue,depth,budget) {
  if(depth>=8||budget.nodes>=budget.limit)return 0;
  const checked=inCheck(p);
  let recaptures;
  if(checked) {
    const moves=legal(p);
    // If a non-target evasion exists, the exchange is interrupted.
    if(moves.some(move=>move.to!==target))return 0;
    recaptures=moves.filter(move=>move.to===target);
  } else {
    // In ordinary positions only pseudo moves to the exchange square matter.
    // Validate those moves individually instead of generating every legal move.
    recaptures=pseudo(p).filter(move=>move.to===target)
      .filter(move=>!inCheck(make(p,move),p.turn));
  }
  if(!recaptures.length)return 0;
  let best=checked?-Infinity:0;
  for(const reply of recaptures) {
    if(budget.nodes>=budget.limit)break;
    budget.nodes++;
    const promotionGain=reply.promo?VALUES[reply.promo]-VALUES.p:0;
    const immediate=occupantValue+promotionGain;
    const child=make(p,reply),nextOccupant=child.board[target];
    const future=legalExchangeContinuation(child,target,VALUES[nextOccupant.toLowerCase()],depth+1,budget);
    const net=immediate-future;
    if(net>best)best=net;
  }
  return Number.isFinite(best)?Math.max(0,best):0;
}
function legalStaticExchange(p,move,nodeLimit=24) {
  const victim=move.flags==='ep'?(p.turn==='w'?'p':'P'):p.board[move.to];
  if(victim==='.'&&!move.promo)return 0;
  const initial=(victim==='.'?0:VALUES[victim.toLowerCase()])+
    (move.promo?VALUES[move.promo]-VALUES.p:0);
  const after=make(p,move),occupant=after.board[move.to];
  if(occupant==='.')return initial;
  const budget={nodes:0,limit:Math.max(8,Math.min(64,nodeLimit))};
  const reply=legalExchangeContinuation(after,move.to,VALUES[occupant.toLowerCase()],0,budget);
  return initial-reply;
}
// Cheaper legal greedy SEE for ordering/extension heuristics. The deeper
// branching minimax evaluator is reserved for quiescence pruning decisions.
function legalStaticExchangeGreedy(p,move) {
  const victim=move.flags==='ep'?(p.turn==='w'?'p':'P'):p.board[move.to];
  if(victim==='.'&&!move.promo)return 0;
  let gain=(victim==='.'?0:VALUES[victim.toLowerCase()])+
    (move.promo?VALUES[move.promo]-VALUES.p:0);
  let current=make(p,move),occupant=current.board[move.to],depth=0;
  const gains=[gain];
  while(depth<12) {
    const recaptures=pseudo(current).filter(reply=>reply.to===move.to)
      .filter(reply=>!inCheck(make(current,reply),current.turn));
    if(!recaptures.length)break;
    recaptures.sort((a,b)=>VALUES[current.board[a.from].toLowerCase()]-
      VALUES[current.board[b.from].toLowerCase()]);
    const reply=recaptures[0],promotionGain=reply.promo?VALUES[reply.promo]-VALUES.p:0;
    depth++;
    gains[depth]=VALUES[occupant.toLowerCase()]-gains[depth-1]+promotionGain;
    current=make(current,reply);
    occupant=current.board[move.to];
  }
  while(depth>0){gains[depth-1]=-Math.max(-gains[depth-1],gains[depth]);depth--;}
  return gains[0];
}
// Evaluate whether a move leaves the moved piece available for a profitable
// capture. Search then decides whether the resulting position compensates.
function sacrificeExposure(p,m) {
  const child=make(p,m);
  const moved=child.board[m.to];
  if(moved==='.' || moved.toLowerCase()==='p' || moved.toLowerCase()==='k') return null;
  let best=null;
  for(const reply of legal(child)) {
    if(reply.to!==m.to) continue;
    const gain=legalStaticExchangeGreedy(child,reply);
    if(gain>0 && (!best || gain>best.gain))
      best={gain,piece:moved.toLowerCase(),reply:uci(reply)};
  }
  return best;
}
function materialFor(p,side) {
  let total=0;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc!=='.' && colorOf(pc)===side) total+=VALUES[pc.toLowerCase()];
  }
  return total;
}
function classifySacrifice(exposure,score,baseline,actualLoss=0) {
  if(!exposure) return {label:'normal',sacrificeCp:0,compensationCp:null,materialLossCp:actualLoss};
  const compensation=score-baseline+exposure.gain;
  const preserved=score>=baseline-20;
  let label='dubious-sacrifice';
  // Brilliant is reserved for an actually accepted material sacrifice:
  // the opponent's best reply must take at least a minor piece, and the
  // follow-up search must retain essentially all of the pre-move evaluation.
  if(exposure.gain>=300 && actualLoss>=300 && preserved) label='brilliant-candidate';
  else if(actualLoss>=200 && score<baseline-150) label='blunder';
  else if(score>=baseline-60) label='sound-sacrifice';
  return {label,sacrificeCp:exposure.gain,materialLossCp:actualLoss,compensationCp:compensation,
    exposedPiece:exposure.piece,opponentCapture:exposure.reply,
    searchVsBaselineCp:score-baseline};
}
function rememberQuiet(ctx,m,ply,depth,side) {
  if(!ctx || !m || ply>=ctx.killers.length) return;
  const id=moveId(m), killers=ctx.killers[ply];
  if(killers[0]!==id){killers[1]=killers[0];killers[0]=id;}
  const index=(side==='w'?0:1)*16384+id;
  ctx.history[index]=Math.min(200000,ctx.history[index]+depth*depth);
}
function cctNewThreatTargets(before,after,side) {
  const foe=enemy(side), targets=[];
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=after.board[sq];
    if(pc==='.'||colorOf(pc)!==foe)continue;
    const type=pc.toLowerCase(), value=VALUES[type]||0;
    if(type==='k'||value<300)continue;
    // A threat is new only when this square was not already attacked.
    // The full search verifies whether the target can actually be won.
    if(!attacked(before,sq,side)&&attacked(after,sq,side))
      targets.push({square:sq,value,attacker:leastAttacker(after.board,sq,side)});
  }
  return targets;
}
function cctExposurePenalty(before,after,side) {
  const foe=enemy(side);
  let penalty=0;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=after.board[sq];
    if(pc==='.'||colorOf(pc)!==side)continue;
    const type=pc.toLowerCase(), value=VALUES[type]||0;
    if(type==='p'||type==='k'||value<300||!attacked(after,sq,foe))continue;
    const wasAttacked=before.board[sq]===pc&&attacked(before,sq,foe);
    const defended=attacked(after,sq,side);
    const attacker=leastAttacker(after.board,sq,foe);
    if(attacker<0)continue;
    const attackerValue=VALUES[after.board[attacker].toLowerCase()];
    // An existing threat is still live until it is actually neutralized.
    // Do not discount it just because the piece was already under attack.
    let risk=0;
    if(!defended)risk=value>=900?19000:value>=500?13500:8500;
    else if(attackerValue<value)risk=value>=900?9000:value>=500?6500:3500;
    if(wasAttacked)risk=Math.max(risk,defended?4500:8500);
    penalty+=risk;
  }
  return Math.min(30000,penalty);
}
function defensiveCounterThreats(p,side=p.turn) {
  const foe=enemy(side), threats=[];
  for(let from=0;from<128;from++) {
    if(!inside(from)){from+=7;continue;}
    const pc=p.board[from];
    if(pc==='.'||colorOf(pc)!==side)continue;
    const type=pc.toLowerCase(), value=VALUES[type]||0;
    if(value<300||!attacked(p,from,foe))continue;
    const pressureSource=leastAttacker(p.board,from,foe);
    for(let target=0;target<128;target++) {
      if(!inside(target)){target+=7;continue;}
      const victim=p.board[target];
      if(victim==='.'||colorOf(victim)!==foe)continue;
      const targetType=victim.toLowerCase(), targetValue=VALUES[targetType]||0;
      if(targetValue<500||!pieceAttacksSquare(p.board,from,target,pc))continue;
      threats.push({defender:sqName(from),piece:type,pressureSource:pressureSource>=0?sqName(pressureSource):null,
        target:sqName(target),targetPiece:targetType,targetDefended:attacked(p,target,foe)});
    }
  }
  return threats;
}
function activeDefenseCounterThreatBonus(before,after,side) {
  const foe=enemy(side);
  let bonus=0, pressured=0, counterattacked=0, unresolved=0;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=before.board[sq];
    if(pc==='.'||colorOf(pc)!==side)continue;
    const value=VALUES[pc.toLowerCase()]||0;
    if(value<300||!attacked(before,sq,foe))continue;
    pressured++;
    // A counterattack is not a defence while the original attacker can
    // still take the same piece. Track continuity of the old threat.
    const stillPressured=after.board[sq]===pc&&attacked(after,sq,foe);
    if(stillPressured)unresolved++;
    for(let attacker=0;attacker<128;attacker++) {
      if(!inside(attacker)){attacker+=7;continue;}
      const enemyPiece=before.board[attacker];
      if(enemyPiece==='.'||colorOf(enemyPiece)!==foe||
         !pieceAttacksSquare(before.board,attacker,sq,enemyPiece))continue;
      if(after.board[attacker]!==enemyPiece||!attacked(after,attacker,side))continue;
      if(!attacked(before,attacker,side)) {
        // Only reward the counterattack if it actually removes the old
        // pressure, or if it gives check and forces an immediate reply.
        if(stillPressured&&!inCheck(after,foe))continue;
        const attackerValue=VALUES[enemyPiece.toLowerCase()]||0;
        bonus+=attackerValue>=900?3200:attackerValue>=500?2400:1400;
        counterattacked++;
      }
    }
  }
  const checkingCounter=counterattacked&&inCheck(after,foe);
  if(checkingCounter)bonus+=1800;
  return {bonus:Math.min(9000,bonus),pressured,counterattacked,unresolved};
}

function kingZoneAttackCount(p,side) {
  const king=kingSquare(p,side);
  if(king<0)return 0;
  const foe=enemy(side),row=king>>4,file=king&7;
  let count=0;
  for(let dr=-1;dr<=1;dr++)for(let df=-1;df<=1;df++) {
    const r=row+dr,f=file+df;
    if(r<0||r>7||f<0||f>7)continue;
    if(attacked(p,r*16+f,foe))count++;
  }
  return count;
}

function cctMoveOrderBonus(before,after,side) {
  const threats=cctNewThreatTargets(before,after,side);
  let bonus=0;
  for(const threat of threats) {
    // Queen/rook threats matter most; minor-piece threats remain useful
    // ordering signals, never proof that material is won.
    bonus+=threat.value>=900?10500:threat.value>=500?7000:3500;
  }
  // When a valuable friendly unit is under attack, prefer a forcing reply
  // against the attacker over a purely passive move, provided the move does
  // not simply hang another piece. Search remains the final judge.
  bonus+=activeDefenseCounterThreatBonus(before,after,side).bonus;
  // Reward moves that actually remove pressure from valuable friendly units.
  let relieved=0;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=before.board[sq];
    if(pc==='.'||colorOf(pc)!==side)continue;
    const value=VALUES[pc.toLowerCase()]||0;
    if(value<300||after.board[sq]!==pc)continue;
    if(attacked(before,sq,enemy(side))&&!attacked(after,sq,enemy(side)))relieved+=1;
  }
  bonus+=Math.min(2,relieved)*4500;
  // Defensive Integrity System: order moves that do not worsen the king's
  // immediate 3x3 danger zone. This is an ordering penalty, not a hard ban:
  // the full search may still choose a forcing attack or sound sacrifice.
  const kingPressureDelta=kingZoneAttackCount(after,side)-kingZoneAttackCount(before,side);
  const kingRisk=Math.max(0,kingPressureDelta)*1800;
  return bonus-cctExposurePenalty(before,after,side)-kingRisk;
}

function defensiveStructureProfile(p,side) {
  const foe=enemy(side),pieces=[],defendedBy=new Map(),soleDependencies=[];
  const ownPins=pinnedRayMap(p,side),enemyPins=pinnedRayMap(p,foe);
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc==='.'||colorOf(pc)!==side||pc.toLowerCase()==='k')continue;
    const defenders=legalDefendersOf(p,sq,side,ownPins);
    const attackers=legalAttackersTo(p,sq,foe,enemyPins);
    const item={square:sqName(sq),piece:pc.toLowerCase(),
      value:VALUES[pc.toLowerCase()]||0,defenders,attackers,
      attacked:attackers.length>0};
    pieces.push(item);
    for(const defender of defenders) {
      if(!defendedBy.has(defender.square))
        defendedBy.set(defender.square,{square:defender.square,piece:defender.piece,targets:[],criticalTargets:[]});
      const node=defendedBy.get(defender.square);
      node.targets.push(item.square);
      if(attackers.length&&defenders.length===1)node.criticalTargets.push({
        square:item.square,piece:item.piece,value:item.value
      });
    }
    if(attackers.length&&defenders.length===1)
      soleDependencies.push({target:item.square,piece:item.piece,
        value:item.value,defender:defenders[0].square,defenderPiece:defenders[0].piece,
        attackers});
  }
  const overloadedDefenders=[...defendedBy.values()]
    .filter(item=>item.criticalTargets.length>=2)
    .map(item=>({...item,load:item.criticalTargets.reduce((sum,x)=>sum+x.value,0)}))
    .sort((a,b)=>b.load-a.load);
  const mutualSupportPairs=[];
  for(let i=0;i<pieces.length;i++)for(let j=i+1;j<pieces.length;j++) {
    const a=pieces[i],b=pieces[j];
    if(a.defenders.some(x=>x.square===b.square)&&
       b.defenders.some(x=>x.square===a.square))
      mutualSupportPairs.push({a:a.square,b:b.square,aPiece:a.piece,bPiece:b.piece});
  }
  const latentLineThreats=[];
  const sliderDirs={r:ROOK,b:BISHOP,q:[...ROOK,...BISHOP]};
  for(let from=0;from<128;from++) {
    if(!inside(from)){from+=7;continue;}
    const slider=p.board[from];
    if(slider==='.'||colorOf(slider)!==foe||!sliderDirs[slider.toLowerCase()])continue;
    for(const dir of sliderDirs[slider.toLowerCase()]) {
      let blocker=null;
      for(let sq=from+dir;inside(sq);sq+=dir) {
        const pc=p.board[sq];
        if(pc==='.')continue;
        if(!blocker) {
          if(colorOf(pc)!==side)break;
          blocker={square:sqName(sq),piece:pc.toLowerCase()};
          continue;
        }
        if(colorOf(pc)===side&&(pc.toLowerCase()==='k'||(VALUES[pc.toLowerCase()]||0)>=300)) {
          latentLineThreats.push({attacker:sqName(from),attackerPiece:slider.toLowerCase(),
            blocker,target:sqName(sq),targetPiece:pc.toLowerCase(),
            targetValue:VALUES[pc.toLowerCase()]||0});
        }
        break;
      }
    }
  }
  const overloadedRisk=overloadedDefenders.reduce((sum,item)=>
    sum+Math.min(180,Math.round(item.load*0.18)),0);
  const lineRisk=latentLineThreats.reduce((sum,item)=>
    sum+(item.targetPiece==='k'?450:Math.min(220,Math.round(item.targetValue*0.22))),0);
  const supportCredit=mutualSupportPairs.length*14;
  return {side,overloadedDefenders,soleDependencies,mutualSupportPairs,
    latentLineThreats,overloadedRisk,lineRisk,supportCredit,
    structuralRisk:Math.max(0,overloadedRisk+lineRisk-supportCredit)};
}
function compareDefensiveStructures(before,after) {
  const afterKeys=new Set(after.overloadedDefenders.map(x=>x.square+':'+x.piece));
  const departedKeyDefenders=before.overloadedDefenders.filter(x=>
    !afterKeys.has(x.square+':'+x.piece));
  const beforePairs=new Set(before.mutualSupportPairs.map(x=>[x.a,x.b].sort().join(':')));
  const lostMutualSupport=before.mutualSupportPairs.filter(x=>
    !after.mutualSupportPairs.some(y=>[y.a,y.b].sort().join(':')===[x.a,x.b].sort().join(':')));
  const beforeLines=new Set(before.latentLineThreats.map(x=>
    [x.attacker,x.blocker.square,x.target].join(':')));
  const newlyOpenedLines=after.latentLineThreats.filter(x=>
    !beforeLines.has([x.attacker,x.blocker.square,x.target].join(':')));
  return {departedKeyDefenders,lostMutualSupport,newlyOpenedLines,
    riskDelta:Math.max(0,after.structuralRisk-before.structuralRisk)};
}
function defensiveStructureMoveAudit(before,after,side) {
  const prior=defensiveStructureProfile(before,side);
  const next=defensiveStructureProfile(after,side);
  const delta=compareDefensiveStructures(prior,next);
  const lostSupport=delta.lostMutualSupport.length;
  const openedLines=delta.newlyOpenedLines.length;
  const lostKeyDefenders=delta.departedKeyDefenders.length;
  const penalty=Math.min(18000,lostKeyDefenders*2600+openedLines*2200+
    lostSupport*900+Math.min(5,delta.riskDelta)*650);
  return {penalty,lostKeyDefenders,openedLines,lostSupport,riskDelta:delta.riskDelta,
    details:{departedKeyDefenders:delta.departedKeyDefenders,
      newlyOpenedLines:delta.newlyOpenedLines,lostMutualSupport:delta.lostMutualSupport}};
}
function prophylacticThreatForecast(p,side) {
  // p.turn must be the opponent: forecast their next move before it happens.
  if(p.turn!==enemy(side))return {side,replyCount:0,examinedReplies:0,
    risk:0,worstReply:null,threats:[],truncated:false};
  const replies=legal(p),candidates=[];
  for(const move of replies) {
    const after=make(p,move),newTargets=[];
    for(let sq=0;sq<128;sq++) {
      if(!inside(sq)){sq+=7;continue;}
      const pc=after.board[sq];
      if(pc==='.'||colorOf(pc)!==side||pc.toLowerCase()==='k')continue;
      if(!attacked(p,sq,enemy(side))&&attacked(after,sq,enemy(side)))
        newTargets.push({square:sqName(sq),piece:pc.toLowerCase(),
          value:VALUES[pc.toLowerCase()]||0});
    }
    const pins=newlyCreatedPins(p,after,enemy(side));
    const givesCheck=inCheck(after,side);
    const quickScore=newTargets.reduce((sum,x)=>sum+x.value,0)+pins*180+(givesCheck?12000:0);
    if(quickScore>0)candidates.push({move,after,newTargets,pins,givesCheck,quickScore});
  }
  candidates.sort((a,b)=>b.quickScore-a.quickScore);
  const MAX_DETAILED_THREATS=5,threats=[];
  for(const candidate of candidates.slice(0,MAX_DETAILED_THREATS)) {
    const validatedTargets=[];
    for(const target of candidate.newTargets) {
      const square=target.square.charCodeAt(0)-97+((8-Number(target.square[1]))<<4);
      const attackers=legalAttackersTo(candidate.after,square,enemy(side));
      if(!attackers.length)continue;
      const defenders=legalDefendersOf(candidate.after,square,side);
      const leastAttacker=Math.min(...attackers.map(x=>VALUES[x.piece]||0));
      const value=target.value;
      let targetRisk=defenders.length===0?Math.round(value*0.48):
        attackers.length>=defenders.length?Math.round(value*0.27):Math.round(value*0.08);
      if(leastAttacker<value)targetRisk+=Math.round(value*0.10);
      validatedTargets.push({...target,attackers,defenders,leastAttacker,risk:targetRisk});
    }
    const pinRisk=Math.min(300,candidate.pins*95);
    const targetRisk=validatedTargets.reduce((sum,x)=>sum+x.risk,0);
    const risk=(candidate.givesCheck?5200:0)+targetRisk+pinRisk;
    if(risk>0)threats.push({reply:uci(candidate.move),risk,
      givesCheck:candidate.givesCheck,pins:candidate.pins,
      newlyAttacked:validatedTargets});
  }
  threats.sort((a,b)=>b.risk-a.risk);
  return {side,replyCount:replies.length,examinedReplies:candidates.length,
    detailedReplies:Math.min(candidates.length,MAX_DETAILED_THREATS),
    risk:threats[0]?.risk||0,worstReply:threats[0]?.reply||null,
    threats,truncated:candidates.length>MAX_DETAILED_THREATS};
}
function positionSafetyProfile(p,side) {
  const foe=enemy(side),items=[];
  let risk=0;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc==='.'||colorOf(pc)!==side||pc.toLowerCase()==='k')continue;
    const value=VALUES[pc.toLowerCase()]||0;
    const attackers=legalAttackersTo(p,sq,foe);
    if(!attackers.length)continue;
    const defenders=legalDefendersOf(p,sq,side);
    const leastAttacker=Math.min(...attackers.map(x=>VALUES[x.piece]||0));
    let pieceRisk=0;
    if(defenders.length===0)pieceRisk=leastAttacker<=value?Math.round(value*0.62):Math.round(value*0.22);
    else if(attackers.length>=defenders.length)pieceRisk=leastAttacker<value?Math.round(value*0.34):Math.round(value*0.12);
    else if(leastAttacker<value)pieceRisk=Math.round(value*0.10);
    if(pieceRisk) {
      risk+=pieceRisk;
      items.push({square:sqName(sq),piece:pc.toLowerCase(),value,
        attackers,defenders,leastAttacker,risk:pieceRisk,
        status:defenders.length===0?'undefended':attackers.length>=defenders.length?'overloaded':'pressured'});
    }
  }
  return {risk,items};
}
function safetyReplyPriority(before,after,move,side) {
  const victim=move.flags==='ep'?(side==='w'?'P':'p'):before.board[move.to];
  const capture=victim!=='.';
  const givesCheck=inCheck(after,side);
  // side is the defender; invert it to find newly attacked friendly targets.
  const newThreats=cctNewThreatTargets(before,after,enemy(side));
  return (givesCheck?20000:0)+(capture?12000+(VALUES[victim.toLowerCase()]||0):0)+
    (move.promo?10000:0)+newThreats.reduce((sum,item)=>sum+Math.max(100,item.value),0);
}
function fourPlySafetyAudit(p,m,child,side) {
  const before=positionSafetyProfile(p,side);
  const afterMove=positionSafetyProfile(child,side);
  const structureBefore=defensiveStructureProfile(p,side);
  const structureAfter=defensiveStructureProfile(child,side);
  const structureChange=compareDefensiveStructures(structureBefore,structureAfter);
  const prophylaxis=prophylacticThreatForecast(child,side);
  const allReplies=legal(child);
  const tacticalReplies=allReplies.map(move=>{
    const replyPosition=make(child,move);
    return {move,position:replyPosition,
      priority:safetyReplyPriority(child,replyPosition,move,side)};
  }).filter(item=>item.priority>0)
    .sort((a,b)=>b.priority-a.priority);
  // Four-half-move audit: our move, opponent forcing reply, our response,
  // then the opponent's next forcing reply. Every layer is bounded.
  const MAX_REPLY_BRANCHES=4, MAX_RESPONSE_BRANCHES=6, MAX_FOLLOWUP_BRANCHES=3;
  const selectedReplies=tacticalReplies.slice(0,MAX_REPLY_BRANCHES);
  let worst=afterMove,worstReply=null,bestResponse=null,worstFollowup=null;
  let replyCount=allReplies.length,examinedReplies=0,examinedResponses=0,examinedFollowups=0;
  let worstBranchRisk=afterMove.risk;
  const responseBranches=[];
  for(const branch of selectedReplies) {
    examinedReplies++;
    const reply=branch.move, replyPosition=branch.position;
    const responses=legal(replyPosition);
    if(!responses.length) {
      const mate=inCheck(replyPosition,side);
      const branchRisk=mate?50000:0;
      responseBranches.push({reply:uci(reply),bestResponse:null,
        materialLost:0,residualRisk:branchRisk,mate,followupBranches:[]});
      if(branchRisk>worstBranchRisk) {
        worstBranchRisk=branchRisk;worstReply=uci(reply);bestResponse=null;worstFollowup=null;
        worst={risk:branchRisk,items:[]};
      }
      continue;
    }
    let branchBest=Infinity,branchBestMove=null,branchBestProfile=null;
    let branchMaterialLost=0,branchWorstFollowup=null,branchBestFollowups=[],branchBestFollowupsTruncated=false;
    const rankedResponses=responses.map(response=>{
      const responsePosition=make(replyPosition,response);
      return {move:response,position:responsePosition,
        priority:safetyReplyPriority(replyPosition,responsePosition,response,enemy(side))};
    }).sort((a,b)=>b.priority-a.priority);
    for(const candidate of rankedResponses.slice(0,MAX_RESPONSE_BRANCHES)) {
      const response=candidate.move,responsePosition=candidate.position;
      const responseGivesMate=inCheck(responsePosition,enemy(side))&&legal(responsePosition).length===0;
      const followups=legal(responsePosition);
      const tacticalFollowups=followups.map(followup=>{
        const position=make(responsePosition,followup);
        return {move:followup,position,
          priority:safetyReplyPriority(responsePosition,position,followup,side)};
      }).filter(item=>item.priority>0)
        .sort((a,b)=>b.priority-a.priority);
      const ownLost=Math.max(0,materialFor(child,side)-materialFor(responsePosition,side));
      const enemyLost=Math.max(0,materialFor(child,enemy(side))-materialFor(responsePosition,enemy(side)));
      const responseMaterialLoss=Math.max(0,ownLost-enemyLost);
      let responseWorstProfile=positionSafetyProfile(responsePosition,side);
      let responseWorst=responseMaterialLoss+responseWorstProfile.risk;
      let responseWorstMove=null,responseFollowups=[];
      if(responseGivesMate)responseWorst=-50000;
      else {
        for(const followup of tacticalFollowups.slice(0,MAX_FOLLOWUP_BRANCHES)) {
          const finalPosition=followup.position;
          const profile=positionSafetyProfile(finalPosition,side);
          const ownLost=Math.max(0,materialFor(child,side)-materialFor(finalPosition,side));
          const enemyLost=Math.max(0,materialFor(child,enemy(side))-materialFor(finalPosition,enemy(side)));
          const netMaterialLoss=Math.max(0,ownLost-enemyLost);
          const finalMoves=legal(finalPosition);
          const isMated=inCheck(finalPosition,side)&&finalMoves.length===0;
          const score=isMated?50000:netMaterialLoss+profile.risk;
          examinedFollowups++;
          responseFollowups.push({move:uci(followup.move),netMaterialLoss,
            residualRisk:profile.risk,mate:isMated,score});
          if(score>responseWorst) {
            responseWorst=score;responseWorstProfile=isMated?{risk:50000,items:[]}:profile;
            responseWorstMove=uci(followup.move);
          }
        }
      }
      const responseScore=responseWorst<0?-50000:responseWorst;
      examinedResponses++;
      if(responseScore<branchBest) {
        branchBest=responseScore;branchBestMove=uci(response);
        branchBestProfile=responseWorstProfile;
        branchMaterialLost=responseMaterialLoss;
        branchWorstFollowup=responseWorstMove;
        branchBestFollowups=responseFollowups;
        branchBestFollowupsTruncated=tacticalFollowups.length>MAX_FOLLOWUP_BRANCHES;
      }
    }
    responseBranches.push({reply:uci(reply),bestResponse:branchBestMove,
      worstFollowup:branchWorstFollowup,materialLost:branchMaterialLost,
      residualRisk:branchBestProfile?.risk||0,responseCount:responses.length,
      responsesTruncated:responses.length>MAX_RESPONSE_BRANCHES,
      followupBranches:branchBestFollowups,followupCount:branchBestFollowups.length,
      followupsTruncated:branchBestFollowupsTruncated,
      branchScore:branchBest});
    if(branchBest>worstBranchRisk) {
      worstBranchRisk=branchBest;worstReply=uci(reply);
      bestResponse=branchBestMove;worstFollowup=branchWorstFollowup;
      worst=branchBestProfile||{risk:branchBest,items:[]};
    }
  }
  const structuralPenalty=Math.min(900,structureChange.riskDelta+
    structureChange.newlyOpenedLines.reduce((sum,x)=>sum+(x.targetPiece==='k'?260:Math.min(120,Math.round(x.targetValue*0.12))),0)+
    structureChange.departedKeyDefenders.length*35+
    structureChange.lostMutualSupport.length*18);
  const prophylacticPenalty=Math.min(1400,prophylaxis.risk);
  const penalty=Math.max(afterMove.risk,worstBranchRisk)+structuralPenalty+prophylacticPenalty;
  const beforeSquares=new Set(before.items.map(x=>x.square+':'+x.piece));
  const newlyExposed=worst.items.filter(x=>!beforeSquares.has(x.square+':'+x.piece));
  const beforeMoveSquares=new Set(before.items.map(x=>x.square+':'+x.piece));
  const newlyExposedAfterMove=afterMove.items.filter(x=>!beforeMoveSquares.has(x.square+':'+x.piece));
  return {move:uci(m),before,afterMove,newlyExposedAfterMove,worstAfterReply:worst,
    structureBefore,structureAfter,structureChange,structuralPenalty,
    prophylaxis,prophylacticPenalty,
    worstReply,bestResponse,worstFollowup,replyCount,examinedReplies,
    examinedResponses,examinedFollowups,responseBranches,
    truncated:tacticalReplies.length>MAX_REPLY_BRANCHES||
      responseBranches.some(x=>x.responsesTruncated||x.followupsTruncated),
    penalty,newlyExposed};
}

function tacticalChainAudit(rootAfterMove,side,options={}) {
  const root=clone(rootAfterMove),foe=enemy(side);
  const maxDepth=Math.max(2,Math.min(6,Number(options.depth)||4));
  const branchLimit=Math.max(2,Math.min(4,Number(options.branchLimit)||3));
  const maxNodes=Math.max(24,Math.min(220,Number(options.maxNodes)||140));
  const baselineOwnMaterial=materialFor(root,side);
  const baselineEnemyMaterial=materialFor(root,foe);
  const baselineRisk=positionSafetyProfile(root,side).risk;
  let nodes=0,truncated=false,branchPruned=false;
  const terminalLoss=p=>{
    const moves=legal(p);
    if(!moves.length&&inCheck(p))return p.turn===side?50000:-50000;
    return null;
  };
  const leafLoss=p=>{
    const ownLost=baselineOwnMaterial-materialFor(p,side);
    const enemyLost=baselineEnemyMaterial-materialFor(p,foe);
    const currentRisk=positionSafetyProfile(p,side).risk;
    const riskDelta=Math.max(-500,Math.min(1400,currentRisk-baselineRisk));
    return ownLost-enemyLost+Math.round(riskDelta*0.55);
  };
  const visit=(p,remaining,line,motifs,lineDetails)=>{
    nodes++;
    const terminal=terminalLoss(p);
    if(terminal!==null)return {lossCp:terminal,line,motifs,lineDetails};
    if(remaining<=0||nodes>=maxNodes) {
      if(nodes>=maxNodes)truncated=true;
      return {lossCp:leafLoss(p),line,motifs,lineDetails};
    }
    const moves=legal(p);
    if(!moves.length)return {lossCp:leafLoss(p),line,motifs,lineDetails};
    const mover=p.turn;
    const ownRiskBefore=mover===side?positionSafetyProfile(p,side).risk:null;
    const enemyRiskBefore=mover===side?positionSafetyProfile(p,foe).risk:null;
    const ranked=moves.map(move=>{
      const next=make(p,move),defender=mover===side?foe:side;
      const priority=safetyReplyPriority(p,next,move,defender);
      const victim=move.flags==='ep'?(mover==='w'?'p':'P'):p.board[move.to];
      const captureValue=victim==='.'?0:(VALUES[victim.toLowerCase()]||0);
      const givesCheck=inCheck(next,next.turn);
      const see=captureValue||move.promo?legalStaticExchangeGreedy(p,move):0;
      const deflections=deflectionTargets(p,next,mover);
      const intermezzi=exchangeIntermezzoTargets(p,next,mover);
      const pins=newlyCreatedPins(p,next,mover);
      let escapeBonus=0;
      const moving=p.board[move.from];
      if(mover===side&&moving!=='.'&&moving.toLowerCase()!=='k') {
        const wasAttacked=legalAttackersTo(p,move.from,foe).length>0;
        const remainsAttacked=legalAttackersTo(next,move.to,foe).length>0;
        if(wasAttacked&&!remainsAttacked)escapeBonus=2400;
      }
      let safetyRelief=0,enemyPressure=0;
      if(mover===side) {
        safetyRelief=ownRiskBefore-positionSafetyProfile(next,side).risk;
        enemyPressure=positionSafetyProfile(next,foe).risk-enemyRiskBefore;
      }
      const features=[];
      if(captureValue)features.push({type:'capture',value:captureValue,see});
      if(givesCheck)features.push({type:'check'});
      if(move.promo)features.push({type:'promotion',piece:move.promo});
      if(deflections.length)features.push({type:'deflection',targets:deflections.map(sqName)});
      if(intermezzi.length)features.push({type:'zwischenzug',targets:intermezzi});
      if(pins)features.push({type:'new-pin',count:pins});
      if(escapeBonus)features.push({type:'escape-under-attack'});
      if(safetyRelief>=80)features.push({type:'defensive-relief',riskReduced:safetyRelief});
      if(enemyPressure>=80)features.push({type:'counter-threat',riskAdded:enemyPressure});
      const tacticalRank=priority+Math.max(-500,see)*0.7+
        deflections.length*1900+intermezzi.length*1500+pins*850+
        (givesCheck?900:0)+escapeBonus+
        Math.max(-900,Math.min(1800,safetyRelief*1.8))+
        Math.max(-500,Math.min(900,enemyPressure*0.65));
      return {move,next,tacticalRank,captureValue,givesCheck,features};
    }).sort((a,b)=>b.tacticalRank-a.tacticalRank);
    if(ranked.length>branchLimit)branchPruned=true;
    const selected=ranked.slice(0,branchLimit),maximizing=mover!==side;
    let best=null;
    for(const item of selected) {
      const branchMotifs=item.features.length?
        [...motifs,...item.features.map(feature=>({...feature,move:uci(item.move)}))]:motifs;
      const detail={move:uci(item.move),features:item.features};
      const result=visit(item.next,remaining-1,[...line,uci(item.move)],
        branchMotifs,[...lineDetails,detail]);
      if(!best||(maximizing?result.lossCp>best.lossCp:result.lossCp<best.lossCp))best=result;
      if(nodes>=maxNodes){truncated=true;break;}
    }
    return best||{lossCp:leafLoss(p),line,motifs,lineDetails};
  };
  const result=visit(root,maxDepth,[],[],[]);
  const netLossCp=Math.round(result.lossCp);
  const selective=branchPruned;
  const probableMaterialLoss=(truncated||selective)&&netLossCp>=180;
  const forcedMaterialLoss=!truncated&&!selective&&netLossCp>=180;
  const verdict=netLossCp>=500?
    (truncated?'incomplete-major-material-loss':selective?'selective-major-material-loss':'forced-major-material-loss'):
    netLossCp>=180?
      (truncated?'incomplete-material-risk':selective?'selective-material-risk':'material-risk'):
      netLossCp<=-180?'tactical-compensation-found':'no-forced-material-loss';
  return {side,depth:maxDepth,branchLimit,maxNodes,nodes,truncated,
    branchPruned,selective,netLossCp,line:result.line,motifs:result.motifs,
    lineDetails:result.lineDetails,forcedMaterialLoss,probableMaterialLoss,verdict,
    baseline:{ownMaterial:baselineOwnMaterial,enemyMaterial:baselineEnemyMaterial,
      ownSafetyRisk:baselineRisk}};
}

function getFourPlySafetyAudit(p,m,child,side,ctx=null) {
  if(!ctx)return fourPlySafetyAudit(p,m,child,side);
  if(!ctx.rootSafetyAuditCache)ctx.rootSafetyAuditCache=new Map();
  const id=uci(m);
  if(!ctx.rootSafetyAuditCache.has(id))
    ctx.rootSafetyAuditCache.set(id,fourPlySafetyAudit(p,m,child,side));
  return ctx.rootSafetyAuditCache.get(id);
}
function fourPlySafetyOrderPenalty(p,m,child,side,ctx=null) {
  const audit=getFourPlySafetyAudit(p,m,child,side,ctx);
  return Math.min(60000,audit.penalty*32);
}
// Root-only extension: if a candidate newly exposes valuable material or
// allows a forcing sequence with a real material loss, search one ply deeper.
// This is an extension, never a move ban; sacrifices remain searchable.
function rootSafetyExtensionForAudit(audit,depth) {
  if(!audit||depth<1||depth>4)return 0;
  const beforeRisk=audit.before?.risk||0;
  const immediateRisk=audit.afterMove?.risk||0;
  const futureRisk=audit.worstAfterReply?.risk||0;
  const newlyExposed=audit.newlyExposedAfterMove||[];
  const valuableExposure=newlyExposed.some(item=>item.value>=300&&item.risk>=150);
  const forcedMaterialLoss=(audit.responseBranches||[]).some(branch=>(branch.materialLost||0)>=180);
  const sharpFutureRisk=futureRisk-beforeRisk>=420;
  const structuralCollapse=(audit.structuralPenalty||0)>=320;
  const prophylacticDanger=(audit.prophylacticPenalty||0)>=420;
  return valuableExposure||forcedMaterialLoss||
    immediateRisk-beforeRisk>=300||sharpFutureRisk||
    structuralCollapse||prophylacticDanger?1:0;
}
// Count only attacks that survive a king-safety legality test. The target
// is temporarily removed so the attacking piece can be tested as a capture.
function pinnedRayMap(p,side) {
  const king=kingSquare(p,side),foe=enemy(side),pins=new Map();
  if(king<0)return pins;
  const board=p.board;
  for(const dir of [...ROOK,...BISHOP]) {
    let candidate=-1;
    for(let sq=king+dir;inside(sq);sq+=dir) {
      const pc=board[sq];
      if(pc==='.')continue;
      if(candidate<0) {
        if(colorOf(pc)===side&&pc.toLowerCase()!=='k') {
          candidate=sq;
          continue;
        }
        break;
      }
      if(colorOf(pc)===foe) {
        const type=pc.toLowerCase();
        const compatible=ROOK.includes(dir)?(type==='r'||type==='q'):(type==='b'||type==='q');
        if(compatible)pins.set(candidate,dir);
      }
      break;
    }
  }
  return pins;
}
function targetOnPinRay(p,from,target,dir) {
  const king=kingSquare(p,colorOf(p.board[from]));
  if(king<0)return false;
  for(let sq=king+dir;inside(sq);sq+=dir) {
    if(sq===target)return true;
    if(sq!==from&&p.board[sq]!=='.')return false;
  }
  return false;
}
function kingCanCaptureTarget(p,from,target,side) {
  const board=p.board,kingPiece=board[from],captured=board[target];
  board[from]='.';
  board[target]=kingPiece;
  const safe=!attacked(p,target,enemy(side));
  board[from]=kingPiece;
  board[target]=captured;
  return safe;
}
function legalAttackersFromCandidates(p,target,side,candidates,pins) {
  return candidates.filter(item=>{
    if(item.piece==='k')return kingCanCaptureTarget(p,item.square,target,side);
    const dir=pins.get(item.square);
    return dir===undefined||targetOnPinRay(p,item.square,target,dir);
  }).map(item=>({square:sqName(item.square),piece:item.piece}));
}
function legalAttackersTo(p,target,side,pins=null) {
  const victim=p.board[target];
  if(victim==='.'||colorOf(victim)===side)return [];
  return legalAttackersFromCandidates(p,target,side,attackersTo(p,target,side),pins||pinnedRayMap(p,side));
}
function legalDefendersOf(p,target,side,pins=null) {
  const victim=p.board[target];
  if(victim==='.'||colorOf(victim)!==side)return [];
  const candidates=attackersTo(p,target,side).filter(item=>item.square!==target);
  return legalAttackersFromCandidates(p,target,side,candidates,pins||pinnedRayMap(p,side));
}
function analyzeTacticalStatus(fen) {
  const p=typeof fen==='string'?position(fen):clone(fen);
  const pressured=[];
  for(let target=0;target<128;target++) {
    if(!inside(target)){target+=7;continue;}
    const pc=p.board[target];
    if(pc==='.'||pc.toLowerCase()==='p'||pc.toLowerCase()==='k')continue;
    const side=colorOf(pc), foe=enemy(side);
    const attackers=legalAttackersTo(p,target,foe);
    if(!attackers.length)continue;
    const defenders=legalDefendersOf(p,target,side);
    const balance=attackers.length-defenders.length;
    const status=defenders.length===0?'undefended':
      balance>0?'overloaded-defense':balance===0?'contested':'supported';
    pressured.push({square:sqName(target),piece:pc.toLowerCase(),side,
      attackers,defenders,attackerCount:attackers.length,defenderCount:defenders.length,
      balance,status});
  }
  return {sideToMove:p.turn,pressured};
}

function analyzeDefensiveIntegrity(fen,color=null) {
  const p=typeof fen==='string'?position(fen):clone(fen);
  const sides=color?[color]:['w','b'];
  const reports={};
  for(const side of sides) {
    const foe=enemy(side),vulnerable=[],kingSq=kingSquare(p,side);
    let hangingValue=0,overloadedValue=0,kingZoneAttacks=0,kingZoneChecks=0;
    for(let target=0;target<128;target++) {
      if(!inside(target)){target+=7;continue;}
      const pc=p.board[target];
      if(pc==='.'||colorOf(pc)!==side)continue;
      const type=pc.toLowerCase(),value=VALUES[type]||0;
      if(type==='p'||type==='k'||value<300)continue;
      const attackers=legalAttackersTo(p,target,foe);
      if(!attackers.length)continue;
      const defenders=legalDefendersOf(p,target,side);
      const leastAttacker=Math.min(...attackers.map(a=>VALUES[a.piece]));
      const risk=leastAttacker<value ? (defenders.length===0?'hanging':attackers.length>=defenders.length?'overloaded':'pressured') : 'contested';
      if(risk==='hanging')hangingValue+=value;
      else if(risk==='overloaded')overloadedValue+=value;
      vulnerable.push({square:sqName(target),piece:type,value,attackers,defenders,
        leastAttacker,risk});
    }
    if(kingSq>=0) {
      const kr=kingSq>>4,kf=kingSq&7;
      for(let dr=-1;dr<=1;dr++)for(let df=-1;df<=1;df++) {
        const row=kr+dr,file=kf+df;
        if(row<0||row>7||file<0||file>7)continue;
        const sq=row*16+file;
        if(attacked(p,sq,foe))kingZoneAttacks++;
      }
      if(inCheck(p,side))kingZoneChecks=1;
    }
    reports[side]={kingInCheck:!!kingZoneChecks,kingZoneAttacks,
      hangingValue,overloadedValue,vulnerable};
  }
  return {sideToMove:p.turn,white:reports.w||null,black:reports.b||null};
}

function tacticalMotifReport(before,after,move) {
  const side=before.turn, foe=enemy(side), moved=after.board[move.to];
  const direct=[],discovered=[];
  let kingFork=false;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=after.board[sq];
    if(pc==='.'||colorOf(pc)!==foe)continue;
    const type=pc.toLowerCase(), value=VALUES[type]||0;
    if(type==='k') {
      if(pieceAttacksSquare(after.board,move.to,sq,moved))kingFork=true;
      continue;
    }
    if(value<300||attacked(before,sq,side))continue;
    // Motifs are reported only when at least one attacker can legally capture
    // the target without exposing its own king. Pinned pieces are not counted.
    const attackers=legalAttackersTo(after,sq,side);
    if(!attackers.length)continue;
    const item={square:sqName(sq),piece:type,
      attackers:attackers.map(a=>a.square),
      attacker:attackers[0].square,
      legalCaptureCount:attackers.length};
    if(attackers.some(a=>a.square===sqName(move.to)))direct.push(item);
    else discovered.push(item);
  }
  const forks=[];
  if(kingFork&&direct.length)forks.push({kind:'king-and-piece',targets:direct.map(x=>x.square)});
  if(direct.length>=2)forks.push({kind:'double-valuable',targets:direct.map(x=>x.square)});
  const pins=newlyCreatedPins(before,after,side);
  const deflections=deflectionTargets(before,after,side).map(sqName);
  const checks=inCheck(after,foe);
  return {
    fork:forks,
    discoveredAttacks:discovered,
    pins,
    deflections,
    overloadedDefenders:deflections,
    givesCheck:checks,
    legalForkTargets:direct.map(x=>x.square),
    motifConfidence:direct.length>=2|| (kingFork&&direct.length)?'confirmed-by-legal-attack':'candidate'
  };
}
function tacticalMotifAudit(before,after,move) {
  const side=before.turn,foe=enemy(side),movedSquare=move.to;
  const directForkTargets=[],discoveredAttacks=[];
  const enemyKing=kingSquare(after,foe);
  const kingAttacked=enemyKing>=0&&inCheck(after,foe);
  for(let target=0;target<128;target++) {
    if(!inside(target)){target+=7;continue;}
    const victim=after.board[target];
    if(victim==='.'||colorOf(victim)!==foe||victim.toLowerCase()==='k')continue;
    const value=VALUES[victim.toLowerCase()]||0;
    if(value<300)continue;
    const now=legalAttackersTo(after,target,side);
    if(!now.length)continue;
    const prior=legalAttackersTo(before,target,side);
    const newAttackers=now.filter(a=>!prior.some(b=>b.square===a.square));
    if(!newAttackers.length)continue;
    const item={square:sqName(target),piece:victim.toLowerCase(),value,
      attackers:now.map(a=>a.square),newAttackers:newAttackers.map(a=>a.square)};
    if(newAttackers.some(a=>a.square===sqName(movedSquare)))directForkTargets.push(item);
    else discoveredAttacks.push(item);
  }
  const forkTargets=directForkTargets.map(x=>x.square);
  const forkKinds=[];
  if(kingAttacked&&directForkTargets.length)
    forkKinds.push({kind:'king-and-piece',targets:forkTargets});
  if(directForkTargets.length>=2)
    forkKinds.push({kind:'double-valuable',targets:forkTargets});
  const pins=newlyCreatedPins(before,after,side);
  const priorEnemyStructure=defensiveStructureProfile(before,foe);
  const enemyStructure=defensiveStructureProfile(after,foe);
  const overloads=[];
  for(const node of enemyStructure.overloadedDefenders) {
    const defender=parseSq(node.square);
    const attackers=legalAttackersTo(after,defender,side);
    if(!attackers.length)continue;
    const wasAttacked=legalAttackersTo(before,defender,side).length>0;
    overloads.push({defender:node.square,piece:node.piece,
      criticalTargets:node.criticalTargets.map(x=>x.square),
      load:node.load,attackers:attackers.map(x=>x.square),
      newlyAttacked:!wasAttacked});
  }
  const deflections=deflectionTargets(before,after,side).map(sqName);
  const givesCheck=inCheck(after,foe);
  const forkBonus=Math.min(7000,forkKinds.reduce((n,x)=>n+(x.kind==='king-and-piece'?5000:3500),0));
  const pinCount=Array.isArray(pins)?pins.length:(Number(pins)||0);
  const pinBonus=Math.min(3500,pinCount*1800);
  const overloadBonus=Math.min(4000,overloads.reduce((n,x)=>n+(x.newlyAttacked?2600:1300),0));
  const discoveredBonus=Math.min(2500,discoveredAttacks.length*1200);
  const bonus=Math.min(12000,forkBonus+pinBonus+overloadBonus+discoveredBonus);
  return {move:uci(move),forks:forkKinds,directForkTargets,discoveredAttacks,
    pins,overloadedDefenders:overloads,deflections,givesCheck,bonus,
    confidence:forkKinds.length||pinCount>0||overloads.some(x=>x.newlyAttacked)?
      'legal-motif-confirmed':'candidate'};
}
function tacticalMoveOrderBonus(p,m,child) {
  const side=p.turn, foe=enemy(side);
  const moved=child.board[m.to];
  if(moved==='.')return 0;
  // Ordering only: count newly created LEGAL attacks, not geometric attacks.
  // A protected target is not automatically a winning fork. Its exchange
  // value and the opponent's replies are left to the search.
  let direct=0,discovered=0,kingAttack=false;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const victim=child.board[sq];
    if(victim==='.'||colorOf(victim)!==foe)continue;
    const type=victim.toLowerCase(),value=VALUES[type]||0;
    if(type==='k') {
      if(legalAttackersTo(child,sq,side).some(a=>a.square===m.to))kingAttack=true;
      continue;
    }
    if(value<300)continue;
    const attackers=legalAttackersTo(child,sq,side);
    if(!attackers.length)continue;
    const wasAttacked=legalAttackersTo(p,sq,side).length>0;
    if(wasAttacked)continue;
    // Do not reward a flashy attack on a target that is safely defended.
    // Overloaded-defender tactics are handled by the dedicated safety audit.
    if(legalDefendersOf(child,sq,foe).length>0)continue;
    if(attackers.some(a=>a.square===m.to))direct++;
    else discovered++;
  }
  // Small ordering nudges only. No tactical motif can outweigh a sound
  // capture, TT/PV move, or ordinary search evidence merely by looking flashy.
  let bonus=0;
  if(kingAttack&&direct)bonus+=900;
  if(direct>=2)bonus+=Math.min(1200,(direct-1)*600);
  if(discovered)bonus+=Math.min(700,discovered*350);
  // A pin is a candidate until search proves it restricts a valuable target.
  // Keep it deliberately modest because pin detection includes relative pins.
  const pins=newlyCreatedPins(p,child,side);
  if(pins)bonus+=Math.min(250,pins*125);
  return Math.min(2200,bonus);
}
function checkingPieces(p, color=p.turn) {
  const king=kingSquare(p,color), by=enemy(color), found=[];
  if(king<0)return found;
  for(let from=0;from<128;from++) {
    if(!inside(from)){from+=7;continue;}
    const pc=p.board[from];
    if(pc!=='.'&&colorOf(pc)===by&&pieceAttacksSquare(p.board,from,king,pc))
      found.push({square:from,piece:pc});
  }
  return found;
}
function interpositionSquares(board,from,to,pc) {
  const type=pc.toLowerCase();
  if(type!=='b'&&type!=='r'&&type!=='q')return [];
  const df=(to&7)-(from&7), dr=(to>>4)-(from>>4);
  if(type==='b'&&Math.abs(df)!==Math.abs(dr))return [];
  if(type==='r'&&df!==0&&dr!==0)return [];
  if(df===0&&dr===0)return [];
  const step=Math.sign(dr)*16+Math.sign(df), squares=[];
  for(let sq=from+step;sq!==to;sq+=step) {
    if(!inside(sq)||board[sq]!=='.')return [];
    squares.push(sq);
  }
  return squares;
}
// In check, search every legal evasion, but visit the most forcing defenses
// first: take the checker, interpose on a sliding line, then move the king.
// The normal search still evaluates the full continuation, so a block that
// merely hangs the blocking piece or leaves a new tactical threat is rejected.
function checkEvasionOrderBonus(p,m,child,checkers) {
  const moving=p.board[m.from], target=p.board[m.to];
  let bonus=0;
  if(checkers.some(x=>x.square===m.to) || (m.flags==='ep'&&checkers.some(x=>x.square===m.to+(p.turn==='w'?16:-16))))
    bonus+=720000;
  if(checkers.some(x=>interpositionSquares(p.board,x.square,kingSquare(p,p.turn),x.piece).includes(m.to)))
    bonus+=620000;
  if(moving.toLowerCase()==='k')bonus+=520000;
  // A legal countercheck is an active defensive resource: it has already
  // resolved the current check (all candidates are legal evasions) and now
  // forces the opponent to answer. Search verifies whether it is sound.
  // Keep taking the checker first, but rank a countercheck above routine
  // interpositions and king retreats so it is examined early.
  if(inCheck(child,child.turn))bonus+=680000;
  // A block is not automatically good: flag an undefended, attacked blocker
  // lower in ordering so alternatives get searched first.
  if(target==='.'&&moving.toLowerCase()!=='k'&&attacked(child,m.to,enemy(p.turn))&&!attacked(child,m.to,p.turn))
    bonus-=Math.min(180000,Math.round(VALUES[moving.toLowerCase()]*180));
  return bonus;
}
// Detect a quiet zwischenzug that attacks the piece currently giving
// a material threat. This includes pawn attackers, which the generic
// queen/rook threat detector intentionally ignores.
function exchangeIntermezzoSources(before,side) {
  const foe=enemy(side), sources=[];
  for(let defended=0;defended<128;defended++) {
    if(!inside(defended)){defended+=7;continue;}
    const ownPiece=before.board[defended];
    if(ownPiece==='.'||colorOf(ownPiece)!==side||
       VALUES[ownPiece.toLowerCase()]<300||!attacked(before,defended,foe))continue;
    for(let attacker=0;attacker<128;attacker++) {
      if(!inside(attacker)){attacker+=7;continue;}
      const enemyPiece=before.board[attacker];
      if(enemyPiece==='.'||colorOf(enemyPiece)!==foe||
         !pieceAttacksSquare(before.board,attacker,defended,enemyPiece)||
         attacked(before,attacker,side))continue;
      sources.push({attacker,enemyPiece,defended,ownPiece});
    }
  }
  return sources;
}
function exchangeIntermezzoTargets(before,after,side,sources=null) {
  const candidates=sources||exchangeIntermezzoSources(before,side), targets=[];
  for(const source of candidates) {
    if(after.board[source.attacker]!==source.enemyPiece||
       !attacked(after,source.attacker,side))continue;
    targets.push({attackerSquare:sqName(source.attacker),
      attacker:source.enemyPiece.toLowerCase(),
      threatenedPieceSquare:sqName(source.defended),
      threatenedPiece:source.ownPiece.toLowerCase()});
  }
  return targets;
}
function createsForcingThreat(before,after,side) {
  const foe=enemy(side);
  for(let target=0;target<128;target++) {
    if(!inside(target)){target+=7;continue;}
    const pc=after.board[target];
    if(pc==='.'||colorOf(pc)!==foe)continue;
    const type=pc.toLowerCase(), value=VALUES[type];
    if(value<300||attacked(before,target,side)||!attacked(after,target,side))continue;
    if(type==='q'||type==='r')return true;
    const attacker=leastAttacker(after.board,target,side);
    if(attacker>=0&&VALUES[after.board[attacker].toLowerCase()]<value)return true;
  }
  return false;
}
function pinSignatures(p,side) {
  const foe=enemy(side), pins=new Set();
  for(let from=0;from<128;from++) {
    if(!inside(from)){from+=7;continue;}
    const slider=p.board[from];
    if(slider==='.'||colorOf(slider)!==side)continue;
    const type=slider.toLowerCase();
    const dirs=type==='b'?BISHOP:type==='r'?ROOK:type==='q'?[...BISHOP,...ROOK]:[];
    for(const d of dirs) {
      let sq=from+d;
      while(inside(sq)&&p.board[sq]==='.')sq+=d;
      if(!inside(sq)||colorOf(p.board[sq])!==foe)continue;
      if(p.board[sq].toLowerCase()==='k')continue;
      const pinnedSq=sq;
      sq+=d;
      while(inside(sq)&&p.board[sq]==='.')sq+=d;
      if(!inside(sq)||colorOf(p.board[sq])!==foe)continue;
      const rear=p.board[sq].toLowerCase();
      if(rear==='k'||rear==='q'||rear==='r')pins.add(from+':'+pinnedSq+':'+sq);
    }
  }
  return pins;
}
function newlyCreatedPins(before,after,side) {
  const prior=pinSignatures(before,side), current=pinSignatures(after,side);
  let count=0;
  for(const pin of current)if(!prior.has(pin))count++;
  return count;
}
// Count high-value enemy pieces that are attacked by us and rely on one
// specific enemy defender. Attacking that defender creates a deflection
// candidate: moving it can expose the queen/rook/minor it was protecting.
function deflectionTargets(before,after,side) {
  const foe=enemy(side), enemySquares=[], ownSquares=[];
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=after.board[sq];
    if(pc==='.')continue;
    if(colorOf(pc)===foe)enemySquares.push(sq);
    else ownSquares.push(sq);
  }
  // Build attack/support maps once. Re-scanning all 128 squares for every
  // defender-target pair made the first draft needlessly expensive in search.
  const supportCount=new Uint8Array(128), attackedByUs=new Uint8Array(128);
  for(const from of ownSquares) for(const target of enemySquares)
    if(pieceAttacksSquare(after.board,from,target,after.board[from]))attackedByUs[target]=1;
  for(const from of enemySquares) for(const target of enemySquares)
    if(from!==target&&pieceAttacksSquare(after.board,from,target,after.board[from]))
      supportCount[target]++;
  const exposed=new Set();
  for(const defender of enemySquares) {
    if(attacked(before,defender,side)||!attackedByUs[defender])continue;
    const defenderPiece=after.board[defender];
    for(const target of enemySquares) {
      const victim=after.board[target];
      if(target===defender||VALUES[victim.toLowerCase()]<300||supportCount[target]!==1||
         !attackedByUs[target]||
         !pieceAttacksSquare(after.board,defender,target,defenderPiece))continue;
      exposed.add(target);
    }
  }
  return [...exposed];
}
function deflectionThreatBonus(before,after,side) {
  const count=deflectionTargets(before,after,side).length;
  return count>=2?24000:count===1?12000:0;
}
// Material Advantage Strategy (MAS) is a move-ordering preference, not
// an evaluation bonus. Full search remains responsible for proving tactics.
function exchangeStrategy(p,m,knownSee=null) {
  const gain=knownSee===null?see(p,m):knownSee;
  const balance=materialFor(p,p.turn)-materialFor(p,enemy(p.turn));
  const ahead=Math.max(0,Math.min(1,(balance-180)/420));
  const behind=Math.max(0,Math.min(1,(-balance-180)/420));
  let orderBonus=0, mode='neutral';
  if(ahead>0) {
    mode='simplify';
    // When ahead, favor sound exchanges and slightly demote speculative
    // losing exchanges. Never demote a capture that wins clear material.
    if(gain>=-15)orderBonus=Math.round(9000*ahead);
    else orderBonus=-Math.round(Math.min(7000,Math.max(0,-gain)*9)*ahead);
  } else if(behind>0) {
    mode='complicate';
    // When behind, keep pieces on the board if the capture merely trades
    // equal material. Winning captures remain strongly preferred.
    const neutrality=Math.max(0,1-Math.max(0,gain)/140);
    orderBonus=-Math.round(7500*behind*neutrality);
    if(gain>=120)orderBonus+=Math.round(Math.min(9000,(gain-100)*18)*behind);
  }
  return {materialBalance:balance,see:gain,mode,orderBonus};
}

function pieceActivity(p,sq) {
  const pc=p.board[sq];
  if(pc==='.'||pc.toLowerCase()==='p'||pc.toLowerCase()==='k')return 0;
  const type=pc.toLowerCase(), side=colorOf(pc), file=sq&7;
  const center=7-(Math.abs(3.5-file)+Math.abs(3.5-(sq>>4)));
  let mobility=0;
  const dirs=type==='n'?KNIGHT:type==='b'?BISHOP:type==='r'?ROOK:[...BISHOP,...ROOK];
  for(const d of dirs) {
    let target=sq+d;
    while(inside(target)) {
      const occupant=p.board[target];
      if(occupant==='.'||colorOf(occupant)!==side)mobility++;
      if(occupant!=='.'||type==='n')break;
      target+=d;
    }
  }
  let role=0;
  if(type==='r') {
    let ownPawn=false,enemyPawn=false;
    for(let r=0;r<8;r++) {
      const occupant=p.board[r*16+file];
      if(occupant===(side==='w'?'P':'p'))ownPawn=true;
      if(occupant===(side==='w'?'p':'P'))enemyPawn=true;
    }
    if(!ownPawn)role+=enemyPawn?2:4;
  }
  if((type==='n'||type==='b')&&attacked(p,sq,enemy(side))&&!attacked(p,sq,side))role-=2;
  return Math.max(0,Math.min(16,Math.round(center*0.7+Math.min(10,mobility)*0.45+role)));
}
function pawnStructureScore(p,side) {
  const files=Array(8).fill(0);
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    if(p.board[sq]===(side==='w'?'P':'p'))files[sq&7]++;
  }
  let score=0;
  for(let file=0;file<8;file++) {
    if(files[file]>1)score-=14*(files[file]-1);
    if(files[file]&&!((file>0&&files[file-1])||(file<7&&files[file+1])))score-=10;
  }
  return score;
}
function positionalExchangeIntel(p,m,knownSee=null) {
  const gain=knownSee===null?see(p,m):knownSee;
  const victim=m.flags==='ep'?(p.turn==='w'?'p':'P'):p.board[m.to];
  const child=make(p,m), side=p.turn;
  const victimActivity=victim==='.'?0:pieceActivity(p,m.to);
  const attackerActivity=pieceActivity(p,m.from);
  const structureBefore=pawnStructureScore(p,side);
  const structureAfter=pawnStructureScore(child,side);
  const pawnStructureDelta=structureAfter-structureBefore;
  const activityDelta=victimActivity*18-(gain<=0?attackerActivity*14:0);
  const structureBonus=Math.max(-900,Math.min(900,pawnStructureDelta*32));
  const positionalDelta=Math.max(-1800,Math.min(1800,activityDelta*12+structureBonus));
  const phaseBefore=gamePhase(p).phase, phaseAfter=gamePhase(child).phase;
  return {victimActivity,attackerActivity,pawnStructureDelta,phaseBefore,phaseAfter,
    phaseChange:phaseBefore-phaseAfter,positionalDelta};
}
function checkingQueenTempoAudit(p,m) {
  const child=make(p,m), side=p.turn, foe=enemy(side);
  if(!inCheck(child,foe))return {penalty:0,checkingQueen:null,pawnChases:[],safeQueenEscapes:0};
  const king=kingSquare(child,foe);
  let queenSq=-1;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=child.board[sq];
    if(pc===(side==='w'?'Q':'q')&&pieceAttacksSquare(child.board,sq,king,pc)) {queenSq=sq;break;}
  }
  if(queenSq<0)return {penalty:0,checkingQueen:null,pawnChases:[],safeQueenEscapes:0};
  const pawnChases=[];
  for(const reply of legal(child)) {
    const pawn=child.board[reply.from];
    if(pawn!==(foe==='w'?'P':'p'))continue;
    const after=make(child,reply);
    if(inCheck(after,foe))continue;
    const queen=after.board[queenSq];
    if(queen!==(side==='w'?'Q':'q')||!pieceAttacksSquare(after.board,reply.to,queenSq,pawn))continue;
    let safeQueenEscapes=0;
    for(const escape of legal(after)) {
      if(escape.from!==queenSq)continue;
      const destination=make(after,escape);
      if(!attacked(destination,escape.to,foe))safeQueenEscapes++;
    }
    pawnChases.push({reply:uci(reply),queenSquare:sqName(queenSq),pawnSquare:sqName(reply.to),safeQueenEscapes});
  }
  if(!pawnChases.length)return {penalty:0,checkingQueen:sqName(queenSq),pawnChases,safeQueenEscapes:0};
  const forcedTempo=pawnChases.some(x=>x.safeQueenEscapes>0);
  return {penalty:forcedTempo?11500:17500,checkingQueen:sqName(queenSq),pawnChases,
    safeQueenEscapes:Math.max(...pawnChases.map(x=>x.safeQueenEscapes))};
}
const STRATEGIC_PHASE_CACHE = new WeakMap();
function strategicPhaseProfile(p) {
  const cached=STRATEGIC_PHASE_CACHE.get(p);
  if(cached)return cached;
  const material=gamePhase(p);
  const home={
    w:{n:[113,118],b:[114,117],king:116,rooks:[112,119]},
    b:{n:[1,6],b:[2,5],king:4,rooks:[0,7]}
  };
  let undevelopedMinors=0,developedMinors=0,centralPawns=0,centralFilesOccupied=0;
  let uncastledKings=0,castledKings=0,activeRooks=0;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc==='.')continue;
    const color=colorOf(pc),type=pc.toLowerCase();
    if(type==='n'||type==='b') {
      if(home[color][type].includes(sq))undevelopedMinors++;
      else developedMinors++;
    }
    if(type==='p'&&(sq&7)>=3&&(sq&7)<=4) {
      centralPawns++;
      centralFilesOccupied|=1<<(sq&7);
    }
    if(type==='r'&&!home[color].rooks.includes(sq))activeRooks++;
  }
  for(const color of ['w','b']) {
    const king=kingSquare(p,color);
    const homeRank=color==='w'?7:0;
    const file=king<0?-1:king&7;
    const castled=king>=0&&(king>>4)===homeRank&&(file===2||file===6);
    if(castled)castledKings++;
    else uncastledKings++;
  }
  const occupiedCentralFiles=((centralFilesOccupied&8)?1:0)+((centralFilesOccupied&16)?1:0);
  const remainingMinors=developedMinors+undevelopedMinors;
  const developmentCompletion=remainingMinors?developedMinors/remainingMinors:1;
  const centralTransition=1-Math.min(1,centralPawns/4);
  const kingSafetyCompletion=castledKings/2;
  const openingPressure=
    (1-developmentCompletion)*0.45+
    centralTransition*0.25+
    (1-kingSafetyCompletion)*0.30;
  let phase='middlegame';
  if(material.phase<=8)phase='endgame';
  else if(material.phase>=16&&openingPressure>=0.40)phase='opening';
  const profile={
    phase,materialPhase:material.phase,queens:material.queens,rooks:material.rooks,
    minors:material.minors,undevelopedMinors,developedMinors,centralPawns,
    occupiedCentralFiles,activeRooks,castledKings,uncastledKings,
    developmentCompletion:Math.round(developmentCompletion*1000)/1000,
    centralTransition:Math.round(centralTransition*1000)/1000,
    kingSafetyCompletion:Math.round(kingSafetyCompletion*1000)/1000,
    openingPressure:Math.round(openingPressure*1000)/1000
  };
  STRATEGIC_PHASE_CACHE.set(p,profile);
  return profile;
}
function strategicGoalSignals(p,color,phase) {
  if(phase==='opening') {
    const plan=openingPlanProfile(p,color);
    return {
      undevelopedMinors:plan.undevelopedMinors,
      centralPawns:plan.centralPawns,
      kingCastled:plan.kingCastled,
      castlingRights:plan.castlingRights,
      queenMovedEarly:plan.earlyQueenPenalty>0
    };
  }
  if(phase==='middlegame') {
    const plan=middlegamePlanProfile(p,color);
    return {
      outpostCount:plan.pieces.filter(piece=>piece.outpost).length,
      rookCount:plan.rooks,
      openRookFiles:plan.openRookFiles,
      centerControl:plan.centerControl,
      space:plan.space
    };
  }
  const plan=endgamePlanProfile(p,color);
  const own=color==='w'?'P':'p',foe=color==='w'?'p':'P';
  let ownPawns=0,enemyPawns=0;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    if(p.board[sq]===own)ownPawns++;
    else if(p.board[sq]===foe)enemyPawns++;
  }
  const passed=plan.passedPawns;
  const advances=passed.map(square=>color==='w'?Number(square[1])-1:8-Number(square[1]));
  const progress=advances.length?advances.reduce((sum,value)=>sum+value,0)/(advances.length*6):0;
  return {
    passedPawns:passed.length,
    passedPawnProgress:progress,
    kingActivity:plan.kingActivity,
    pawnMajority:Math.max(0,ownPawns-enemyPawns)
  };
}
function strategicGoalEvaluationTargets(searchContext) {
  const targets={};
  const goals=searchContext?[searchContext.primary,...(searchContext.secondary||[])]:[];
  const keys={
    'develop-minors':'developMinors','contest-center':'contestCenter',
    'castle-king':'castleKing','occupy-outpost':'occupyOutpost',
    'activate-rooks':'activateRooks','improve-center-control':'improveCenterControl',
    'gain-space':'gainSpace','advance-passed-pawn':'advancePassedPawn',
    'activate-king':'activateKing','create-passer':'createPasser'
  };
  for(const goal of goals) {
    if(!goal)continue;
    const familyTargets={
      "King's Gambit":'developMinors','Italian Game':'contestCenter',
      "Queen's Gambit":'contestCenter','Sicilian Defense':'contestCenter',
      "King's Indian Defense":'contestCenter','Scandinavian Defense':'developMinors'
    };
    const key=goal.type==='opening-family-plan'?familyTargets[goal.target]:keys[goal.type];
    if(!key||targets[key])continue;
    targets[key]=Object.freeze({
      baseline:goal.progress||0,
      weight:4+(goal.priority||50)*0.06
    });
  }
  return Object.freeze(targets);
}
function analyzeStrategicGoals(fen,color=null,previousGoals=[],updateIndex=0,previousJournal=[],openingRecognition=null) {
  const p=typeof fen==='string'?position(fen):clone(fen);
  const phase=strategicPhaseProfile(p).phase;
  const sides=color?[color]:['w','b'];
  const output={phase,sideToMove:p.turn,openingRecognition,bySide:{},journal:[]};
  const priorJournal=Array.isArray(previousJournal)?previousJournal:[];
  for(const side of sides) {
    let emergency=false;
    if(side===p.turn) {
      if(inCheck(p,side)) emergency={type:'king-in-check',
        title:'Resolve the immediate check',
        evidence:['Side to move is in check']};
      else {
        const safety=legalTacticalSafetyProfile(p,side);
        const urgent=safety.vulnerable
          .filter(item=>item.piece!=='p'&&item.risk>=90)
          .sort((a,b)=>b.risk-a.risk||b.value-a.value)[0];
        if(urgent)emergency={
          type:'protect-tactical-piece',target:urgent.square,
          title:'Protect the exposed '+urgent.piece.toUpperCase()+' on '+urgent.square,
          evidence:[`Legal attackers: ${urgent.attackers.map(item=>item.piece+' on '+sqName(item.square)).join(', ')}`,
            `Legal defenders: ${urgent.defenders.length}`,`Exposure risk: ${urgent.risk}`]
        };
      }
    }
    const candidates=generateStrategicGoalCandidates({
      phase,side,signals:strategicGoalSignals(p,side,phase),
      openingProfile:phase==='opening'?openingRecognition:null,emergency
    });
    const previous=Array.isArray(previousGoals)?previousGoals.filter(goal=>goal.side===side):[];
    const reconciled=reconcileStrategicGoalState(previous,candidates,{updateIndex,phase});
    const goals=reconciled.goals;
    output.journal.push(...reconciled.events);
    const searchContext=createStrategicSearchContext(goals,{updateIndex});
    output.bySide[side]={candidates,goals,searchContext,evaluationTargets:strategicGoalEvaluationTargets(searchContext)};
  }
  output.journal=[...priorJournal,...output.journal].slice(-250);
  output.statistics=output.journal.reduce((stats,event)=>{
    stats[event.type]=(stats[event.type]||0)+1;
    return stats;
  },{created:0,completed:0,cancelled:0,dormant:0,expired:0,reactivated:0,'progress-changed':0});
  return output;
}
function isOpeningPhase(p) {
  return strategicPhaseProfile(p).phase==='opening';
}
function openingPlanProfile(p,color) {
  const sign=color==='w'?1:-1;
  const home=color==='w'
    ? {n:[113,118],b:[114,117],q:115,k:116}
    : {n:[1,6],b:[2,5],q:3,k:4};
  let developedMinors=0,undevelopedMinors=0,queenMoved=false;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc==='.'||colorOf(pc)!==color)continue;
    const type=pc.toLowerCase();
    if(type==='n'||type==='b') {
      if(!home[type].includes(sq))developedMinors++;
      else undevelopedMinors++;
    }
    if(type==='q'&&sq!==home.q)queenMoved=true;
  }
  const centerSquares=[51,52,67,68];
  let centralPawns=0,centerControl=0;
  for(const sq of centerSquares) {
    if(p.board[sq]===(color==='w'?'P':'p'))centralPawns++;
    if(attacked(p,sq,color))centerControl++;
  }
  const king=kingSquare(p,color),homeRank=color==='w'?7:0;
  const kingCastled=king>=0&&(king>>4)===homeRank&&((king&7)===2||(king&7)===6);
  const rights=color==='w'?(p.castle.includes('K')||p.castle.includes('Q')):
    (p.castle.includes('k')||p.castle.includes('q'));
  const earlyQueenPenalty=queenMoved&&developedMinors<3?18:0;
  const kingSafetyPenalty=!kingCastled&&!rights&&isOpeningPhase(p)?8:0;
  const score=developedMinors*16+centralPawns*12+centerControl*2+
    (kingCastled?18:0)-earlyQueenPenalty-kingSafetyPenalty;
  return {color,developedMinors,undevelopedMinors,centralPawns,centerControl,
    queenMoved,kingCastled,castlingRights:rights,earlyQueenPenalty,
    kingSafetyPenalty,score};
}
function openingPlanMoveOrderBonus(before,after,side) {
  if(!isOpeningPhase(before))return 0;
  const beforePlan=openingPlanProfile(before,side);
  const afterPlan=openingPlanProfile(after,side);
  // One centipawn is represented by roughly 100 ordering units. This is
  // deliberately a move-ordering hint; the search still evaluates every move.
  return Math.max(-4200,Math.min(4200,
    Math.round((afterPlan.score-beforePlan.score)*70)));
}
function samePositionIdentity(a,b) {
  return bookKey(a)===bookKey(b);
}
function inferMoveSequence(history,rootPosition) {
  const positions=[];
  for(const fen of (Array.isArray(history)?history.slice(-12):[])) {
    try { positions.push(typeof fen==='string'?position(fen):clone(fen)); }
    catch { /* malformed optional history entries are ignored */ }
  }
  if(!positions.length||!samePositionIdentity(positions[positions.length-1],rootPosition))
    positions.push(clone(rootPosition));
  const moves=[];
  for(let i=0;i<positions.length-1;i++) {
    const before=positions[i],after=positions[i+1];
    if(before.turn===after.turn)continue;
    const target=bookKey(after);
    const match=legal(before).find(move=>bookKey(make(before,move))===target);
    if(match) {
      const afterMove=make(before,match);
      const strategic=strategicPlanMoveAudit(before,afterMove,match,moves);
      moves.push({move:uci(match),piece:before.board[match.from].toLowerCase(),
        color:before.turn,from:sqName(match.from),to:sqName(match.to),plan:strategic.plan});
    }
  }
  return moves;
}
function openingRepeatPenalty(p,m,historyMoves) {
  if(!isOpeningPhase(p))return {penalty:0,repeatCount:0,reason:null};
  const moving=p.board[m.from],type=moving.toLowerCase();
  if(type!=='n'&&type!=='b')return {penalty:0,repeatCount:0,reason:null};
  const id=uci(m),recent=historyMoves.slice(-8);
  const repeatCount=recent.filter(item=>item.move===id).length;
  const previousSameSide=[...recent].reverse().find(item=>
    item.color===p.turn&&item.piece===type);
  const reversesPrevious=!!previousSameSide&&
    previousSameSide.from===sqName(m.to)&&previousSameSide.to===sqName(m.from);
  const penalty=repeatCount?Math.min(6200,2200*repeatCount):
    reversesPrevious?1500:0;
  return {penalty,repeatCount,reason:repeatCount?'recent-identical-move':
    reversesPrevious?'same-piece-backtrack':null};
}
function openingDiagnostics(p,historyMoves) {
  const white=openingPlanProfile(p,'w'),black=openingPlanProfile(p,'b');
  const recentMoves=historyMoves.slice(-8);
  return {active:isOpeningPhase(p),white,black,recentMoves,
    repeatedMinorMoves:recentMoves.filter((item,index)=>
      recentMoves.slice(0,index).some(previous=>previous.move===item.move))};
}

function legalCaptureGainOnSquareDeep(p,target,attackerSide=null) {
  if(!inside(target)||p.board[target]==='.')return 0;
  const side=attackerSide||p.turn;
  const attackPosition=side===p.turn?p:{...p,turn:side};
  const captures=legal(attackPosition).filter(move=>move.to===target).slice(0,4);
  let best=0;
  for(const move of captures)best=Math.max(best,legalStaticExchange(attackPosition,move,16));
  return best;
}
function quickPositionSafetyProfile(p,side) {
  const foe=enemy(side),items=[];
  let risk=0;
  for(let sq=0;sq<128;sq++) {
    if(!inside(sq)){sq+=7;continue;}
    const pc=p.board[sq];
    if(pc==='.'||colorOf(pc)!==side||pc.toLowerCase()==='k')continue;
    const value=VALUES[pc.toLowerCase()]||0;
    const attackers=legalAttackersTo(p,sq,foe);
    if(!attackers.length)continue;
    const defenders=legalDefendersOf(p,sq,side);
    const leastAttacker=Math.min(...attackers.map(item=>VALUES[item.piece]||0));
    const captureGain=legalCaptureGainOnSquareDeep(p,sq,foe);
    let pieceRisk=0;
    if(defenders.length===0)
      pieceRisk=captureGain>0?Math.round(value*0.62):Math.round(value*0.08);
    else if(attackers.length>=defenders.length)
      pieceRisk=captureGain>0?Math.round(value*0.34):Math.round(value*0.06);
    else if(captureGain>0)pieceRisk=Math.round(value*0.10);
    if(pieceRisk) {
      risk+=pieceRisk;
      items.push({square:sqName(sq),piece:pc.toLowerCase(),value,risk:pieceRisk,
        attackers,defenders,leastAttacker,captureGain});
    }
  }
  return {risk,items};
}
function fastRootExistingThreatAudit(before,after,side,ctx) {
  const foe=enemy(side), unresolvedExistingExposure=[];
  let unresolvedExistingRisk=0;
  // Compute the small set of already-pressured major pieces once per root,
  // not once for every legal candidate and every iterative-deepening pass.
  if(!ctx.rootFastExistingThreats) {
    ctx.rootFastExistingThreats=[];
    for(let sq=0;sq<128;sq++) {
      if(!inside(sq)){sq+=7;continue;}
      const pc=before.board[sq];
      if(pc==='.'||colorOf(pc)!==side||!['n','b','r','q'].includes(pc.toLowerCase()))continue;
      const attackers=legalAttackersTo(before,sq,foe);
      if(attackers.length)ctx.rootFastExistingThreats.push({square:sq,piece:pc,value:VALUES[pc.toLowerCase()]||0});
    }
  }
  for(const threatened of ctx.rootFastExistingThreats) {
    const {square:sq,piece:pc,value}=threatened;
    // Moving the threatened piece, taking its attacker, or adding enough
    // defenders resolves the immediate danger. Otherwise keep a root penalty.
    if(after.board[sq]!==pc)continue;
    const attackers=legalAttackersTo(after,sq,foe);
    if(!attackers.length)continue;
    const defenders=legalDefendersOf(after,sq,side);
    if(defenders.length>attackers.length)continue;
    const leastAttacker=Math.min(...attackers.map(item=>VALUES[item.piece]||0));
    const risk=Math.round(value*(defenders.length?0.34:0.62));
    unresolvedExistingExposure.push({square:sqName(sq),piece:pc.toLowerCase(),
      value,risk,attackers,defenders,leastAttacker});
    unresolvedExistingRisk+=risk;
  }
  const unresolvedExposurePenaltyCp=Math.min(1800,Math.round(unresolvedExistingRisk*1.35));
  return {beforeRisk:unresolvedExistingRisk,afterRisk:unresolvedExistingRisk,
    newlyExposedAfterMove:[],addedRisk:0,unresolvedExistingExposure,
    unresolvedExistingRisk,unresolvedExposurePenaltyCp,newlyOverloadedDefenders:[],
    dependencyPenaltyCp:0,exposurePenaltyCp:0,
    penaltyCp:unresolvedExposurePenaltyCp,
    penalty:Math.min(90000,unresolvedExistingRisk*48)};
}
function quickRootSafetyAudit(p,child,side,ctx) {
  const before=ctx.rootQuickSafetyBaseline||
    (ctx.rootQuickSafetyBaseline=quickPositionSafetyProfile(p,side));
  const afterMove=quickPositionSafetyProfile(child,side);
  const beforeByKey=new Map(before.items.map(item=>[item.square+':'+item.piece,item]));
  const newlyExposedAfterMove=afterMove.items.filter(item=>{
    const old=beforeByKey.get(item.square+':'+item.piece);
    return !old||item.risk>old.risk;
  }).map(item=>{
    const old=beforeByKey.get(item.square+':'+item.piece);
    return {...item,risk:old?Math.max(0,item.risk-old.risk):item.risk};
  }).filter(item=>item.risk>0);
  const beforeStructure=ctx.rootQuickStructureBaseline||
    (ctx.rootQuickStructureBaseline=defensiveStructureProfile(p,side));
  const afterStructure=defensiveStructureProfile(child,side);
  const priorOverloads=new Set(beforeStructure.overloadedDefenders.map(item=>item.square+':'+item.piece));
  const newlyOverloadedDefenders=afterStructure.overloadedDefenders
    .filter(item=>!priorOverloads.has(item.square+':'+item.piece))
    .map(item=>{
      const square=parseSq(item.square);
      const underAttack=legalAttackersTo(child,square,enemy(side));
      return {...item,underAttack,criticalTargets:item.criticalTargets.map(target=>({
        ...target,captureGain:legalCaptureGainOnSquareDeep(child,parseSq(target.square),enemy(side))
      }))};
    });
  const addedRisk=newlyExposedAfterMove.reduce((sum,item)=>sum+item.risk,0);
  const overloadLoad=newlyOverloadedDefenders.reduce((sum,item)=>
    sum+item.criticalTargets.reduce((total,target)=>total+target.value,0),0);
  const attackedOverloadDefenders=newlyOverloadedDefenders.filter(item=>item.underAttack.length);
  const dependencyPenaltyCp=Math.min(420,
    Math.round(overloadLoad*0.10)+attackedOverloadDefenders.length*100);
  // These are search-score penalties, not move bans. The main search still
  // decides whether a sacrifice or overloaded defence has concrete compensation.
  const exposurePenaltyCp=Math.min(1200,Math.round(addedRisk*0.9));
  const penaltyCp=Math.min(1500,exposurePenaltyCp+dependencyPenaltyCp);
  return {beforeRisk:before.risk,afterRisk:afterMove.risk,
    newlyExposedAfterMove,addedRisk,newlyOverloadedDefenders,
    dependencyPenaltyCp,exposurePenaltyCp,penaltyCp,
    penalty:Math.min(60000,addedRisk*32+dependencyPenaltyCp*24)};
}
function rootQuickSafetyExtension(audit,depth) {
  if(!audit||depth<1||depth>4)return 0;
  const valuableExposure=(audit.newlyExposedAfterMove||[])
    .some(item=>item.value>=300&&item.risk>=150);
  const overloadedDependency=(audit.newlyOverloadedDefenders||[]).length>0&&
    (audit.dependencyPenaltyCp||0)>=70;
  return valuableExposure||overloadedDependency?1:0;
}
function openingMinorDevelopmentBonus(before,after,move) {
  if(!isOpeningPhase(before))return 0;
  const piece=before.board[move.from].toLowerCase();
  if(piece!=='n'&&piece!=='b')return 0;
  const prior=minorMobilityProfile(before,move.from);
  const next=minorMobilityProfile(after,move.to);
  const attackers=legalAttackersTo(after,move.to,enemy(before.turn));
  const defenders=legalDefendersOf(after,move.to,before.turn);
  const pawnPressure=attackers.filter(item=>item.piece==='p').length;
  const activityGain=(next.weighted-prior.weighted)*95+(next.central-prior.central)*55;
  const developmentBonus=90;
  const pressurePenalty=pawnPressure*(defenders.length?160:440)+(attackers.length&&!defenders.length?260:0);
  return Math.max(-1800,Math.min(1800,Math.round(activityGain+developmentBonus-pressurePenalty)));
}
// Before committing a piece to an attacking square, check whether the
// opponent can legally capture it and whether our own pieces can really
// recapture. This is a move-ordering warning, not a ban: search may still
// approve a sound sacrifice with concrete compensation.
function attackDestinationSafetyPenalty(child,move,side) {
  const piece=child.board[move.to];
  if(piece==='.'||piece.toLowerCase()==='p'||piece.toLowerCase()==='k')return 0;
  const foe=enemy(side),value=VALUES[piece.toLowerCase()]||0;
  const attackers=legalAttackersTo(child,move.to,foe);
  if(!attackers.length)return 0;
  const defenders=legalDefendersOf(child,move.to,side);
  const leastAttacker=Math.min(...attackers.map(item=>VALUES[item.piece]||0));
  if(leastAttacker>=value)return 0;
  // A raw attacker/defender count is insufficient, but it is a useful cheap
  // warning when a cheaper enemy piece can take our attacker and recaptures
  // do not outnumber the legal captures.
  if(defenders.length>attackers.length)return 0;
  const imbalance=Math.max(0,attackers.length-defenders.length);
  const attackerAdvantage=Math.max(0,value-leastAttacker);
  const base=Math.round(Math.min(value*0.34,attackerAdvantage*0.28));
  return Math.min(900,base+imbalance*120);
}
function strategicGoalMoveOrderBonus(before,move,after,ctx) {
  const goalContext=ctx?.strategicGoalContext;
  if(!goalContext)return 0;
  const id=uci(move);
  if(ctx.strategicGoalBonusCache?.has(id))return ctx.strategicGoalBonusCache.get(id);
  const goals=[goalContext.primary,...(goalContext.secondary||[])].filter(goal=>goal&&goal.side===before.turn);
  if(!goals.length)return 0;
  const side=before.turn,piece=before.board[move.from].toLowerCase();
  const fromRow=move.from>>4,fromFile=move.from&7,toRow=move.to>>4,toFile=move.to&7;
  const central=toFile>=2&&toFile<=5&&toRow>=2&&toRow<=5;
  const matches=[];
  const home=side==='w'?{n:[113,118],b:[114,117]}:{n:[1,6],b:[2,5]};
  const isPassedPawn=(pos,square)=>{
    const row=square>>4,file=square&7,foe=side==='w'?'p':'P';
    for(let sq=0;sq<128;sq++) {
      if(!inside(sq)){sq+=7;continue;}
      if(pos.board[sq]!==foe)continue;
      if(Math.abs((sq&7)-file)<=1&&
        (side==='w'?(sq>>4)<=row:(sq>>4)>=row))return false;
    }
    return true;
  };
  for(const goal of goals) {
    let matched=false,penalty=false;
    if(goal.type==='develop-minors')
      matched=(piece==='n'||piece==='b')&&home[piece].includes(move.from)&&!home[piece].includes(move.to);
    else if(goal.type==='contest-center'||goal.type==='improve-center-control')
      matched=central||(piece==='p'&&toFile>=2&&toFile<=5&&fromFile>=2&&fromFile<=5);
    else if(goal.type==='castle-king')
      matched=move.flags==='castleK'||move.flags==='castleQ';
    else if(goal.type==='occupy-outpost'&&(piece==='n'||piece==='b'))
      matched=(toFile>=2&&toFile<=5&&(side==='w'?toRow<=4:toRow>=3))&&
        middlegamePlanProfile(after,side).pieces.some(item=>item.square===sqName(move.to)&&item.outpost);
    else if(goal.type==='activate-rooks'&&piece==='r') {
      let ownPawnOnFile=false;
      for(let row=0;row<8;row++)
        if(before.board[row*16+toFile]===(side==='w'?'P':'p'))ownPawnOnFile=true;
      matched=!ownPawnOnFile;
    } else if(goal.type==='gain-space')
      matched=(piece==='p'&&(side==='w'?toRow<=3:toRow>=4))||
        ((piece==='n'||piece==='b')&&(side==='w'?toRow<fromRow:toRow>fromRow)&&central);
    else if(goal.type==='advance-passed-pawn'&&piece==='p')
      matched=(side==='w'?toRow<fromRow:toRow>fromRow)&&isPassedPawn(after,move.to);
    else if(goal.type==='activate-king'&&piece==='k') {
      const fromDistance=Math.abs(fromFile-3.5)+Math.abs(fromRow-3.5);
      const toDistance=Math.abs(toFile-3.5)+Math.abs(toRow-3.5);
      matched=toDistance<fromDistance;
    } else if(goal.type==='create-passer'&&piece==='p')
      matched=isPassedPawn(after,move.to)&&!isPassedPawn(before,move.from);
    else if(goal.type==='opening-family-plan') {
      const family=goal.target;
      if(family==="King's Gambit")
        matched=side==='w'
          ?(piece==='p'&&(toFile>=5||toFile===4&&toRow<=3))||
            ((piece==='n'||piece==='b')&&home[piece].includes(move.from)&&central)
          :(piece==='n'||piece==='b')&&home[piece].includes(move.from)&&central;
      else if(family==='Italian Game')
        matched=((piece==='n'||piece==='b')&&home[piece].includes(move.from)&&central)||
          move.flags==='castleK'||move.flags==='castleQ';
      else if(family==="Queen's Gambit")
        matched=central||(piece==='p'&&toFile>=2&&toFile<=5);
      else if(family==='Sicilian Defense')
        matched=(piece==='p'&&(toFile===3||toFile===4))||
          ((piece==='n'||piece==='b')&&central);
      else if(family==="King's Indian Defense")
        matched=piece==='p'&&(side==='b'?(toFile===4||toFile===5)&&toRow>=3:
          toFile>=2&&toFile<=5);
      else if(family==='Scandinavian Defense')
        matched=(piece==='n'||piece==='b')&&home[piece].includes(move.from);
    }
    else if(goal.type==='protect-tactical-piece')
      matched=goal.target===sqName(move.from);
    else if(goal.type==='queen-retreat-tempo'&&piece==='q')penalty=true;
    if(matched||penalty)matches.push({id:goal.id,
      bonus:penalty?-90:Math.min(360,Math.round(80+goal.priority*2.2)),
      reason:penalty?'avoid-extra-queen-tempo':goal.type});
  }
  const selected=matches.sort((a,b)=>b.bonus-a.bonus)[0];
  const bonus=selected?selected.bonus:0;
  if(ctx.strategicGoalBonusCache)ctx.strategicGoalBonusCache.set(id,bonus);
  if(selected&&ctx.strategicGoalDiagnostics)ctx.strategicGoalDiagnostics.set(id,{
    move:id,bonus,matchedGoals:matches.filter(item=>item.bonus>0).map(item=>item.id),reason:selected.reason
  });
  return bonus;
}
function moveOrder(p,m,ctx=null,ply=0,ttMove=null) {
  const id=moveId(m),isTTMove=!!(ttMove && id===moveId(ttMove));
  const victim=m.flags==='ep'?(p.turn==='w'?'p':'P'):p.board[m.to], attacker=p.board[m.from];
  const child=make(p,m);
  // Expensive motif and counter-threat scans are most valuable near the root.
  // At deeper plies, captures/checks/TT/killer/history ordering is cheaper and
  // lets alpha-beta spend its budget on actual continuations.
  const deepTactics=!!(ctx&&!ctx.fastMode&&ply<=2);
  const tactical=deepTactics?tacticalMoveOrderBonus(p,m,child):0;
  // Apply a bounded warning to attacks that leave the moving piece en prise.
  // This is enabled in both normal and fast modes; the legal exchange check
  // prevents pinned/illegal defenders from creating false reassurance.
  const attackSafety=ply<=2?attackDestinationSafetyPenalty(child,m,p.turn):0;
  // Keep the live search fast: a cheap immediate-exposure scan penalizes
  // newly hanging pieces without running a multi-branch four-ply audit for
  // every root move. The full audit is retained for the selected move report.
  let safety=0,motifBonus=0;
  if(ctx&&ply===0) {
    // Root safety is mandatory in both normal and fast search modes. Fast mode
    // may simplify deeper ordering, but it must not ignore a queen already en prise.
    if(!ctx.rootQuickSafetyCache)ctx.rootQuickSafetyCache=new Map();
    if(!ctx.rootQuickSafetyCache.has(uci(m))) {
      const audit=ctx.fastMode?
        fastRootExistingThreatAudit(p,child,p.turn,ctx):
        quickRootSafetyAudit(p,child,p.turn,ctx);
      ctx.rootQuickSafetyCache.set(uci(m),audit);
      if(ctx.rootQuickSafetyDiagnostics&&audit.penalty)
        ctx.rootQuickSafetyDiagnostics.set(uci(m),{move:uci(m),...audit});
    }
    safety+=ctx.rootQuickSafetyCache.get(uci(m)).penalty;
  }
  // The opening book is a move-order hint only. It must never lock the root
  // to a single randomly selected move and bypass the engine's comparison.
  const bookBonus=ctx&&ply===0&&ctx.bookPreferredMove===id?1800:0;
  let openingBonus=0;
  const strategicGoalBonus=ctx&&ply===0?strategicGoalMoveOrderBonus(p,m,child,ctx):0;
  if(ctx&&ply===0&&!ctx.fastMode&&isOpeningPhase(p)) {
    const planBonus=openingPlanMoveOrderBonus(p,child,p.turn);
    const minorDeploymentBonus=openingMinorDevelopmentBonus(p,child,m);
    const repeat=openingRepeatPenalty(p,m,ctx.openingMoveHistory||[]);
    openingBonus=planBonus+minorDeploymentBonus-repeat.penalty;
    if(ctx.rootMinorDeploymentDiagnostics&&minorDeploymentBonus!==0)
      ctx.rootMinorDeploymentDiagnostics.set(id,{move:uci(m),piece:attacker.toLowerCase(),
        bonus:minorDeploymentBonus,planBonus,repeatPenalty:repeat.penalty});
    if(repeat.penalty&&ctx.openingRepeatDiagnostics)
      ctx.openingRepeatDiagnostics.set(id,{...repeat,move:uci(m),planBonus,minorDeploymentBonus});
  }
  if(isTTMove)return 2000000000-safety-attackSafety+openingBonus+strategicGoalBonus+motifBonus;
  if(victim!=='.' || m.promo) {
    const exchange=see(p,m);
    const mas=exchangeStrategy(p,m,exchange);
    const positional=positionalExchangeIntel(p,m,exchange);
    return 1000000+exchange*100+(victim!=='.'?VALUES[victim.toLowerCase()]:0)*2-VALUES[attacker.toLowerCase()]+mas.orderBonus+positional.positionalDelta+tactical+bookBonus+openingBonus+strategicGoalBonus+motifBonus-safety-attackSafety;
  }
  // A check is not automatically a good move. Keep routine checks ahead of
  // quiet moves without letting easily parried checks dominate ordering.
  const checkBonus=inCheck(child,child.turn)?6500:0;
  const cctBonus=deepTactics?cctMoveOrderBonus(p,child,p.turn):0;
  if(ctx && ctx.killers[ply]) {
    if(ctx.killers[ply][0]===id) return 900000+tactical+cctBonus+bookBonus+openingBonus+strategicGoalBonus+motifBonus-safety-attackSafety;
    if(ctx.killers[ply][1]===id) return 800000+tactical+cctBonus+bookBonus+openingBonus+motifBonus-safety-attackSafety;
    const history=ctx.history[(p.turn==='w'?0:1)*16384+id];
    return history+checkBonus+tactical+cctBonus+bookBonus+openingBonus+strategicGoalBonus+motifBonus-safety-attackSafety;
  }
  return (m.flags.startsWith('castle')?2400:0)+checkBonus+tactical+cctBonus+bookBonus+openingBonus+strategicGoalBonus+motifBonus-safety-attackSafety;
}
function orderMoves(p,moves,ctx,ply,ttMove=null,quiescenceMode=false) {
  const checked=inCheck(p);
  const checkers=checked?checkingPieces(p):[];
  return moves.map((move,index)=>{
    const child=make(p,move);
    const capture=p.board[move.to]!=='.'||move.flags==='ep'||move.promo;
    const evasionBonus=checked?checkEvasionOrderBonus(p,move,child,checkers):0;
    const exchangeOrder=quiescenceMode&&capture?Math.max(-1200,Math.min(1200,see(p,move)))*2:0;
    const score=moveOrder(p,move,ctx,ply,ttMove)+evasionBonus+exchangeOrder+
      (quiescenceMode?(inCheck(child,child.turn)?25000:0)+(capture?0:100):0);
    return {move,index,score};
  }).sort((a,b)=>b.score-a.score||a.index-b.index).map(item=>item.move);
}
function legalCaptureGainOnSquare(p,target) {
  if(!inside(target)||p.board[target]==='.'||!attacked(p,target,p.turn))return 0;
  let best=0;
  for(const reply of legal(p)) {
    if(reply.to!==target)continue;
    best=Math.max(best,legalStaticExchangeGreedy(p,reply));
  }
  return best;
}
function tacticalExposureExtension(p,move,child,depth,budget) {
  if(budget<=0||depth>3||depth<1)return null;
  const piece=child.board[move.to];
  if(piece==='.'||!['n','b','r','q'].includes(piece.toLowerCase()))return null;
  if(!attacked(child,move.to,child.turn))return null;
  const gain=legalCaptureGainOnSquare(child,move.to);
  const type=piece.toLowerCase();
  const threshold=type==='q'?500:type==='r'?250:180;
  if(gain<threshold)return null;
  return {piece:type,captureGain:gain,extraPlies:1};
}
function captureRecaptureExtension(p,move,child,depth,budget) {
  if(budget<=0||depth>4||depth<1)return null;
  const isCapture=p.board[move.to]!=='.'||move.flags==='ep';
  if(!isCapture)return null;
  // Extend only when the opponent has a legal recapture on the capture
  // square. One extra ply lets the search see that reply instead of ending
  // immediately after the first capture.
  for(const reply of legal(child)) {
    if(reply.to===move.to)
      return {square:sqName(move.to),reply:uci(reply),extraPlies:1};
  }
  return null;
}
function search(p,depth,alpha,beta,tt,ctx,ply=0,pvNode=true,allowNull=true,extensionBudget=1,checkExtensionBudget=1) {
  return withRepetitionGuard(p,ctx,()=>searchNode(p,depth,alpha,beta,tt,ctx,ply,pvNode,allowNull,extensionBudget,checkExtensionBudget));
}
function searchNode(p,depth,alpha,beta,tt,ctx,ply=0,pvNode=true,allowNull=true,extensionBudget=1,checkExtensionBudget=1) {
  const repetitionSnapshot=ctx.repetitionHits;
  searchTick(ctx);
  if(insufficientMaterial(p))return 0;
  // Checkmate/stalemate must be recognized before the automatic 75-move draw.
  if(p.half>=150) {
    const terminalMoves=legal(p);
    if(!terminalMoves.length)return inCheck(p)?-MATE+ply:0;
    return 0;
  }
  if(depth<=0)return quiescenceNode(p,alpha,beta,0,ctx,ply);
  // Mate-distance pruning: do not search scores that imply a longer mate
  // than the shortest mate already allowed by the current ply/window.
  alpha=Math.max(alpha,-MATE+ply);
  beta=Math.min(beta,MATE-ply-1);
  if(alpha>=beta)return alpha;
  const key=hash(p), cached=tt.get(key), alphaOriginal=alpha, betaOriginal=beta;
  if(cached && cached.depth>=depth && ply>0) {
    ctx.ttHits++;
    const cachedScore=scoreFromTT(cached.score,ply);
    if(cached.flag==='exact')return cachedScore;
    if(cached.flag==='lower'&&cachedScore>=beta)return cachedScore;
    if(cached.flag==='upper'&&cachedScore<=alpha)return cachedScore;
  }

  const checked=inCheck(p);
  // One bounded extra ply when a pressured friendly piece is itself creating
  // a concrete attack on an enemy queen/rook. Search tests the counter-threat.
  // Check extensions have their own per-line budget. This prevents a long
  // checking sequence from inflating depth while preserving the independent
  // budget for tactical-exposure and defensive-counter-threat extensions.
  const checkExtension=checked && depth<=6 && checkExtensionBudget>0 ? 1 : 0;
  const defenseExtension=!checked && depth<=3 && extensionBudget>0 && defensiveCounterThreats(p,p.turn).length>0 ? 1 : 0;
  if(checkExtension) { depth++; ctx.checkExtensions=(ctx.checkExtensions||0)+1; }
  else if(defenseExtension) { depth++; ctx.defenseExtensions=(ctx.defenseExtensions||0)+1; }
  const nextExtensionBudget=extensionBudget-defenseExtension;
  const nextCheckExtensionBudget=checkExtensionBudget-checkExtension;
  // Null-move pruning: only at non-PV nodes, outside check, with real
  // non-pawn material. Never allow consecutive null moves.
  if(!ctx.disableNullMove && allowNull && !pvNode && !checked && !zugzwangSensitive(p) && depth>=3 &&
     beta<MATE-100 && beta>-MATE+100 && p.half<90 && hasNullMoveMaterial(p)) {
    ctx.nullMoveAttempts=(ctx.nullMoveAttempts||0)+1;
    const reduction=2+Math.floor(depth/5);
    const nullPosition=makeNull(p);
    // A null move is a pruning experiment, not a real game move. Keep its
    // repetition history isolated from the legal principal search path.
    const savedPath=ctx.pathCounts;
    ctx.pathCounts=new Map([[repetitionKey(nullPosition),1]]);
    let nullScore;
    try { nullScore=-search(nullPosition,depth-1-reduction,-beta,-beta+1,tt,ctx,ply+1,false,false,0,0); }
    finally { ctx.pathCounts=savedPath; }
    if(nullScore>=beta) {
      storeTT(tt,key,{depth,score:scoreToTT(nullScore,ply),flag:'lower',move:cached&&cached.move});
      ctx.nullCutoffs++;
      return nullScore;
    }
  }

  let legalMoves=legal(p);
  if(!legalMoves.length)return checked?-MATE+ply:0;
  const ttMove=cached&&cached.move;
  legalMoves=orderMoves(p,legalMoves,ctx,ply,ttMove);
  // At 100 half-moves a player may claim a draw, but may continue
  // searching for a win. Treat the claim as an available zero-score option.
  const canClaimFifty=p.half>=100;
  let best=canClaimFifty?0:-Infinity,bestMove=null,moveIndex=0;
  if(canClaimFifty)alpha=Math.max(alpha,0);
  if(alpha>=beta)return alpha;
  for(const m of legalMoves) {
    const quiet=p.board[m.to]==='.' && m.flags!=='ep' && !m.promo;
    const child=make(p,m);
    const exposure=tacticalExposureExtension(p,m,child,depth,nextExtensionBudget);
    const recapture=exposure?null:captureRecaptureExtension(p,m,child,depth,nextExtensionBudget);
    const extension=exposure||recapture;
    const candidateDepth=depth-1+(extension?extension.extraPlies:0);
    const childExtensionBudget=nextExtensionBudget-(extension?1:0);
    if(exposure) {
      ctx.tacticalExposureExtensions=(ctx.tacticalExposureExtensions||0)+1;
      if(!ctx.tacticalExposureSamples)ctx.tacticalExposureSamples=[];
      if(ctx.tacticalExposureSamples.length<24)
        ctx.tacticalExposureSamples.push({ply,move:uci(m),...exposure});
    }
    if(recapture) {
      ctx.recaptureExtensions=(ctx.recaptureExtensions||0)+1;
      if(!ctx.recaptureExtensionSamples)ctx.recaptureExtensionSamples=[];
      if(ctx.recaptureExtensionSamples.length<24)
        ctx.recaptureExtensionSamples.push({ply,move:uci(m),...recapture});
    }
    let score;
    if(moveIndex===0) {
      score=-search(child,candidateDepth,-beta,-alpha,tt,ctx,ply+1,true,true,childExtensionBudget,nextCheckExtensionBudget);
    } else {
      const reducible=!ctx.disableLMR && !extension && depth>=3 && moveIndex>=3 && quiet && !checked &&
        !inCheck(child) && !m.flags.startsWith('castle');
      if(reducible) {
        ctx.lmrReductions=(ctx.lmrReductions||0)+1;
        const reduction=depth>=6 && moveIndex>=8 ? 2 : 1;
        score=-search(child,candidateDepth-reduction,-alpha-1,-alpha,tt,ctx,ply+1,false,true,childExtensionBudget,nextCheckExtensionBudget);
        if(score>alpha) {
          ctx.lmrResearches=(ctx.lmrResearches||0)+1;
          score=-search(child,candidateDepth,-alpha-1,-alpha,tt,ctx,ply+1,false,true,childExtensionBudget,nextCheckExtensionBudget);
          if(score>alpha && score<beta)
            score=-search(child,candidateDepth,-beta,-alpha,tt,ctx,ply+1,true,true,childExtensionBudget,nextCheckExtensionBudget);
        }
      } else {
        score=-search(child,candidateDepth,-alpha-1,-alpha,tt,ctx,ply+1,false,true,childExtensionBudget,nextCheckExtensionBudget);
        if(score>alpha && score<beta)
          score=-search(child,candidateDepth,-beta,-alpha,tt,ctx,ply+1,true,true,childExtensionBudget,nextCheckExtensionBudget);
      }
    }
    moveIndex++;
    if(score>best){best=score;bestMove=m;}
    if(score>alpha)alpha=score;
    if(alpha>=beta) {
      if(quiet)rememberQuiet(ctx,m,ply,depth,p.turn);
      break;
    }
  }
  // Repetition scores depend on the current path, so never cache a node
  // whose subtree encountered a path repetition.
  if(ctx.repetitionHits===repetitionSnapshot)
    storeTT(tt,key,{depth,score:scoreToTT(best,ply),flag:best<=alphaOriginal?'upper':best>=betaOriginal?'lower':'exact',move:bestMove});
  return best;
}
function cachedRootLegalMoves(position,ctx) {
  // Root candidates are revisited across iterative-deepening passes and by
  // both the mate-in-one and exposure checks. Generate their legal replies
  // once, then reuse the immutable move list for the lifetime of this search.
  const key=toFEN(position);
  if(!ctx.rootLegalReplyCache)ctx.rootLegalReplyCache=new Map();
  if(!ctx.rootLegalReplyCache.has(key))
    ctx.rootLegalReplyCache.set(key,legal(position));
  return ctx.rootLegalReplyCache.get(key);
}
function immediateMateReplyAfterMove(positionAfterMove,ctx) {
  // A player may claim the 50-move or threefold draw before making a mating
  // reply. Do not label a position as a forced mate threat when the claim
  // already ends the game; automatic 75-move draws take precedence as well.
  const repetitionCount=ctx.pathCounts.get(repetitionKey(positionAfterMove))||0;
  if(positionAfterMove.half>=100||repetitionCount>=2)return null;
  // Repetition claims depend on the path, so include the prior occurrence
  // count in this cache key rather than caching only by board/FEN.
  const key=toFEN(positionAfterMove)+'|rep:'+repetitionCount;
  if(ctx.rootImmediateMateCache.has(key))return ctx.rootImmediateMateCache.get(key);
  let mateReply=null;
  for(const reply of cachedRootLegalMoves(positionAfterMove,ctx)) {
    const afterReply=make(positionAfterMove,reply);
    if(!inCheck(afterReply,afterReply.turn))continue;
    if(legal(afterReply).length===0) {
      mateReply=uci(reply);
      break;
    }
  }
  ctx.rootImmediateMateCache.set(key,mateReply);
  return mateReply;
}
function damianoTrapAudit(before,move,after) {
  if(before.turn!=='b'||uci(move)!=='f7f6')return null;
  const play=(p,id)=>{const candidate=legal(p).find(item=>uci(item)===id);return candidate?make(p,candidate):null;};
  const line=['f3e5','f6e5','d1h5','g7g6','h5e5','d8e7','e5h8'];
  let p=after;
  const positions=[];
  for(const id of line) {
    p=play(p,id);
    if(!p)return null;
    positions.push(p);
  }
  if(!inCheck(positions[2])||!inCheck(positions[4])||
     positions[6].board[7]!=='Q'||positions[6].board[119]!=='R')return null;
  return {move:uci(move),name:'Damiano Defense tactical refutation',
    penaltyCp:650,line,features:[
      'Nxe5 exploits the weakened e5 pawn',
      '...fxe5 allows Qh5+',
      '...g6 permits Qxe5+',
      '...Qe7 blocks the check but leaves h8 rook en prise'
    ],verdict:'major-tactical-refutation'};
}
function damianoWhiteRefutationAudit(before,move,after) {
  // The characteristic position after 1.e4 e5 2.Nf3 f6.
  // Nxe5 is a genuine tactical response: accepting the knight opens
  // Qh5+ and Qxe5+, after which the queen reaches the h8 rook.
  if(before.turn!=='w'||uci(move)!=='f3e5')return null;
  const b=before.board;
  if(b[85]!=='N'||b[52]!=='p'||b[37]!=='p'||b[4]!=='k'||
     b[7]!=='r'||b[3]!=='q'||b[22]!=='p'||b[115]!=='Q')return null;
  const play=(p,id)=>{const candidate=legal(p).find(item=>uci(item)===id);return candidate?make(p,candidate):null;};
  const line=['f6e5','d1h5','g7g6','h5e5','d8e7','e5h8'];
  let p=after;
  const positions=[];
  for(const id of line) {
    p=play(p,id);
    if(!p)return null;
    positions.push(p);
  }
  if(!inCheck(positions[1])||!inCheck(positions[3])||
     positions[5].board[7]!=='Q'||positions[5].board[119]!=='R')return null;
  return {move:uci(move),name:'Damiano Defense refutation',
    bonusCp:700,line:['f3e5',...line],
    features:['Nxe5 exploits the weakened e5 pawn',
      '...fxe5 allows Qh5+','...g6 permits Qxe5+',
      '...Qe7 leaves the h8 rook en prise'],
    verdict:'major-tactical-refutation'};
}
function rootSearch(p,depth,alpha,beta,tt,ctx,allowedMoves) {
  const legalRoot=legal(p);
  if(!legalRoot.length)return {move:null,score:inCheck(p)?-MATE:0};
  if(insufficientMaterial(p)||p.half>=150)return {move:null,score:0};
  const key=hash(p), cached=tt.get(key);
  const moves=(allowedMoves||legalRoot).slice();
  const orderedMoves=orderMoves(p,moves,ctx,0,cached&&cached.move);
  // Search moves that do not allow an immediate mate before evaluating
  // losing alternatives. The root mate scan is precomputed once in bestMove,
  // so a narrow aspiration window cannot hide a quiet defensive move.
  orderedMoves.sort((a,b)=>
    Number(ctx.rootImmediateMateThreats.has(uci(a)))-
    Number(ctx.rootImmediateMateThreats.has(uci(b))));
  const alphaOriginal=alpha, betaOriginal=beta;
  // Claimable draws are an available zero-score option, not automatic results.
  // Keep the clean minimax score separate from root-only tactical adjustments.
  // Alpha/beta and TT must never consume heuristic-adjusted root scores.
  const canClaimDraw=ctx.allowClaimDraw===true&&(ctx.rootClaimableDraws||[]).length>0;
  let best=canClaimDraw?0:-Infinity,bestMove=null,selectedSearchScore=best;
  let rawBest=canClaimDraw?0:-Infinity,rawBestMove=null,index=0;
  if(depth===1)ctx.partialRootBest=null;
  if(canClaimDraw)alpha=Math.max(alpha,0);
  if(alpha>=beta)return {move:null,score:alpha};
  for(const m of orderedMoves) {
    searchTick(ctx);
    const child=make(p,m);
    // Tactical exposure extension: do not stop the search just after a
    // move leaves a valuable piece en prise. This covers knights and bishops
    // as well as rooks/queens, so a flashy check or fork cannot hide a simple
    // legal capture at the horizon. The extra depth is not a ban on sacrifices:
    // it gives the engine time to verify forcing compensation.
    let candidateDepth=depth-1;
    const movedPiece=child.board[m.to];
    const movedType=movedPiece.toLowerCase();
    if(['n','b','r','q'].includes(movedType)) {
      let bestCaptureGain=0;
      for(const reply of cachedRootLegalMoves(child,ctx)) {
        if(reply.to!==m.to)continue;
        bestCaptureGain=Math.max(bestCaptureGain,legalStaticExchange(child,reply));
      }
      const threshold=movedType==='q'?500:movedType==='r'?250:180;
      if(bestCaptureGain>=threshold) {
        const extraPlies=movedType==='q'||movedType==='n'||movedType==='b'?2:1;
        candidateDepth+=extraPlies;
        if(!ctx.rootMajorPieceExposure)ctx.rootMajorPieceExposure=new Map();
        ctx.rootMajorPieceExposure.set(uci(m),{
          move:uci(m),piece:movedType,captureGain:bestCaptureGain,extraPlies
        });
      }
    }
    const quickSafetyAudit=ctx.rootQuickSafetyCache?.get(uci(m))||null;
    const safetyExtra=rootQuickSafetyExtension(quickSafetyAudit,depth);
    if(safetyExtra&&candidateDepth<depth+2) {
      candidateDepth+=safetyExtra;
      ctx.rootSafetyExtensionDiagnostics.set(uci(m),{
        move:uci(m),extraPlies:safetyExtra,
        newlyExposed:(quickSafetyAudit.newlyExposedAfterMove||[]).map(item=>({
          square:item.square,piece:item.piece,value:item.value,risk:item.risk
        })),
        newlyOverloadedDefenders:quickSafetyAudit.newlyOverloadedDefenders||[],
        dependencyPenaltyCp:quickSafetyAudit.dependencyPenaltyCp||0,
        immediateRisk:quickSafetyAudit.afterRisk||0,
        beforeRisk:quickSafetyAudit.beforeRisk||0,
        auditType:'quick-immediate-exposure'
      });
    }
    let score;
    // Before trusting a shallow evaluation, explicitly check whether the
    // opponent has a legal mate-in-one reply. This catches quiet defensive
    // failures even when quiescence or a narrow window would otherwise stop
    // before seeing the full mating sequence.
    const mateReply=immediateMateReplyAfterMove(child,ctx);
    if(mateReply) {
      score=-MATE+2;
      ctx.rootImmediateMateThreats.set(uci(m),{
        move:uci(m),matingReply:mateReply,score
      });
    } else if(index===0) {
      score=-search(child,candidateDepth,-beta,-alpha,tt,ctx,1,true);
    } else {
      score=-search(child,candidateDepth,-alpha-1,-alpha,tt,ctx,1,false);
      if(score>alpha && score<beta) score=-search(child,candidateDepth,-beta,-alpha,tt,ctx,1,true);
    }

    const searchScore=score;
    // Verify serious own-piece exposure with a bounded minimax tactical chain.
    // The resulting net-loss penalty is applied to the root score, while
    // material compensation found in the same line protects sound sacrifices.
    if(quickSafetyAudit&&
       ((quickSafetyAudit.penaltyCp||0)>=180||
        (quickSafetyAudit.newlyOverloadedDefenders||[]).length>0)&&
       (ctx.rootTacticalChainDiagnostics.has(uci(m))||ctx.rootTacticalChainDiagnostics.size<8)) {
      let chain=ctx.rootTacticalChainDiagnostics.get(uci(m));
      if(!chain) {
        // Fast mode previously skipped this verification entirely. That left
        // its root exposure penalty as a heuristic guess, even when a short
        // forcing sequence proved the threatened queen/rook was simply lost.
        // Keep the fast-mode audit selective and smaller, but never omit it
        // for a candidate that already triggered the material-safety alarm.
        chain=tacticalChainAudit(child,p.turn,ctx.fastMode?
          {depth:2,branchLimit:2,maxNodes:48}:
          {depth:4,branchLimit:3,maxNodes:140});
        const confidenceScale=chain.truncated?0.45:0.65;
        const rawSafetyPenalty=quickSafetyAudit.penaltyCp||0;
        const chainPenaltyCp=Math.max(0,Math.min(1100,Math.round(chain.netLossCp*confidenceScale)));
        const additionalChainPenaltyCp=Math.max(0,chainPenaltyCp-rawSafetyPenalty);
        chain={...chain,move:uci(m),chainPenaltyCp,additionalChainPenaltyCp};
        ctx.rootTacticalChainDiagnostics.set(uci(m),chain);
      }
      if(chain.additionalChainPenaltyCp&&Math.abs(score)<MATE-100)score-=chain.additionalChainPenaltyCp;
    }

    const openingTrap=damianoTrapAudit(p,m,child);
    if(openingTrap) {
      score-=openingTrap.penaltyCp;
      if(!ctx.rootOpeningTrapDiagnostics)ctx.rootOpeningTrapDiagnostics=new Map();
      ctx.rootOpeningTrapDiagnostics.set(uci(m),openingTrap);
    }
    const damianoResponse=damianoWhiteRefutationAudit(p,m,child);
    if(damianoResponse) {
      score+=damianoResponse.bonusCp;
      ctx.rootDamianoResponseDiagnostics.set(uci(m),damianoResponse);
    }
    const chainAudit=ctx.rootTacticalChainDiagnostics.get(uci(m));
    const rawSafetyPenaltyCp=quickSafetyAudit?.penaltyCp||0;
    const safetyPenaltyCp=chainAudit&&chainAudit.netLossCp<=-180?
      Math.round(rawSafetyPenaltyCp*0.2):rawSafetyPenaltyCp;
    if(safetyPenaltyCp&&Math.abs(score)<MATE-100)score-=safetyPenaltyCp;
    if(safetyPenaltyCp) {
      const prior=ctx.rootQuickSafetyDiagnostics.get(uci(m))||{
        move:uci(m),beforeRisk:quickSafetyAudit.beforeRisk,
        afterRisk:quickSafetyAudit.afterRisk,
        newlyExposedAfterMove:quickSafetyAudit.newlyExposedAfterMove
      };
      ctx.rootQuickSafetyDiagnostics.set(uci(m),{...prior,
        safetyPenaltyCp,addedRisk:quickSafetyAudit.addedRisk});
    }
    // If a root-only adjustment could change the winner, obtain an exact
    // full-window minimax score for this candidate before comparing it.
    // PVS fail-low bounds are not exact enough to be combined with bonuses.
    let verifiedSearchScore=searchScore;
    if(index>0&&score>best) {
      verifiedSearchScore=-search(child,candidateDepth,-Infinity,Infinity,tt,ctx,1,true);
      score=verifiedSearchScore+(score-searchScore);
    }
    if(verifiedSearchScore>rawBest) {
      rawBest=verifiedSearchScore;
      rawBestMove=m;
    }
    index++;
    if(score>best){
      best=score;bestMove=m;selectedSearchScore=verifiedSearchScore;
      ctx.partialRootBest={move:m,score:verifiedSearchScore,adjustedScore:score,depth};
    }
    // Root alpha/beta uses only the unadjusted minimax score.
    if(verifiedSearchScore>alpha)alpha=verifiedSearchScore;
    if(alpha>=beta)break;
  }
  // The transposition table stores a pure search result, never root heuristics.
  storeTT(tt,key,{depth,score:rawBest,flag:rawBest<=alphaOriginal?'upper':rawBest>=betaOriginal?'lower':'exact',move:rawBestMove});
  return {move:bestMove,score:selectedSearchScore,adjustedScore:best,
    rawBestScore:rawBest,rawBestMove:rawBestMove?uci(rawBestMove):null};
}
// WGE's prioritized repertoire. Priority 1 is the Queen's Gambit family,
// priority 2 the King's Gambit, and priority 3 the Italian Game.
// These are curated master-theory branches, not a raw dump of every game.
const OPENING_LINES = [
  // PRIORITY 1: Queen's Gambit and closely related 1.d4/c4 main lines.
  {priority:1,name:"Queen's Gambit",moves:['d2d4','d7d5','c2c4','e7e6','b1c3','g8f6','c1g5','f8e7','e2e3','e8g8','g1f3','h7h6','g5h4','b7b6','f1d3','c8b7','e1g1','b8d7']},
  {priority:1,name:"Queen's Gambit",moves:['d2d4','d7d5','c2c4','c7c6','g1f3','g8f6','b1c3','e7e6','c1g5','f8e7','e2e3','e8g8']},
  {priority:1,name:"Queen's Gambit Accepted",moves:['d2d4','d7d5','c2c4','d5c4','e2e3','g8f6','f1c4','e7e6','g1f3','c7c5','e1g1']},
  {priority:1,name:"Queen's Gambit Accepted",moves:['d2d4','d7d5','c2c4','d5c4','g1f3','g8f6','e2e3','e7e6','f1c4','c7c5']},
  {priority:1,name:"Nimzo-Indian",moves:['d2d4','g8f6','c2c4','e7e6','b1c3','f8b4','e2e3','e8g8','f1d3','d7d5','g1f3','c7c5','e1g1']},
  {priority:1,name:"Queen's Indian / Catalan setup",moves:['d2d4','g8f6','c2c4','e7e6','g1f3','b7b6','g2g3','c8b7','f1g2','f8e7','e1g1','e8g8']},
  {priority:1,name:"King's Indian",moves:['d2d4','g8f6','c2c4','g7g6','b1c3','f8g7','e2e4','d7d6','g1f3','e8g8','f1e2','e7e5']},
  {priority:1,name:"Grünfeld Defense",moves:['d2d4','g8f6','c2c4','g7g6','b1c3','d7d5','c4d5','f6d5','e2e4','d5c3','b2c3','f8g7']},
  {priority:1,name:"Dutch Defense",moves:['d2d4','f7f5','c2c4','g8f6','b1c3','e7e6','g1f3','f8b4','c1g5','e8g8','e2e3']},
  {priority:1,name:"Queen's Gambit via ...e6",moves:['d2d4','e7e6','c2c4','d7d5','b1c3','g8f6','g1f3','f8e7','c1g5','e8g8']},
  {priority:1,name:"Slav Defense",moves:['d2d4','d7d5','c2c4','c7c6','b1c3','g8f6','g1f3','e7e6','c1g5','f8e7']},
  {priority:1,name:"Semi-Slav",moves:['d2d4','d7d5','c2c4','c7c6','b1c3','g8f6','g1f3','e7e6','e2e3','b8d7','f1d3','d5c4']},

  // PRIORITY 2: King's Gambit, accepted and declined branches.
  {priority:2,name:"King's Gambit Accepted",moves:['e2e4','e7e5','f2f4','e5f4','g1f3','g7g5','h2h4','g5g4','f3e5','g8f6','f1c4','d7d5','e4d5','f8d6']},
  {priority:2,name:"King's Gambit Accepted",moves:['e2e4','e7e5','f2f4','e5f4','g1f3','g8f6','f1c4','d7d5','e4d5','f8d6','e1g1','e8g8']},
  {priority:2,name:"King's Gambit Accepted",moves:['e2e4','e7e5','f2f4','e5f4','g1f3','d7d6','d2d4','g7g5','h2h4','g5g4','f3g5']},
  {priority:2,name:"King's Gambit Declined",moves:['e2e4','e7e5','f2f4','f8c5','g1f3','d7d6','f1c4','g8f6','d2d3','b8c6','b1c3','e8g8']},
  {priority:2,name:"Falkbeer Countergambit",moves:['e2e4','e7e5','f2f4','d7d5','e4d5','e5e4','d2d3','g8f6','d3e4','f6e4','g1f3']},
  {priority:2,name:"King's Gambit Declined",moves:['e2e4','e7e5','f2f4','d8h4','g2g3','h4e7','b1c3','c7c6','g1f3','d7d6']},

  // PRIORITY 3: Italian Game repertoire: Pianissimo, classical centre, Evans and Two Knights.
  {priority:3,name:"Giuoco Pianissimo",moves:['e2e4','e7e5','g1f3','b8c6','f1c4','f8c5','c2c3','g8f6','d2d3','d7d6','e1g1','e8g8','f1e1','a7a6','c4b3','c5a7','h2h3','h7h6','b1d2','f8e8','d2f1','c8e6']},
  {priority:3,name:"Giuoco Piano Classical",moves:['e2e4','e7e5','g1f3','b8c6','f1c4','f8c5','c2c3','g8f6','d2d4','e5d4','c3d4','c5b4','c1d2','b4d2','b1d2','d7d5','e4d5','f6d5','e1g1','e8g8']},
  {priority:3,name:"Evans Gambit",moves:['e2e4','e7e5','g1f3','b8c6','f1c4','f8c5','b2b4','c5b4','c2c3','b4a5','d2d4','e5d4','e1g1','d4c3','d1b3','d8f6','e4e5','f6g6','b1c3']},
  {priority:3,name:"Two Knights Defense",moves:['e2e4','e7e5','g1f3','b8c6','f1c4','g8f6','f3g5','d7d5','e4d5','c6a5','c4b5','c7c6','d5c6','b7c6','b5e2','h7h6','g5f3','e5e4','f3e5']},
  {priority:3,name:"Two Knights Defense · 4.d4",moves:['e2e4','e7e5','g1f3','b8c6','f1c4','g8f6','d2d4','e5d4','e4e5','d7d5','c4b5','f6e4','f3d4','c8d7','b5c6','b7c6','e1g1']},
  {priority:3,name:"Hungarian Defense",moves:['e2e4','e7e5','g1f3','b8c6','f1c4','f8e7','d2d4','e5d4','f3d4','g8f6','b1c3','e8g8','c4e2','d7d6']},
  // PRIORITY 3: Fried Liver Attack (Italian Game / Two Knights Defense).
  {priority:3,name:"Fried Liver Attack",moves:['e2e4','e7e5','g1f3','b8c6','f1c4','g8f6','f3g5','d7d5','e4d5','f6d5','g5f7','e8f7','d1f3','f7e6','b1c3','c6b4','c4b3','c7c6','a2a3','b4a6','d2d4']},
  {priority:3,name:"Fried Liver Attack",moves:['e2e4','e7e5','g1f3','b8c6','f1c4','g8f6','f3g5','d7d5','e4d5','f6d5','g5f7','e8f7','d1f3','f7e6','b1c3','c6b4','c4b3','c7c6','d2d4','e5d4']},

  {priority:1,name:"Queen's Gambit Exchange",moves:['d2d4','d7d5','c2c4','e7e6','b1c3','g8f6','c4d5','e6d5','c1g5','f8e7','e2e3','e8g8','f1d3','c7c6','d1c2','b8d7']},
  {priority:1,name:"Tarrasch Defense",moves:['d2d4','d7d5','c2c4','e7e6','b1c3','c7c5','c4d5','e6d5','g1f3','b8c6','c1g5','c8e6','e2e3','g8f6','f1d3','f8e7','e1g1','e8g8']},
  {priority:1,name:"Slav Exchange",moves:['d2d4','d7d5','c2c4','c7c6','c4d5','c6d5','b1c3','g8f6','g1f3','b8c6','c1f4','c8f5','e2e3','e7e6','f1d3']},
  {priority:1,name:"Semi-Slav Meran",moves:['d2d4','d7d5','c2c4','c7c6','b1c3','g8f6','g1f3','e7e6','e2e3','b8d7','f1d3','d5c4','d3c4','b7b5','c4d3','a7a6']},
  {priority:1,name:"Nimzo-Indian Classical",moves:['d2d4','g8f6','c2c4','e7e6','b1c3','f8b4','e2e3','e8g8','f1d3','d7d5','g1f3','c7c5','e1g1','b8c6']},
  {priority:1,name:"Catalan Opening",moves:['d2d4','g8f6','c2c4','e7e6','g2g3','d7d5','f1g2','f8e7','g1f3','e8g8','e1g1','d5c4','d1c2','a7a6','c2c4','b7b5']},
  {priority:1,name:"Queen's Indian Defense",moves:['d2d4','g8f6','c2c4','e7e6','g1f3','b7b6','g2g3','c8b7','f1g2','f8e7','e1g1','e8g8','b1c3','f6e4']},
  {priority:1,name:"King's Indian Main Line",moves:['d2d4','g8f6','c2c4','g7g6','b1c3','f8g7','e2e4','d7d6','g1f3','e8g8','f1e2','e7e5','e1g1','b8c6','d4d5','c6e7']},
  {priority:1,name:"Grünfeld Exchange",moves:['d2d4','g8f6','c2c4','g7g6','b1c3','d7d5','c4d5','f6d5','e2e4','d5c3','b2c3','f8g7','g1f3','c7c5','f1c4','e8g8']},
  {priority:2,name:"Muzio Gambit",moves:['e2e4','e7e5','f2f4','e5f4','g1f3','g7g5','f1c4','g5g4','e1g1','g4f3','d1f3','d8f6','d2d3','f8h6','b1c3','g8e7']},
  {priority:2,name:"King's Gambit Accepted",moves:['e2e4','e7e5','f2f4','e5f4','g1f3','d7d6','d2d4','g7g5','h2h4','g5g4','f3g5','h7h6']},
  {priority:2,name:"King's Gambit Declined",moves:['e2e4','e7e5','f2f4','f8c5','g1f3','d7d6','c2c3','g8f6','d2d4','e5d4','c3d4','c5b4','b1c3']},
  {priority:2,name:"Falkbeer Countergambit",moves:['e2e4','e7e5','f2f4','d7d5','e4d5','e5e4','d2d3','g8f6','d3e4','f6e4','g1f3','f8c5','d1e2','e8g8']},
  {priority:3,name:"Fried Liver Attack",moves:['e2e4','e7e5','g1f3','b8c6','f1c4','g8f6','f3g5','d7d5','e4d5','f6d5','g5f7','e8f7','d1f3','f7e6','b1c3','c6b4','c4b3','c7c6','a2a3','b4a6','d2d4','e5d4','e1g1']},
  {priority:3,name:"Fried Liver Attack",moves:['e2e4','e7e5','g1f3','b8c6','f1c4','g8f6','f3g5','d7d5','e4d5','f6d5','g5f7','e8f7','d1f3','f7e6','b1c3','c6b4','c4b3','c7c6','d2d4','e5d4','c3e4']},

  // Aggressive side repertoire: Halloween Gambit and the Tennison / ICBM trap.
  {priority:3,name:"Halloween Gambit",moves:['e2e4','e7e5','g1f3','b8c6','b1c3','g8f6','f3e5','c6e5','d2d4','e5g6','e4e5','f6g8','f1c4']},
  {priority:3,name:"Tennison Gambit · ICBM",moves:['g1f3','d7d5','e2e4','d5e4','f3g5','g8f6','d2d3','e4d3','f1d3','h7h6','g5f7','e8f7','d3g6','f7g6','d1d8']},
  {priority:3,name:"Vienna Gambit",moves:['e2e4','e7e5','b1c3','g8f6','f2f4','d7d5','f4e5','f6e4','g1f3']},
  {priority:3,name:"Danish Gambit",moves:['e2e4','e7e5','d2d4','e5d4','c2c3','d4c3','f1c4','c3b2','c1b2']},
  {priority:3,name:"Traxler Counterattack",moves:['e2e4','e7e5','g1f3','b8c6','f1c4','g8f6','f3g5','f8c5','g5f7','c5f2','e1f2','f6e4','f2g1','d8h4']},// Alien Gambit (Caro-Kann): a practical, objectively dubious knight sacrifice.
  // Both 3.Nd2 and 3.Nc3 move orders transpose to the same attacking idea.
  {priority:2,name:"Alien Gambit",moves:['e2e4','c7c6','d2d4','d7d5','b1d2','d5e4','d2e4','g8f6','e4g5','h7h6','g5f7','e8f7','g1f3']},
  {priority:2,name:"Alien Gambit",moves:['e2e4','c7c6','d2d4','d7d5','b1c3','d5e4','c3e4','g8f6','e4g5','h7h6','g5f7','e8f7','g1f3']},
  {priority:2,name:"Alien Gambit · Bf5 attack",moves:['e2e4','c7c6','d2d4','d7d5','b1d2','d5e4','d2e4','g8f6','e4g5','h7h6','g5f7','e8f7','g1f3','c8f5','f3e5','f7g8','f1c4','e7e6','g2g4']},
  {priority:2,name:"Alien Gambit · ...c5 solid defense",moves:['e2e4','c7c6','d2d4','d7d5','b1d2','d5e4','d2e4','g8f6','e4g5','h7h6','g5f7','e8f7','g1f3','c6c5','c2c3']},
  {priority:2,name:"Alien Gambit · ...e6 solid defense",moves:['e2e4','c7c6','d2d4','d7d5','b1d2','d5e4','d2e4','g8f6','e4g5','h7h6','g5f7','e8f7','g1f3','e7e6','f1d3','f8d6']},


];
function moveFromTrustedUci(p,id) {
  const from=parseSq(id.slice(0,2)),to=parseSq(id.slice(2,4)),promo=id[4]||null;
  if(!inside(from)||!inside(to)||!p.board[from]||p.board[from]==='.'||colorOf(p.board[from])!==p.turn)
    throw new Error('Invalid trusted opening move: '+id+' from '+toFEN(p));
  const pc=p.board[from],target=p.board[to];
  let flags='';
  if(pc.toLowerCase()==='p'&&to===p.ep&&target==='.')flags='ep';
  else if(pc.toLowerCase()==='p'&&Math.abs(to-from)===32)flags='double';
  else if(pc.toLowerCase()==='k'&&Math.abs(to-from)===2)flags=to>from?'castleK':'castleQ';
  return {from,to,promo,flags};
}
function bookKey(p) {
  // Include castling rights and en-passant state: board+turn alone can
  // accidentally merge positions with different legal moves.
  return toFEN(p).split(' ').slice(0,4).join(' ');
}
// Import 2,357 named black repertoire lines from the CC0 Lichess opening dataset.
OPENING_LINES.push(...BLACK_OPENING_LINES.map(line=>({priority:line.family==='Sicilian'?0:2,eco:line.eco,family:line.family,name:line.name,moves:line.moves,trusted:true})));
const OPENING_BOOK = new Map();
for(const line of OPENING_LINES) {
  let p=position(START_FEN);
  for(const move of line.moves) {
    const key=bookKey(p);
    const choices=OPENING_BOOK.get(key)||[];
    if(!choices.some(x=>x.move===move)) choices.push({move,priority:line.priority,name:line.name});
    OPENING_BOOK.set(key,choices);
    const m=line.trusted?moveFromTrustedUci(p,move):legal(p).find(candidate=>uci(candidate)===move);
    if(!m) throw new Error('Invalid WGE opening-book move ('+line.name+'): '+move+' from '+toFEN(p));
    p=make(p,m);
  }
}
function bookMoves(p) {
  return OPENING_BOOK.get(bookKey(p)) || [];
}

function positionAfterOpening(moves) {
  let p=position(START_FEN);
  for(const id of moves) {
    const m=legal(p).find(candidate=>uci(candidate)===id);
    if(!m) throw new Error('Invalid random opening prefix: '+id);
    p=make(p,m);
  }
  return p;
}
// Weights are percentages of the complete White repertoire. The branches
// are sampled at the decision point where the lines first diverge.
const RANDOM_OPENING_NODES = [
  // White repertoire.
  {key:bookKey(position(START_FEN)),label:"White opening lottery",weights:[['d2d4',30],['e2e4',65],['g1f3',5]]},
  {key:bookKey(positionAfterOpening(['e2e4','e7e5'])),label:"King's Gambit / Italian / surprise",weights:[['f2f4',25],['g1f3',30],['b1c3',5],['d2d4',5]]},
  {key:bookKey(positionAfterOpening(['e2e4','e7e5','g1f3','b8c6'])),label:"Italian / Halloween",weights:[['f1c4',25],['b1c3',5]]},
  {key:bookKey(positionAfterOpening(['e2e4','c7c6','d2d4','d7d5'])),label:"Caro-Kann / Alien Gambit",weights:[['b1d2',45],['b1c3',55]]},
  {key:bookKey(positionAfterOpening(['g1f3','d7d5'])),label:"Tennison / ICBM",weights:[['e2e4',5]]},
  {key:bookKey(positionAfterOpening(['d2d4','d7d5'])),label:"Queen's Gambit",weights:[['c2c4',30]]},

  // Black: Sicilian is deliberately the main choice against 1.e4.
  {key:bookKey(positionAfterOpening(['e2e4'])),label:"Black repertoire vs 1.e4",weights:[['c7c5',55],['e7e5',15],['e7e6',10],['c7c6',8],['d7d5',7],['d7d6',3],['g8f6',2]]},
  {key:bookKey(positionAfterOpening(['d2d4'])),label:"Black repertoire vs 1.d4",weights:[['g8f6',55],['d7d5',25],['f7f5',8],['e7e6',7],['g7g6',5]]},
  {key:bookKey(positionAfterOpening(['c2c4'])),label:"Black repertoire vs 1.c4",weights:[['g8f6',40],['e7e5',30],['c7c5',15],['e7e6',10],['g7g6',5]]},
  {key:bookKey(positionAfterOpening(['g1f3'])),label:"Black repertoire vs 1.Nf3",weights:[['g8f6',45],['d7d5',30],['c7c5',10],['g7g6',10],['f7f5',5]]},

  // Sicilian branches: Najdorf, Dragon, Classical, Scheveningen and Boleslavsky.
  {key:bookKey(positionAfterOpening(['e2e4','c7c5','g1f3','d7d6','d2d4','c5d4','f3d4','g8f6','b1c3'])),label:"Sicilian: Najdorf / Dragon / Scheveningen",weights:[['a7a6',35],['g7g6',20],['b8c6',15],['e7e6',20],['e7e5',10]]},
  {key:bookKey(positionAfterOpening(['e2e4','c7c5','g1f3','b8c6','d2d4','c5d4','f3d4'])),label:"Sicilian: Sveshnikov / Classical / Taimanov",weights:[['g8f6',35],['d7d6',25],['e7e6',25],['g7g6',15]]},
  {key:bookKey(positionAfterOpening(['e2e4','c7c5','g1f3','e7e6','d2d4','c5d4','f3d4'])),label:"Sicilian: Taimanov / Kan",weights:[['b8c6',40],['a7a6',35],['g8f6',25]]},
  {key:bookKey(positionAfterOpening(['e2e4','c7c5','g1f3','d7d6','d2d4','c5d4','f3d4'])),label:"Sicilian: Open Sicilian",weights:[['g8f6',55],['b8c6',25],['g7g6',20]]},

  // Other named defenses get their own branch choices.
  {key:bookKey(positionAfterOpening(['e2e4','d7d5','e4d5'])),label:"Scandinavian: Modern / Classical",weights:[['d8d5',75],['g8f6',25]]},
  {key:bookKey(positionAfterOpening(['d2d4','g8f6','c2c4','g7g6','b1c3'])),label:"King's Indian / Grünfeld",weights:[['f8g7',70],['d7d5',30]]},
  {key:bookKey(positionAfterOpening(['d2d4','g8f6','c2c4','e7e6','b1c3'])),label:"Nimzo-Indian / Queen's Indian / QGD",weights:[['f8b4',45],['d7d5',35],['b7b6',15],['c7c5',5]]},
  {key:bookKey(positionAfterOpening(['d2d4','g8f6','c2c4','e7e6','g1f3'])),label:"Queen's Indian / QGD",weights:[['b7b6',45],['d7d5',40],['c7c5',15]]}
];
function randomizedBookMove(p,book,roll=Math.random()) {
  const node=RANDOM_OPENING_NODES.find(item=>item.key===bookKey(p));
  if(!node) return null;
  const available=node.weights.filter(([move,weight])=>weight>0&&book.some(item=>item.move===move)&&legal(p).some(m=>uci(m)===move));
  const total=available.reduce((sum,item)=>sum+item[1],0);
  if(!total) return null;
  let target=Math.max(0,Math.min(0.999999999,roll))*total;
  for(const [move,weight] of available) {
    target-=weight;
    if(target<0) {
      const entry=book.find(item=>item.move===move);
      return {move,name:node.label|| (entry?entry.name:'Opening repertoire'),weight};
    }
  }
  const [move,weight]=available[available.length-1];
  const entry=book.find(item=>item.move===move);
  return {move,name:node.label|| (entry?entry.name:'Opening repertoire'),weight};
}
function principalVariation(positionState,tt,maxPlies=64) {
  const p=clone(positionState), line=[], seen=new Set();
  for(let ply=0;ply<maxPlies;ply++) {
    const key=hash(p);
    if(seen.has(key))break;
    seen.add(key);
    const entry=tt.get(key);
    if(!entry||!entry.move)break;
    const move=legal(p).find(m=>uci(m)===uci(entry.move));
    if(!move)break;
    line.push(uci(move));
    const next=make(p,move);
    if(!legal(next).length)return {line,checkmate:inCheck(next)};
    Object.assign(p,next);
  }
  return {line,checkmate:false};
}
function emergencyRootChoice(p,moves,strategicGoalEvalTargets=null) {
  // A bounded fallback guarantees a legal response if search is interrupted
  // before completing depth one. Keep its score in the root-side perspective
  // and apply only cheap, fully verified tactical motifs.
  const candidates=moves.slice();
  let bestMove=candidates[0]||null,bestScore=-Infinity;
  const diagnostics=[];
  for(const move of candidates) {
    const child=make(p,move);
    const searchScore=-evaluate(child,strategicGoalEvalTargets);
    let score=searchScore;
    const openingTrap=damianoTrapAudit(p,move,child);
    if(openingTrap)score-=openingTrap.penaltyCp;
    const damianoResponse=damianoWhiteRefutationAudit(p,move,child);
    if(damianoResponse)score+=damianoResponse.bonusCp;
    diagnostics.push({move:uci(move),searchScore,adjustedScore:score,
      openingTrap,damianoResponse});
    if(score>bestScore) { bestScore=score;bestMove=move; }
  }
  return {move:bestMove,score:Number.isFinite(bestScore)?bestScore:0,diagnostics};
}
function bestMove(fen=START_FEN, options={}) {
  const p=typeof fen==='string'?position(fen):clone(fen);
  const endgame=gamePhase(p).phase<=8;
  const requestedDepth=options.depth||5;
  const maxDepth=Math.max(1,Math.min(requestedDepth+(endgame?1:0),options.maxDepth||12));
  const ctx={nodes:0,repetitionHits:0,checkExtensions:0,defenseExtensions:0,tacticalExposureExtensions:0,tacticalExposureSamples:[],recaptureExtensions:0,recaptureExtensionSamples:[],quiescenceThreatMoves:0,quiescenceSeePruned:0,quiescenceSeeSamples:[],quiescenceIntermezzoMoves:0,quiescenceIntermezzoSamples:[],rootSafetyAuditCache:new Map(),rootSafetyExtensionDiagnostics:new Map(),rootTacticalChainDiagnostics:new Map(),rootOpeningTrapDiagnostics:new Map(),rootDamianoResponseDiagnostics:new Map(),rootQuickSafetyCache:new Map(),rootQuickSafetyDiagnostics:new Map(),rootQuickSafetyBaseline:null,rootQuickStructureBaseline:null,rootStructureCache:new Map(),rootStructureDiagnostics:new Map(),rootMotifDiagnostics:new Map(),rootMajorPieceExposure:new Map(),rootImmediateMateCache:new Map(),rootImmediateMateThreats:new Map(),rootLegalReplyCache:new Map(),rootMinorDeploymentDiagnostics:new Map(),rootClaimableDraws:[],allowClaimDraw:options.allowClaimDraw===true,openingMoveHistory:[],openingRepeatDiagnostics:new Map(),pathCounts:new Map(),maxNodes:Math.max(10000,options.maxNodes||560000),deadline:Date.now()+Math.max(250,options.timeMs||12250),onProgress:options.onProgress,fastMode:options.fastMode===true,disableNullMove:options.disableNullMove===true,disableLMR:options.disableLMR===true,depth:0,ttHits:0,nullCutoffs:0,nullMoveAttempts:0,lmrReductions:0,lmrResearches:0,
    killers:Array.from({length:128},()=>[-1,-1]),history:new Int32Array(32768)};
  const goalUpdateIndex=Number.isFinite(options.goalUpdateIndex)?options.goalUpdateIndex:(Array.isArray(options.history)?options.history.length:0);
  const openingRecognition=isOpeningPhase(p)&&Array.isArray(options.history)&&options.history.length
    ?inferOpeningRecordFromHistory(p,options.history):null;
  const goalAnalysis=analyzeStrategicGoals(p,null,options.strategicGoals||[],goalUpdateIndex,
    options.strategicGoalJournal||[],openingRecognition);
  ctx.strategicGoalContexts=Object.freeze({w:goalAnalysis.bySide.w.searchContext,b:goalAnalysis.bySide.b.searchContext});
  ctx.strategicGoalEvalTargets=Object.freeze({w:goalAnalysis.bySide.w.evaluationTargets,b:goalAnalysis.bySide.b.evaluationTargets});
  ctx.strategicGoalContext=ctx.strategicGoalContexts[p.turn];
  ctx.strategicGoalDiagnostics=new Map();
  ctx.strategicGoalBonusCache=new Map();
  const tt=new Map();
  // Seed the search path with real game history so a third occurrence is
  // scored as a draw during search, not only after the move is played.
  for(const previousFen of (Array.isArray(options.history)?options.history.slice(-150):[])) {
    try {
      const previous=typeof previousFen==='string'?position(previousFen):clone(previousFen);
      const key=repetitionKey(previous);
      ctx.pathCounts.set(key,(ctx.pathCounts.get(key)||0)+1);
    } catch { /* Ignore malformed optional history entries. */ }
  }
  ctx.openingMoveHistory=inferMoveSequence(options.history,p);
  const rootKey=repetitionKey(p);
  const priorRootOccurrences=ctx.pathCounts.get(rootKey)||0;
  if(p.half>=100)ctx.rootClaimableDraws.push('fifty-move-rule');
  if(priorRootOccurrences>=2)ctx.rootClaimableDraws.push('threefold-repetition');
  ctx.pathCounts.set(rootKey,priorRootOccurrences+1);
  let best=null, score=0, completedDepth=0, previousScore=0,lastRootSearchResult=null,claimDraw=null;
  const legalRoot=legal(p), book=options.useBook===false?[]:bookMoves(p);
  if(!legalRoot.length) return {move:null,score:inCheck(p)?-MATE:0,depth:0,nodes:0,fen:toFEN(p)};
  if(insufficientMaterial(p)||p.half>=150)
    return {move:null,score:0,depth:0,nodes:0,fen:toFEN(p)};
  let allowedMoves=legalRoot;
  // Optional root restriction is used only by explicit move-review requests.
  // Normal opening-book recommendations never remove legal alternatives.
  if(Array.isArray(options.searchMoves)) {
    const requested=new Set(options.searchMoves);
    allowedMoves=legalRoot.filter(m=>requested.has(uci(m)));
    if(!allowedMoves.length)
      return {move:null,score:0,depth:0,nodes:0,error:'No legal root move matched searchMoves',fen:toFEN(p)};
  }
  const openingRoll=Number.isFinite(options.openingRoll)?options.openingRoll:Math.random();
  let openingPick=options.searchMoves||options.useBook===false?null:
    randomizedBookMove(p,book,openingRoll);
  if(openingPick) {
    const selected=legalRoot.find(m=>uci(m)===openingPick.move);
    if(!selected)openingPick=null;
    else if(checkingQueenTempoAudit(p,selected).penalty>0)openingPick=null;
  }
  ctx.bookPreferredMove=openingPick?openingPick.move:null;
  // Check every legal root candidate for a mate-in-one reply before search.
  // This bounded scan prevents an early cutoff from leaving dangerous moves
  // unaudited and makes the diagnostics complete for the root position.
  for(const move of allowedMoves) {
    const child=make(p,move);
    const matingReply=immediateMateReplyAfterMove(child,ctx);
    if(matingReply)ctx.rootImmediateMateThreats.set(uci(move),{
      move:uci(move),matingReply,score:-MATE+2
    });
  }
  for(let d=1;d<=maxDepth;d++) {
    ctx.depth=d;
    try {
      let result;
      if(d===1 || completedDepth===0) {
        result=rootSearch(p,d,-Infinity,Infinity,tt,ctx,allowedMoves);
      } else {
        const window=35+Math.floor(d*3);
        result=rootSearch(p,d,previousScore-window,previousScore+window,tt,ctx,allowedMoves);
        if(result.score<=previousScore-window || result.score>=previousScore+window) {
          result=rootSearch(p,d,-Infinity,Infinity,tt,ctx,allowedMoves);
        }
      }
      if(!result.move&&d>1) {
        // A narrow aspiration window can fail high on the available draw
        // option before assigning a root move. Re-search before deciding.
        result=rootSearch(p,d,-Infinity,Infinity,tt,ctx,allowedMoves);
      }
      lastRootSearchResult=result;
      if(!result.move) {
        if(options.allowClaimDraw===true&&ctx.rootClaimableDraws.length&&d>=1) {
          claimDraw=ctx.rootClaimableDraws.slice();
          score=0;completedDepth=d;
        }
        break;
      }
      best=result.move; score=result.score; previousScore=score; completedDepth=d;
      // Stop early only for a forced win by the side to move. A forced loss
      // at shallow depth is a reason to search deeper for a defensive resource,
      // not a reason to stop before checking whether the mate can be avoided.
      if(score>MATE-100)break;
    } catch(error) {
      if(error.message!=='WGE_SEARCH_LIMIT')throw error;
      break;
    }
  }
  let fallbackSource=null;
  if(!best&&!claimDraw) {
    if(ctx.partialRootBest) {
      best=ctx.partialRootBest.move;score=ctx.partialRootBest.score;
      fallbackSource='partial-root-search';
    } else {
      const emergencyChoice=emergencyRootChoice(p,allowedMoves,ctx.strategicGoalContexts);
      best=emergencyChoice.move;score=emergencyChoice.score;
      for(const item of emergencyChoice.diagnostics||[]) {
        if(item.openingTrap)ctx.rootOpeningTrapDiagnostics.set(item.move,item.openingTrap);
        if(item.damianoResponse)ctx.rootDamianoResponseDiagnostics.set(item.move,item.damianoResponse);
      }
      fallbackSource='static-evaluation';
    }
  }
  // A randomized repertoire pick is a real candidate, not merely a move-order hint.
  // Re-search it with a full window and accept it only when objectively close.
  let openingVariety=null;
  if(best&&openingPick&&!options.searchMoves&&openingPick.move!==uci(best)&&completedDepth>0) {
    const candidate=legalRoot.find(move=>uci(move)===openingPick.move);
    if(candidate) {
      try {
        const candidateScore=-search(make(p,candidate),Math.max(0,completedDepth-1),
          -Infinity,Infinity,tt,ctx,1,true);
        const lossCp=Math.max(0,score-candidateScore);
        const repeat=openingRepeatPenalty(p,candidate,ctx.openingMoveHistory);
        const repeatCostCp=repeat.repeatCount?Math.min(30,18*repeat.repeatCount):
          repeat.reason==='same-piece-backtrack'?12:0;
        const effectiveLossCp=lossCp+repeatCostCp;
        const marginCp=55;
        const accepted=effectiveLossCp<=marginCp;
        openingVariety={move:openingPick.move,name:openingPick.name,
          candidateScore,bestScore:score,lossCp,repeatCostCp,effectiveLossCp,
          marginCp,accepted,repeatReason:repeat.reason};
        if(accepted) { best=candidate; score=candidateScore; }
      } catch(error) {
        if(error.message!=='WGE_SEARCH_LIMIT')throw error;
        openingVariety={move:openingPick.move,name:openingPick.name,
          bestScore:score,accepted:false,reason:'search-budget-exhausted'};
      }
    }
  } else if(best&&openingPick&&openingPick.move===uci(best)) {
    openingVariety={move:openingPick.move,name:openingPick.name,
      bestScore:score,candidateScore:score,lossCp:0,repeatCostCp:0,
      effectiveLossCp:0,marginCp:55,accepted:true,repeatReason:null};
  }

  let strategicVariety=null;
  const currentPhase=gamePhase(p).phase;
  if(best&&completedDepth>=2&&currentPhase>8&&!isOpeningPhase(p)&&
     !inCheck(p)&&!options.searchMoves) {
    const bestAudit=strategicPlanMoveAudit(p,make(p,best),best,ctx.openingMoveHistory);
    strategicVariety={move:uci(best),plan:bestAudit.plan,repeatCount:bestAudit.repeatCount,
      accepted:false,considered:0,marginCp:25,reason:'no-better-alternative'};
    if(bestAudit.repeatCount>0) {
      const alternatives=legalRoot.filter(move=>{
        if(uci(move)===uci(best)||move.flags==='ep'||p.board[move.to]!=='.')return false;
        const child=make(p,move);
        return !inCheck(child,enemy(p.turn));
      }).map(move=>{
        const child=make(p,move);
        return {move,child,audit:strategicPlanMoveAudit(p,child,move,ctx.openingMoveHistory)};
      }).filter(item=>item.audit.plan!==bestAudit.plan&&
        item.audit.repeatCount<bestAudit.repeatCount)
        .sort((a,b)=>a.audit.repeatCount-b.audit.repeatCount||
          b.audit.delta.score-a.audit.delta.score).slice(0,2);
      let selected=null;
      for(const item of alternatives) {
        try {
          const candidateScore=-search(item.child,completedDepth-1,
            -Infinity,Infinity,tt,ctx,1,true);
          const lossCp=Math.max(0,score-candidateScore);
          strategicVariety.considered++;
          if(lossCp<=25&&(!selected||
            item.audit.repeatCount<selected.audit.repeatCount||
            (item.audit.repeatCount===selected.audit.repeatCount&&lossCp<selected.lossCp))) {
            selected={...item,candidateScore,lossCp};
          }
        } catch(error) {
          if(error.message!=='WGE_SEARCH_LIMIT')throw error;
          strategicVariety.reason='search-budget-exhausted';
          break;
        }
      }
      if(selected) {
        best=selected.move;score=selected.candidateScore;
        strategicVariety={move:uci(best),plan:selected.audit.plan,
          previousPlan:bestAudit.plan,repeatCount:selected.audit.repeatCount,
          previousRepeatCount:bestAudit.repeatCount,lossCp:selected.lossCp,
          marginCp:25,accepted:true,considered:strategicVariety.considered,
          reason:'avoided-repeated-plan'};
      } else if(strategicVariety.reason!=='search-budget-exhausted') {
        strategicVariety.reason=alternatives.length?'alternatives-outside-safety-margin':'no-distinct-plan';
      }
    } else strategicVariety.reason='current-plan-not-repeated';
  }
  const selectedSafetyAudit=best?
    getFourPlySafetyAudit(p,best,make(p,best),p.turn,ctx):null;
  const selectedTacticalChain=best?ctx.rootTacticalChainDiagnostics.get(uci(best))||null:null;
  const selectedMoveSafety=selectedSafetyAudit?{
    move:uci(best),penalty:selectedSafetyAudit.penalty,
    beforeRisk:selectedSafetyAudit.before.risk,
    immediateRisk:selectedSafetyAudit.afterMove.risk,
    newlyExposedAfterMove:selectedSafetyAudit.newlyExposedAfterMove,
    worstAfterReplyRisk:selectedSafetyAudit.worstAfterReply.risk,
    worstReply:selectedSafetyAudit.worstReply,
    bestResponse:selectedSafetyAudit.bestResponse,
    worstFollowup:selectedSafetyAudit.worstFollowup,
    truncated:selectedSafetyAudit.truncated,tacticalChain:selectedTacticalChain
  }:null;
  const exposure=best?sacrificeExposure(p,best):null;
  const sacrifice=best&&completedDepth>0?classifySacrifice(exposure,score,evaluate(p)):null;
  // The root PV must begin with the move actually selected after all
  // root-only heuristics and accepted variety decisions. rootSearch's TT entry
  // intentionally stores the raw minimax best move for ordering, which may
  // differ from the adjusted move returned to the caller.
  if(best&&completedDepth>0)
    storeTT(tt,hash(p),{depth:completedDepth,score:scoreToTT(score,0),flag:'exact',move:best});
  const pv=best?(completedDepth>0?principalVariation(p,tt):{line:[uci(best)],checkmate:false}):{line:[],checkmate:false};
  const mateDistancePlies=Math.abs(score)>MATE-100?MATE-Math.abs(score):null;
  const mateVerified=mateDistancePlies!==null&&pv.checkmate&&pv.line.length===mateDistancePlies;
  const openingPlan=openingDiagnostics(p,ctx.openingMoveHistory);
  const pieceExposureExtensions=[...ctx.rootMajorPieceExposure.values()];
  return {move:best?uci(best):null,score,depth:completedDepth,
    claimDraw,claimableDraws:ctx.rootClaimableDraws.slice(),
    rootSearchDiagnostics:lastRootSearchResult?{
      selectedMove:lastRootSearchResult.move?uci(lastRootSearchResult.move):null,
      selectedSearchScore:lastRootSearchResult.score,
      selectedAdjustedScore:lastRootSearchResult.adjustedScore,
      rawBestMove:lastRootSearchResult.rawBestMove,
      rawBestScore:lastRootSearchResult.rawBestScore
    }:null,
    emergencyFallback:completedDepth===0,
    strategicGoalAnalysis:goalAnalysis,
    strategicGoalContext:ctx.strategicGoalContext,
    strategicGoalMemory:Object.values(goalAnalysis.bySide).flatMap(side=>side.goals),
    strategicGoalJournal:goalAnalysis.journal,
    strategicGoalStatistics:goalAnalysis.statistics,
    strategicGoalDiagnostics:[...ctx.strategicGoalDiagnostics.values()],
    fallbackSource,partialRootSearch:completedDepth===0&&!!ctx.partialRootBest,nodes:ctx.nodes,repetitionHits:ctx.repetitionHits,checkExtensions:ctx.checkExtensions,defenseExtensions:ctx.defenseExtensions,tacticalExposureExtensions:ctx.tacticalExposureExtensions,tacticalExposureSamples:ctx.tacticalExposureSamples,recaptureExtensions:ctx.recaptureExtensions,recaptureExtensionSamples:ctx.recaptureExtensionSamples,quiescenceThreatMoves:ctx.quiescenceThreatMoves,quiescenceDefenseMoves:ctx.quiescenceDefenseMoves,quiescenceDefenseInspections:ctx.quiescenceDefenseInspections,quiescenceDefenseMaxInspectionsPerNode:ctx.quiescenceDefenseMaxInspectionsPerNode,quiescenceDefenseMaxMovesPerNode:ctx.quiescenceDefenseMaxMovesPerNode,quiescenceDefenseAudits:ctx.quiescenceDefenseAudits,quiescenceDefenseSamples:ctx.quiescenceDefenseSamples,quiescenceSeePruned:ctx.quiescenceSeePruned,quiescenceSeeSamples:ctx.quiescenceSeeSamples,quiescenceIntermezzoMoves:ctx.quiescenceIntermezzoMoves,quiescenceIntermezzoSamples:ctx.quiescenceIntermezzoSamples,pieceExposureExtensions,majorPieceExposureExtensions:pieceExposureExtensions,openingChoice:openingPick?openingPick.name:null,openingBookMove:openingPick?openingPick.move:null,openingVariety,strategicVariety,rootMoveCount:allowedMoves.length,openingPlan,openingRepeatDiagnostics:[...ctx.openingRepeatDiagnostics.values()],rootMinorDeploymentDiagnostics:[...ctx.rootMinorDeploymentDiagnostics.values()],rootSafetyExtensions:[...ctx.rootSafetyExtensionDiagnostics.values()],rootFullSafetyAuditCount:ctx.rootSafetyAuditCache?.size||0,rootQuickSafetyOrderingCount:ctx.rootQuickSafetyCache?.size||0,rootQuickSafetyDiagnostics:[...ctx.rootQuickSafetyDiagnostics.values()],rootImmediateMateThreats:[...ctx.rootImmediateMateThreats.values()],selectedMoveSafety,rootDefensiveStructureAudits:[...ctx.rootStructureDiagnostics.values()],rootTacticalMotifAudits:[...ctx.rootMotifDiagnostics.values()],rootTacticalChainAudits:[...ctx.rootTacticalChainDiagnostics.values()],rootOpeningTrapDiagnostics:[...ctx.rootOpeningTrapDiagnostics.values()],rootDamianoResponseDiagnostics:[...ctx.rootDamianoResponseDiagnostics.values()],
    ttHits:ctx.ttHits,nullCutoffs:ctx.nullCutoffs,nullMoveAttempts:ctx.nullMoveAttempts,lmrReductions:ctx.lmrReductions,lmrResearches:ctx.lmrResearches,ttEntries:tt.size,
    pv:pv.line,mateDistancePlies,mateVerified,
    sacrifice,fen:toFEN(p)};
}
function toFEN(p) {
  const rows=[];
  for(let r=0;r<8;r++){let row='',empty=0;for(let f=0;f<8;f++){const pc=p.board[r*16+f];if(pc==='.')empty++;else{if(empty)row+=empty;empty=0;row+=pc;}}if(empty)row+=empty;rows.push(row);}
  return rows.join('/')+' '+p.turn+' '+(p.castle||'-')+' '+(p.ep<0?'-':sqName(p.ep))+' '+p.half+' '+p.full;
}
function perft(p,depth) {
  if(depth===0)return 1;
  let n=0; for(const m of legal(p))n+=perft(make(p,m),depth-1); return n;
}
export const WGE = { name:'WannaChess Gambit Engine', version:'0.82.1', startFEN:START_FEN,
  position, legalMoves:p=>legal(typeof p==='string'?position(p):p).map(m=>({...m,uci:uci(m)})),
  play:(p,move)=>{const pos=typeof p==='string'?position(p):p;const m=legal(pos).find(x=>uci(x)===move);return m?make(pos,m):null;},
  bestMove, evaluate, perft, toFEN,
  analyzeAttackersTo:(fen,square,color)=>{const p=typeof fen==='string'?position(fen):clone(fen);if(!/^[a-h][1-8]$/.test(square)||!['w','b'].includes(color))return [];const sq=(8-Number(square[1]))*16+(square.charCodeAt(0)-97);return attackersTo(p,sq,color).map(item=>({...item,square:sqName(item.square)}));},
  getEvaluationParameters, setEvaluationParameters,
   analyzeStaticExchange:(fen,move)=>{const p=typeof fen==='string'?position(fen):clone(fen);const m=legal(p).find(item=>uci(item)===move);return m?{move,score:legalStaticExchange(p,m),fen:toFEN(p)}:null;}, analyzeMinorActivity, analyzeMinorPieceComparison, analyzeKnightDeployment, analyzeOpeningPiecePlacement, analyzePawnStructure, analyzeTacticalStatus, analyzeOwnPieceSafety:(fen,color=null)=>{const pos=typeof fen==='string'?position(fen):clone(fen);const sides=color?[color]:['w','b'];return Object.fromEntries(sides.map(side=>[side,{profile:quickPositionSafetyProfile(pos,side),defensiveStructure:defensiveStructureProfile(pos,side)}]));}, analyzeTacticalSafety:(fen,color=null)=>{const pos=typeof fen==='string'?position(fen):clone(fen);const sides=color?[color]:['w','b'];return Object.fromEntries(sides.map(side=>[side,legalTacticalSafetyProfile(pos,side)]));}, analyzeDefensiveIntegrity, analyzeEndgamePlan,
  analyzeMiddlegamePlan:fen=>{const p=typeof fen==='string'?position(fen):clone(fen);return {white:middlegamePlanProfile(p,'w'),black:middlegamePlanProfile(p,'b')};},
  analyzeStrategicPlanMove:(fen,move,history=[])=>{
    const p=typeof fen==='string'?position(fen):clone(fen);
    const m=legal(p).find(item=>uci(item)===move);
    if(!m)return null;
    const prior=[];
    for(const previousFen of (Array.isArray(history)?history.slice(-12):[])) {
      try { prior.push(typeof previousFen==='string'?position(previousFen):clone(previousFen)); }
      catch { /* malformed history is ignored */ }
    }
    if(!prior.length||!samePositionIdentity(prior[prior.length-1],p))prior.push(clone(p));
    const moves=[];
    for(let i=0;i<prior.length-1;i++) {
      const from=prior[i],to=prior[i+1],target=bookKey(to);
      const previousMove=legal(from).find(candidate=>bookKey(make(from,candidate))===target);
      if(previousMove) {
        const next=make(from,previousMove);
        moves.push({color:from.turn,plan:strategicPlanMoveAudit(from,next,previousMove,moves).plan});
      }
    }
    return strategicPlanMoveAudit(p,make(p,m),m,moves);
  },
  openingLottery:(fen,roll=0.5)=>{const p=typeof fen==='string'?position(fen):clone(fen);return randomizedBookMove(p,bookMoves(p),roll);},
  analyzeStrategicPhase:fen=>strategicPhaseProfile(typeof fen==='string'?position(fen):clone(fen)),
  analyzeOpeningRecognition:(fen,history=[])=>inferOpeningRecordFromHistory(typeof fen==='string'?position(fen):clone(fen),history),
  analyzeStrategicGoals:(fen,color=null,previousGoals=[],updateIndex=0,previousJournal=[],openingRecognition=null)=>analyzeStrategicGoals(fen,color,previousGoals,updateIndex,previousJournal,openingRecognition),
  analyzeOpeningPlan:fen=>{const p=typeof fen==='string'?position(fen):clone(fen);return {active:isOpeningPhase(p),white:openingPlanProfile(p,'w'),black:openingPlanProfile(p,'b')};},
  openingTheoryMove:(fen,move)=>{const p=typeof fen==='string'?position(fen):clone(fen);const entry=bookMoves(p).find(item=>item.move===move);return entry?{move:entry.move,name:entry.name,priority:entry.priority}:null;},
  gameStatus:(fen,history=[])=>gameStatus(fen,history),
  endgameInfo:fen=>{const p=typeof fen==='string'?position(fen):clone(fen);return {...gamePhase(p),zugzwangSensitive:zugzwangSensitive(p),insufficientMaterial:insufficientMaterial(p)};},
  analyzeQuiescence:(fen,alpha=-Infinity,beta=Infinity)=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const ctx={nodes:0,repetitionHits:0,maxNodes:100000,deadline:Date.now()+10000,
      pathCounts:new Map(),quiescenceThreatMoves:0,quiescenceSeePruned:0,
      quiescenceSeeSamples:[],quiescenceIntermezzoMoves:0,quiescenceIntermezzoSamples:[],
      quiescenceDefenseMoves:0,quiescenceDefenseInspections:0,quiescenceDefenseAudits:0,quiescenceDefenseSamples:[],
      killers:Array.from({length:128},()=>[-1,-1]),history:new Int32Array(32768)};
    const score=quiescenceNode(pos,alpha,beta,0,ctx,0);
    return {score,nodes:ctx.nodes,quiescenceSeePruned:ctx.quiescenceSeePruned,
      quiescenceSeeSamples:ctx.quiescenceSeeSamples,quiescenceThreatMoves:ctx.quiescenceThreatMoves,quiescenceDefenseMoves:ctx.quiescenceDefenseMoves,quiescenceDefenseInspections:ctx.quiescenceDefenseInspections,quiescenceDefenseMaxInspectionsPerNode:ctx.quiescenceDefenseMaxInspectionsPerNode,quiescenceDefenseMaxMovesPerNode:ctx.quiescenceDefenseMaxMovesPerNode,quiescenceDefenseAudits:ctx.quiescenceDefenseAudits,quiescenceDefenseSamples:ctx.quiescenceDefenseSamples,quiescenceIntermezzoMoves:ctx.quiescenceIntermezzoMoves,quiescenceIntermezzoSamples:ctx.quiescenceIntermezzoSamples,
      fen:toFEN(pos)};
  },
  analyzeZwischenzugTargets:(fen,move)=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const candidate=legal(pos).find(item=>uci(item)===move);
    if(!candidate)return null;
    const after=make(pos,candidate);
    return {move,targets:exchangeIntermezzoTargets(pos,after,pos.turn)};
  },
  analyzeExchangeStrategy:(fen,move)=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const candidate=legal(pos).find(item=>uci(item)===move);
    if(!candidate)return null;
    const mas=exchangeStrategy(pos,candidate);
    const positional=positionalExchangeIntel(pos,candidate,mas.see);
    return {move,...mas,...positional};
  },
  normalizeMateScoreForTT:(score,ply)=>scoreToTT(score,ply),
  restoreMateScoreFromTT:(score,ply)=>scoreFromTT(score,ply),
  analyzeImmediateMateReply:(fen,history=[])=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const pathCounts=new Map();
    for(const previousFen of (Array.isArray(history)?history:[])) {
      const previous=typeof previousFen==='string'?position(previousFen):clone(previousFen);
      const key=repetitionKey(previous);
      pathCounts.set(key,(pathCounts.get(key)||0)+1);
    }
    const ctx={rootImmediateMateCache:new Map(),pathCounts};
    return immediateMateReplyAfterMove(pos,ctx);
  },
  analyzeEmergencyChoice:(fen)=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const moves=legal(pos);
    const result=emergencyRootChoice(pos,moves);
    return {move:result.move?uci(result.move):null,score:result.score,
      candidates:result.diagnostics};
  },
  analyzeOpeningTrap:(fen,move)=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const candidate=legal(pos).find(item=>uci(item)===move);
    return candidate?damianoTrapAudit(pos,candidate,make(pos,candidate)):null;
  },
  analyzeTacticalChain:(fen,move,options={})=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const candidate=legal(pos).find(item=>uci(item)===move);
    if(!candidate)return null;
    return {move,...tacticalChainAudit(make(pos,candidate),pos.turn,options)};
  },
  analyzeMoveSafety:(fen,move)=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const candidate=legal(pos).find(item=>uci(item)===move);
    if(!candidate)return null;
    const child=make(pos,candidate);
    return fourPlySafetyAudit(pos,candidate,child,pos.turn);
  },
  analyzeDefensiveStructureMove:(fen,move)=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const candidate=legal(pos).find(item=>uci(item)===move);
    if(!candidate)return null;
    return {move,...defensiveStructureMoveAudit(pos,make(pos,candidate),pos.turn)};
  },
  analyzeDefensiveStructure:(fen,color=null)=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const sides=color?[color]:['w','b'];
    return Object.fromEntries(sides.map(side=>[side,defensiveStructureProfile(pos,side)]));
  },
  analyzeCheckingMove:(fen,move)=>{
     const pos=typeof fen==='string'?position(fen):clone(fen);
     const candidate=legal(pos).find(item=>uci(item)===move);
     if(!candidate)return null;
     return {move,...checkingQueenTempoAudit(pos,candidate)};
   },
   analyzeProphylaxis:(fen,move=null)=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const side=pos.turn;
    if(move) {
      const candidate=legal(pos).find(item=>uci(item)===move);
      if(!candidate)return null;
      return prophylacticThreatForecast(make(pos,candidate),side);
    }
    const forecastPosition=clone(pos);
    forecastPosition.turn=enemy(side);
    return prophylacticThreatForecast(forecastPosition,side);
  },
  analyzeDefenseThreats:fen=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const threats=defensiveCounterThreats(pos,pos.turn);
    return {side:pos.turn,threats,extensionEligible:threats.length>0};
  },
  analyzeCCT:fen=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const side=pos.turn, checks=[],captures=[],threats=[],counterattacks=[],safeReplies=[];
    for(const move of legal(pos)) {
      const child=make(pos,move), id=uci(move);
      const isCapture=pos.board[move.to]!=='.'||move.flags==='ep';
      if(inCheck(child,child.turn))checks.push(id);
      if(isCapture)captures.push({move:id,see:see(pos,move)});
      const created=cctNewThreatTargets(pos,child,side);
      if(created.length)threats.push({move:id,targets:created.map(x=>sqName(x.square))});
      const counter=activeDefenseCounterThreatBonus(pos,child,side);
      if(counter.counterattacked||counter.unresolved)counterattacks.push({move:id,attackersHit:counter.counterattacked,bonus:counter.bonus,unresolved:counter.unresolved});
      if(cctExposurePenalty(pos,child,side)===0)safeReplies.push(id);
    }
    return {side,checks,captures,threats,counterattacks,safeReplies};
  },
  analyzeTacticalOrder:(fen,move)=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const candidate=legal(pos).find(item=>uci(item)===move);
    if(!candidate)return null;
    const child=make(pos,candidate);
    return {move,orderingBonus:tacticalMoveOrderBonus(pos,candidate,child)};
  },
  analyzeTactics:(fen,move)=>{
    const pos=typeof fen==='string'?position(fen):clone(fen);
    const candidate=legal(pos).find(item=>uci(item)===move);
    if(!candidate)return null;
    const child=make(pos,candidate);
    return {move,deflectionTargets:deflectionTargets(pos,child,pos.turn).map(sqName),
      newPins:newlyCreatedPins(pos,child,pos.turn),
      createsForcingThreat:createsForcingThreat(pos,child,pos.turn),
      motifs:tacticalMotifReport(pos,child,candidate),
      tacticalAudit:tacticalMotifAudit(pos,child,candidate)};
  },
  analyzeSacrifice:(p,move,options={})=>{
    const pos=typeof p==='string'?position(p):clone(p);
    const m=legal(pos).find(x=>uci(x)===move);
    if(!m)return null;
    const side=pos.turn, child=make(pos,m);
    const history=Array.isArray(options.history)?options.history:[];
    const opponentHistory=[...history,toFEN(pos)];
    const opponent=bestMove(child,{depth:options.depth||6,timeMs:options.timeMs||8750,maxNodes:options.maxNodes||420000,useBook:options.useBook!==false,fastMode:options.fastMode===true,history:opponentHistory});
    if(opponent.depth===0)return {label:'analysis-incomplete',sacrificeCp:0};
    if(!opponent.move)return {label:'winning-tactic',sacrificeCp:0,compensationCp:null};
    const replyMove=legal(child).find(x=>uci(x)===opponent.move);
    if(!replyMove)return {label:'analysis-incomplete',sacrificeCp:0};
    const afterReply=make(child,replyMove);
    const loss=Math.max(0,materialFor(pos,side)-materialFor(afterReply,side));
    if(loss<100) {
      // A merely available capture is not proof of a sacrifice. If the
      // opponent's best reply declines it, do not award a brilliant label.
      const exposure=sacrificeExposure(pos,m);
      return {label:'normal',sacrificeCp:exposure?exposure.gain:0,
        materialLossCp:0,unacceptedExposure:!!exposure,
        exposedPiece:exposure?exposure.piece:null,
        continuationDepth:opponent.depth};
    }
    const continuationHistory=[...opponentHistory,toFEN(child)];
    const continuation=bestMove(afterReply,{depth:options.depth||6,
      timeMs:options.timeMs||8750,maxNodes:options.maxNodes||420000,useBook:options.useBook!==false,fastMode:options.fastMode===true,history:continuationHistory});
    if(continuation.depth===0)return {label:'analysis-incomplete',
      sacrificeCp:loss,opponentCapture:opponent.move};
    return classifySacrifice({gain:loss,piece:'material',reply:opponent.move},
      continuation.score,evaluate(pos),loss);
  } };
