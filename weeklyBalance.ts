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
