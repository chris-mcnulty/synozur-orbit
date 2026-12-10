/**
 * "Start from a brief": upload a campaign brief (or paste it), review the
 * details Orbit read from it, then fill in the campaign form. Nothing is
 * saved here — the confirmed values go to the form, where the user can still
 * change anything before creating the campaign.
 */
import { useRef, useState } from "react";
import { FileText, Loader2, Upload } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useToast } from "@/hooks/use-toast";
import {
  CAMPAIGN_BRIEF_FIELDS,
  CAMPAIGN_BRIEF_FIELD_KEYS,
  CAMPAIGN_BRIEF_MAX_BYTES,
  type CampaignBriefExtractResponse,
  type CampaignBriefFieldKey,
} from "@shared/campaign-brief";

/** Confirmed values: text/date fields as strings, list fields as string arrays. */
export type ConfirmedBrief = Partial<Record<CampaignBriefFieldKey, string | string[]>>;

export type Purpose = "marketing" | "content" | "sales";

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(new Error("Couldn't read that file"));
    reader.readAsDataURL(file);
  });
}

/**
 * Upload or paste a brief and get back the details Orbit read from it.
 * Shared by "Start from a brief" (new campaigns) and "Update from a brief".
 */
export function BriefUploadStep({ purpose, onExtracted }: { purpose: Purpose; onExtracted: (data: CampaignBriefExtractResponse) => void }) {
  const { toast } = useToast();
  const fileRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [pasteMode, setPasteMode] = useState(false);
  const [pasted, setPasted] = useState("");

  const extract = async (payload: { fileName?: string; fileBase64?: string; text?: string }) => {
    setBusy(true);
    try {
      const r = await fetch("/api/campaign-brief/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ purpose, ...payload }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(j.error || "Couldn't read that brief");
      const data = j as CampaignBriefExtractResponse;
      if (!CAMPAIGN_BRIEF_FIELD_KEYS.some(k => data.fields[k])) {
        toast({ title: "No campaign details found", description: "Orbit couldn't find campaign details in that brief." });
        return;
      }
      onExtracted(data);
    } catch (err: any) {
      toast({ title: "Couldn't read the brief", description: err.message, variant: "destructive" });
    } finally {
      setBusy(false);
    }
  };

  const onFile = async (file: File | undefined) => {
    if (!file) return;
    if (file.size > CAMPAIGN_BRIEF_MAX_BYTES) {
      toast({ title: "File too large", description: "Upload a brief under 10 MB.", variant: "destructive" });
      return;
    }
    await extract({ fileName: file.name, fileBase64: await toBase64(file) });
  };

  if (busy) {
    return (
      <div className="flex flex-col items-center justify-center gap-2 py-10 text-sm text-muted-foreground" data-testid="status-brief-reading">
        <Loader2 className="w-6 h-6 animate-spin" /> Reading your brief…
      </div>
    );
  }
  if (pasteMode) {
    return (
      <div className="space-y-3">
        <Textarea value={pasted} onChange={e => setPasted(e.target.value)} rows={12} placeholder="Paste the brief text here" data-testid="input-brief-text" />
        <div className="flex justify-between">
          <Button variant="ghost" size="sm" onClick={() => setPasteMode(false)}>Upload a file instead</Button>
          <Button size="sm" disabled={pasted.trim().length < 40} onClick={() => extract({ text: pasted })} data-testid="button-read-pasted-brief">Read brief</Button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      <button
        type="button"
        className="w-full rounded-lg border-2 border-dashed p-8 text-center hover:bg-muted/40 transition-colors"
        onClick={() => fileRef.current?.click()}
        onDragOver={e => e.preventDefault()}
        onDrop={e => { e.preventDefault(); onFile(e.dataTransfer.files?.[0]); }}
        data-testid="dropzone-brief"
      >
        <Upload className="w-6 h-6 mx-auto mb-2 text-muted-foreground" />
        <p className="text-sm font-medium">Drop your brief here or click to choose a file</p>
        <p className="text-xs text-muted-foreground mt-1">PDF, Word (.docx), text or Markdown · up to 10 MB</p>
      </button>
      <input ref={fileRef} type="file" className="hidden" accept=".pdf,.docx,.txt,.md" onChange={e => { onFile(e.target.files?.[0]); e.target.value = ""; }} data-testid="input-brief-file" />
      <Button variant="ghost" size="sm" onClick={() => setPasteMode(true)} data-testid="button-paste-brief">Or paste the text</Button>
    </div>
  );
}

export function CampaignBriefImport({
  purpose,
  onApply,
  usedFields,
  className,
  defaultOpen = false,
}: {
  purpose: Purpose;
  onApply: (values: ConfirmedBrief) => void;
  /** Fields this form can use; others are shown greyed as "not used here". */
  usedFields: CampaignBriefFieldKey[];
  className?: string;
  /** Open the brief dialog right away (used by "New from a brief" links). */
  defaultOpen?: boolean;
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(defaultOpen);
  const [result, setResult] = useState<CampaignBriefExtractResponse | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [checked, setChecked] = useState<Set<CampaignBriefFieldKey>>(new Set());

  const reset = () => { setResult(null); setValues({}); setChecked(new Set()); };

  const onExtracted = (data: CampaignBriefExtractResponse) => {
    const keys = CAMPAIGN_BRIEF_FIELD_KEYS.filter(k => data.fields[k]);
    setResult(data);
    setValues(Object.fromEntries(keys.map(k => {
      const v = data.fields[k]!.value;
      return [k, Array.isArray(v) ? v.join("\n") : v];
    })));
    setChecked(new Set(keys.filter(k => usedFields.includes(k))));
  };

  const apply = () => {
    const out: ConfirmedBrief = {};
    for (const k of Array.from(checked)) {
      const raw = (values[k] ?? "").trim();
      if (!raw) continue;
      out[k] = CAMPAIGN_BRIEF_FIELDS[k].kind === "list" ? raw.split("\n").map(s => s.trim()).filter(Boolean) : raw;
    }
    onApply(out);
    setOpen(false);
    reset();
    toast({ title: "Details filled in", description: "Check the form and change anything before you continue." });
  };

  const foundKeys = result ? CAMPAIGN_BRIEF_FIELD_KEYS.filter(k => result.fields[k]) : [];

  return (
    <>
      <Button type="button" variant="outline" size="sm" className={className} onClick={() => setOpen(true)} data-testid="button-start-from-brief">
        <FileText className="w-4 h-4 mr-1.5" /> Start from a brief
      </Button>
      <Dialog open={open} onOpenChange={v => { setOpen(v); if (!v) reset(); }}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Start from a campaign brief</DialogTitle>
            <DialogDescription>
              {result
                ? "Check what Orbit found. Edit anything, untick what you don't want, then fill in the form."
                : "Upload your brief and Orbit will fill in the campaign details for you to check. Nothing is saved until you create the campaign."}
            </DialogDescription>
          </DialogHeader>

          {!result && <BriefUploadStep purpose={purpose} onExtracted={onExtracted} />}

          {result && (
            <div className="space-y-2">
              {result.fileName && <p className="text-xs text-muted-foreground">From <span className="font-medium">{result.fileName}</span></p>}
              {result.truncated && <p className="text-xs text-amber-600 dark:text-amber-400">This brief is long, so Orbit only read the first part. Check for details near the end.</p>}
              <div className="divide-y rounded-md border">
                {foundKeys.map(k => {
                  const def = CAMPAIGN_BRIEF_FIELDS[k];
                  const used = usedFields.includes(k);
                  const isOn = checked.has(k);
                  return (
                    <div key={k} className={`flex gap-3 px-3 py-2.5 ${used ? "" : "opacity-60"}`} data-testid={`row-brief-field-${k}`}>
                      <Checkbox
                        className="mt-1"
                        checked={isOn}
                        disabled={!used}
                        onCheckedChange={() => setChecked(prev => { const n = new Set(prev); if (n.has(k)) n.delete(k); else n.add(k); return n; })}
                        data-testid={`checkbox-brief-field-${k}`}
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="text-xs font-medium">{def.label}{!used && <span className="ml-1.5 font-normal text-muted-foreground">· not used on this form</span>}</p>
                        {def.kind === "date" ? (
                          <Input type="date" value={values[k] ?? ""} disabled={!used} onChange={e => setValues(v => ({ ...v, [k]: e.target.value }))} className="h-8 w-44" data-testid={`input-brief-field-${k}`} />
                        ) : def.kind === "list" || (values[k] ?? "").length > 80 ? (
                          <Textarea value={values[k] ?? ""} disabled={!used} rows={def.kind === "list" ? Math.min(5, (values[k] ?? "").split("\n").length) : 3} onChange={e => setValues(v => ({ ...v, [k]: e.target.value }))} className="text-sm" data-testid={`input-brief-field-${k}`} />
                        ) : (
                          <Input value={values[k] ?? ""} disabled={!used} onChange={e => setValues(v => ({ ...v, [k]: e.target.value }))} className="h-8 text-sm" data-testid={`input-brief-field-${k}`} />
                        )}
                        <p className="text-[11px] text-muted-foreground italic line-clamp-2" title={result.fields[k]!.evidence}>“{result.fields[k]!.evidence}”</p>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {result && (
            <DialogFooter className="gap-2">
              <Button variant="outline" onClick={reset} data-testid="button-brief-start-over">Use a different brief</Button>
              <Button onClick={apply} disabled={checked.size === 0} data-testid="button-apply-brief">Fill in {checked.size} detail{checked.size === 1 ? "" : "s"}</Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Match persona names/roles mentioned in the brief to the tenant's personas. */
export function matchPersonaIds(
  personas: Array<{ id: string; name?: string | null; role?: string | null; title?: string | null }>,
  brief: ConfirmedBrief,
): string[] {
  const hay = [brief.audience, ...(Array.isArray(brief.targetRoles) ? brief.targetRoles : [])]
    .filter((s): s is string => typeof s === "string")
    .join(" \n ")
    .toLowerCase();
  if (!hay) return [];
  return personas
    .filter(p => {
      const name = (p.name ?? "").trim().toLowerCase();
      return name.length >= 4 && hay.includes(name);
    })
    .map(p => p.id);
}
