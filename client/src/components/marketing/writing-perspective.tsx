import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Check, Loader2 } from "lucide-react";
import { getTabContextSnapshot, getTabContextHeaders, subscribeTabContext } from "@/lib/tabContext";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { WRITING_PERSPECTIVE_OPTIONS, type WritingPerspective, type WritingPerspectiveSelection } from "@shared/writing-perspective";
export { WRITING_PERSPECTIVE_OPTIONS };
export type { WritingPerspective, WritingPerspectiveSelection };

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

export function WritingPerspectiveSelect({
  value, onChange, social = false, id = "writing-perspective", disabled = false,
  defaultLabel,
}: {
  value: WritingPerspectiveSelection;
  onChange: (value: WritingPerspectiveSelection) => void;
  social?: boolean;
  id?: string;
  disabled?: boolean;
  defaultLabel?: string;
}) {
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id} className="text-xs">Writing perspective</Label>
      <Select value={value} onValueChange={v => onChange(v as WritingPerspectiveSelection)} disabled={disabled}>
        <SelectTrigger id={id} className="h-9" aria-label="Writing perspective" data-testid={`${id}-select`} disabled={disabled}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="brand_default">{defaultLabel ?? (social ? "Use brand / account default" : "Use brand default")}</SelectItem>
          {WRITING_PERSPECTIVE_OPTIONS.map(option => (
            <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
          ))}
        </SelectContent>
      </Select>
      <p className="text-xs text-muted-foreground">Individual first person (I / my) is distinct from company voice (we / our).</p>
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
