// Keep the approved plan separate from quantities produced ahead of schedule.
export function calculateWeeklyBalance(basePlan: number, netPriorBalance: number, weeklyActual: number) {
  const base = Math.max(0, Number(basePlan) || 0);
  const prior = Number(netPriorBalance) || 0;
  const actual = Math.max(0, Number(weeklyActual) || 0);
  const backlog = Math.max(0, prior);
  const totalPlan = base + backlog;
  const earlyCredit = Math.min(base, Math.max(0, -prior));
  return { totalPlan, backlog, earlyCredit, weeklyActual: actual,
    diff: actual + earlyCredit - totalPlan };
}

// KHSX đã điều chỉnh do BP KHSX cung cấp là nguồn duy nhất. Không cộng nợ
// hoặc trừ chạy vượt từ tuần trước vì các điều chỉnh đó đã nằm trong kế hoạch.
export function calculateCurrentWeeklyProgress(
  days: { date: string; plan: number; actual: number }[], asOfDate: string,
) {
  const totalPlan = days.reduce((sum, day) => sum + day.plan, 0);
  const totalActual = days.reduce((sum, day) => sum + day.actual, 0);
  const dueDays = days.filter(day => day.date <= asOfDate);
  const planToDate = dueDays.reduce((sum, day) => sum + day.plan, 0);
  const actualToDate = dueDays.reduce((sum, day) => sum + day.actual, 0);
  return { totalPlan, totalActual, planToDate, actualToDate,
    progressDiff: actualToDate - planToDate, diff: totalPlan - totalActual };
}

export interface MonthlyWeeklyCutoff {
  month: string;
  planThrough: string;
  actualThrough: string | null;
  hasPlan: boolean;
}

export interface MonthlyWeeklyBalance extends MonthlyWeeklyCutoff {
  plan: number | null;
  actual: number | null;
  diff: number | null;
  remainingAcrossModels?: number;
  aheadAcrossModels?: number;
}

/** A week can cross months. Keep each month's balance independent. */
export function getMonthlyWeeklyCutoffs(
  weekDates: string[], asOfDate: string, hasMonthPlan: (month: string) => boolean,
): MonthlyWeeklyCutoff[] {
  const monthEndInWeek = new Map<string, string>();
  for (const date of [...new Set(weekDates)].sort()) {
    monthEndInWeek.set(date.slice(0, 7), date);
  }
  return Array.from(monthEndInWeek, ([month, planThrough]) => ({
    month, planThrough,
    actualThrough: asOfDate < `${month}-01` ? null : asOfDate < planThrough ? asOfDate : planThrough,
    hasPlan: hasMonthPlan(month),
  }));
}

/** Latest approved month plan from day 1 through the selected week's end;
 * official actual only through the same period and no later than the report date.
 * No prior-month balance carries into a different month, and no LSX closure is inferred.
 */
export function calculateMonthlyWeeklyBalances(
  cutoffs: MonthlyWeeklyCutoff[], readDay: (date: string) => { plan: number; actual: number },
): MonthlyWeeklyBalance[] {
  return cutoffs.map(cutoff => {
    if (!cutoff.hasPlan) return { ...cutoff, plan: null, actual: null, diff: null };
    let plan = 0;
    let actual = 0;
    const endDay = Number(cutoff.planThrough.slice(-2));
    for (let d = 1; d <= endDay; d++) {
      const date = `${cutoff.month}-${String(d).padStart(2, '0')}`;
      const day = readDay(date);
      plan += day.plan;
      if (cutoff.actualThrough && date <= cutoff.actualThrough) actual += day.actual;
    }
    return { ...cutoff, plan, actual, diff: plan - actual };
  });
}

export function sumMonthlyWeeklyBalances(
  cutoffs: MonthlyWeeklyCutoff[],
  rows: { monthlyBalances: MonthlyWeeklyBalance[]; factor?: number }[],
): MonthlyWeeklyBalance[] {
  return cutoffs.map(cutoff => {
    if (!cutoff.hasPlan) return { ...cutoff, plan: null, actual: null, diff: null };
    let plan = 0;
    let actual = 0;
    let remainingAcrossModels = 0;
    let aheadAcrossModels = 0;
    for (const row of rows) {
      const balance = row.monthlyBalances.find(b => b.month === cutoff.month);
      if (!balance || balance.plan === null || balance.actual === null) continue;
      plan += balance.plan * (row.factor ?? 1);
      actual += balance.actual * (row.factor ?? 1);
      const scopedDiff = (balance.plan - balance.actual) * (row.factor ?? 1);
      remainingAcrossModels += Math.max(0, scopedDiff);
      aheadAcrossModels += Math.max(0, -scopedDiff);
    }
    const rounded = (n: number) => Number(n.toFixed(2));
    return { ...cutoff, plan: rounded(plan), actual: rounded(actual), diff: rounded(plan - actual),
      remainingAcrossModels: rounded(remainingAcrossModels), aheadAcrossModels: rounded(aheadAcrossModels) };
  });
}

/** Export a single result column, retaining numeric values for ordinary weeks. */
export function formatMonthlyWeeklyBalancesForExcel(balances: MonthlyWeeklyBalance[]): number | string | null {
  if (balances.length < 2) return balances[0]?.diff ?? null;
  return balances.map(b => `${b.month.slice(5)}/${b.month.slice(0, 4)}: ${b.diff ?? 'Chưa có KH'}`).join('\n');
}
