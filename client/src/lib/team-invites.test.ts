import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sendInviteAddingSeatIfNeeded } from "./team-invites";

const seatLimit = "Seat limit reached (3 seats purchased). Increase your subscription quantity from Settings → Manage Billing to invite more users.";
let inviteResponses: Array<{ ok: boolean; body: any }>;
const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
  if (url === "/api/team/invites") {
    const next = inviteResponses.shift()!;
    return { ok: next.ok, json: async () => next.body };
  }
  if (url === "/api/billing/status") return { ok: true, json: async () => ({ seatCount: 3 }) };
  if (url === "/api/billing/update-seats") return { ok: true, json: async () => ({ ok: true, body: init?.body }) };
  throw new Error(`unexpected ${url}`);
});
const noWait = async () => {};
const invite = { email: "new@example.test", role: "Standard User" };
const calls = () => fetchMock.mock.calls.map(([url]) => url);

beforeEach(() => { fetchMock.mockClear(); vi.stubGlobal("fetch", fetchMock); });
afterEach(() => vi.unstubAllGlobals());

describe("sendInviteAddingSeatIfNeeded", () => {
  it("sends the invite once when a seat is free", async () => {
    inviteResponses = [{ ok: true, body: { id: "inv-1" } }];
    await expect(sendInviteAddingSeatIfNeeded(invite, () => false, noWait)).resolves.toEqual({ id: "inv-1" });
    expect(calls()).toEqual(["/api/team/invites"]);
  });

  it("at the seat limit, buys one more seat when the admin agrees and resends", async () => {
    inviteResponses = [{ ok: false, body: { error: seatLimit } }, { ok: true, body: { id: "inv-2" } }];
    const confirm = vi.fn(() => true);
    await expect(sendInviteAddingSeatIfNeeded(invite, confirm, noWait)).resolves.toEqual({ id: "inv-2" });
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("add 1 seat"));
    expect(calls()).toEqual(["/api/team/invites", "/api/billing/status", "/api/billing/update-seats", "/api/team/invites"]);
    expect(JSON.parse(fetchMock.mock.calls[2][1]!.body as string)).toEqual({ seats: 4 });
  });

  it("buys nothing when the admin declines", async () => {
    inviteResponses = [{ ok: false, body: { error: seatLimit } }];
    await expect(sendInviteAddingSeatIfNeeded(invite, () => false, noWait)).rejects.toThrow(/Seat limit reached/);
    expect(calls()).toEqual(["/api/team/invites"]);
  });

  it("passes other errors through without offering a seat", async () => {
    inviteResponses = [{ ok: false, body: { error: "User already invited" } }];
    const confirm = vi.fn(() => true);
    await expect(sendInviteAddingSeatIfNeeded(invite, confirm, noWait)).rejects.toThrow("User already invited");
    expect(confirm).not.toHaveBeenCalled();
  });
});
