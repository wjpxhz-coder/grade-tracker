import type { SupabaseClient } from "@supabase/supabase-js";

export const DEFAULT_DAILY_ANALYSIS_LIMIT = 30;

export function getUsageDate(date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

export function configuredDailyLimit(envLimit?: string): number {
  const raw = envLimit?.trim();
  if (!raw) return DEFAULT_DAILY_ANALYSIS_LIMIT;
  const parsed = Number(raw);
  return Number.isSafeInteger(parsed) && parsed > 0
    ? parsed
    : DEFAULT_DAILY_ANALYSIS_LIMIT;
}

export async function consumeRateLimit(
  adminClient: SupabaseClient,
  userId: string,
  limit: number,
  usageDate = getUsageDate(),
): Promise<boolean> {
  try {
    const { data, error } = await adminClient.rpc(
      "check_and_increment_ai_usage",
      {
        p_user_id: userId,
        p_usage_date: usageDate,
        p_max_limit: limit,
      },
    );
    if (error) {
      console.warn("rate limit rpc failed:", error.message);
      return false;
    }
    return data === true;
  } catch (err) {
    console.warn("rate limit check error:", err);
    return false;
  }
}
