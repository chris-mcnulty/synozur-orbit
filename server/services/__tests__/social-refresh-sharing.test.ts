import { describe, expect, it, vi } from "vitest";
import { shareInFlight } from "../social-monitoring";

describe("one social refresh per company at a time", () => {
  it("shares a running refresh with a second request for the same company", async () => {
    const map = new Map<string, Promise<string>>();
    let release!: (v: string) => void;
    const start = vi.fn(() => new Promise<string>((r) => { release = r; }));
    const first = shareInFlight(map, "c1", start);
    const second = shareInFlight(map, "c1", start);
    expect(start).toHaveBeenCalledTimes(1);
    release("done");
    expect(await first).toBe("done");
    expect(await second).toBe("done");
    expect(map.size).toBe(0);
  });

  it("starts a fresh refresh once the previous one finished, even after a failure", async () => {
    const map = new Map<string, Promise<string>>();
    await expect(shareInFlight(map, "c1", () => Promise.reject(new Error("boom")))).rejects.toThrow("boom");
    expect(await shareInFlight(map, "c1", async () => "again")).toBe("again");
  });
});
