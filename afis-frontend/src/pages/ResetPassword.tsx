import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Lock, ArrowRight, AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthShell, AUTH_INPUT_CLASS } from "@/components/layout/AuthShell";
import API from "@/api/axiosConfig";

export default function ResetPassword() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token") || "";
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(token ? "" : "This reset link is incomplete. Request a new one.");

  const submit = async () => {
    if (loading) return;
    setError("");
    if (password.length < 8) { setError("New password must be at least 8 characters."); return; }
    if (password !== confirm) { setError("Passwords do not match."); return; }
    setLoading(true);
    try {
      const { data } = await API.post("/auth/reset-password", { token, password });
      localStorage.removeItem("afis_token");
      localStorage.removeItem("afis_user");
      navigate("/login", { state: { message: data.message } });
    } catch (err) {
      const message = (err as { response?: { data?: { message?: string } } }).response?.data?.message;
      setError(message || "Could not reset the password. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Choose a New Password" subtitle="Signing in again will be required on every device.">
      <div className="space-y-4 text-muted-foreground">
        <div className="relative">
          <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input type="password" placeholder="New password (8+ characters)" aria-label="New password"
            className={AUTH_INPUT_CLASS} value={password} disabled={loading || !token}
            onChange={(e) => { setPassword(e.target.value); setError(""); }} autoComplete="new-password" />
        </div>
        <div className="relative">
          <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input type="password" placeholder="Confirm new password" aria-label="Confirm new password"
            className={AUTH_INPUT_CLASS} value={confirm} disabled={loading || !token}
            onChange={(e) => { setConfirm(e.target.value); setError(""); }}
            onKeyDown={(e) => e.key === "Enter" && submit()} autoComplete="new-password" />
        </div>
      </div>
      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      <Button className="w-full" size="lg" onClick={submit} disabled={loading || !token || !password || !confirm}>
        {loading ? "Saving..." : <>Set New Password <ArrowRight className="ml-2 h-4 w-4" /></>}
      </Button>
      <div className="pt-2 text-center text-sm text-muted-foreground border-t border-border">
        <Link to="/forgot-password" className="font-semibold text-primary hover:underline">Request a new link</Link>
      </div>
    </AuthShell>
  );
}
