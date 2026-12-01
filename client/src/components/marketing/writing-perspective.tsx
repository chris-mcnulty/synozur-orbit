import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import { getTabContextSnapshot, getTabContextHeaders, subscribeTabContext } from "@/lib/tabContext";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { brandVoiceHref } from "@/lib/brand-voice";
import {
  WRITING_PERSPECTIVE_OPTIONS, writingPerspectiveLabel,
  type DraftWritingPerspectiveKind, type WritingPerspective, type WritingPerspectiveSelection,
} from "@shared/writing-perspective";
export { WRITING_PERSPECTIVE_OPTIONS };
export type { DraftWritingPerspectiveKind, WritingPerspective, WritingPerspectiveSelection };

export interface WritingPerspectiveSettings {
  writingPerspective: WritingPerspective | null;
  brandName: string;
  canEdit: boolean;
}

const queryKey = (scope: string) => ["/api/marketing/writing-perspective", scope];

export function useWritingPerspectiveSettings() {
  const scope = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, getTabContextSnapshot);
  return useQuery<WritingPerspectiveSettings>({
    queryKey: queryKey(scope),
    queryFn: async () => {
      if (getTabContextSnapshot() !== scope) throw new Error("Workspace changed; settings were not requested.");
      const response = await fetch("/api/marketing/writing-perspective", {
        credentials: "include",
        headers: getTabContextHeaders(),
      });
      if (!response.ok) throw new Error("Could not load workspace writing perspective");
      const result = await response.json();
      if (getTabContextSnapshot() !== scope) throw new Error("Workspace changed; stale settings were discarded.");
      return result;
    },
  });
}

/**
 * Label for the "use the default" option, naming the workspace default it
 * stands for, so generators show which voice they'll use.
 */
export function useBrandDefaultLabel(social = false): string {
  const brandDefault = useWritingPerspectiveSettings().data?.writingPerspective;
  return social
    ? `Use account or brand default${brandDefault ? ` (brand: ${writingPerspectiveLabel(brandDefault)})` : ""}`
    : `Use brand default${brandDefault ? ` (${writingPerspectiveLabel(brandDefault)})` : ""}`;
}

/**
 * The perspective picker every generator shows. A link opens Brand & Voice
 * (in a new tab, so an open draft isn't lost) where defaults are set. Pass
 * `defaultLabel={useBrandDefaultLabel(social)}` to name the default.
 */
export function WritingPerspectiveSelect({
  value, onChange, social = false, id = "writing-perspective", disabled = false,
  defaultLabel, showSource = true,
}: {
  value: WritingPerspectiveSelection;
  onChange: (value: WritingPerspectiveSelection) => void;
  social?: boolean;
  id?: string;
  disabled?: boolean;
  defaultLabel?: string;
  /** Link to Brand & Voice; off on the Brand & Voice page itself. */
  showSource?: boolean;
}) {
  const inheritLabel = defaultLabel ?? (social ? "Use brand / account default" : "Use brand default");
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs">Writing perspective</Label>
      <Select value={value} onValueChange={v => onChange(v as WritingPerspectiveSelection)} disabled={disabled}>
        <SelectTrigger id={id} className="h-9" aria-label="Writing perspective" data-testid={`${id}-select`} disabled={disabled}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="brand_default">{inheritLabel}</SelectItem>
          {WRITING_PERSPECTIVE_OPTIONS.map(option => (
            <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">
        Individual first person (I / my) is distinct from company voice (we / our).
        {showSource && (
          <>
            {" "}Defaults are set in{" "}
            <a href={brandVoiceHref(social ? "accounts" : "company")} target="_blank" rel="noopener noreferrer" className="text-primary hover:underline" data-testid={`${id}-source-link`}>
              Brand &amp; Voice
            </a>.
          </>
        )}
      </p>
    </div>
  );
}

export function WritingPerspectiveSettingsCard() {
  const scope = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, getTabContextSnapshot);
  const queryClient = useQueryClient();
  const settingsQuery = useWritingPerspectiveSettings();
  const [draft, setDraft] = useState<WritingPerspective | null>(null);
  const [initializedScope, setInitializedScope] = useState("");
  const [saveError, setSaveError] = useState<{ scope: string; message: string } | null>(null);
  const [saveSuccessScope, setSaveSuccessScope] = useState<string | null>(null);

  useEffect(() => {
    setDraft(settingsQuery.data?.writingPerspective ?? null);
    setInitializedScope(scope);
  }, [scope, settingsQuery.data]);

  const save = useMutation({
    mutationFn: async ({ writingPerspective, expectedScope }: { writingPerspective: WritingPerspective | null; expectedScope: string }) => {
      if (getTabContextSnapshot() !== expectedScope) throw new Error("Workspace changed; this save was not sent.");
      const response = await fetch("/api/marketing/writing-perspective", {
        method: "PUT",
        credentials: "include",
        headers: { ...getTabContextHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ writingPerspective }),
      });
      if (!response.ok) {
        const failure = await response.json().catch(() => ({}));
        if (getTabContextSnapshot() !== expectedScope) throw new Error("Workspace changed; the previous workspace response was discarded.");
        throw new Error(failure.error || "Could not save writing perspective");
      }
      const result = await response.json();
      if (getTabContextSnapshot() !== expectedScope) throw new Error("Workspace changed; the previous workspace response was discarded.");
      return { result: result as WritingPerspectiveSettings, expectedScope };
    },
    onSuccess: ({ result, expectedScope }) => {
      if (getTabContextSnapshot() !== expectedScope) return;
      queryClient.setQueryData(queryKey(expectedScope), result);
      setSaveSuccessScope(expectedScope);
      setSaveError(null);
    },
    onError: (error: Error, variables) => {
      if (getTabContextSnapshot() === variables.expectedScope) setSaveError({ scope: variables.expectedScope, message: error.message });
    },
  });

  const pending = settingsQuery.isLoading || initializedScope !== scope;
  const dirty = !!settingsQuery.data && draft !== settingsQuery.data.writingPerspective;

  return (
    <section className="rounded-lg border bg-card p-4 space-y-3" aria-labelledby="writing-perspective-title">
      <div>
        <h3 id="writing-perspective-title" className="font-medium">Writing perspective</h3>
        <p className="text-sm text-muted-foreground">
          Shared default for AI asset summaries, social posts, and emails.
          {settingsQuery.data?.brandName ? <> Active workspace: <strong className="font-medium text-foreground">{settingsQuery.data.brandName}</strong>.</> : null}
        </p>
      </div>
      {settingsQuery.isError ? (
        <div role="alert" className="text-sm text-destructive">
          {(settingsQuery.error as Error).message}
          <Button variant="link" className="h-auto p-1" onClick={() => settingsQuery.refetch()}>Retry</Button>
        </div>
      ) : pending ? (
        <div className="h-9 w-full animate-pulse rounded-md bg-muted" aria-label="Loading writing perspective" />
      ) : (
        <>
          <div className="max-w-sm">
            <WritingPerspectiveSelect
              id="brand-writing-perspective"
              value={draft ?? "brand_default"}
              onChange={value => setDraft(value === "brand_default" ? null : value)}
              disabled={!settingsQuery.data?.canEdit}
              defaultLabel="No shared default (keep existing guidance)"
              showSource={false}
            />
          </div>
          <p className="text-xs text-muted-foreground">
            {settingsQuery.data?.writingPerspective == null
              ? "No explicit shared default. Existing guidance remains in effect."
              : "This changes future generations only; existing content is unchanged."}
          </p>
          {settingsQuery.data?.canEdit ? (
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                disabled={!dirty || save.isPending}
                onClick={() => { setSaveError(null); setSaveSuccessScope(null); save.mutate({ writingPerspective: draft, expectedScope: scope }); }}
              >
                {save.isPending ? <><Loader2 className="mr-1 h-4 w-4 animate-spin" />Saving…</> : <><Check className="mr-1 h-4 w-4" />Save default</>}
              </Button>
              {saveError?.scope === scope && <span role="alert" className="text-sm text-destructive">{saveError.message}</span>}
              {saveSuccessScope === scope && !dirty && <span role="status" className="text-sm text-muted-foreground">Saved</span>}
            </div>
          ) : <p className="text-xs text-muted-foreground">Only workspace admins can change this default.</p>}
        </>
      )}
    </section>
  );
}

/** A generation-local choice. It intentionally returns to inherit when its context changes. */
export function useGenerationWritingPerspective(resetKey: string) {
  const scope = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, getTabContextSnapshot);
  const nextKey = `${scope}:${resetKey}`;
  const [state, setState] = useState<{ key: string; value: WritingPerspectiveSelection }>({ key: nextKey, value: "brand_default" });
  const currentKey = useRef(nextKey);
  currentKey.current = nextKey;
  // Forget the old choice, rather than restoring it when an asset is reopened.
  if (state.key !== nextKey) setState({key:nextKey,value:"brand_default"});
  const value = state.key === nextKey ? state.value : "brand_default";
  const setValue = (next: WritingPerspectiveSelection) => {
    if (scope !== getTabContextSnapshot() || currentKey.current !== nextKey) return;
    setState({ key: nextKey, value: next });
  };
  return { value, setValue, scope };
}

const draftUrl = (kind: DraftWritingPerspectiveKind, id: string) =>
  `/api/marketing/drafts/${kind}/${encodeURIComponent(id)}/writing-perspective`;
const draftQueryKey = (scope: string, kind: DraftWritingPerspectiveKind, id: string) =>
  ["/api/marketing/drafts/writing-perspective", scope, kind, id];

/**
 * The perspective explicitly saved on one draft. Loaded from the server for the
 * active workspace only, so reopening a draft restores just its own saved
 * preference — never another workspace's or a previous session's editor state.
 */
export function useSavedDraftWritingPerspective(kind: DraftWritingPerspectiveKind, draftId: string | null | undefined) {
  const scope = useSyncExternalStore(subscribeTabContext, getTabContextSnapshot, getTabContextSnapshot);
  const queryClient = useQueryClient();
  const query = useQuery<{ writingPerspective: WritingPerspective | null }>({
    queryKey: draftQueryKey(scope, kind, draftId ?? ""),
    enabled: !!draftId,
    queryFn: async () => {
      if (getTabContextSnapshot() !== scope) throw new Error("Workspace changed; the draft preference was not requested.");
      const response = await fetch(draftUrl(kind, draftId!), { credentials: "include", headers: getTabContextHeaders() });
      if (!response.ok) throw new Error("Could not load this draft's saved writing perspective");
      const result = await response.json();
      if (getTabContextSnapshot() !== scope) throw new Error("Workspace changed; the stale draft preference was discarded.");
      return result;
    },
  });
  const save = useMutation({
    mutationFn: async (variables: { writingPerspective: WritingPerspective | null; expectedScope: string; draftId: string }) => {
      if (getTabContextSnapshot() !== variables.expectedScope) throw new Error("Workspace changed; this save was not sent.");
      const response = await fetch(draftUrl(kind, variables.draftId), {
        method: "PUT",
        credentials: "include",
        headers: { ...getTabContextHeaders(), "Content-Type": "application/json" },
        body: JSON.stringify({ writingPerspective: variables.writingPerspective }),
      });
      const result = await response.json().catch(() => ({}));
      if (getTabContextSnapshot() !== variables.expectedScope) throw new Error("Workspace changed; the previous workspace response was discarded.");
      if (!response.ok) throw new Error(result.error || "Could not save this draft's writing perspective");
      return result as { writingPerspective: WritingPerspective | null };
    },
    onSuccess: (result, variables) => {
      queryClient.setQueryData(draftQueryKey(variables.expectedScope, kind, variables.draftId), result);
    },
  });
  const loaded = !!draftId && query.isSuccess;
  return {
    scope,
    saved: loaded ? query.data!.writingPerspective : null,
    loaded,
    isLoading: !!draftId && query.isLoading,
    loadError: query.isError ? (query.error as Error).message : null,
    save: (writingPerspective: WritingPerspective | null) =>
      draftId ? save.mutateAsync({ writingPerspective, expectedScope: scope, draftId }) : Promise.reject(new Error("Save the draft first")),
    isSaving: save.isPending,
  };
}

/**
 * Generation choice plus an optional saved choice for one draft. "Use…default"
 * resolves as: saved draft choice, then account/brand defaults (server-side).
 */
export function DraftWritingPerspectiveControl({
  kind, draftId, value, onChange, social = false, id,
}: {
  kind: DraftWritingPerspectiveKind;
  draftId?: string | null;
  value: WritingPerspectiveSelection;
  onChange: (value: WritingPerspectiveSelection) => void;
  social?: boolean;
  id: string;
}) {
  const saved = useSavedDraftWritingPerspective(kind, draftId);
  const brandLabel = useBrandDefaultLabel(social);
  const [message, setMessage] = useState<{ key: string; text: string; error?: boolean } | null>(null);
  const messageKey = `${saved.scope}:${kind}:${draftId ?? ""}`;
  const shownMessage = message?.key === messageKey ? message : null;
  const savedValue = saved.saved;
  const inheritLabel = savedValue
    ? `Use saved draft choice (${writingPerspectiveLabel(savedValue)})`
    : brandLabel;
  const run = async (next: WritingPerspective | null) => {
    const key = messageKey;
    setMessage(null);
    try {
      await saved.save(next);
      if (getTabContextSnapshot() !== saved.scope) return;
      // The saved choice now drives "Use saved draft choice"; drop the local one.
      onChange("brand_default");
      setMessage({ key, text: next ? "Saved for this draft" : "Cleared — this draft inherits the defaults again" });
    } catch (error: any) {
      setMessage({ key, text: error.message, error: true });
    }
  };
  return (
    <div className="grid gap-1.5">
      <WritingPerspectiveSelect id={id} social={social} value={value} onChange={onChange} defaultLabel={inheritLabel} />
      {draftId ? (
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground" data-testid={`${id}-saved`}>
          {saved.isLoading ? <span>Loading saved choice…</span>
            : saved.loadError ? <span role="alert" className="text-destructive">{saved.loadError}</span>
            : <span data-testid={`${id}-saved-status`}>
                {savedValue
                  ? <>Saved for this draft: <strong className="font-medium text-foreground">{writingPerspectiveLabel(savedValue)}</strong></>
                  : social ? "No saved choice for this draft; it inherits the account / brand default."
                  : "No saved choice for this draft; it inherits the brand default."}
              </span>}
          {saved.loaded && value !== "brand_default" && value !== savedValue && (
            <Button type="button" variant="link" className="h-auto p-0 text-xs" disabled={saved.isSaving}
              onClick={() => run(value as WritingPerspective)} data-testid={`${id}-save`}>
              Remember for this draft
            </Button>
          )}
          {saved.loaded && savedValue && (
            <Button type="button" variant="link" className="h-auto p-0 text-xs" disabled={saved.isSaving}
              onClick={() => run(null)} data-testid={`${id}-clear`}>
              Clear saved choice
            </Button>
          )}
          {shownMessage && (
            <span role={shownMessage.error ? "alert" : "status"} className={shownMessage.error ? "text-destructive" : undefined}>
              {shownMessage.text}
            </span>
          )}
        </div>
      ) : null}
    </div>
  );
}
