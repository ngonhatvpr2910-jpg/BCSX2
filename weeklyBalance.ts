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
