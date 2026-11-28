import { useState } from "react";
import { useMutation } from "@tanstack/react-query";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { useToast } from "@/hooks/use-toast";

type Preview = {
  fingerprint: string; missing: number; protectedCount: number; timeZone: string;
  rows: { slotId: string; postId: string; previousDate: string; date: string; scheduledAt: string }[];
};

export function RotationScheduleDialog({ plan, slots, assets, accounts, onClose, onScheduled, send }: {
  plan: { postingTime: string; timeZone: string; days: { scheduledAt: string }[] };
  slots: { id: string; assetId: string; socialAccountId: string }[];
  assets: { id: string; title: string }[];
  accounts: { id: string; platform: string; accountName: string }[];
  send: (path: string, body: unknown) => Promise<any>;
  onClose: () => void;
  onScheduled: () => Promise<void>;
}) {
  const { toast } = useToast();
  const [replace, setReplace] = useState(plan.days.some(d => new Date(d.scheduledAt) <= new Date()));
  const [startDate, setStartDate] = useState("");
  const [postingTime, setPostingTime] = useState(plan.postingTime);
  const [timeZone, setTimeZone] = useState(plan.timeZone);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [error, setError] = useState("");
  const input = replace ? { startDate, postingTime, timeZone } : {};
  const mutation = useMutation({
    mutationFn: async (apply: boolean) => {
      setError("");
      if (!apply) {
        setPreview(null);
        return { preview: await send("/schedule-preview", input) as Preview };
      }
      const result = await send("/schedule", { ...input, fingerprint: preview?.fingerprint });
      return { result };
    },
    onSuccess: async value => {
      if ("preview" in value && value.preview) setPreview(value.preview);
      else {
        await onScheduled();
        toast({ title: `${value.result.scheduledCount} posts scheduled for export`, description: "Copy and approval status were preserved. Automatic publishing is off for these posts." });
        onClose();
      }
    },
    onError: (e: Error) => { setPreview(null); setError(e.message); },
  });
  const changed = () => { setPreview(null); setError(""); };
  return <Dialog open onOpenChange={open => { if (!open && !mutation.isPending) onClose(); }}>
    <DialogContent className="max-w-3xl max-h-[90vh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>Review rotation dates</DialogTitle>
        <DialogDescription>Schedule generated draft and approved posts without rewriting them. Failed slots can be retried separately. No posts will be published automatically.</DialogDescription>
      </DialogHeader>
      <label className="flex items-center gap-2 text-sm">
        <Switch checked={replace} disabled={mutation.isPending} onCheckedChange={v => { setReplace(v); changed(); }} />
        Choose new dates, keeping the saved item order
      </label>
      {replace ? <div className="grid gap-3 sm:grid-cols-3">
        <div><Label htmlFor="rotation-recovery-date">First posting date</Label><Input id="rotation-recovery-date" type="date" value={startDate} disabled={mutation.isPending} onChange={e => { setStartDate(e.target.value); changed(); }} /></div>
        <div><Label htmlFor="rotation-recovery-time">Posting time</Label><Input id="rotation-recovery-time" type="time" value={postingTime} disabled={mutation.isPending} onChange={e => { setPostingTime(e.target.value); changed(); }} /></div>
        <div><Label htmlFor="rotation-recovery-zone">IANA timezone</Label><Input id="rotation-recovery-zone" value={timeZone} disabled={mutation.isPending} onChange={e => { setTimeZone(e.target.value); changed(); }} /></div>
        <p className="text-xs text-muted-foreground sm:col-span-3">This replaces the unconfirmed plan’s dates, including failed slots, using its existing weekday/weekend rules. Already scheduled, delivered or attempted posts cannot be moved here.</p>
      </div> : <p className="text-sm text-muted-foreground">Keep the planned dates and schedule only undated, unattempted draft or approved posts. Already scheduled or protected posts stay unchanged.</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {preview && <div className="space-y-3" aria-live="polite">
        <p className="text-sm font-medium">{preview.rows.length} posts will receive dates · {preview.missing} failed / missing slots · {preview.protectedCount} protected posts unchanged</p>
        <p className="text-xs text-muted-foreground">All times in {preview.timeZone}. Approval status and copy stay unchanged. Posts will be reserved for CSV export.</p>
        <div className="max-h-72 overflow-auto rounded-md border">
          <table className="w-full text-left text-xs">
            <thead className="sticky top-0 bg-background"><tr><th className="p-2">Item / account</th><th className="p-2">Original plan</th><th className="p-2">New schedule</th></tr></thead>
            <tbody>{preview.rows.map(row => {
              const slot = slots.find(s => s.id === row.slotId);
              const account = accounts.find(a => a.id === slot?.socialAccountId);
              const asset = assets.find(a => a.id === slot?.assetId);
              return <tr key={row.postId} className="border-t"><td className="p-2">{asset?.title || "Featured item"}<div className="text-muted-foreground">{account?.platform} · {account?.accountName || "Account"}</div></td><td className="p-2 whitespace-nowrap">{row.previousDate}</td><td className="p-2 whitespace-nowrap">{row.date}<div>{new Intl.DateTimeFormat(undefined, { timeZone: preview.timeZone, hour: "2-digit", minute: "2-digit" }).format(new Date(row.scheduledAt))}</div></td></tr>;
            })}</tbody>
          </table>
        </div>
      </div>}
      <DialogFooter>
        <Button variant="ghost" disabled={mutation.isPending} onClick={onClose}>Cancel</Button>
        <Button variant="outline" disabled={mutation.isPending || (replace && (!startDate || !postingTime || !timeZone.trim()))} onClick={() => mutation.mutate(false)}>{mutation.isPending ? "Working…" : "Preview dates"}</Button>
        {preview && <Button disabled={mutation.isPending} onClick={() => mutation.mutate(true)}>Apply dates to {preview.rows.length} posts</Button>}
      </DialogFooter>
    </DialogContent>
  </Dialog>;
}
