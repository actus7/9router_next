import { describe, expect, it } from "vitest";

import { fmtCompactTokens } from "@/app/(dashboard)/dashboard/usage/components/tokenUtils";

describe("fmtCompactTokens", () => {
  it("scales billions and trillions instead of printing a 4-digit M count", () => {
    expect(fmtCompactTokens(1_500_000_000)).toBe("1.5B");
    expect(fmtCompactTokens(2_300_000_000_000)).toBe("2.3T");
  });

  it("uses M and K below a billion", () => {
    expect(fmtCompactTokens(12_300_000)).toBe("12.3M");
    expect(fmtCompactTokens(1_500)).toBe("1.5K");
  });

  it("rolls 999,950 up to 1.0M rather than printing 1000.0K", () => {
    expect(fmtCompactTokens(999_950)).toBe("1.0M");
  });

  it("returns 0 for zero and keeps the sign for negatives", () => {
    expect(fmtCompactTokens(0)).toBe("0");
    expect(fmtCompactTokens(-2_000)).toBe("-2.0K");
  });
});
