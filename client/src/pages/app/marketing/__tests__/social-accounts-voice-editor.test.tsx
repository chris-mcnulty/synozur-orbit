// @vitest-environment jsdom
import React, { useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getTabContextSnapshot, setTabMarketId, setTabTenantId } from "@/lib/tabContext";
import { effectiveSocialEditorialGuidance, type SocialEditorialApproach } from "@shared/social-editorial-guidance";

const toastSpy = vi.hoisted(() => vi.fn());
vi.mock("@/hooks/use-toast", () => ({ useToast: () => ({ toast: toastSpy }) }));

import { VoiceProfileDialog } from "../social-accounts";

const account = { id: "social-chris", platform: "instagram", accountName: "Chris" };
const initialProfile = () => ({
  id: "voice-1",
  socialAccountId: account.id,
  person: "first" as const,
  authorPerspective: "individual" as const,
  toneAttributes: { warm: 0.65, bold: 0.2 },
  styleGuidance: "Use specific language.",
  soundLikeMeInstructions: "Short sentences.",
  forbiddenPhrases: ["synergy"],
  preferredPhrases: ["look closely"],
  emojiPolicy: "sparing" as const,
  hashtagPolicy: "minimal" as const,
  maxLength: 270,
  sampleSnippets: [{ label: "Example", content: "A sample sentence." }],
  defaultPersonaId: "persona-1",
  defaultFrameworkRefs: [{ kind: "global" as const, id: "framework-1" }],
  useBrandWritingPerspective: false,
  editorialApproach: "auto" as SocialEditorialApproach,
  editorialGuidance: null as string | null,
});
const ok = (body: unknown) => ({ ok: true, json: async () => body });
const bad = (status: number, error: string) => ({ ok: false, status, json: async () => ({ error }) });

let profile: ReturnType<typeof initialProfile>;
let fetchMock: ReturnType<typeof vi.fn>;

function EditorHarness() {
  const [open, setOpen] = useState(true);
  return (
    <>
      {!open && <button onClick={() => setOpen(true)}>Reopen voice editor</button>}
      <VoiceProfileDialog account={account} open={open} onOpenChange={setOpen} />
    </>
  );
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return { client, ...render(<QueryClientProvider client={client}><EditorHarness /></QueryClientProvider>) };
}

beforeEach(() => {
  HTMLElement.prototype.scrollIntoView = vi.fn();
  sessionStorage.clear();
  setTabTenantId("tenant-a");
  setTabMarketId("market-a");
  toastSpy.mockReset();
  profile = initialProfile();
  fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith("/voice-profile") && init?.method === "PUT") {
      profile = JSON.parse(String(init.body));
      return ok(profile);
    }
    if (url.endsWith("/voice-profile") && init?.method === "DELETE") return { ok: true, status: 204 };
    if (url.endsWith("/voice-profile")) return ok(profile);
    if (url === "/api/personas") return ok([]);
    if (url === "/api/messaging-frameworks/available") return ok({ items: [] });
    return ok({});
  });
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function choose(triggerTestId: string, option: string) {
  fireEvent.click(screen.getByTestId(triggerTestId));
  fireEvent.click(await screen.findByText(option, { exact: true }));
}

describe("social account voice editorial editor", () => {
  it("rejects a queued old-workspace save before issuing a write request", async () => {
    mount();
    await screen.findByTestId("voice-textarea-editorial-guidance");
    const save = screen.getByTestId("voice-button-save");
    await act(async () => {
      setTabMarketId("other-market");
      fireEvent.click(save);
    });
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === "PUT")).toBe(false);
  });

  it("preserves spaces and line breaks while editing and permits clearing the field", async () => {
    profile.editorialApproach = "artist";
    mount();
    const editor = await screen.findByTestId("voice-textarea-editorial-guidance") as HTMLTextAreaElement;
    fireEvent.change(editor, { target: { value: "Keep this space " } });
    expect(editor.value).toBe("Keep this space ");
    fireEvent.change(editor, { target: { value: "Keep this space \n\n" } });
    expect(editor.value).toBe("Keep this space \n\n");
    fireEvent.change(editor, { target: { value: "" } });
    expect(editor.value).toBe("");
  });

  it("reviews, edits, saves, closes, and reloads the effective guidance", async () => {
    profile.editorialApproach = "artist";
    const { client } = mount();
    const editor = await screen.findByTestId("voice-textarea-editorial-guidance") as HTMLTextAreaElement;
    expect(editor.value).toBe(effectiveSocialEditorialGuidance("Chris", profile));
    expect(screen.getByTestId("voice-perspective-independence").textContent).toContain("Narrator changes who speaks");
    expect(screen.getByText(/future generation only, not existing posts/i)).toBeTruthy();

    fireEvent.change(editor, { target: { value: "Write with close observation. Facts come from this post's source." } });
    await act(async () => {
      await client.invalidateQueries({ queryKey: ["/api/social-accounts", getTabContextSnapshot(), account.id, "voice-profile"] });
    });
    expect(screen.getByTestId("voice-textarea-editorial-guidance")).toHaveProperty(
      "value",
      "Write with close observation. Facts come from this post's source.",
    );
    fireEvent.click(screen.getByTestId("voice-button-save"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `/api/social-accounts/${account.id}/voice-profile`,
      expect.objectContaining({ method: "PUT" }),
    ));
    await waitFor(() => expect(screen.getByRole("button", { name: "Reopen voice editor" })).toBeTruthy());
    expect(profile.editorialGuidance).toBe("Write with close observation. Facts come from this post's source.");

    fireEvent.click(screen.getByRole("button", { name: "Reopen voice editor" }));
    expect(await screen.findByTestId("voice-textarea-editorial-guidance")).toHaveProperty(
      "value",
      "Write with close observation. Facts come from this post's source.",
    );
  });

  it("lets an account named Chris explicitly choose artist without inferring it from the name", async () => {
    mount();
    await screen.findByTestId("voice-textarea-editorial-guidance");
    expect(screen.getByTestId("voice-approach-resolution").textContent).toContain("General / business");
    await choose("voice-select-editorial-approach", "Artist / fundraiser");
    expect((screen.getByTestId("voice-select-editorial-approach")).textContent).toContain("Artist / fundraiser");
    expect((screen.getByTestId("voice-textarea-editorial-guidance") as HTMLTextAreaElement).value).toContain("Artist and fundraiser");
    fireEvent.click(screen.getByTestId("voice-button-save"));
    await waitFor(() => expect(profile.editorialApproach).toBe("artist"));
    expect(account.accountName).toBe("Chris");
  });

  it("restores only the guidance preset and keeps every other voice field intact", async () => {
    profile.editorialApproach = "artist";
    profile.editorialGuidance = "Old account-specific direction.";
    const original = { ...profile, toneAttributes: { ...profile.toneAttributes }, sampleSnippets: [...profile.sampleSnippets] };
    mount();
    await screen.findByTestId("voice-textarea-editorial-guidance");
    await choose("voice-select-editorial-approach", "General / business");
    expect((screen.getByTestId("voice-textarea-editorial-guidance") as HTMLTextAreaElement).value)
      .toBe("Old account-specific direction.");
    expect(screen.getByText(/Changing the approach will not replace your custom guidance/i)).toBeTruthy();
    await choose("voice-select-editorial-approach", "Artist / fundraiser");
    fireEvent.click(screen.getByTestId("voice-button-restore-guidance"));
    expect((screen.getByTestId("voice-textarea-editorial-guidance") as HTMLTextAreaElement).value)
      .toContain("Artist and fundraiser");
    fireEvent.click(screen.getByTestId("voice-button-save"));
    await waitFor(() => expect(profile.editorialGuidance).toBeNull());
    expect(profile.editorialApproach).toBe("artist");
    expect(profile.person).toBe(original.person);
    expect(profile.authorPerspective).toBe(original.authorPerspective);
    expect(profile.toneAttributes).toEqual(original.toneAttributes);
    expect(profile.styleGuidance).toBe(original.styleGuidance);
    expect(profile.soundLikeMeInstructions).toBe(original.soundLikeMeInstructions);
    expect(profile.preferredPhrases).toEqual(original.preferredPhrases);
    expect(profile.forbiddenPhrases).toEqual(original.forbiddenPhrases);
    expect(profile.sampleSnippets).toEqual(original.sampleSnippets);
    expect(profile.maxLength).toBe(original.maxLength);
    expect(profile.defaultPersonaId).toBe(original.defaultPersonaId);
    expect(profile.defaultFrameworkRefs).toEqual(original.defaultFrameworkRefs);
  });

  it("keeps perspective changes independent and validates guidance instead of truncating", async () => {
    mount();
    await screen.findByTestId("voice-textarea-editorial-guidance");
    const untouched = { ...profile, toneAttributes: { ...profile.toneAttributes }, sampleSnippets: [...profile.sampleSnippets] };
    await choose("voice-select-person", 'Third person ("Synozur", "the team")');
    fireEvent.click(screen.getByTestId("voice-button-save"));
    await waitFor(() => expect(profile.person).toBe("third"));
    expect(profile.authorPerspective).toBe(untouched.authorPerspective);
    expect(profile.editorialApproach).toBe(untouched.editorialApproach);
    expect(profile.editorialGuidance).toBe(untouched.editorialGuidance);
    expect(profile.toneAttributes).toEqual(untouched.toneAttributes);
    expect(profile.styleGuidance).toBe(untouched.styleGuidance);
    expect(profile.soundLikeMeInstructions).toBe(untouched.soundLikeMeInstructions);
    expect(profile.preferredPhrases).toEqual(untouched.preferredPhrases);
    expect(profile.forbiddenPhrases).toEqual(untouched.forbiddenPhrases);
    expect(profile.sampleSnippets).toEqual(untouched.sampleSnippets);
    expect(profile.maxLength).toBe(untouched.maxLength);
    expect(profile.defaultPersonaId).toBe(untouched.defaultPersonaId);
    expect(profile.defaultFrameworkRefs).toEqual(untouched.defaultFrameworkRefs);

    fireEvent.click(screen.getByRole("button", { name: "Reopen voice editor" }));
    await screen.findByTestId("voice-textarea-editorial-guidance");
    const oversized = "x".repeat(8001);
    const guidance = screen.getByTestId("voice-textarea-editorial-guidance");
    fireEvent.change(guidance, { target: { value: oversized } });
    expect(screen.getByTestId("voice-guidance-validation").textContent).toContain("8,000");
    expect((screen.getByTestId("voice-button-save") as HTMLButtonElement).disabled).toBe(true);
  });

  it("surfaces API validation errors without closing or losing the editable draft", async () => {
    fetchMock.mockImplementation(async (url: string, init?: RequestInit) => {
      if (url.endsWith("/voice-profile") && init?.method === "PUT") return bad(400, "Invalid editorial approach");
      if (url.endsWith("/voice-profile")) return ok(profile);
      if (url === "/api/personas") return ok([]);
      if (url === "/api/messaging-frameworks/available") return ok({ items: [] });
      return ok({});
    });
    mount();
    const guidance = await screen.findByTestId("voice-textarea-editorial-guidance");
    fireEvent.change(guidance, { target: { value: "Keep every factual detail in the source." } });
    fireEvent.click(screen.getByTestId("voice-button-save"));
    await waitFor(() => expect(toastSpy).toHaveBeenCalledWith(expect.objectContaining({
      title: "Save failed",
      description: "Invalid editorial approach",
    })));
    expect(screen.getByTestId("voice-textarea-editorial-guidance")).toHaveProperty(
      "value",
      "Keep every factual detail in the source.",
    );
  });

  it("discards a late profile load and closes on an actual tenant/market switch", async () => {
    let resolveLoad!: (value: unknown) => void;
    fetchMock.mockImplementation((url: string) => {
      if (url.endsWith("/voice-profile")) return new Promise(resolve => { resolveLoad = resolve; });
      if (url === "/api/personas") return Promise.resolve(ok([]));
      if (url === "/api/messaging-frameworks/available") return Promise.resolve(ok({ items: [] }));
      return Promise.resolve(ok({}));
    });
    mount();
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `/api/social-accounts/${account.id}/voice-profile`,
      expect.anything(),
    ));
    act(() => { setTabTenantId("tenant-b"); setTabMarketId("market-b"); });
    expect(screen.getByRole("button", { name: "Reopen voice editor" })).toBeTruthy();
    await act(async () => resolveLoad(ok(profile)));
    expect(screen.queryByTestId("voice-textarea-editorial-guidance")).toBeNull();
  });

  it("ignores a previous-context save response and never reports it as a successful save", async () => {
    let resolveSave!: (value: unknown) => void;
    fetchMock.mockImplementation((url: string, init?: RequestInit) => {
      if (url.endsWith("/voice-profile") && init?.method === "PUT") {
        return new Promise(resolve => { resolveSave = resolve; });
      }
      if (url.endsWith("/voice-profile")) return Promise.resolve(ok(profile));
      if (url === "/api/personas") return Promise.resolve(ok([]));
      if (url === "/api/messaging-frameworks/available") return Promise.resolve(ok({ items: [] }));
      return Promise.resolve(ok({}));
    });
    mount();
    await screen.findByTestId("voice-textarea-editorial-guidance");
    fireEvent.click(screen.getByTestId("voice-button-save"));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledWith(
      `/api/social-accounts/${account.id}/voice-profile`,
      expect.objectContaining({ method: "PUT" }),
    ));
    const request = fetchMock.mock.calls.find((call: any[]) => call[1]?.method === "PUT")?.[1];
    expect(request?.headers["X-Active-Tenant-Id"]).toBe("tenant-a");
    act(() => setTabTenantId("tenant-b"));
    await act(async () => resolveSave(ok(profile)));
    expect(toastSpy).not.toHaveBeenCalledWith(expect.objectContaining({ title: "Voice profile saved" }));
    expect(screen.queryByTestId("voice-textarea-editorial-guidance")).toBeNull();
  });
});
