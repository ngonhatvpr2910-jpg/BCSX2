import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  calculateCurrentWeeklyProgress, getMonthlyWeeklyCutoffs,
  calculateMonthlyWeeklyBalances, sumMonthlyWeeklyBalances, formatMonthlyWeeklyBalancesForExcel,
} from '../weeklyBalance';
import { getStandardYearWeeks } from '../appUtils';

const W53 = ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31'];
const getBalances = (dates: string[], records: Record<string, {plan:number;actual:number}>, asOfDate = '2026-12-30', available = () => true) =>
  calculateMonthlyWeeklyBalances(getMonthlyWeeklyCutoffs(dates, asOfDate, available), date => records[date] ?? {plan:0,actual:0});

test('W53: weekly KH and TH stay unchanged while cumulative balance credits same-month early production', () => {
  const data = {'2026-12-26': {plan:2030, actual:2067}, '2026-12-28': {plan:70,actual:25}, '2026-12-29':{plan:0,actual:8}};
  const week = calculateCurrentWeeklyProgress(W53.map(date => ({date, ...(data[date as keyof typeof data] ?? {plan:0,actual:0})})), '2026-12-30');
  assert.equal(week.totalPlan,70);
  assert.equal(week.totalActual,33);
  assert.equal(week.diff,37);
  const [balance] = getBalances(W53, data);
  assert.deepEqual([balance.plan,balance.actual,balance.diff],[2100,2100,0]);
  assert.equal(balance.planThrough,'2026-12-31');
  assert.equal(balance.actualThrough,'2026-12-30');
});

test('current week: KH until end of week, official TH through as-of (not future actuals)', () => {
  const [balance] = getBalances(W53, {'2026-12-01':{plan:1600,actual:1600},'2026-12-29':{plan:0,actual:125},'2026-12-30':{plan:350,actual:486},'2026-12-31':{plan:350,actual:900}});
  assert.deepEqual([balance.plan,balance.actual,balance.diff],[2300,2211,89]);
});

test('historical W52 does not include any W53 plan or actual', () => {
  const [balance] = getBalances(['2026-12-21','2026-12-27'], {'2026-12-01':{plan:100,actual:130},'2026-12-28':{plan:90,actual:70}});
  assert.equal(balance.diff,-30);
  assert.equal(balance.actualThrough,'2026-12-27');
});

test('week crossing months: do not net prior-month overproduction against new month', () => {
  const balances = getBalances(['2026-06-29','2026-06-30','2026-07-01','2026-07-05'], {'2026-06-01':{plan:100,actual:180},'2026-07-01':{plan:60,actual:10}},'2026-07-05');
  assert.deepEqual(balances.map(b => [b.month,b.diff]),[['2026-06',-80],['2026-07',50]]);
});

test('W1/2027 starts 01/01 and never carries December, with week year split', () => {
  const w1 = getStandardYearWeeks(2027)[0];
  assert.deepEqual(w1.days.map(d=>d.dateStr), ['2027-01-01','2027-01-02','2027-01-03']);
  const [balance] = getBalances(w1.days.map(d=>d.dateStr), {'2026-12-31':{plan:100,actual:900}, '2027-01-01':{plan:30,actual:10}},'2027-01-02');
  assert.equal(balance.diff,20);
});

test('missing monthly plan is explicitly unavailable, never inferred zero', () => {
  const [balance] = getBalances(W53, {'2026-12-30':{plan:0,actual:123}},'2026-12-30', () => false);
  assert.deepEqual([balance.plan,balance.actual,balance.diff],[null,null,null]);
});

test('grand total keeps raw and equivalent month balances on same scope', () => {
  const cutoffs = getMonthlyWeeklyCutoffs(W53,'2026-12-30', () => true);
  const a = getBalances(W53, {'2026-12-30':{plan:3400,actual:3698}});
  const b = getBalances(W53, {'2026-12-30':{plan:700,actual:600}});
  const [total] = sumMonthlyWeeklyBalances(cutoffs,[{monthlyBalances:a},{monthlyBalances:b}]);
  assert.deepEqual([total.diff,total.remainingAcrossModels,total.aheadAcrossModels],[-198,100,298]);
  assert.equal(sumMonthlyWeeklyBalances(cutoffs,[{monthlyBalances:a,factor:2.25},{monthlyBalances:b,factor:1.4}])[0].diff,-530.5);
});

test('not-yet-started month does not credit future actuals', () => {
  const [balance] = getBalances(['2027-01-01','2027-01-03'], {'2027-01-01':{plan:50,actual:80}},'2026-12-30');
  assert.equal(balance.actualThrough,null);
  assert.equal(balance.diff,50);
});

test('Excel: single-month stays numeric and cross-month writes one cell with independent lines', () => {
  const balances = getBalances(['2026-06-30','2026-07-01'], {'2026-06-30':{plan:10,actual:15},'2026-07-01':{plan:10,actual:0}}, '2026-07-01');
  assert.equal(formatMonthlyWeeklyBalancesForExcel(balances.slice(0,1)), -5);
  assert.equal(formatMonthlyWeeklyBalancesForExcel(balances), '06/2026: -5\n07/2026: 10');
  assert.equal(formatMonthlyWeeklyBalancesForExcel([]), null);
});

test('canonical model/shift dedupe retains separate mock-up and RMA identities', async () => {
  const {buildProductionLogsAggIndex, calculateDateActualWithDraft, getScopedPlanValueForDay} = await import('../remainingCalc');
  const products: any[] = [
    {id:'old',code:'RMVSHA76222KL',name:'Máy lọc nước SHA76222KL',group:'MLN',factor:2.25},
    {id:'alias',code:'RMVSHA76222KL',name:'Máy lọc nước SHA76222KL',group:'MLN',factor:2.25},
    {id:'mock',code:'MMKSHA76222KL',name:'Mô hình máy lọc nước SHA76222KL',group:'MLN',factor:0.9},
    {id:'rma',code:'RMA76222KL',name:'RMA SHA76222KL',group:'RMA',factor:1},
  ];
  const rawLogs: any[] = [
    {id:'l1',productId:'old',productName:products[0].name,productGroup:'MLN',date:'2026-12-27',lineId:'line1',shift:'Ca HC',actualUnits:120},
    {id:'l2',productId:'alias',productName:products[1].name,productGroup:'MLN',date:'2026-12-27',lineId:'line1',shift:'Ca HC',actualUnits:120},
    {id:'l3',productId:'mock',productName:products[2].name,productGroup:'MLN',date:'2026-12-27',lineId:'line1',shift:'Ca HC',actualUnits:381},
    {id:'l4',productId:'rma',productName:products[3].name,productGroup:'RMA',date:'2026-12-27',lineId:'lineRMA',shift:'Ca HC',actualUnits:16},
    {id:'l5',productId:'old',productName:products[0].name,productGroup:'MLN',date:'2026-12-30',lineId:'line1',shift:'Ca HC',actualUnits:930},
  ];
  const monthPlan:any = {old:{30:1050},alias:{30:1050},mock:{30:400},rma:{30:20}};
  const idx = buildProductionLogsAggIndex(rawLogs,products);
  const cutoff = getMonthlyWeeklyCutoffs(W53,'2026-12-30',()=>true);
  const [balance] = calculateMonthlyWeeklyBalances(cutoff,date=>({
    plan: getScopedPlanValueForDay({monthPlan, target:products[0],dayNum:Number(date.slice(-2)),products}),
    actual: calculateDateActualWithDraft({targetDate:date,target:products[0],officialLogs:idx.dedupedLogs,products,aggIndex:idx,preferLiveDraftForCurrentShift:false}),
  }));
  assert.deepEqual([balance.plan,balance.actual,balance.diff],[1050,1050,0]);
});
