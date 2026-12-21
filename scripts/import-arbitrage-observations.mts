// AWAI-4584 import real awai-arb observations into arbitrage-trade snapshot.
// Private local data only. VALIDATE_ONLY. Missing values stay null.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildOntologySnapshot, verifyOntologySnapshot } from '../src/ontology.mts';
import { executeOntologySqlFunction } from '../src/ontology-sql.mts';
import { planEdits, validateAction } from '../src/osdk/actions.mts';
import { OntologyStore } from '../src/osdk/store.mts';
import { ARBITRAGE_EXECUTION, ARBITRAGE_GUARDRAILS, ARBITRAGE_TRADE_LINKS, arbitrageReadOnlyFunctions } from '../src/arbitrage-trade-ontology.mts';
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SIX = ['analyzeMarketSpreads','forecastPaperSpreadPersistence','computeRecommendationScorecards','rankTradeDesignDrafts','listRecommendationGateEvidence','computeTradeRecommendationSuggest'] as const;
const ASSET: Record<string,string> = { 'BTC-USD':'BTC', 'ETH-USD':'ETH', 'USDC-USD':'USDC' };
function argVal(a:string[],n:string,f:string){const i=a.indexOf(n);return i>=0&&a[i+1]?a[i+1]:f;}
function sha(d:string|Buffer){return createHash('sha256').update(d).digest('hex');}
function fact(t:string,id:string,v:Record<string,unknown>){return {id:t+':'+id,connectorId:'arbitrage-trade.'+t,...v};}
type Price={instrument:string;price:number|null;bid?:number;ask?:number;last?:number};
type Src={source:string;fetched_at:string;fresh?:boolean;prices?:Price[]};
type Gap={comparable:boolean;instrument:string;diff_bps:number|null;fetch_skew_ms:number;low:{source:string;price:number};high:{source:string;price:number}};
type Tick={schema:string;started_at:string;sources:Src[];gaps:Gap[]};
function readTicks(dir:string){
  const names=readdirSync(dir).filter(n=>/^price_observations-\d{4}-\d{2}-\d{2}\.jsonl$/.test(n)).sort();
  const files:Array<{name:string;lines:number;sha256:string}>=[];
  const ticks:Tick[]=[];
  for(const name of names){
    const bytes=readFileSync(path.join(dir,name));
    const lines=bytes.toString('utf8').split('\n').filter(l=>l.trim().length>0);
    files.push({name,lines:lines.length,sha256:sha(bytes)});
    for(const line of lines) ticks.push(JSON.parse(line));
  }
  ticks.sort((a,b)=>a.started_at.localeCompare(b.started_at));
  return {files,ticks};
}
function findPrice(tick:Tick,source:string,instrument:string){
  for(const e of tick.sources||[]){ if(e.source!==source) continue; for(const p of e.prices||[]){ if(p.instrument===instrument) return {entry:e,price:p}; } }
  return null;
}
function buildEpisodes(ticks:Tick[],threshold:number){
  type Ep={instrument:string;venuePair:string;asset:string;first:Tick;peak:Tick;last:Tick;peakGap:Gap;count:number};
  const episodes:Ep[]=[]; const open=new Map<string,Ep>();
  const aggregate:Record<string,any>={};
  for(const k of Object.keys(ASSET)) aggregate[k]={gapObservations:0,usable:0,atOrAboveThreshold:0,minBps:null,maxBps:null};
  for(const tick of ticks){
    for(const gap of tick.gaps||[]){
      const agg=aggregate[gap.instrument]; if(!agg) continue;
      agg.gapObservations++;
      const usable=gap.diff_bps!==null&&gap.comparable===true&&gap.fetch_skew_ms<=5000;
      if(!usable) continue;
      agg.usable++;
      agg.minBps=agg.minBps===null?gap.diff_bps:Math.min(agg.minBps,gap.diff_bps);
      agg.maxBps=agg.maxBps===null?gap.diff_bps:Math.max(agg.maxBps,gap.diff_bps);
      const key=gap.instrument+'|'+gap.low.source+'|'+gap.high.source;
      const above=(gap.diff_bps as number)>=threshold;
      if(above) agg.atOrAboveThreshold++;
      if(above){
        let ep=open.get(key);
        if(!ep){ ep={instrument:gap.instrument,venuePair:gap.low.source+'->'+gap.high.source,asset:ASSET[gap.instrument],first:tick,peak:tick,last:tick,peakGap:gap,count:0}; open.set(key,ep); episodes.push(ep); }
        ep.last=tick; ep.count++;
        if((gap.diff_bps as number)>(ep.peakGap.diff_bps as number)){ ep.peak=tick; ep.peakGap=gap; }
      } else open.delete(key);
    }
  }
  episodes.sort((a,b)=>a.first.started_at.localeCompare(b.first.started_at)||a.instrument.localeCompare(b.instrument));
  return {episodes,aggregate};
}
function pct(sorted:number[],q:number){ if(!sorted.length) return null; const i=Math.min(sorted.length-1,Math.max(0,Math.floor(q*sorted.length))); return sorted[i]; }
function sensitivityView(episodes:any[],feeAssumptionBps:number|null,slippageAssumptionBps:number|null){
  const spreads=episodes.map((e:any)=>e.peakGap.diff_bps as number).sort((a:number,b:number)=>a-b);
  const hurdle=(feeAssumptionBps??0)+(slippageAssumptionBps??0);
  const clear=spreads.filter((v:number)=>v>hurdle).length;
  const net=spreads.map((v:number)=>v-hurdle).sort((a:number,b:number)=>a-b);
  const byInstrument:Record<string,any>={};
  for(const inst of [...new Set(episodes.map((e:any)=>e.instrument))]){
    const vals=episodes.filter((e:any)=>e.instrument===inst).map((e:any)=>e.peakGap.diff_bps as number).sort((a:number,b:number)=>a-b);
    byInstrument[inst as string]={episodes:vals.length,clear140:vals.filter((v:number)=>v>140).length,maxBps:vals.length?vals[vals.length-1]:null,medianBps:pct(vals,0.5),p95Bps:pct(vals,0.95),medianNetBpsAfter140:vals.length?pct(vals,0.5)!-140:null,p95NetBpsAfter140:vals.length?pct(vals,0.95)!-140:null};
  }
  return {label:'ESTIMATION_HYPOTHESIS',status:'sensitivity-only; not an Ontology SQL result and not evidence for costPerformanceScore',hurdleBps:hurdle,feeAssumptionBps,slippageAssumptionBps,episodes:spreads.length,clearHurdle:clear,clearHurdleRatio:spreads.length?clear/spreads.length:null,maxBps:spreads.length?spreads[spreads.length-1]:null,medianBps:pct(spreads,0.5),p95Bps:pct(spreads,0.95),medianNetBps:pct(net,0.5),p95NetBps:pct(net,0.95),byInstrument,costScoreSensitivityNote:'Offline arithmetic only. With fee=130 slippage=10 netSpreadBps=spread-140. verifiedGoalScore=0 if net<=0 else min(10,net/3). Other scorecard components in real data: reversibility=killSwitchScore (0 when no released KillSwitch), canonical=10 when signal evidenceRefs present, impact=(allowlist 0 + cap 0 + killSwitch 0)/3=0, operational=10, costPerformanceScore=null => costScore null => totalScore null => owner-decision/missing-input regardless of cost hypothesis range. If costPerformanceScore were supplied 0..10 with costEvidenceRef, total=40+4*verifiedGoalScore+3*costPerformanceScore. Observe-only baseline total is 110. Draft-design requires total>110, total=110 is tie/owner-decision, total<110 observe-only. Even at verifiedGoal=10,cost=10 total=100<110, so with current missing gate evidence all supplied-cost variants would still resolve observe-only, never draft-design. Reject baseline total=80.',hypotheticalTotals:{observeOnlyBaseline:110,rejectBaseline:80,formula:'40 + 4*verifiedGoalScore + 3*costPerformanceScore',bestCaseVerified10Cost10:100}};
}

function summarize(name:string,rows:any[]){
  const s:Record<string,unknown>={function:name,rows:rows.length};
  if(name==='analyzeMarketSpreads') s.groups=rows.map(r=>({venuePair:r.venuePair,asset:r.asset,signalCount:r.signalCount,observationCount:r.observationCount,minSpreadBps:r.minSpreadBps,maxSpreadBps:r.maxSpreadBps,avgSpreadBps:r.avgSpreadBps,freshRatio:r.freshRatio,comparableRatio:r.comparableRatio,execution:r.execution,executionEnabled:r.executionEnabled,requiresOwner:r.requiresOwner}));
  else if(name==='forecastPaperSpreadPersistence'){ s.nullPersistence=rows.filter(r=>r.persistenceEstimate===null).length; s.knownPersistence=rows.filter(r=>r.persistenceEstimate!==null).length; }
  else if(name==='listRecommendationGateEvidence'){ s.venueAllowlisted=rows.filter(r=>r.venueAllowlisted===true).length; s.assetAllowlisted=rows.filter(r=>r.assetAllowlisted===true).length; s.capStatusValues=[...new Set(rows.map(r=>String(r.capStatus)))]; s.killSwitchStateValues=[...new Set(rows.map(r=>String(r.killSwitchState)))]; }
  else { s.nullTotalScore=rows.filter(r=>r.totalScore===null).length; s.ownerDecisionRequired=rows.filter(r=>r.ownerDecisionRequired===true).length; s.ownerReasons=[...new Set(rows.map(r=>String(r.ownerReason)))]; s.suggestions=[...new Set(rows.map(r=>String(r.suggestion??r.chosenOption)))]; s.allGuarded=rows.every(r=>r.execution==='none'&&r.executionEnabled===false&&r.requiresOwner===true); }
  return s;
}
async function main(){
  const argv=process.argv.slice(2);
  const dataDir=path.resolve(argVal(argv,'--data-dir',path.join(process.env.HOME||'','github/workspaces/awai-arb/price-observation')));
  const outDir=path.resolve(ROOT,argVal(argv,'--out-dir','.agent-output/arbitrage-4584'));
  const evidenceOut=path.resolve(ROOT,argVal(argv,'--evidence-out','docs/evidence/20261221-awai-4584-real-observations.json'));
  const threshold=Number(argVal(argv,'--threshold-bps','10'));
  const feeArg=argVal(argv,'--fee-assumption-bps','');
  const slippageArg=argVal(argv,'--slippage-assumption-bps','');
  const feeAssumptionBps=feeArg===''?null:Number(feeArg);
  const slippageAssumptionBps=slippageArg===''?null:Number(slippageArg);
  const ticket=argVal(argv,'--ticket','AWAI-4584');
  const idSuffix=ticket.toLowerCase().replace(/[^a-z0-9]+/g,'');
  if(!existsSync(dataDir)) throw new Error('missing data dir '+dataDir);
  const {files,ticks}=readTicks(dataDir);
  if(ticks.length===0) throw new Error('no ticks in '+dataDir);
  const schemas=[...new Set(ticks.map(t=>t.schema))];
  const filesDigest=sha(files.map(f=>f.name+':'+f.sha256).join('\n'));
  const {episodes,aggregate}=buildEpisodes(ticks,threshold);
  const model=JSON.parse(readFileSync(path.join(ROOT,'src/osdk/fixtures/arbitrage-trade.model.json'),'utf8'));
  const store=new OntologyStore(model);
  const validation:Record<string,{valid:number;invalid:number}>={};
  const facts:Array<Record<string,unknown>>=[];
  const plan=(actionName:string,type:string,pk:string,params:Record<string,unknown>)=>{
    const action=model.actionTypes[actionName];
    const result=validateAction(store,action,params);
    validation[actionName]=validation[actionName]||{valid:0,invalid:0};
    if(result.validation.result!=='VALID'){ validation[actionName].invalid++; throw new Error('VALIDATE_ONLY failed '+actionName+' '+pk+' '+JSON.stringify(result.validation)); }
    validation[actionName].valid++;
    const [edit]=planEdits(store,action,result);
    const row={...edit.row}; delete row.id;
    for(const key of Object.keys(model.objectTypes[type].properties)) if(!(key in row)) row[key]=null;
    facts.push(fact(type,pk,row));
    return row;
  };
  const firstByInstrument:Record<string,Tick>={};
  for(const t of ticks) for(const g of t.gaps||[]) if(!firstByInstrument[g.instrument]) firstByInstrument[g.instrument]=t;
  const oppByInstrument:Record<string,string>={};
  for(const instrument of Object.keys(ASSET)){
    const opportunityId='opp-'+idSuffix+'-'+instrument.toLowerCase().replace('-usd','');
    oppByInstrument[instrument]=opportunityId;
    const first=firstByInstrument[instrument]||ticks[0];
    plan('register-arbitrage-opportunity','ArbitrageOpportunity',opportunityId,{opportunityId,title:'Observed cross-venue spread episodes for '+instrument+' ('+ticket+')',kind:'information',severity:'mid',scope:'cross-venue',topicCategory:'spot-crypto',status:'observed',evidenceRefs:'sha256:'+filesDigest,generatedAt:new Date(first.started_at).toISOString(),createdAt:new Date(first.started_at).toISOString()});
  }
  episodes.forEach((ep,index)=>{
    const suffix=String(index+1).padStart(5,'0');
    const opportunityId=oppByInstrument[ep.instrument];
    const signalId='sig-'+idSuffix+'-'+suffix;
    const durationSeconds=Math.max(0,Math.round((new Date(ep.last.started_at).getTime()-new Date(ep.first.started_at).getTime())/1000));
    plan('publish-arbitrage-signal','ArbitrageSignal',signalId,{signalId,opportunityId,venuePair:ep.venuePair,asset:ep.asset,spreadBps:ep.peakGap.diff_bps,durationSeconds,status:'proposed',publishedAt:new Date(ep.first.started_at).toISOString(),evidenceRefs:'episodes:'+ep.instrument+';observations:'+ep.count});
    const tradeDesignId='design-'+idSuffix+'-'+suffix;
    const designRow=plan('create-trade-design-draft','TradeDesign',tradeDesignId,{tradeDesignId,signalId,marketId:ep.instrument+'@'+ep.peakGap.low.source,venue:ep.peakGap.low.source,venueId:ep.peakGap.low.source,asset:ep.asset,side:'research',feeAssumptionBps,slippageAssumptionBps});
    designRow.createdAt=new Date(ep.first.started_at).toISOString();
    const legs=[{source:ep.peakGap.low.source,price:ep.peakGap.low.price},{source:ep.peakGap.high.source,price:ep.peakGap.high.price}];
    legs.forEach((leg,legIndex)=>{
      const observationId='obs-'+idSuffix+'-'+suffix+'-'+(legIndex===0?'low':'high');
      const found=findPrice(ep.peak,leg.source,ep.instrument);
      const entry=found?found.entry:null; const pe=found?found.price:null;
      plan('record-price-observation','PriceObservation',observationId,{observationId,opportunityId,signalId,venue:leg.source,venueId:leg.source,asset:ep.asset,marketId:ep.instrument+'@'+leg.source,bid:pe&&typeof pe.bid==='number'?pe.bid:null,ask:pe&&typeof pe.ask==='number'?pe.ask:null,mid:pe&&typeof pe.bid==='number'&&typeof pe.ask==='number'?pe.price:null,last:pe&&typeof pe.last==='number'?pe.last:null,spot:leg.price,fetchedAt:entry?new Date(entry.fetched_at).toISOString():new Date(ep.peak.started_at).toISOString(),fresh:entry?entry.fresh===true:false,comparable:ep.peakGap.comparable===true&&ep.peakGap.fetch_skew_ms<=5000,spreadBps:ep.peakGap.diff_bps,sourceUrl:'https://local.invalid/awai-arb/'+ep.instrument,evidenceCid:'cid:sha256:'+sha(ep.peak.started_at+'|'+leg.source+'|'+ep.instrument+'|'+leg.price),unknownReason:entry?null:'source-unavailable'});
    });
  });
  if(store.count()!==0) throw new Error('VALIDATE_ONLY store must stay empty');
  const objectTypes=Object.values(model.objectTypes).map((t:any)=>({id:t.apiName,name:t.displayName,key:[t.primaryKey],titleProperty:t.titleProperty,attributes:Object.fromEntries(Object.entries(t.properties).map(([n,p]:any)=>[n,p.dataType.type]))}));
  const connectors=objectTypes.map((t:any)=>({id:'arbitrage-trade.'+t.id,name:t.name,objectType:t.id,status:'implemented'}));
  const localLinks=ARBITRAGE_TRADE_LINKS.filter((l:any)=>model.objectTypes[l.sourceType]&&model.objectTypes[l.targetType]);
  const relations=localLinks.map((l:any)=>({apiName:l.apiName,sourceObjectType:l.sourceType,sourceRelationApiName:l.apiName+'_source',targetObjectType:l.targetType,targetRelationApiName:l.apiName+'_target',backingObjectType:l.sourceType,sourceKeyColumn:model.objectTypes[l.sourceType].primaryKey,targetKeyColumn:l.foreignKeyProperty}));
  const built=buildOntologySnapshot({id:'arbitrage-trade-'+idSuffix+'-real-observations',includeDefaults:false,objectTypes,connectors,relations,facts,sqlFunctions:Object.values(arbitrageReadOnlyFunctions())},{limits:{maxFacts:30000,maxQuads:500000,maxBytes:67108864}});
  const snap=verifyOntologySnapshot(built.carBytes,{expectedBasisCid:built.basisCid,limits:{maxFacts:30000,maxQuads:500000,maxBytes:67108864}});
  const deterministic:Record<string,boolean>={}; const summaries:any[]=[];
  for(const name of SIX){ const a=executeOntologySqlFunction(snap,name,{}).rows; const b=executeOntologySqlFunction(snap,name,{}).rows; deterministic[name]=JSON.stringify(a)===JSON.stringify(b); summaries.push(summarize(name,a)); }
  const factCounts:Record<string,number>={};
  for(const f of facts){ const t=String(f.connectorId).replace('arbitrage-trade.',''); factCounts[t]=(factCounts[t]||0)+1; }
  const carSha256=sha(Buffer.from(built.carBytes));
  mkdirSync(outDir,{recursive:true}); mkdirSync(path.dirname(evidenceOut),{recursive:true});
  writeFileSync(path.join(outDir,'snapshot.car'),Buffer.from(built.carBytes));
  const now=new Date(); const lastAt=ticks[ticks.length-1].started_at; const age=Math.round((now.getTime()-new Date(lastAt).getTime())/1000);
  const evidence={schema: feeAssumptionBps===null&&slippageAssumptionBps===null?'awai.arbitrage.real-observations-import.v1':'awai.arbitrage.paper-estimate-import.v1',ticket,scope:'codex:'+ticket,exactBaseline: feeAssumptionBps===null&&slippageAssumptionBps===null?'missing-input-null':'us-taker-paper-estimation',costPerformanceScoreNote:'null in exact Ontology SQL facts; no fabricated transfer/rebalance receipt. Sensitivity view is separate ESTIMATION_HYPOTHESIS.',sensitivityView:sensitivityView(episodes,feeAssumptionBps,slippageAssumptionBps),importedAt:now.toISOString(),source:{repository:'network-awai/app-itonami-arbitrage',dataDirPolicy:'~/github/workspaces/awai-arb/price-observation',schema:schemas,filesDigestSha256:filesDigest,files,ticks:ticks.length,firstStartedAt:ticks[0].started_at,lastStartedAt:lastAt,ageSecondsAtImport:age,stale:age>120,thresholdBps:threshold,instruments:aggregate},mapping:{episodeDefinition:'consecutive usable gaps (comparable, fetch skew <= 5000 ms) at or above threshold, grouped by instrument and low/high venue pair',episodesRecorded:episodes.length,signalSpread:'peak diff_bps within episode',signalDurationSeconds:'last minus first tick within episode',observationLegsPerEpisode:2,missingPricesStayNull:true,feeAndSlippageAssumptions:{feeAssumptionBps,slippageAssumptionBps,combinedBps:(feeAssumptionBps===null||slippageAssumptionBps===null)?null:feeAssumptionBps+slippageAssumptionBps,basis:feeAssumptionBps===130&&slippageAssumptionBps===10?'AWAI-4604 US taker paper-estimation baseline (Coinbase Advanced Intro 1 US taker ~0.90% + Kraken Pro $0-$10k taker 0.40% fee=130; slippage=10; combined 140 excluding transfer/rebalance/network fees)':null},costPerformanceScore:null,costEvidenceRef:null},validation:{mode:'VALIDATE_ONLY',storeRowsAfterValidation:store.count(),byAction:validation},snapshot:{canonicalPath:'buildOntologySnapshot + verifyOntologySnapshot (src/ontology.mts)',id:'arbitrage-trade-'+idSuffix+'-real-observations',basisCid:built.basisCid,carBytes:built.carBytes.length,carSha256,factCounts,productionEndpointMutated:false},functions:{deterministicTwice:deterministic,summaries},guardrails:{executionEnabled:ARBITRAGE_GUARDRAILS.executionEnabled,execution:ARBITRAGE_EXECUTION,requiresOwner:true,grantsAuthority:false,publicFeedPublished:false,notificationsSent:false,liveTradesExecuted:false,port8788Touched:false}};
  writeFileSync(evidenceOut,JSON.stringify(evidence,null,2)+'\n');
  writeFileSync(path.join(outDir,'evidence.json'),JSON.stringify(evidence,null,2)+'\n');
  process.stdout.write(JSON.stringify({ticks:ticks.length,firstStartedAt:ticks[0].started_at,lastStartedAt:lastAt,episodes:episodes.length,facts:factCounts,basisCid:built.basisCid,carSha256,deterministic,evidenceOut},null,2)+'\n');
}
main().catch(e=>{process.stderr.write(String(e&&e.stack?e.stack:e)+'\n');process.exit(1);});
