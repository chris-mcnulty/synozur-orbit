// @vitest-environment jsdom
import React from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

const state = vi.hoisted(() => ({ role: "Domain Admin" }));
vi.mock("@/lib/userContext", () => ({ useUser: () => ({ user: { id: "u1", role: state.role } }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { BrandColorsCard } from "../BrandColorsCard";

const calls: Array<{ method: string; body?: string }> = [];
function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(<QueryClientProvider client={client}><BrandColorsCard /></QueryClientProvider>);
}
const hex = (label: string) => screen.getByLabelText(`${label} color hex`) as HTMLInputElement;

beforeEach(() => {
  state.role = "Domain Admin";
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
    calls.push({ method: init?.method ?? "GET", body: init?.body as string | undefined });
    return { ok: true, json: async () => ({ name: "Acme", primaryColor: "#112233", secondaryColor: "#445566", mailingAddress: "1 Main St" }) };
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe("BrandColorsCard", () => {
  it("loads the saved colors, filling gaps with defaults, and saves only the colors", async () => {
    mount();
    await waitFor(() => expect(hex("Primary").value).toBe("#112233"));
    expect(hex("Accent").value).toBe("#F59E0B");
    fireEvent.change(hex("Neutral"), { target: { value: "#000000" } });
    fireEvent.click(screen.getByTestId("button-save-brand-colors"));
    await waitFor(() => expect(calls.some((c) => c.method === "PATCH")).toBe(true));
    expect(JSON.parse(calls.find((c) => c.method === "PATCH")!.body!)).toEqual({
      primaryColor: "#112233", secondaryColor: "#445566", accentColor: "#F59E0B", neutralColor: "#000000",
    });
  });

  it("won't save a color that isn't a hex value", async () => {
    mount();
    await waitFor(() => expect(hex("Primary").value).toBe("#112233"));
    fireEvent.change(hex("Primary"), { target: { value: "purple" } });
    expect(screen.getByRole("alert").textContent).toContain("primary");
    expect((screen.getByTestId("button-save-brand-colors") as HTMLButtonElement).disabled).toBe(true);
  });

  it("doesn't offer to save over colors that failed to load", async () => {
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      calls.push({ method: init?.method ?? "GET" });
      return { ok: false, json: async () => ({}) };
    }));
    mount();
    expect(await screen.findByTestId("brand-colors-load-error")).toBeTruthy();
    expect((screen.getByTestId("button-save-brand-colors") as HTMLButtonElement).disabled).toBe(true);
    expect(calls.some((c) => c.method === "PATCH")).toBe(false);
  });

  it("is read-only for people who aren't admins", async () => {
    state.role = "Standard User";
    mount();
    await waitFor(() => expect(hex("Primary").value).toBe("#112233"));
    expect(hex("Primary").disabled).toBe(true);
    expect(screen.queryByTestId("button-save-brand-colors")).toBeNull();
  });
});
