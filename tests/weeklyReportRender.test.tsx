import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WeeklyReportTab } from '../WeeklyReportTab';
import { getStandardYearWeeks } from '../appUtils';
import { getMonthlyWeeklyCutoffs, sumMonthlyWeeklyBalances, calculateMonthlyWeeklyBalances } from '../weeklyBalance';

test('weekly report renders latest plan/actual and independent signed cumulative result without changing column count', () => {
 const weekObj=getStandardYearWeeks(2026).find(w=>w.id===53)!;
 const cutoff=getMonthlyWeeklyCutoffs(weekObj.days.map(d=>d.dateStr),'2026-12-30',()=>true);
 const products=[['RMVSHA76222KL',1050,930,3400,3698,2.25],['RMVSHA76656LA',700,611,2300,2211,2.4],['SHA76623KL',70,33,2100,2100,2.4],['RMVSHA8800KL',100,0,700,600,1.4]] as const;
 const rows=products.map(([code,totalPlan,totalActual,plan,actual,factor])=>({product:{code,name:code,factor},totalPlan,totalActual,diff:totalPlan-totalActual,monthlyBalances:calculateMonthlyWeeklyBalances(cutoff,date=>date==='2026-12-30'?{plan,actual}:{plan:0,actual:0}),dayData:weekObj.days.map((_,i)=>i===0?{plan:totalPlan,actual:totalActual}:{plan:0,actual:0})}));
 const dayTotals=weekObj.days.map((_,i)=>({plan:i===0?1920:0,actual:i===0?1574:0,planEq:i===0?4350.5:0,actualEq:i===0?3638.1:0,workers:i===0?294.63:0}));
 const grandTotal={plan:1920,actual:1574,diff:346,planEq:4350.5,actualEq:3638.1,diffEq:712.4,workers:294.63,monthlyBalances:sumMonthlyWeeklyBalances(cutoff,rows),monthlyBalancesEq:sumMonthlyWeeklyBalances(cutoff,rows.map(r=>({monthlyBalances:r.monthlyBalances,factor:r.product.factor})))};
 const html=renderToStaticMarkup(<WeeklyReportTab weeklyReportData={{cloudState:'ready',cloudTime:Date.now(),weekObj,rows,dayTotals,grandTotal,monthlyCutoffs:cutoff}} selectedYear={2026} selectedReportWeek={53} setSelectedReportWeek={()=>{}} handleExportWeeklyExcel={()=>{}} filterDivision="MLN" syncStatus="synced"/>);
 assert.match(html,/Tổng thực hiện tuần/);
 assert.match(html,/Chênh lệch lũy kế<br\/>KHSX tháng/);
 assert.match(html,/CL tuần thuần: 120/);
 assert.match(html,/CL tuần thuần: 37/);
 assert.match(html,/\(298\)/);
 assert.match(html,/\(109\)/);
 assert.match(html,/còn KH LK theo từng model 189 cái · vượt 298 cái/);
 assert.match(html,/KH từ 01 đến 31, TH đến 30/);
});
