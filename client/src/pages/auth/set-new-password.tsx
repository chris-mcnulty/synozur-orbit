import React, { useState } from "react";
import { Redirect, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card";
import { Eye, EyeOff, KeyRound, Loader2 } from "lucide-react";
import { useUser } from "@/lib/userContext";
import { PasswordRequirements, passwordProblem } from "@/components/auth/PasswordRequirements";

/**
 * Forced "Set a new password" screen. An admin has required this user to
 * change their password; the server blocks every other page and API until
 * the change is made.
 */
export default function SetNewPasswordPage() {
  const { user, loading, logout, refetch } = useUser();
  const [, setLocation] = useLocation();
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [isSaving, setIsSaving] = useState(false);

  if (loading) return null;
  if (!user) return <Redirect to="/auth/signin" />;
  if (!user.passwordChangeRequired) return <Redirect to="/app" />;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError("");
    const problem = passwordProblem(password);
    if (problem) {
      setError(problem);
      return;
    }
    if (password !== confirmPassword) {
      setError("The two passwords don't match.");
      return;
    }
    setIsSaving(true);
    try {
      const res = await fetch("/api/me/password/required-change", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "include",
        body: JSON.stringify({ newPassword: password }),
      });
      const data = await res.json().catch(() => ({}));
      if (res.status === 401) {
        setLocation("/auth/signin");
        return;
      }
      if (!res.ok) throw new Error(data.error || "Could not change your password");
      await refetch();
      setLocation("/app");
    } catch (err: any) {
      setError(err.message || "Something went wrong");
    } finally {
      setIsSaving(false);
    }
  };

  const handleSignOut = async () => {
    await logout();
    setLocation("/auth/signin");
  };

  return (
    <div className="min-h-screen flex items-center justify-center p-6 bg-background">
      <Card className="w-full max-w-md" data-testid="card-set-new-password">
        <CardHeader className="space-y-1">
          <div className="w-12 h-12 rounded-full bg-primary/10 flex items-center justify-center mb-2">
            <KeyRound className="w-6 h-6 text-primary" />
          </div>
          <CardTitle className="text-2xl font-bold">Set a new password</CardTitle>
          <CardDescription>
            Your administrator has asked you to choose a new password for {user.email} before you continue.
            It must be different from your current one.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="new-password">New password</Label>
              <div className="relative">
                <Input
                  id="new-password"
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  data-testid="input-new-password"
                />
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="absolute right-0 top-0 h-full px-3 hover:bg-transparent"
                  onClick={() => setShowPassword(!showPassword)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4 text-muted-foreground" /> : <Eye className="h-4 w-4 text-muted-foreground" />}
                </Button>
              </div>
              <PasswordRequirements password={password} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="confirm-new-password">Confirm new password</Label>
              <Input
                id="confirm-new-password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                required
                data-testid="input-confirm-new-password"
              />
            </div>
            {error && (
              <div className="text-sm text-destructive bg-destructive/10 p-3 rounded-md" data-testid="text-set-password-error">
                {error}
              </div>
            )}
            <Button type="submit" className="w-full" disabled={isSaving} data-testid="button-set-new-password">
              {isSaving && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
              {isSaving ? "Saving..." : "Save new password"}
            </Button>
          </form>
        </CardContent>
        <CardFooter>
          <Button variant="link" className="mx-auto text-muted-foreground" onClick={handleSignOut} data-testid="button-set-password-signout">
            Sign out
          </Button>
        </CardFooter>
      </Card>
    </div>
  );
}
