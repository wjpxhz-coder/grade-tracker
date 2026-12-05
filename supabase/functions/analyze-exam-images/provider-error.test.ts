import { describe, expect, it } from "vitest";
import {
  remainingAttemptTimeoutMs,
  shouldStopBatchForError,
  topLevelProviderError,
} from "./provider-error";

describe("topLevelProviderError", () => {
  it("preserves a shared provider authentication error", () => {
    expect(
      topLevelProviderError([
        { status: "failed", error: "provider_auth_error" },
        { status: "failed", error: "provider_auth_error" },
      ]),
    ).toBe("provider_auth_error");
  });

  it("preserves a shared provider rate-limit error", () => {
    expect(
      topLevelProviderError([
        { status: "failed", error: "provider_rate_limited" },
        { status: "failed", error: "provider_rate_limited" },
      ]),
    ).toBe("provider_rate_limited");
  });

  it("uses the generic provider error for mixed provider failures", () => {
    expect(
      topLevelProviderError([
        { status: "failed", error: "provider_timeout" },
        { status: "failed", error: "provider_unreachable" },
      ]),
    ).toBe("provider_error");
  });

  it("does not classify mixed or non-provider results as a provider outage", () => {
    expect(
      topLevelProviderError([
        { status: "analyzed" },
        { status: "failed", error: "provider_error" },
      ]),
    ).toBeNull();
    expect(
      topLevelProviderError([
        { status: "failed", error: "storage_download_failed" },
      ]),
    ).toBeNull();
    expect(topLevelProviderError([])).toBeNull();
  });
});

describe("remainingAttemptTimeoutMs", () => {
  it("caps timeout at maxAttemptMs while sufficient budget remains", () => {
    expect(remainingAttemptTimeoutMs(1_000, 11_000, 115_000, 55_000, 15_000)).toBe(55_000);
  });

  it("shrinks timeout to remaining budget near the deadline", () => {
    expect(remainingAttemptTimeoutMs(0, 85_000, 115_000, 55_000, 15_000)).toBe(30_000);
  });

  it("returns null once remaining budget drops below minAttemptMs", () => {
    expect(remainingAttemptTimeoutMs(0, 102_000, 115_000, 55_000, 15_000)).toBeNull();
  });
});

describe("shouldStopBatchForError", () => {
  it("never stops a batch for single-image parse or refusal errors", () => {
    expect(shouldStopBatchForError("invalid_provider_response", true)).toBe(false);
    expect(shouldStopBatchForError("provider_refusal", true)).toBe(false);
    expect(shouldStopBatchForError("provider_incomplete", true)).toBe(false);
  });

  it("always stops a batch for systemic quota, auth, timeout, or storage failures", () => {
    expect(shouldStopBatchForError("provider_timeout", false)).toBe(true);
    expect(shouldStopBatchForError("provider_rate_limited", false)).toBe(true);
    expect(shouldStopBatchForError("daily_rate_limited", false)).toBe(true);
    expect(shouldStopBatchForError("provider_auth_error", false)).toBe(true);
  });

  it("delegates other codes to explicitStopBatch", () => {
    expect(shouldStopBatchForError("provider_error", true)).toBe(true);
    expect(shouldStopBatchForError("provider_error", false)).toBe(false);
  });
});
