import { describe, expect, it } from "vitest";
import type { Account } from "./accounts";
import { dueStage, lifecycleEmail } from "./lifecycle";

const DAY = 86_400_000;
const now = Date.UTC(2026, 11, 3);
const acct = (created: number, ends: number, status: Account["status"] = "pilot"): Account => ({
  id: "a", email: "x@y.com", company: "Acme Safety", areas: ["TX"], lockedAreas: [], status, digest: true,
  sent: { a: 1, b: 2 }, createdAt: now - created * DAY, pilotEndsAt: now + ends * DAY,
});

describe("dueStage", () => {
  it("waits 3 days before the check-in", () => expect(dueStage(acct(1, 13), now)).toBeNull());
  it("checks in after 3 days", () => expect(dueStage(acct(4, 10), now)).toBe("checkin"));
  it("warns in the last 3 days", () => expect(dueStage(acct(12, 2), now)).toBe("ending"));
  it("says goodbye just after the end, then stops", () => {
    expect(dueStage(acct(15, -1), now)).toBe("ended");
    expect(dueStage(acct(30, -10), now)).toBeNull();
  });
  it("ignores paid accounts", () => expect(dueStage(acct(4, 10, "active"), now)).toBeNull());
});

it("includes the lead count and phone", () => {
  const e = lifecycleEmail(acct(4, 10), "checkin", "https://getcitefirst.com");
  expect(e.text).toContain("2 OSHA");
  expect(e.text).toContain("(916) 270-7353");
});
