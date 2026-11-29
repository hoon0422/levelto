/**
 * Request counter with a daily and a monthly cap, to stay inside a Google free tier.
 * shortcut: in-memory, resets on server restart and is per instance, so it is not a hard cap;
 * also set the matching quota in Google Cloud Console, and move to a Supabase counter later.
 */
export function createQuota(
  dailyLimit: number,
  monthlyLimit: number,
  now: () => Date = () => new Date(),
) {
  let day = "";
  let dayCount = 0;
  let month = "";
  let monthCount = 0;
  return function take(): boolean {
    const iso = now().toISOString();
    if (day !== iso.slice(0, 10)) [day, dayCount] = [iso.slice(0, 10), 0];
    if (month !== iso.slice(0, 7)) [month, monthCount] = [iso.slice(0, 7), 0];
    if (dayCount >= dailyLimit || monthCount >= monthlyLimit) return false;
    dayCount++;
    monthCount++;
    return true;
  };
}
