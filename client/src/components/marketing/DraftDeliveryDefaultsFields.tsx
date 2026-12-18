import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { AudienceSelect } from "@/components/marketing/AudienceSelect";
import { audiencesHref } from "@/lib/audiences";

export interface DraftSenderIdentityOption {
  id: string;
  name: string;
  email: string;
  replyToEmail: string | null;
  isDefault: boolean;
}

export interface DraftRecipientListOption {
  id: string;
  name: string;
  recipientCount: number;
}

export interface DraftDeliveryDefaultsFieldsProps {
  prefix: "create" | "edit";
  heading?: string;
  description?: string;
  senderIdentityId: string;
  onSenderIdentityIdChange: (value: string) => void;
  audienceType: "none" | "segment" | "list";
  onAudienceTypeChange: (value: "none" | "segment" | "list") => void;
  marketingSegmentId: string;
  onMarketingSegmentIdChange: (value: string) => void;
  recipientListId: string;
  onRecipientListIdChange: (value: string) => void;
  senderIdentities: DraftSenderIdentityOption[];
  defaultSenderIdentity?: DraftSenderIdentityOption;
  recipientLists: DraftRecipientListOption[];
  audiencesEnabled: boolean;
}

export function DraftDeliveryDefaultsFields({
  prefix,
  heading = "Delivery Defaults",
  description = "Pre-configure who this email is from and who it targets. Pre-fills Send email and carries over when duplicated or rescheduled.",
  senderIdentityId,
  onSenderIdentityIdChange,
  audienceType,
  onAudienceTypeChange,
  marketingSegmentId,
  onMarketingSegmentIdChange,
  recipientListId,
  onRecipientListIdChange,
  senderIdentities,
  defaultSenderIdentity,
  recipientLists,
  audiencesEnabled,
}: DraftDeliveryDefaultsFieldsProps) {
  return (
    <div className="space-y-3 border-t pt-4" data-testid={`${prefix}-delivery-defaults-section`}>
      <div>
        <p className="text-sm font-medium">{heading}</p>
        <p className="text-xs text-muted-foreground">{description}</p>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${prefix}-sender-identity`}>Sender</Label>
        <select
          id={`${prefix}-sender-identity`}
          className="w-full rounded-md border border-input bg-background px-3 py-1.5 text-sm shadow-sm focus:outline-none focus:ring-2 focus:ring-ring"
          value={senderIdentityId}
          onChange={e => onSenderIdentityIdChange(e.target.value)}
          data-testid={`select-${prefix}-sender-identity`}
        >
          <option value="">
            {defaultSenderIdentity
              ? `Workspace default — ${defaultSenderIdentity.name} <${defaultSenderIdentity.email}>`
              : "Workspace default (SendGrid account sender)"}
          </option>
          {senderIdentities.map(si => (
            <option key={si.id} value={si.id}>
              {si.name} &lt;{si.email}&gt;{si.isDefault ? " (default)" : ""}
            </option>
          ))}
        </select>
      </div>
      <div className="space-y-2">
        <Label>Target Audience</Label>
        <div className="flex gap-2">
          <Button
            type="button"
            variant={audienceType === "none" ? "default" : "outline"}
            size="sm"
            className="flex-1"
            onClick={() => {
              onAudienceTypeChange("none");
              onMarketingSegmentIdChange("");
              onRecipientListIdChange("");
            }}
            data-testid={`button-${prefix}-audience-none`}
          >
            None
          </Button>
          <Button
            type="button"
            variant={audienceType === "segment" ? "default" : "outline"}
            size="sm"
            className="flex-1"
            onClick={() => {
              onAudienceTypeChange("segment");
              onRecipientListIdChange("");
            }}
            data-testid={`button-${prefix}-audience-segment`}
          >
            Audience
          </Button>
          <Button
            type="button"
            variant={audienceType === "list" ? "default" : "outline"}
            size="sm"
            className="flex-1"
            onClick={() => {
              onAudienceTypeChange("list");
              onMarketingSegmentIdChange("");
            }}
            data-testid={`button-${prefix}-audience-list`}
          >
            Recipient list
          </Button>
        </div>
        {audienceType === "segment" && (
          <AudienceSelect
            value={marketingSegmentId}
            onChange={onMarketingSegmentIdChange}
            enabled={audiencesEnabled}
            label="Saved audience"
            id={`${prefix}-audience-select`}
            testId={`select-${prefix}-audience`}
          />
        )}
        {audienceType === "list" && (
          <div className="space-y-1">
            <Label htmlFor={`${prefix}-recipient-list`}>Recipient list</Label>
            {recipientLists.length === 0 ? (
              <p className="text-xs text-muted-foreground">
                No recipient lists yet. Manage lists in{" "}
                <a href={audiencesHref()} className="underline">Audiences &amp; Consent</a>.
              </p>
            ) : (
              <Select value={recipientListId} onValueChange={onRecipientListIdChange}>
                <SelectTrigger id={`${prefix}-recipient-list`} data-testid={`select-${prefix}-recipient-list`}>
                  <SelectValue placeholder="Choose a recipient list..." />
                </SelectTrigger>
                <SelectContent>
                  {recipientLists.map(l => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.name} ({l.recipientCount})
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
