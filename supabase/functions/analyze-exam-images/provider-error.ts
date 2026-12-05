const PROVIDER_FAILURE_CODES = new Set([
  "invalid_provider_response",
  "provider_auth_error",
  "provider_error",
  "provider_incomplete",
  "provider_rate_limited",
  "provider_refusal",
  "provider_timeout",
  "provider_unreachable",
]);

const NON_FATAL_ITEM_CODES = new Set([
  "invalid_provider_response",
  "provider_refusal",
  "provider_incomplete",
]);

const FATAL_BATCH_CODES = new Set([
  "provider_auth_error",
  "provider_rate_limited",
  "provider_timeout",
  "provider_unreachable",
  "cache_read_failed",
  "summary_save_failed",
  "daily_rate_limited",
]);

type AnalysisResultItem = {
  status: string;
  error?: string;
};

export function remainingAttemptTimeoutMs(
  startedAtMs: number,
  nowMs: number,
  requestBudgetMs: number,
  maxAttemptMs: number,
  minAttemptMs: number,
): number | null {
  const elapsed = Math.max(0, nowMs - startedAtMs);
  const remaining = requestBudgetMs - elapsed;
  if (remaining < minAttemptMs) return null;
  return Math.min(maxAttemptMs, remaining);
}

export function shouldStopBatchForError(
  code: string,
  explicitStopBatch: boolean,
): boolean {
  if (NON_FATAL_ITEM_CODES.has(code)) return false;
  if (FATAL_BATCH_CODES.has(code)) return true;
  return explicitStopBatch;
}

export function topLevelProviderError(
  items: readonly AnalysisResultItem[],
): string | null {
  if (
    items.length === 0 ||
    !items.every((item) =>
      item.status === "failed" && PROVIDER_FAILURE_CODES.has(item.error ?? "")
    )
  ) {
    return null;
  }

  const errorCodes = new Set(items.map((item) => item.error as string));
  return errorCodes.size === 1
    ? (items[0].error as string)
    : "provider_error";
}
