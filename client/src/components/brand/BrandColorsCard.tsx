import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { Loader2, Palette } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useUser } from "@/lib/userContext";

interface TenantColors {
  primaryColor?: string | null;
  secondaryColor?: string | null;
  accentColor?: string | null;
  neutralColor?: string | null;
}

const COLORS = [
  { key: "primaryColor", label: "Primary", fallback: "#810FFB", testId: "input-primary-color" },
  { key: "secondaryColor", label: "Secondary", fallback: "#E60CB3", testId: "input-secondary-color" },
  { key: "accentColor", label: "Accent", fallback: "#F59E0B", testId: "input-accent-color" },
  { key: "neutralColor", label: "Neutral", fallback: "#6B7280", testId: "input-neutral-color" },
] as const;
type ColorKey = (typeof COLORS)[number]["key"];
const HEX = /^#([A-Fa-f0-9]{6}|[A-Fa-f0-9]{3})$/;

/**
 * The workspace's brand colors, used by generated graphics, emails and the
 * app's branding. Everyone sees them; admins edit them. Part of Brand & Voice
 * → Visual identity (moved from Settings).
 */
export function BrandColorsCard() {
  const { user } = useUser();
  const queryClient = useQueryClient();
  const canEdit = user?.role === "Domain Admin" || user?.role === "Global Admin";
  const { data: tenant, isLoading, isError, refetch } = useQuery<TenantColors>({
    queryKey: ["/api/tenant/settings"],
    queryFn: async () => {
      const res = await fetch("/api/tenant/settings", { credentials: "include" });
      if (!res.ok) throw new Error("Could not load brand colors");
      return res.json();
    },
    enabled: !!user,
  });

  const [colors, setColors] = useState<Record<ColorKey, string>>(() =>
    Object.fromEntries(COLORS.map((c) => [c.key, c.fallback])) as Record<ColorKey, string>,
  );
  useEffect(() => {
    if (!tenant) return;
    setColors(Object.fromEntries(COLORS.map((c) => [c.key, tenant[c.key] || c.fallback])) as Record<ColorKey, string>);
  }, [tenant]);

  const invalid = COLORS.filter((c) => !HEX.test(colors[c.key]));
  const save = useMutation({
    mutationFn: async () => {
      const res = await fetch("/api/tenant/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify(colors),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "Failed to save brand colors");
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/tenant/settings"] });
      toast.success("Brand colors saved");
    },
    onError: (error: Error) => toast.error(error.message),
  });

  return (
    <Card data-testid="card-brand-colors">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Palette className="h-5 w-5" />
          Brand colors
        </CardTitle>
        <CardDescription>Used for generated graphics, email templates and your workspace's branding.</CardDescription>
      </CardHeader>
      <CardContent>
        {isLoading ? (
          <div className="h-24 animate-pulse rounded bg-muted" aria-label="Loading brand colors" />
        ) : isError || !tenant ? (
          // Never offer to save over colors that didn't load.
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive" data-testid="brand-colors-load-error">
            Brand colors couldn't load.
            <Button type="button" size="sm" variant="outline" onClick={() => refetch()}>Retry</Button>
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-4">
            {COLORS.map((c) => (
              <div key={c.key} className="space-y-2">
                <Label htmlFor={c.testId}>{c.label} color</Label>
                <div className="flex items-center gap-2">
                  <input
                    id={c.testId}
                    type="color"
                    value={HEX.test(colors[c.key]) && colors[c.key].length === 7 ? colors[c.key] : c.fallback}
                    onChange={(e) => setColors((prev) => ({ ...prev, [c.key]: e.target.value }))}
                    disabled={!canEdit}
                    className="w-10 h-10 rounded border cursor-pointer disabled:cursor-default"
                    data-testid={c.testId}
                  />
                  <Input
                    aria-label={`${c.label} color hex`}
                    value={colors[c.key]}
                    onChange={(e) => setColors((prev) => ({ ...prev, [c.key]: e.target.value.trim() }))}
                    disabled={!canEdit}
                    className="flex-1 font-mono"
                  />
                </div>
              </div>
            ))}
          </div>
        )}
        {!!tenant && invalid.length > 0 && (
          <p className="text-xs text-destructive mt-2" role="alert">
            Use a hex color like #810FFB for {invalid.map((c) => c.label.toLowerCase()).join(", ")}.
          </p>
        )}
      </CardContent>
      {canEdit ? (
        <CardFooter className="border-t border-border px-6 py-4">
          <Button onClick={() => save.mutate()} disabled={save.isPending || !tenant || isError || invalid.length > 0} data-testid="button-save-brand-colors">
            {save.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
            Save colors
          </Button>
        </CardFooter>
      ) : (
        <CardFooter className="border-t border-border px-6 py-4 text-xs text-muted-foreground">Only workspace admins can change brand colors.</CardFooter>
      )}
    </Card>
  );
}
