import type { ProductionLog, ProductDefinition, ProductGroup } from './types';
import { resolveLogEquivalentFactor } from './appUtils';
import { auditProductionLogsForReport } from './reportDedupe';

type Division = ProductGroup | 'ALL';
type Totals = { actual: number; eq: number; official: number; seasonal: number };
type Draft = Totals & { date: string; shift: string; group: ProductGroup };
type Day = { MLN: Totals; BG: Totals; RMA: Totals; ALL: Totals };
type Overrides = Record<string, Record<string, Record<string, number>>>;
const empty = ():Totals => ({actual:0,eq:0,official:0,seasonal:0});
const num = (v: unknown) => Number.isFinite(Number(v)) ? Number(v) : 0;
const round = (v:number, d:number) => Math.round(v*10**d)/10**d;
const add = (a:Totals,b:Totals):Totals => ({actual:a.actual+b.actual,eq:a.eq+b.eq,official:a.official+b.official,seasonal:a.seasonal+b.seasonal});
const groups:ProductGroup[]=['MLN','BG','RMA'];
export function reportGroup(log:ProductionLog):ProductGroup {
  const name=(log.productName||'').toLowerCase(), id=(log.productId||'').toLowerCase();
  if(log.productGroup==='RMA'||log.lineId==='line-rma-03'||name.includes('rma')||id.includes('rma'))return 'RMA';
  if(log.productGroup==='BG'||log.lineId==='line-bg-02')return 'BG';
  return 'MLN';
}
export function reportLabor(log:ProductionLog):Pick<Totals,'official'|'seasonal'> {
  if(log.officialWorkers!==undefined||log.seasonalWorkers!==undefined) return {official:num(log.officialWorkers),seasonal:num(log.seasonalWorkers)};
  if(log.hourlyOfficialWorkers||log.hourlySeasonalWorkers) return {official:Object.values(log.hourlyOfficialWorkers||{}).reduce((a,b)=>a+num(b),0)/8,seasonal:Object.values(log.hourlySeasonalWorkers||{}).reduce((a,b)=>a+num(b),0)/8};
  return {official:num(log.workersCount),seasonal:0};
}
function override(v:number|undefined, fallback:number){return typeof v==='number'&&Number.isFinite(v)?v:fallback;}
export function buildReportDays(logs:ProductionLog[], products:ProductDefinition[], drafts:Draft[]=[], overrides:Overrides={}):Map<string,Day> {
  const {rows}=auditProductionLogsForReport(logs,products);
  const raw=new Map<string,Record<ProductGroup,Totals>>();
  const get=(date:string)=>{let d=raw.get(date);if(!d){d={MLN:empty(),BG:empty(),RMA:empty()};raw.set(date,d)}return d;};
  const shiftMap=new Map<string,{date:string;group:ProductGroup;official:number;seasonal:number}>();
  const savedGroups=new Set<string>();
  for(const log of rows){
    if(!log.date)continue;
    const group=reportGroup(log), t=get(log.date)[group];
    t.actual+=num(log.actualUnits);t.eq+=log.equivalentProducts==null?Math.round(num(log.actualUnits)*resolveLogEquivalentFactor(log,products)):num(log.equivalentProducts);
    savedGroups.add(JSON.stringify([log.date,log.shift,group]));
    const key=JSON.stringify([log.date,log.shift,log.lineId]),labor=reportLabor(log), previous=shiftMap.get(key);
    shiftMap.set(key,{date:log.date,group:previous?.group||group,official:Math.max(previous?.official||0,labor.official),seasonal:Math.max(previous?.seasonal||0,labor.seasonal)});
  }
  for(const s of shiftMap.values()){const t=get(s.date)[s.group];t.official+=s.official;t.seasonal+=s.seasonal;}
  for(const d of drafts){if(!d.date||savedGroups.has(JSON.stringify([d.date,d.shift,d.group]))||!(d.eq||d.actual||d.official||d.seasonal))continue;const data=get(d.date);data[d.group]=add(data[d.group],d);}
  // Overrides are existing report-layer inputs, not edits to journal or catalogue.
  for(const [key,days] of Object.entries(overrides))if(/^(RO|BG_RMA|ALL)_\d{4}-\d{2}$/.test(key))for(const date of Object.keys(days||{}))if(/^\d{4}-\d{2}-\d{2}$/.test(date))get(date);
  const result=new Map<string,Day>();
  for(const [date,d] of raw){
    const m=date.slice(0,7), ro=overrides['RO_'+m]?.[date]||{}, bg=overrides['BG_RMA_'+m]?.[date]||{}, all=overrides['ALL_'+m]?.[date]||{};
    const MLN={...d.MLN,official:override(ro.congChinhThuc,round(d.MLN.official,3)),seasonal:override(ro.congThoiVu,round(d.MLN.seasonal,3)),eq:override(ro.slQuyDoi,round(d.MLN.eq,1))};
    const BG={...d.BG,official:override(bg.congBg,round(d.BG.official,3)),seasonal:bg.congBg!==undefined?0:round(d.BG.seasonal,3),eq:override(bg.slQuyDoiBg,round(d.BG.eq,1))};
    const RMA={...d.RMA,official:override(bg.congRma,round(d.RMA.official,3)),seasonal:bg.congRma!==undefined?0:round(d.RMA.seasonal,3),eq:override(bg.slQuyDoiRma,round(d.RMA.eq,1))};
    const sum=add(add(MLN,BG),RMA);
    const ALL={...sum,official:override(all.congChinhThuc,round(sum.official,3)),seasonal:override(all.congThoiVu,round(sum.seasonal,3)),eq:override(all.slQuyDoi,round(sum.eq,1))};
    result.set(date,{MLN,BG,RMA,ALL});
  }
  return result;
}
export function summarizeReportDays(days:Map<string,Day>, division:Division,prefix:string):Totals {
  let result=empty();for(const [date,d] of days)if(date.startsWith(prefix))result=add(result,d[division]);return result;
}
export function reportProductivity(t:Totals, decimals=2){const mandays=t.official+t.seasonal;return mandays>0?Number((t.eq/mandays/9.03*100).toFixed(decimals)):0;}
