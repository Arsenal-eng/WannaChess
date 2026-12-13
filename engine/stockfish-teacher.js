// Independent Stockfish 19 teacher for WGE's autonomous review pipeline.
// Uses the official Stockfish UCI executable supplied by the GitHub Actions workflow.
import { spawn } from 'node:child_process';

export function scoreToCentipawns(kind, value) {
  const score = Number(value);
  if (!Number.isFinite(score)) return null;
  if (kind === 'cp') return Math.round(score);
  if (kind === 'mate') return score > 0 ? 30000 - Math.abs(score) : -30000 + Math.abs(score);
  return null;
}

export function parseStockfishInfo(line) {
  if (typeof line !== 'string' || !line.startsWith('info ')) return null;
  const depthMatch = line.match(/\bdepth\s+(\d+)/);
  const scoreMatch = line.match(/\bscore\s+(cp|mate)\s+(-?\d+)/);
  if (!depthMatch || !scoreMatch) return null;
  const pvMatch = line.match(/\bpv\s+(.+)$/);
  return {
    depth: Number(depthMatch[1]),
    scoreCp: scoreToCentipawns(scoreMatch[1], scoreMatch[2]),
    scoreType: scoreMatch[1],
    mateIn: scoreMatch[1] === 'mate' ? Number(scoreMatch[2]) : null,
    pv: pvMatch ? pvMatch[1].trim().split(/\s+/).slice(0, 16) : [],
    bound: /\b(lowerbound|upperbound)\b/.test(line)
  };
}

export function calculateTeacherLoss(best, played) {
  if (!best || !played || !Number.isFinite(best.scoreCp) || !Number.isFinite(played.scoreCp)) return null;
  if (best.scoreType === 'mate' && best.scoreCp > 0 &&
      played.scoreType === 'mate' && played.scoreCp > 0) return 0;
  if (best.scoreType === 'mate' && best.scoreCp < 0 &&
      played.scoreType === 'mate' && played.scoreCp < best.scoreCp) return 30000;
  return Math.max(0, best.scoreCp - played.scoreCp);
}

export function classifyTeacherLoss(lossCp) {
  if (!Number.isFinite(lossCp)) return 'inconclusive';
  if (lossCp >= 250) return 'blunder';
  if (lossCp >= 100) return 'mistake';
  if (lossCp >= 50) return 'inaccuracy';
  return 'sound';
}

function parseSearch(lines) {
  const bestLine = [...lines].reverse().find(line => line.startsWith('bestmove '));
  const bestMove = bestLine?.split(/\s+/)[1] || null;
  const info = lines.map(parseStockfishInfo).filter(item => item && !item.bound && item.pv.length);
  const deepest = info.reduce((best,item) => !best || item.depth >= best.depth ? item : best, null);
  if (!bestMove || bestMove === '(none)' || !deepest) {
    throw new Error('Stockfish returned no completed principal variation');
  }
  return {...deepest,bestMove};
}

export class StockfishTeacher {
  constructor(options = {}) {
    this.binaryPath = options.binaryPath || process.env.STOCKFISH_PATH;
    this.depth = Math.max(8, Math.min(20, Math.floor(options.depth || 13)));
    this.hashMb = Math.max(16, Math.min(1024, Math.floor(options.hashMb || 128)));
    this.timeoutMs = Math.max(5000, Math.min(120000, Math.floor(options.timeoutMs || 45000)));
    this.child = null;
    this.buffer = '';
    this.backlog = [];
    this.waiters = [];
    this.listeners = new Set();
    this.searchRejectors = new Set();
    this.engineName = null;
    this.closed = false;
  }

  emitLine(line) {
    const clean = String(line).trim();
    if (!clean) return;
    const name = clean.match(/^id name (.+)$/);
    if (name) this.engineName = name[1];
    let delivered = false;
    for (let i=this.waiters.length-1;i>=0;i--) {
      const waiter=this.waiters[i];
      if (waiter.predicate(clean)) {
        this.waiters.splice(i,1);
        clearTimeout(waiter.timer);
        waiter.resolve(clean);
        delivered = true;
      }
    }
    if (!delivered && this.listeners.size === 0) this.backlog.push(clean);
    for (const listener of this.listeners) listener(clean);
  }

  waitFor(predicate, timeoutMs = 15000) {
    const index=this.backlog.findIndex(predicate);
    if(index>=0)return Promise.resolve(this.backlog.splice(index,1)[0]);
    return new Promise((resolve,reject)=>{
      const waiter={predicate,resolve,reject,timer:null};
      waiter.timer=setTimeout(()=>{
        this.waiters=this.waiters.filter(item=>item!==waiter);
        reject(new Error('Stockfish UCI response timed out'));
      },timeoutMs);
      this.waiters.push(waiter);
    });
  }

  write(command) {
    if (!this.child || this.child.killed || !this.child.stdin.writable) {
      throw new Error('Stockfish process is not running');
    }
    this.child.stdin.write(command+'\n');
  }

  async start() {
    if (!this.binaryPath) throw new Error('STOCKFISH_PATH is not configured');
    this.child=spawn(this.binaryPath,[],{stdio:['pipe','pipe','pipe']});
    this.child.stdout.on('data',chunk=>{
      this.buffer+=chunk.toString();
      const lines=this.buffer.split(/\r?\n/);
      this.buffer=lines.pop()||'';
      for(const line of lines)this.emitLine(line);
    });
    this.child.stderr.on('data',()=>{});
    this.child.on('error',error=>{
      for(const waiter of this.waiters){clearTimeout(waiter.timer);waiter.reject(error);}
      this.waiters=[];
      for(const reject of this.searchRejectors)reject(error);
      this.searchRejectors.clear();
    });
    this.child.on('exit',(code,signal)=>{
      if(!this.closed){
        const error=new Error('Stockfish process exited unexpectedly ('+code+'/'+signal+')');
        for(const waiter of this.waiters){clearTimeout(waiter.timer);waiter.reject(error);}
        this.waiters=[];
        for(const reject of this.searchRejectors)reject(error);
        this.searchRejectors.clear();
      }
    });
    const uciReady=this.waitFor(line=>line==='uciok',20000);
    this.write('uci');
    await uciReady;
    if(!/^Stockfish 19(?:\s|$)/.test(this.engineName||'')) {
      throw new Error('Expected official Stockfish 19, received: '+(this.engineName||'unknown engine'));
    }
    this.write('setoption name Threads value 1');
    this.write('setoption name Hash value '+this.hashMb);
    this.write('setoption name UCI_ShowWDL value false');
    const ready=this.waitFor(line=>line==='readyok',15000);
    this.write('isready');
    await ready;
    return {engineName:this.engineName,depth:this.depth,hashMb:this.hashMb};
  }

  async search(fen, move = null, historyMoves = [], newGame = true) {
    if (!Array.isArray(historyMoves) || historyMoves.some(item => typeof item !== 'string' || !/^([a-h][1-8]){2}[qrbn]?$/.test(item))) {
      throw new Error('Invalid UCI move history supplied to Stockfish');
    }
    if (newGame) {
      const reset=this.waitFor(line=>line==='readyok',15000);
      this.write('ucinewgame');
      this.write('isready');
      await reset;
    }
    const lines=[];
    const result=new Promise((resolve,reject)=>{
      let settled=false;
      const finish=(error,value)=>{
        if(settled)return;
        settled=true;
        this.listeners.delete(listener);
        this.searchRejectors.delete(rejectSearch);
        clearTimeout(timer);
        if(error)reject(error);else resolve(value);
      };
      const rejectSearch=error=>finish(error);
      const listener=line=>{
        lines.push(line);
        if(line.startsWith('bestmove ')){
          try{finish(null,parseSearch(lines));}catch(error){finish(error);}
        }
      };
      const timer=setTimeout(()=>{
        finish(new Error('Stockfish search timed out at depth '+this.depth));
      },this.timeoutMs);
      this.searchRejectors.add(rejectSearch);
      this.listeners.add(listener);
    });
    this.write('position fen '+fen+(historyMoves.length?' moves '+historyMoves.join(' '):''));
    this.write('go depth '+this.depth+(move?' searchmoves '+move:''));
    const searchResult=await result;
    if(move&&searchResult.bestMove!==move) {
      throw new Error('Stockfish did not honor searchmoves '+move+' (returned '+searchResult.bestMove+')');
    }
    return searchResult;
  }

  async analyzePosition(fen, playedMove) {
    if(typeof fen!=='string'||fen.split(' ').length!==6)throw new Error('Invalid FEN supplied to Stockfish');
    if(typeof playedMove!=='string'||!/^([a-h][1-8]){2}[qrbn]?$/.test(playedMove)) {
      throw new Error('Invalid UCI move supplied to Stockfish: '+playedMove);
    }
    const best=await this.search(fen);
    const played=playedMove===best.bestMove?best:await this.search(fen,playedMove);
    const lossCp=calculateTeacherLoss(best,played);
    return {
      source:'Stockfish 19',
      depth:Math.min(best.depth,played.depth),
      bestMove:best.bestMove,
      bestScoreCp:best.scoreCp,
      bestPv:best.pv,
      playedMove,
      restrictedSearch:playedMove!==best.bestMove,
      playedScoreCp:played.scoreCp,
      playedPv:played.pv,
      lossCp,
      category:classifyTeacherLoss(lossCp)
    };
  }

  close() {
    this.closed=true;
    if(this.child&&!this.child.killed){
      try{this.child.stdin.write('quit\n');}catch{}
      this.child.kill();
    }
    for(const waiter of this.waiters){clearTimeout(waiter.timer);waiter.reject(new Error('Stockfish teacher closed'));}
    this.waiters=[];
    for(const reject of this.searchRejectors)reject(new Error('Stockfish teacher closed'));
    this.searchRejectors.clear();
    this.listeners.clear();
  }
}

export async function runStockfishSmokeTest(binaryPath = process.env.STOCKFISH_PATH) {
  const teacher=new StockfishTeacher({binaryPath,depth:8,timeoutMs:20000});
  try {
    const started=await teacher.start();
    const result=await teacher.analyzePosition(
      'rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1',
      'a2a3'
    );
    if(!result.bestMove||result.depth<8||!Number.isFinite(result.lossCp)||
       !result.restrictedSearch||result.playedPv[0]!=='a2a3') {
      throw new Error('Stockfish smoke test returned incomplete analysis');
    }
    return {passed:true,engineName:started.engineName,depth:result.depth,bestMove:result.bestMove};
  } finally {teacher.close();}
}

if(process.argv[1]?.endsWith('stockfish-teacher.js')&&process.argv.includes('--smoke-test')) {
  runStockfishSmokeTest().then(result=>process.stdout.write(JSON.stringify(result)+'\n'))
    .catch(error=>{process.stderr.write(error.stack+'\n');process.exitCode=1;});
}
