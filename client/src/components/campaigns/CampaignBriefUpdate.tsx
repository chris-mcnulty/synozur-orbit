/**
 * "Update from a brief": compare an uploaded brief with an existing campaign
 * and show only what would change — replacements side by side with the
 * current value, and new list items as additions. The user ticks what to
 * keep; the page saves only those. Nothing is removed from the campaign.
 */
import { useState } from "react";
import { FileText, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { CampaignBriefExtractResponse, ExtractedCampaignBrief } from "@shared/campaign-brief";
import { BriefUploadStep, type Purpose } from "./CampaignBriefImport";

export type BriefProposal =
  /** Swap the current value for the brief's value. */
  | { key: string; label: string; kind: "replace"; current: string; proposed: string; evidence: string; input?: "text" | "long" | "date" }
  /** Add new items to a list; existing items stay. `labels` shows display text per proposed item. */
  | { key: string; label: string; kind: "add"; current: string[]; proposed: string[]; evidence: string; labels?: Record<string, string> }
  /** Add a paragraph to the end of existing text. */
  | { key: string; label: string; kind: "append"; current: string; proposed: string; evidence: string };

/** Accepted changes: replace/append → string, add → the accepted new items only. */
export type AcceptedBriefChanges = Record<string, string | string[]>;

const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();

/** A replacement, or null when the brief agrees with the campaign. */
export function replaceProposal(key: string, label: string, current: string | null | undefined, proposed: unknown, evidence: string | undefined, input?: "text" | "long" | "date"): BriefProposal | null {
  if (typeof proposed !== "string" || !proposed.trim() || !evidence) return null;
  if (norm(current ?? "") === norm(proposed)) return null;
  return { key, label, kind: "replace", current: current ?? "", proposed: proposed.trim(), evidence, input };
}

/** New list items only (case-insensitive), or null when nothing is new. */
export function addProposal(key: string, label: string, current: string[] | null | undefined, proposed: unknown, evidence: string | undefined, labels?: Record<string, string>): BriefProposal | null {
  if (!Array.isArray(proposed) || !evidence) return null;
  const have = new Set((current ?? []).map(norm));
  const fresh = proposed.filter((v): v is string => typeof v === "string" && !!v.trim() && !have.has(norm(v)));
  if (fresh.length === 0) return null;
  return { key, label, kind: "add", current: current ?? [], proposed: fresh, evidence, labels };
}

/** Lines from the brief that aren't already in the existing text, or null. */
export function appendProposal(key: string, label: string, current: string | null | undefined, lines: Array<string | false | null | undefined>, evidence: string): BriefProposal | null {
  const existing = norm(current ?? "");
  const fresh = lines.filter((l): l is string => typeof l === "string" && !!l.trim() && !existing.includes(norm(l.replace(/^[^:]+:\s*/, ""))));
  if (fresh.length === 0) return null;
  return { key, label, kind: "append", current: current ?? "", proposed: fresh.join("\n"), evidence };
}

export function CampaignBriefUpdate({
  purpose,
  buildProposals,
  onApply,
  saving,
  disabled,
}: {
  purpose: Purpose;
  buildProposals: (fields: ExtractedCampaignBrief) => BriefProposal[];
  /** Save the accepted changes; resolve when saved so the dialog can close. */
  onApply: (changes: AcceptedBriefChanges) => Promise<void>;
  saving?: boolean;
  disabled?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [result, setResult] = useState<CampaignBriefExtractResponse | null>(null);
  const [proposals, setProposals] = useState<BriefProposal[]>([]);
  const [values, setValues] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [addItems, setAddItems] = useState<Record<string, Set<string>>>({});

  const reset = () => { setResult(null); setProposals([]); setValues({}); setChecked(new Set()); setAddItems({}); };

  const onExtracted = (data: CampaignBriefExtractResponse) => {
    const list = buildProposals(data.fields);
    setResult(data);
    setProposals(list);
    setValues(Object.fromEntries(list.filter(p => p.kind !== "add").map(p => [p.key, p.proposed as string])));
    setChecked(new Set(list.filter(p => p.kind !== "add").map(p => p.key)));
    setAddItems(Object.fromEntries(list.filter(p => p.kind === "add").map(p => [p.key, new Set(p.proposed as string[])])));
  };

  const toggle = (key: string) => setChecked(prev => { const n = new Set(prev); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const toggleItem = (key: string, item: string) => setAddItems(prev => {
    const n = new Set(prev[key] ?? []);
    if (n.has(item)) n.delete(item); else n.add(item);
    return { ...prev, [key]: n };
  });

  const accepted = (): AcceptedBriefChanges => {
    const out: AcceptedBriefChanges = {};
    for (const p of proposals) {
      if (p.kind === "add") {
        const items = (p.proposed as string[]).filter(i => addItems[p.key]?.has(i));
        if (items.length) out[p.key] = items;
      } else if (checked.has(p.key) && (values[p.key] ?? "").trim()) {
        out[p.key] = values[p.key].trim();
      }
    }
    return out;
  };
  const count = Object.values(accepted()).reduce((n, v) => n + (Array.isArray(v) ? v.length : 1), 0);

  const apply = async () => {
    try {
      await onApply(accepted());
      setOpen(false);
      reset();
    } catch {
      /* the page shows the error; keep the review open */
    }
  };

  return (
    <>
      <Button variant="outline" size="sm" className="gap-1.5" onClick={() => setOpen(true)} disabled={disabled} data-testid="button-update-from-brief">
        <FileText className="w-3.5 h-3.5" /> Update from a brief
      </Button>
      <Dialog open={open} onOpenChange={v => { if (saving) return; setOpen(v); if (!v) reset(); }}>
        <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Update this campaign from a brief</DialogTitle>
            <DialogDescription>
              {result
                ? "These are the differences between the brief and this campaign. Tick what you want to keep. Nothing is removed from the campaign."
                : "Upload a new or revised brief. Orbit compares it with this campaign and shows the changes and additions for you to confirm."}
            </DialogDescription>
          </DialogHeader>

          {!result && <BriefUploadStep purpose={purpose} onExtracted={onExtracted} />}

          {result && proposals.length === 0 && (
            <div className="rounded-md border p-6 text-center text-sm text-muted-foreground" data-testid="status-brief-no-changes">
              This campaign already matches the brief. There's nothing to change.
            </div>
          )}

          {result && proposals.length > 0 && (
            <div className="space-y-2">
              {result.fileName && <p className="text-xs text-muted-foreground">From <span className="font-medium">{result.fileName}</span></p>}
              {result.truncated && <p className="text-xs text-amber-600 dark:text-amber-400">This brief is long, so Orbit only read the first part. Check for details near the end.</p>}
              <div className="divide-y rounded-md border">
                {proposals.map(p => (
                  <div key={p.key} className="px-3 py-3 space-y-1.5" data-testid={`row-brief-change-${p.key}`}>
                    <div className="flex items-center gap-2">
                      {p.kind !== "add" && (
                        <Checkbox checked={checked.has(p.key)} onCheckedChange={() => toggle(p.key)} data-testid={`checkbox-brief-change-${p.key}`} />
                      )}
                      <span className="text-sm font-medium">{p.label}</span>
                      <Badge variant="outline" className="text-[10px]">{p.kind === "replace" ? (p.current ? "Change" : "New") : "Add"}</Badge>
                    </div>

                    {p.kind === "replace" && (
                      <div className="grid sm:grid-cols-2 gap-2 pl-6">
                        <div>
                          <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">Now</p>
                          <p className="text-sm text-muted-foreground whitespace-pre-wrap">{p.current || <span className="italic">Empty</span>}</p>
                        </div>
                        <div>
                          <p className="text-[11px] uppercase tracking-wide text-muted-foreground mb-1">From brief</p>
                          {p.input === "date" ? (
                            <Input type="date" value={values[p.key] ?? ""} onChange={e => setValues(v => ({ ...v, [p.key]: e.target.value }))} className="h-8 w-44" data-testid={`input-brief-change-${p.key}`} />
                          ) : p.input === "long" || (values[p.key] ?? "").length > 80 ? (
                            <Textarea value={values[p.key] ?? ""} rows={3} onChange={e => setValues(v => ({ ...v, [p.key]: e.target.value }))} className="text-sm" data-testid={`input-brief-change-${p.key}`} />
                          ) : (
                            <Input value={values[p.key] ?? ""} onChange={e => setValues(v => ({ ...v, [p.key]: e.target.value }))} className="h-8 text-sm" data-testid={`input-brief-change-${p.key}`} />
                          )}
                        </div>
                      </div>
                    )}

                    {p.kind === "append" && (
                      <div className="pl-6 space-y-1">
                        <p className="text-[11px] uppercase tracking-wide text-muted-foreground">Added to the end</p>
                        <Textarea value={values[p.key] ?? ""} rows={Math.min(6, (values[p.key] ?? "").split("\n").length + 1)} onChange={e => setValues(v => ({ ...v, [p.key]: e.target.value }))} className="text-sm" data-testid={`input-brief-change-${p.key}`} />
                      </div>
                    )}

                    {p.kind === "add" && (
                      <div className="pl-6 space-y-1.5">
                        {p.current.length > 0 && (
                          <p className="text-xs text-muted-foreground">Already in the campaign: {p.current.map(c => p.labels?.[c] ?? c).join(", ")}</p>
                        )}
                        <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                          {p.proposed.map(item => (
                            <label key={item} className="flex items-center gap-1.5 text-sm cursor-pointer" data-testid={`option-brief-add-${p.key}-${item}`}>
                              <Checkbox checked={addItems[p.key]?.has(item) ?? false} onCheckedChange={() => toggleItem(p.key, item)} />
                              {p.labels?.[item] ?? item}
                            </label>
                          ))}
                        </div>
                      </div>
                    )}

                    <p className="pl-6 text-[11px] text-muted-foreground italic line-clamp-2" title={p.evidence}>“{p.evidence}”</p>
                  </div>
                ))}
              </div>
            </div>
          )}

          {result && (
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={reset} disabled={saving} data-testid="button-brief-update-start-over">Use a different brief</Button>
              {proposals.length > 0 && (
                <Button onClick={apply} disabled={count === 0 || saving} data-testid="button-apply-brief-changes">
                  {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : `Save ${count} change${count === 1 ? "" : "s"}`}
                </Button>
              )}
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
