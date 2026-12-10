import { describe, expect, it, vi } from "vitest";

vi.mock("../../storage", () => ({ storage: {} }));
vi.mock("../email-service", () => ({ sendTrialReminderEmail: vi.fn() }));
vi.mock("../billing-service", () => ({ hasActivePaidSubscription: () => false }));

const { TRIAL_DURATION_DAYS, TRIAL_REMINDER_SCHEDULE, calculateTrialEndDate, getNextReminderType } = await import("../trial-service");
const { TRIAL_REMINDER_EMAILS } = await import("../../config/email-copy");

describe("30-day trial", () => {
  it("ends 30 days after it starts", () => {
    expect(TRIAL_DURATION_DAYS).toBe(30);
    const start = new Date("2026-12-01T12:00:00Z");
    expect(calculateTrialEndDate(start).toISOString().slice(0, 10)).toBe("2026-12-31");
  });

  it("sends each reminder once, in order, ending on day 30", () => {
    const sent: string[] = [];
    let last: string | null = null;
    for (let day = 0; day <= 31; day++) {
      const next = getNextReminderType(day, last);
      if (next) { sent.push(`${day}:${next}`); last = next; }
    }
    expect(sent).toEqual(["7:week1", "15:halfway", "23:week_left", "27:three_days", "29:last_day", "30:ended"]);
    expect(TRIAL_REMINDER_SCHEDULE.every(s => s.dayFromStart + s.daysRemaining === 30)).toBe(true);
  });

  it("has email copy for every reminder", () => {
    for (const s of TRIAL_REMINDER_SCHEDULE) expect(TRIAL_REMINDER_EMAILS[s.reminderType]).toBeTruthy();
  });
});
