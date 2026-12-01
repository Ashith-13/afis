import { useState } from "react";
import { Link } from "react-router-dom";
import { Mail, ArrowRight, AlertCircle, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { AuthShell, AUTH_INPUT_CLASS } from "@/components/layout/AuthShell";
import API from "@/api/axiosConfig";

export default function ForgotPassword() {
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<string | null>(null);

  const submit = async () => {
    if (loading) return;
    setError("");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setError("Please enter a valid email address.");
      return;
    }
    setLoading(true);
    try {
      const { data } = await API.post("/auth/forgot-password", { email: email.trim().toLowerCase() });
      // The server's message is the same whether or not the account exists, and says
      // plainly when no email service is configured.
      setResult(data.message);
    } catch (err) {
      const message = (err as { response?: { data?: { message?: string } } }).response?.data?.message;
      setError(message || "Could not submit the request. Please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell title="Reset Password" subtitle="We will send a single-use link that expires in 30 minutes.">
      {result ? (
        <div className="flex items-start gap-2.5 rounded-lg border border-primary/40 bg-primary/10 px-4 py-3 text-sm text-primary" role="status">
          <Info className="h-4 w-4 mt-0.5 shrink-0" />
          <span>{result}</span>
        </div>
      ) : (
        <>
          <div className="relative text-muted-foreground">
            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
            <Input
              placeholder="Email address"
              type="email"
              aria-label="Email address"
              className={AUTH_INPUT_CLASS}
              value={email}
              onChange={(e) => { setEmail(e.target.value); setError(""); }}
              onKeyDown={(e) => e.key === "Enter" && submit()}
              disabled={loading}
              autoComplete="email"
            />
          </div>
          {error && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}
          <Button className="w-full" size="lg" onClick={submit} disabled={loading || !email}>
            {loading ? "Sending..." : <>Send Reset Link <ArrowRight className="ml-2 h-4 w-4" /></>}
          </Button>
        </>
      )}
      <div className="pt-2 text-center text-sm text-muted-foreground border-t border-border">
        Remembered it?{" "}
        <Link to="/login" className="font-semibold text-primary hover:underline">Back to Sign In</Link>
      </div>
    </AuthShell>
  );
}
