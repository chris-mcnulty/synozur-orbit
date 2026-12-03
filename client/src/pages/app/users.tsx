import React, { useState, useEffect, useCallback } from "react";
import AppLayout from "@/components/layout/AppLayout";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { 
  Table, 
  TableBody, 
  TableCell, 
  TableHead, 
  TableHeader, 
  TableRow 
} from "@/components/ui/table";
import { 
  DropdownMenu, 
  DropdownMenuContent, 
  DropdownMenuItem, 
  DropdownMenuTrigger 
} from "@/components/ui/dropdown-menu";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Plus, MoreHorizontal, Shield, User, Crown, Loader2, Mail, Search, UserPlus, Building2, Filter, PenLine, AlertCircle, Info, KeyRound } from "lucide-react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useUser } from "@/lib/userContext";
import { sendInviteAddingSeatIfNeeded } from "@/lib/team-invites";
import { toast } from "sonner";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { Checkbox } from "@/components/ui/checkbox";
import { hasOrbitPassword } from "@shared/password-policy";

interface Tenant {
  id: string;
  domain: string;
  name: string;
}

interface EntraUser {
  id: string;
  displayName: string;
  mail: string | null;
  userPrincipalName: string;
  jobTitle: string | null;
  department: string | null;
}

export default function UsersPage() {
  const { user: currentUser } = useUser();
  const queryClient = useQueryClient();
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState("Standard User");
  const [editRoleOpen, setEditRoleOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<any>(null);
  const [newRole, setNewRole] = useState("Standard User");
  const [removeConfirmOpen, setRemoveConfirmOpen] = useState(false);
  
  const [entraOpen, setEntraOpen] = useState(false);
  const [entraSearchQuery, setEntraSearchQuery] = useState("");
  const [entraSearchResults, setEntraSearchResults] = useState<EntraUser[]>([]);
  const [selectedEntraUser, setSelectedEntraUser] = useState<EntraUser | null>(null);
  const [entraRole, setEntraRole] = useState("Standard User");
  const [sendWelcomeEmail, setSendWelcomeEmail] = useState(true);
  const [isSearching, setIsSearching] = useState(false);
  const [tenantFilter, setTenantFilter] = useState<string>("all");
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  // Users the admin is about to require a password change for (dialog open when non-null).
  const [expiryTargets, setExpiryTargets] = useState<any[] | null>(null);

  const isGlobalAdmin = currentUser?.role === "Global Admin";
  const isAdminUser = currentUser?.role === "Domain Admin" || currentUser?.role === "Global Admin";

  const { data: accessibleTenants = [] } = useQuery<Tenant[]>({
    queryKey: ["/api/admin/tenants"],
    queryFn: async () => {
      const response = await fetch("/api/admin/tenants", { credentials: "include" });
      if (!response.ok) return [];
      return response.json();
    },
    enabled: isGlobalAdmin,
  });

  const { data: users = [], isLoading, error } = useQuery({
    queryKey: ["/api/users"],
    queryFn: async () => {
      const response = await fetch("/api/users", {
        credentials: "include",
      });
      if (!response.ok) {
        if (response.status === 403) {
          throw new Error("You don't have permission to view users");
        }
        throw new Error("Failed to fetch users");
      }
      return response.json();
    },
    enabled: isAdminUser,
  });

  const filteredUsers = React.useMemo(() => {
    if (tenantFilter === "all") return users;
    return users.filter((user: any) => {
      // Match by email domain (e.g., user@synozur.com matches synozur.com)
      const emailDomain = user.email?.split("@")[1]?.toLowerCase();
      return emailDomain === tenantFilter.toLowerCase();
    });
  }, [users, tenantFilter]);

  // Only accounts with an Orbit password can be expired; SSO-only accounts are
  // managed in Microsoft or Google, and admins change their own password in Settings.
  const canRequirePasswordChange = (user: any) =>
    hasOrbitPassword(user) && user.id !== currentUser?.id;

  const selectableUsers = React.useMemo(
    () => filteredUsers.filter((u: any) => canRequirePasswordChange(u)),
    [filteredUsers, currentUser?.id],
  );
  const selectedUsers = React.useMemo(
    () => selectableUsers.filter((u: any) => selectedIds.has(u.id)),
    [selectableUsers, selectedIds],
  );
  const allSelectableSelected = selectableUsers.length > 0 && selectedUsers.length === selectableUsers.length;

  const toggleSelected = (userId: string, checked: boolean) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (checked) next.add(userId);
      else next.delete(userId);
      return next;
    });
  };

  const requirePasswordChangeMutation = useMutation({
    mutationFn: async (userIds: string[]) => {
      const res = await fetch("/api/team/members/password-expiry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ userIds }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || "Failed to require password changes");
      }
      return data as { expired: { id: string }[]; skipped: { id: string; reason: string }[] };
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setExpiryTargets(null);
      setSelectedIds(new Set());
      const count = data.expired.length;
      const skipped = data.skipped.length;
      if (count > 0) {
        toast.success(
          `${count} ${count === 1 ? "person" : "people"} must now set a new password` +
            (skipped > 0 ? ` (${skipped} skipped)` : ""),
        );
      } else {
        toast.error("No passwords were expired. The selected accounts sign in with single sign-on or are no longer available.");
      }
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const renderPasswordStatus = (user: any) => {
    if (!hasOrbitPassword(user)) {
      return (
        <span className="text-xs text-muted-foreground" data-testid={`text-password-status-${user.id}`}>
          Not applicable (SSO)
        </span>
      );
    }
    if (user.passwordChangeRequired) {
      return (
        <Badge variant="secondary" className="bg-amber-600 text-white" data-testid={`text-password-status-${user.id}`}>
          Change required
        </Badge>
      );
    }
    return (
      <span className="text-xs text-muted-foreground" data-testid={`text-password-status-${user.id}`}>
        {user.passwordChangedAt ? `Changed ${new Date(user.passwordChangedAt).toLocaleDateString()}` : "—"}
      </span>
    );
  };

  const sendInviteMutation = useMutation({
    // At a Stripe subscription's seat limit, this offers to buy one more seat
    // and resends the invite.
    mutationFn: () => sendInviteAddingSeatIfNeeded({ email: inviteEmail, role: inviteRole }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/team/invites"] });
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/team/seat-usage"] });
      queryClient.invalidateQueries({ queryKey: ["/api/billing/status"] });
      setInviteEmail("");
      setInviteRole("Standard User");
      setInviteOpen(false);
      toast.success("Invite sent successfully");
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const updateRoleMutation = useMutation({
    mutationFn: async ({ userId, role }: { userId: string; role: string }) => {
      const res = await fetch(`/api/team/members/${userId}/role`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ role }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to update role");
      }
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/team/seat-usage"] });
      setEditRoleOpen(false);
      setSelectedUser(null);
      toast.success("Role updated successfully");
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const removeUserMutation = useMutation({
    mutationFn: async (userId: string) => {
      const res = await fetch(`/api/team/members/${userId}`, {
        method: "DELETE",
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to remove user");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      queryClient.invalidateQueries({ queryKey: ["/api/team/seat-usage"] });
      setRemoveConfirmOpen(false);
      setSelectedUser(null);
      toast.success("User removed successfully");
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const toggleVerificationMutation = useMutation({
    mutationFn: async ({ userId, emailVerified }: { userId: string; emailVerified: boolean }) => {
      const res = await fetch(`/api/team/members/${userId}/verification`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ emailVerified }),
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Failed to update verification");
      }
      return res.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      toast.success("Verification status updated");
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const { data: seatUsage } = useQuery({
    queryKey: ["/api/team/seat-usage"],
    queryFn: async () => {
      const res = await fetch("/api/team/seat-usage", { credentials: "include" });
      if (!res.ok) return null;
      return res.json();
    },
    enabled: inviteOpen && isAdminUser,
  });

  useEffect(() => {
    if (!seatUsage) return;
    const seatsFull = seatUsage.stripeSeatsManaged
      ? seatUsage.totalUsed >= seatUsage.seatCount
      : false;
    const readWriteFull = !seatUsage.stripeSeatsManaged
      ? seatUsage.readWriteCount >= seatUsage.readWriteUserLimit
      : false;
    const adminFull = !seatUsage.stripeSeatsManaged
      ? seatUsage.adminCount >= seatUsage.adminUserLimit
      : false;

    if (seatsFull) return;

    const isReadWriteRole = inviteRole === "Standard User" || inviteRole === "Analyst";
    const isAdminRole = inviteRole === "Domain Admin";

    if (isReadWriteRole && readWriteFull && !adminFull) {
      setInviteRole("Domain Admin");
    } else if (isAdminRole && adminFull && !readWriteFull) {
      setInviteRole("Standard User");
    }
  }, [seatUsage]);

  const { data: entraStatus } = useQuery({
    queryKey: ["/api/team/entra/status"],
    queryFn: async () => {
      const res = await fetch("/api/team/entra/status", { credentials: "include" });
      if (!res.ok) return { configured: false };
      return res.json();
    },
  });

  const searchEntraUsers = useCallback(async (query: string) => {
    if (query.length < 2) {
      setEntraSearchResults([]);
      return;
    }
    setIsSearching(true);
    try {
      const res = await fetch(`/api/team/entra/search?q=${encodeURIComponent(query)}`, {
        credentials: "include",
      });
      if (!res.ok) {
        const data = await res.json();
        throw new Error(data.error || "Search failed");
      }
      const users = await res.json();
      setEntraSearchResults(users);
    } catch (error: any) {
      toast.error(error.message);
      setEntraSearchResults([]);
    } finally {
      setIsSearching(false);
    }
  }, []);

  useEffect(() => {
    const timer = setTimeout(() => {
      if (entraSearchQuery.length >= 2) {
        searchEntraUsers(entraSearchQuery);
      } else {
        setEntraSearchResults([]);
      }
    }, 300);
    return () => clearTimeout(timer);
  }, [entraSearchQuery, searchEntraUsers]);

  const provisionEntraUserMutation = useMutation({
    mutationFn: async (entraUser: EntraUser) => {
      const res = await fetch("/api/team/entra/provision", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({
          entraUserId: entraUser.id,
          email: entraUser.mail || entraUser.userPrincipalName,
          displayName: entraUser.displayName,
          jobTitle: entraUser.jobTitle,
          role: entraRole,
          sendWelcomeEmail,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Failed to provision user");
      }
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ["/api/users"] });
      setEntraOpen(false);
      setEntraSearchQuery("");
      setEntraSearchResults([]);
      setSelectedEntraUser(null);
      setEntraRole("Standard User");
      setSendWelcomeEmail(true);
      toast.success("User added successfully");
    },
    onError: (error: Error) => {
      toast.error(error.message);
    },
  });

  const getRoleIcon = (role: string) => {
    switch (role) {
      case "Global Admin":
        return <Crown size={14} className="text-yellow-500" />;
      case "Domain Admin":
        return <Shield size={14} className="text-primary" />;
      case "Analyst":
        return <PenLine size={14} className="text-blue-500" />;
      default:
        return <User size={14} className="text-muted-foreground" />;
    }
  };

  const getRoleBadgeVariant = (role: string) => {
    switch (role) {
      case "Global Admin":
        return "default";
      case "Domain Admin":
        return "secondary";
      case "Analyst":
        return "secondary";
      default:
        return "outline";
    }
  };

  if (currentUser && !isAdminUser) {
    return (
      <AppLayout>
        <div className="flex flex-col items-center justify-center min-h-[60vh] text-center gap-4" data-testid="access-denied-users">
          <Shield className="w-12 h-12 text-muted-foreground" />
          <h1 className="text-2xl font-bold tracking-tight">Access Restricted</h1>
          <p className="text-muted-foreground max-w-sm">
            User management is only available to administrators. Contact your Domain Admin if you need to manage team members.
          </p>
        </div>
      </AppLayout>
    );
  }

  if (isLoading) {
    return (
      <AppLayout>
        <div className="flex items-center justify-center h-64">
          <p className="text-muted-foreground">Loading users...</p>
        </div>
      </AppLayout>
    );
  }

  if (error) {
    return (
      <AppLayout>
        <div className="flex flex-col items-center justify-center h-64">
          <p className="text-destructive mb-2">{(error as Error).message}</p>
          <p className="text-muted-foreground text-sm">Only admins can access user management.</p>
        </div>
      </AppLayout>
    );
  }

  return (
    <AppLayout>
      <div className="mb-8 flex justify-between items-center">
        <div>
           <h1 className="text-3xl font-bold tracking-tight mb-2">User Management</h1>
           <p className="text-muted-foreground">Manage access and roles for your workspace.</p>
        </div>
        <div className="flex gap-2">
          {entraStatus?.configured && (
            <Button 
              variant="outline" 
              onClick={() => setEntraOpen(true)}
              data-testid="button-add-from-entra"
            >
              <Building2 className="w-4 h-4 mr-2" /> Add from Entra ID
            </Button>
          )}
          <Dialog open={inviteOpen} onOpenChange={setInviteOpen}>
            <DialogTrigger asChild>
              <Button data-testid="button-invite-user">
                <Plus className="w-4 h-4 mr-2" /> Invite User
              </Button>
            </DialogTrigger>
            <DialogContent>
              <DialogHeader>
                <DialogTitle>Invite Team Member</DialogTitle>
                <DialogDescription>
                  Send an invitation to add a new member to your team.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4 py-4">
                <div className="space-y-2">
                  <Label>Email Address</Label>
                  <Input
                    type="email"
                    placeholder="colleague@company.com"
                    value={inviteEmail}
                    onChange={(e) => setInviteEmail(e.target.value)}
                    data-testid="input-invite-email"
                  />
                </div>
                <div className="space-y-2">
                  {(() => {
                    const seatsFull = seatUsage?.stripeSeatsManaged
                      ? seatUsage.totalUsed >= seatUsage.seatCount
                      : false;
                    const readWriteFull = !seatUsage?.stripeSeatsManaged && seatUsage != null
                      ? seatUsage.readWriteCount >= seatUsage.readWriteUserLimit
                      : false;
                    const adminFull = !seatUsage?.stripeSeatsManaged && seatUsage != null
                      ? seatUsage.adminCount >= seatUsage.adminUserLimit
                      : false;

                    const readWriteIsInviteRole = inviteRole === "Standard User" || inviteRole === "Analyst";
                    const adminIsInviteRole = inviteRole === "Domain Admin";
                    // A full subscription isn't about the role: sending offers to add a seat.
                    const currentRoleFull =
                      (readWriteIsInviteRole && readWriteFull) ||
                      (adminIsInviteRole && adminFull);

                    const roleTip = seatsFull
                      ? `All seats are taken (${seatUsage?.totalUsed}/${seatUsage?.seatCount}). Sending the invite offers to add a seat to your subscription.`
                      : readWriteFull && adminFull
                        ? `Read-write seats (${seatUsage?.readWriteCount}/${seatUsage?.readWriteUserLimit}) and admin seats (${seatUsage?.adminCount}/${seatUsage?.adminUserLimit}) are both full. Upgrade to add more.`
                        : readWriteFull
                          ? `Read-write seats are full (${seatUsage?.readWriteCount}/${seatUsage?.readWriteUserLimit}). Standard User and Analyst are unavailable. Upgrade to add more.`
                          : adminFull
                            ? `Admin seats are full (${seatUsage?.adminCount}/${seatUsage?.adminUserLimit}). Domain Admin is unavailable. Upgrade to add more.`
                            : null;

                    const anyFull = seatsFull || readWriteFull || adminFull;

                    return (
                      <>
                        <div className="flex items-center gap-1.5">
                          <Label>Role</Label>
                          {anyFull && roleTip && (
                            <TooltipProvider>
                              <Tooltip>
                                <TooltipTrigger asChild>
                                  <span
                                    className="inline-flex cursor-default"
                                    tabIndex={0}
                                    aria-label="Seat limit information"
                                    data-testid="role-limit-info-icon"
                                  >
                                    <Info className="h-3.5 w-3.5 text-muted-foreground hover:text-foreground transition-colors" />
                                  </span>
                                </TooltipTrigger>
                                <TooltipContent side="right" className="max-w-[240px] text-center">
                                  {roleTip}
                                </TooltipContent>
                              </Tooltip>
                            </TooltipProvider>
                          )}
                        </div>
                        <Select value={inviteRole} onValueChange={setInviteRole}>
                          <SelectTrigger data-testid="select-invite-role" className={currentRoleFull ? "border-destructive/50" : ""}>
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            <SelectItem
                              value="Standard User"
                              disabled={readWriteFull}
                            >
                              Standard User
                            </SelectItem>
                            <SelectItem
                              value="Analyst"
                              disabled={readWriteFull}
                            >
                              Analyst
                            </SelectItem>
                            <SelectItem
                              value="Domain Admin"
                              disabled={adminFull}
                            >
                              Domain Admin
                            </SelectItem>
                          </SelectContent>
                        </Select>
                      </>
                    );
                  })()}
                  {seatUsage && (
                    <div className="space-y-1 pt-1" data-testid="seat-usage-info">
                      {seatUsage.stripeSeatsManaged ? (
                        <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                          {seatUsage.totalUsed >= seatUsage.seatCount ? (
                            <AlertCircle className="h-3 w-3 text-destructive shrink-0" />
                          ) : null}
                          <span
                            className={seatUsage.totalUsed >= seatUsage.seatCount ? "text-destructive font-medium" : ""}
                            data-testid="seat-usage-total"
                          >
                            {seatUsage.totalUsed}/{seatUsage.seatCount} seats used
                            {seatUsage.totalUsed >= seatUsage.seatCount && " — sending offers to add a seat"}
                          </span>
                        </div>
                      ) : (
                        <>
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            {seatUsage.readWriteCount >= seatUsage.readWriteUserLimit ? (
                              <AlertCircle className="h-3 w-3 text-destructive shrink-0" />
                            ) : null}
                            <span
                              className={seatUsage.readWriteCount >= seatUsage.readWriteUserLimit ? "text-destructive font-medium" : ""}
                              data-testid="seat-usage-readwrite"
                            >
                              {seatUsage.readWriteCount}/{seatUsage.readWriteUserLimit} read-write seats used
                              {seatUsage.readWriteCount >= seatUsage.readWriteUserLimit && " — upgrade to add more"}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                            {seatUsage.adminCount >= seatUsage.adminUserLimit ? (
                              <AlertCircle className="h-3 w-3 text-destructive shrink-0" />
                            ) : null}
                            <span
                              className={seatUsage.adminCount >= seatUsage.adminUserLimit ? "text-destructive font-medium" : ""}
                              data-testid="seat-usage-admin"
                            >
                              {seatUsage.adminCount}/{seatUsage.adminUserLimit} admin seat{seatUsage.adminUserLimit !== 1 ? "s" : ""} used
                              {seatUsage.adminCount >= seatUsage.adminUserLimit && " — upgrade to add more"}
                            </span>
                          </div>
                        </>
                      )}
                    </div>
                  )}
                </div>
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setInviteOpen(false)}>
                  Cancel
                </Button>
                <Button
                  onClick={() => sendInviteMutation.mutate()}
                  disabled={!inviteEmail || sendInviteMutation.isPending || (() => {
                    if (!seatUsage) return false;
                    // A full subscription can buy a seat as part of sending.
                    if (seatUsage.stripeSeatsManaged) return false;
                    const rw = inviteRole === "Standard User" || inviteRole === "Analyst";
                    const admin = inviteRole === "Domain Admin";
                    return (rw && seatUsage.readWriteCount >= seatUsage.readWriteUserLimit) ||
                           (admin && seatUsage.adminCount >= seatUsage.adminUserLimit);
                  })()}
                  data-testid="button-send-invite"
                >
                  {sendInviteMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
                  <Mail className="h-4 w-4 mr-2" />
                  {seatUsage?.stripeSeatsManaged && seatUsage.totalUsed >= seatUsage.seatCount ? "Add seat & send invite" : "Send Invite"}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        </div>
      </div>

      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <div>
              <CardTitle>Team Members</CardTitle>
              <CardDescription>
                {filteredUsers.length} user{filteredUsers.length !== 1 ? 's' : ''}{tenantFilter !== "all" ? " in selected organization" : " total"}.
              </CardDescription>
            </div>
            {isGlobalAdmin && accessibleTenants.length > 0 && (
              <div className="flex items-center gap-2">
                <Filter className="w-4 h-4 text-muted-foreground" />
                <Select value={tenantFilter} onValueChange={setTenantFilter}>
                  <SelectTrigger className="w-[200px]" data-testid="select-tenant-filter">
                    <SelectValue placeholder="Filter by organization" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Organizations</SelectItem>
                    {accessibleTenants.map((tenant) => (
                      <SelectItem key={tenant.id} value={tenant.domain}>
                        {tenant.name || tenant.domain}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>
        </CardHeader>
        <CardContent>
          {selectedUsers.length > 0 && (
            <div className="mb-4 flex items-center justify-between rounded-md border border-border bg-muted/40 px-4 py-2" data-testid="bulk-actions-users">
              <span className="text-sm">
                {selectedUsers.length} selected
              </span>
              <div className="flex gap-2">
                <Button variant="ghost" size="sm" onClick={() => setSelectedIds(new Set())} data-testid="button-clear-user-selection">
                  Clear
                </Button>
                <Button size="sm" variant="outline" onClick={() => setExpiryTargets(selectedUsers)} data-testid="button-bulk-require-password-change">
                  <KeyRound className="h-4 w-4 mr-2" />
                  Require password change
                </Button>
              </div>
            </div>
          )}
          {filteredUsers.length === 0 ? (
            <p className="text-center text-muted-foreground py-8">
              {tenantFilter !== "all" ? "No users found in this organization." : "No users found."}
            </p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox
                      checked={allSelectableSelected ? true : selectedUsers.length > 0 ? "indeterminate" : false}
                      onCheckedChange={(checked) =>
                        setSelectedIds(checked === true ? new Set(selectableUsers.map((u: any) => u.id)) : new Set())
                      }
                      disabled={selectableUsers.length === 0}
                      aria-label="Select all users with Orbit passwords"
                      data-testid="checkbox-select-all-users"
                    />
                  </TableHead>
                  <TableHead>User</TableHead>
                  <TableHead>Role</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Password</TableHead>
                  <TableHead>Company</TableHead>
                  <TableHead>Joined</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {filteredUsers.map((user: any) => (
                  <TableRow key={user.id} className={user.id === currentUser?.id ? "bg-primary/5" : ""}>
                    <TableCell>
                      {canRequirePasswordChange(user) ? (
                        <Checkbox
                          checked={selectedIds.has(user.id)}
                          onCheckedChange={(checked) => toggleSelected(user.id, checked === true)}
                          aria-label={`Select ${user.name || user.email}`}
                          data-testid={`checkbox-select-user-${user.id}`}
                        />
                      ) : (
                        <TooltipProvider>
                          <Tooltip>
                            <TooltipTrigger asChild>
                              <span className="inline-flex" tabIndex={0}>
                                <Checkbox disabled aria-label="Not selectable" data-testid={`checkbox-select-user-${user.id}`} />
                              </span>
                            </TooltipTrigger>
                            <TooltipContent side="right" className="max-w-[240px]">
                              {user.id === currentUser?.id
                                ? "Change your own password in Settings → Account."
                                : "Signs in with Microsoft or Google SSO. Orbit holds no password for this account."}
                            </TooltipContent>
                          </Tooltip>
                        </TooltipProvider>
                      )}
                    </TableCell>
                    <TableCell className="font-medium">
                      <div className="flex items-center gap-3">
                        <Avatar>
                          <AvatarFallback className="bg-primary/10 text-primary">
                            {user.avatar || user.name?.charAt(0) || "?"}
                          </AvatarFallback>
                        </Avatar>
                        <div>
                          <div className="font-semibold flex items-center gap-2">
                            {user.name}
                            {user.id === currentUser?.id && (
                              <Badge variant="outline" className="text-xs">You</Badge>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground">{user.email}</div>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {getRoleIcon(user.role)}
                        <Badge variant={getRoleBadgeVariant(user.role)}>
                          {user.role}
                        </Badge>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant={user.emailVerified ? "default" : "secondary"} className={user.emailVerified ? "bg-green-600" : "bg-amber-600"}>
                        {user.emailVerified ? "Verified" : "Unverified"}
                      </Badge>
                    </TableCell>
                    <TableCell>{renderPasswordStatus(user)}</TableCell>
                    <TableCell className="text-muted-foreground">{user.company || "-"}</TableCell>
                    <TableCell className="text-muted-foreground">
                      {user.createdAt ? new Date(user.createdAt).toLocaleDateString() : "-"}
                    </TableCell>
                    <TableCell className="text-right">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="icon">
                            <MoreHorizontal className="w-4 h-4" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end">
                          <DropdownMenuItem
                            onClick={() => {
                              setSelectedUser(user);
                              setNewRole(user.role === "Global Admin" ? "Domain Admin" : user.role);
                              setEditRoleOpen(true);
                            }}
                            disabled={user.role === "Global Admin" || user.id === currentUser?.id}
                            data-testid={`button-edit-role-${user.id}`}
                          >
                            Edit Role
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => {
                              toggleVerificationMutation.mutate({
                                userId: user.id,
                                emailVerified: !user.emailVerified,
                              });
                            }}
                            disabled={user.id === currentUser?.id}
                            data-testid={`button-toggle-verify-${user.id}`}
                          >
                            {user.emailVerified ? "Mark as Unverified" : "Mark as Verified"}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            onClick={() => setExpiryTargets([user])}
                            disabled={!canRequirePasswordChange(user)}
                            data-testid={`button-require-password-change-${user.id}`}
                          >
                            {hasOrbitPassword(user) ? "Require password change" : "Require password change (SSO, not applicable)"}
                          </DropdownMenuItem>
                          <DropdownMenuItem
                            className="text-destructive"
                            onClick={() => {
                              setSelectedUser(user);
                              setRemoveConfirmOpen(true);
                            }}
                            disabled={user.role === "Global Admin" || user.id === currentUser?.id}
                            data-testid={`button-remove-user-${user.id}`}
                          >
                            Remove User
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>

      <Dialog open={expiryTargets !== null} onOpenChange={(open) => { if (!open) setExpiryTargets(null); }}>
        <DialogContent data-testid="dialog-require-password-change">
          <DialogHeader>
            <DialogTitle>Require a password change</DialogTitle>
            <DialogDescription>
              {expiryTargets?.length === 1
                ? `${expiryTargets[0].name || expiryTargets[0].email} will be signed out now and must set a new password the next time they sign in.`
                : `${expiryTargets?.length ?? 0} people will be signed out now and must set a new password the next time they sign in.`}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-2 text-sm">
            {expiryTargets && expiryTargets.length > 1 && (
              <ul className="max-h-40 overflow-y-auto rounded-md border border-border p-2 text-muted-foreground" data-testid="list-password-change-targets">
                {expiryTargets.map((u: any) => (
                  <li key={u.id}>{u.name} <span className="text-xs">({u.email})</span></li>
                ))}
              </ul>
            )}
            <p className="text-muted-foreground">
              Their current sessions end immediately. Let them know directly — Orbit does not email them.
              Their new password must meet the current password rules.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setExpiryTargets(null)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => expiryTargets && requirePasswordChangeMutation.mutate(expiryTargets.map((u: any) => u.id))}
              disabled={requirePasswordChangeMutation.isPending || !expiryTargets?.length}
              data-testid="button-confirm-require-password-change"
            >
              {requirePasswordChangeMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Require password change{expiryTargets && expiryTargets.length > 1 ? ` (${expiryTargets.length})` : ""}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={editRoleOpen} onOpenChange={setEditRoleOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Edit User Role</DialogTitle>
            <DialogDescription>
              Change the role for {selectedUser?.name || selectedUser?.email}
            </DialogDescription>
          </DialogHeader>
          <div className="py-4">
            <Label>New Role</Label>
            <Select value={newRole} onValueChange={setNewRole}>
              <SelectTrigger data-testid="select-new-role">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="Standard User">Standard User</SelectItem>
                <SelectItem value="Analyst">Analyst</SelectItem>
                <SelectItem value="Domain Admin">Domain Admin</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setEditRoleOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (selectedUser) {
                  updateRoleMutation.mutate({ userId: selectedUser.id, role: newRole });
                }
              }}
              disabled={updateRoleMutation.isPending}
              data-testid="button-save-role"
            >
              {updateRoleMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Save Changes
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={removeConfirmOpen} onOpenChange={setRemoveConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove User</DialogTitle>
            <DialogDescription>
              Are you sure you want to remove {selectedUser?.name || selectedUser?.email} from your organization? This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setRemoveConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (selectedUser) {
                  removeUserMutation.mutate(selectedUser.id);
                }
              }}
              disabled={removeUserMutation.isPending}
              data-testid="button-confirm-remove"
            >
              {removeUserMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Remove User
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={entraOpen} onOpenChange={(open) => {
        setEntraOpen(open);
        if (!open) {
          setEntraSearchQuery("");
          setEntraSearchResults([]);
          setSelectedEntraUser(null);
          setEntraRole("Standard User");
          setSendWelcomeEmail(true);
        }
      }}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Add User from Entra ID</DialogTitle>
            <DialogDescription>
              Search your organization's directory and add users directly.
            </DialogDescription>
          </DialogHeader>
          
          <div className="space-y-4 py-4">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Search by name or email..."
                value={entraSearchQuery}
                onChange={(e) => setEntraSearchQuery(e.target.value)}
                className="pl-10"
                data-testid="input-entra-search"
              />
            </div>

            {isSearching && (
              <div className="flex justify-center py-4">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
              </div>
            )}

            {!isSearching && entraSearchResults.length > 0 && (
              <div className="border rounded-lg max-h-60 overflow-y-auto">
                {entraSearchResults.map((entraUser) => (
                  <div
                    key={entraUser.id}
                    className={`flex items-center gap-3 p-3 cursor-pointer hover:bg-muted/50 transition-colors ${
                      selectedEntraUser?.id === entraUser.id ? "bg-primary/10 border-l-2 border-primary" : ""
                    }`}
                    onClick={() => setSelectedEntraUser(entraUser)}
                    data-testid={`entra-user-${entraUser.id}`}
                  >
                    <Avatar>
                      <AvatarFallback className="bg-primary/10 text-primary">
                        {entraUser.displayName?.charAt(0) || "?"}
                      </AvatarFallback>
                    </Avatar>
                    <div className="flex-1 min-w-0">
                      <div className="font-medium truncate">{entraUser.displayName}</div>
                      <div className="text-sm text-muted-foreground truncate">
                        {entraUser.mail || entraUser.userPrincipalName}
                      </div>
                      {entraUser.jobTitle && (
                        <div className="text-xs text-muted-foreground truncate">
                          {entraUser.jobTitle}{entraUser.department && ` • ${entraUser.department}`}
                        </div>
                      )}
                    </div>
                    {selectedEntraUser?.id === entraUser.id && (
                      <Badge variant="secondary">Selected</Badge>
                    )}
                  </div>
                ))}
              </div>
            )}

            {!isSearching && entraSearchQuery.length >= 2 && entraSearchResults.length === 0 && (
              <div className="text-center py-4 text-muted-foreground">
                No users found matching "{entraSearchQuery}"
              </div>
            )}

            {entraSearchQuery.length > 0 && entraSearchQuery.length < 2 && (
              <div className="text-center py-2 text-sm text-muted-foreground">
                Type at least 2 characters to search
              </div>
            )}

            {selectedEntraUser && (
              <div className="space-y-4 border-t pt-4">
                <div className="flex items-center gap-3 p-3 bg-muted/30 rounded-lg">
                  <Avatar>
                    <AvatarFallback className="bg-primary/10 text-primary">
                      {selectedEntraUser.displayName?.charAt(0) || "?"}
                    </AvatarFallback>
                  </Avatar>
                  <div>
                    <div className="font-medium">{selectedEntraUser.displayName}</div>
                    <div className="text-sm text-muted-foreground">
                      {selectedEntraUser.mail || selectedEntraUser.userPrincipalName}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Role</Label>
                    <Select value={entraRole} onValueChange={setEntraRole}>
                      <SelectTrigger data-testid="select-entra-role">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="Standard User">Standard User</SelectItem>
                        <SelectItem value="Analyst">Analyst</SelectItem>
                        <SelectItem value="Domain Admin">Domain Admin</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div className="space-y-2">
                    <Label>Welcome Email</Label>
                    <div className="flex items-center gap-2 h-10">
                      <Switch
                        checked={sendWelcomeEmail}
                        onCheckedChange={setSendWelcomeEmail}
                        data-testid="switch-welcome-email"
                      />
                      <span className="text-sm text-muted-foreground">
                        {sendWelcomeEmail ? "Send welcome email" : "Skip email"}
                      </span>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setEntraOpen(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (selectedEntraUser) {
                  provisionEntraUserMutation.mutate(selectedEntraUser);
                }
              }}
              disabled={!selectedEntraUser || provisionEntraUserMutation.isPending}
              data-testid="button-add-entra-user"
            >
              {provisionEntraUserMutation.isPending && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              <UserPlus className="h-4 w-4 mr-2" />
              Add User
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </AppLayout>
  );
}
