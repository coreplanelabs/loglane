// How often an alert rule may be checked against how much it looks at, shared by the API (which refuses a
// rule that breaks them) and the rule editor (which says why before saving).
//
// - A check covers the last `windowMinutes`; checking more than MAX_CHECKS_PER_WINDOW times per window
//   mostly re-reads the same data, so the interval must be at least a fifth of the window.
// - Checking less often than once per window leaves gaps no check ever sees, so the interval must not
//   exceed the window.
// - A reminder can only go out when a check runs, so a reminder interval shorter than the check interval
//   means nothing; it must be 0 (no reminders) or at least the check interval.

export const MAX_CHECKS_PER_WINDOW = 5;
export const MAX_WINDOW_MINUTES = 1440;
export const MAX_INTERVAL_MINUTES = 1440;

export interface AlertSchedule {
  windowMinutes: number;
  evaluationIntervalMinutes: number;
  renotifyMinutes?: number;
}

const minutes = (value: number) => `${value} ${value === 1 ? "minute" : "minutes"}`;

// The shortest check interval a window allows.
export const minIntervalFor = (windowMinutes: number) => Math.max(1, Math.ceil(windowMinutes / MAX_CHECKS_PER_WINDOW));

// What is wrong with a rule's schedule, in a sentence that says how to fix it, or null when it is fine.
export function alertScheduleProblem({ windowMinutes, evaluationIntervalMinutes, renotifyMinutes = 0 }: AlertSchedule): string | null {
  if (!Number.isInteger(windowMinutes) || windowMinutes < 1 || windowMinutes > MAX_WINDOW_MINUTES) return `The window must be 1 to ${MAX_WINDOW_MINUTES} minutes.`;
  if (!Number.isInteger(evaluationIntervalMinutes) || evaluationIntervalMinutes < 1 || evaluationIntervalMinutes > MAX_INTERVAL_MINUTES)
    return `Check every 1 to ${MAX_INTERVAL_MINUTES} minutes.`;
  const shortest = minIntervalFor(windowMinutes);
  if (evaluationIntervalMinutes < shortest) return `A ${windowMinutes}-minute window is checked at most ${MAX_CHECKS_PER_WINDOW} times: check every ${minutes(shortest)} or more.`;
  if (evaluationIntervalMinutes > windowMinutes)
    return `Checking every ${minutes(evaluationIntervalMinutes)} over a ${windowMinutes}-minute window misses what happens between checks: check at most every ${minutes(windowMinutes)}, or widen the window.`;
  if (!Number.isInteger(renotifyMinutes) || renotifyMinutes < 0) return "Reminders must be a whole number of minutes, or 0 for none.";
  if (renotifyMinutes > 0 && renotifyMinutes < evaluationIntervalMinutes)
    return `Reminders go out when a check runs, so remind every ${minutes(evaluationIntervalMinutes)} or more, or set 0 for none.`;
  return null;
}
