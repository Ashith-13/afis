import { useEffect, useState } from "react";
import { motion, AnimatePresence } from "framer-motion";
import {
  Factory,
  Building2,
  User,
  Mail,
  Phone,
  Lock,
  Eye,
  EyeOff,
  ArrowRight,
  AlertCircle,
  CheckCircle2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NetworkMap } from "@/components/shared/NetworkMap";
import { useNavigate, Link, useSearchParams } from "react-router-dom";
import { toast } from "sonner";
import API from "@/api/axiosConfig";

export default function Register() {
  const [companyName, setCompanyName] = useState("");
  const [contactName, setContactName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");

  const [showPassword, setShowPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);

  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const navigate = useNavigate();

  // Invitation mode (?invite=<token>): the invitation fixes the company, email and role.
  const [searchParams] = useSearchParams();
  const inviteToken = searchParams.get("invite") || "";
  const [invite, setInvite] = useState<{ companyName: string; email: string; role: string } | null>(null);
  const [inviteError, setInviteError] = useState("");
  useEffect(() => {
    if (!inviteToken) return;
    API.get("/company/invitations/preview", { params: { token: inviteToken } })
      .then(({ data }) => {
        setInvite(data.data);
        setCompanyName(data.data.companyName);
        setEmail(data.data.email);
      })
      .catch((err) => setInviteError(err.response?.data?.message || "This invitation could not be verified."));
  }, [inviteToken]);

  // Email format regex: standard RFC 5322 approximation
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  // Basic phone sanity check: digits, optional leading +, min 7 digits
  const phoneRegex = /^[+]?[\d\s\-().]{7,20}$/;

  const getPasswordStrength = (pass: string) => {
    if (!pass) return { score: 0, label: "", color: "" };
    let score = 0;
    if (pass.length >= 6) score += 1;
    if (pass.length >= 8) score += 1;
    if (/[A-Z]/.test(pass) && /[a-z]/.test(pass)) score += 1;
    if (/\d/.test(pass)) score += 1;
    if (/[^A-Za-z0-9]/.test(pass)) score += 1;

    if (score <= 2) return { score: 1, label: "Weak", color: "bg-red-500 text-red-400" };
    if (score <= 3) return { score: 2, label: "Fair", color: "bg-amber-500 text-amber-400" };
    if (score <= 4) return { score: 3, label: "Good", color: "bg-blue-500 text-blue-400" };
    return { score: 4, label: "Strong", color: "bg-emerald-500 text-emerald-400" };
  };

  const strength = getPasswordStrength(password);

  const handleRegister = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (loading) return;
    setError("");

    // Field-level client validations
    if (!companyName.trim()) {
      setError("Company Name is required.");
      return;
    }
    if (!contactName.trim()) {
      setError("Contact Person Name is required.");
      return;
    }
    if (contactName.trim().length < 2) {
      setError("Contact Person Name must be at least 2 characters.");
      return;
    }
    if (!email.trim()) {
      setError("Business Email is required.");
      return;
    }
    if (!emailRegex.test(email.trim())) {
      setError("Please enter a valid business email address (e.g. name@company.com).");
      return;
    }
    if (phone.trim() && !phoneRegex.test(phone.trim())) {
      setError("Please enter a valid phone number (e.g. +91 98765 43210).");
      return;
    }
    if (!password) {
      setError("Password is required.");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters long.");
      return;
    }
    if (password !== confirmPassword) {
      setError("Passwords do not match. Please verify both password fields.");
      return;
    }

    setLoading(true);

    try {
      const payload = {
        companyName: companyName.trim(),
        contactName: contactName.trim(),
        email: email.trim().toLowerCase(),
        phone: phone.trim() || undefined,
        password,
        ...(invite ? { invitationToken: inviteToken } : {}),
      };

      const { data } = await API.post("/auth/register", payload);

      toast.success("Account created successfully!", {
        description: data?.message || `Welcome ${data?.data?.user?.name || contactName.trim()}.`,
      });

      // Redirect to Sign In with the server's own message (it says whether email verification is needed)
      navigate("/login", {
        state: {
          registered: true,
          email: email.trim().toLowerCase(),
          message: data?.message || "Account created. Verify your email address before signing in.",
        },
      });
    } catch (err: any) {
      if (!err.response) {
        setError("Cannot reach AFIS authentication server. Please ensure the backend is running.");
      } else if (err.response.status === 400) {
        const msg = err.response.data?.message || err.response.data?.error;
        if (msg && msg.toLowerCase().includes("email")) {
          setError("This email is already registered. Please sign in or use another email.");
        } else {
          setError(msg || "Validation failed. Please verify your details.");
        }
      } else {
        setError(err.response.data?.message || "Registration failed. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-svh dark bg-background">
      {/* Left - Animated Map & System Branding */}
      <div className="hidden lg:flex lg:w-[55%] relative bg-background overflow-hidden">
        <div className="absolute inset-0">
          <NetworkMap dark animated showLabels />
        </div>
        <div className="absolute inset-0 bg-gradient-to-r from-background/80 via-transparent to-background/40" />
        <div className="relative z-10 flex flex-col justify-end p-12">
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-xs font-medium mb-4">
              <Factory className="h-3.5 w-3.5" />
              <span>AFIS 2.0 Industry Freight Portal</span>
            </div>
            <h1 className="text-4xl font-bold text-foreground leading-tight">
              Autonomous Freight<br />Intelligence System
            </h1>
            <p className="mt-3 text-muted-foreground text-sm max-w-md">
              Register your enterprise for dynamic wagon allocation, real-time rake scheduling, and end-to-end multi-modal freight tracking.
            </p>
          </motion.div>
        </div>
      </div>

      {/* Right - Registration Form */}
      <div className="flex-1 flex items-center justify-center p-6 sm:p-10 bg-card overflow-y-auto">
        <motion.div
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.5, ease: [0.2, 0, 0, 1] }}
          className="w-full max-w-md space-y-6 py-4"
        >
          <div>
            <div className="inline-flex items-center gap-2 px-2.5 py-0.5 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 text-xs font-medium mb-2">
              <Factory className="h-3 w-3" />
              Industry Registration
            </div>
            <h2 className="text-2xl font-bold text-card-foreground">Create Industry Account</h2>
            <p className="mt-1 text-sm text-muted-foreground">
              Register your company to book and monitor railway freight shipments on AFIS 2.0
            </p>
          </div>

          {invite && (
            <div className="flex items-start gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400">
              <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" />
              <span>Joining <strong>{invite.companyName}</strong> as {invite.role}. Your email address is set by the invitation.</span>
            </div>
          )}
          {inviteError && (
            <div className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive">
              <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
              <span>{inviteError} You can still register a new company below.</span>
            </div>
          )}

          <form onSubmit={handleRegister} className="space-y-4">
            {/* Company Name */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold tracking-wider uppercase text-muted-foreground">
                Company / Enterprise Name <span className="text-destructive">*</span>
              </label>
              <div className="relative">
                <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="e.g. Tata Steel Ltd / Adani Logistics"
                  type="text"
                  className="pl-10 text-muted-foreground placeholder:text-muted-foreground/50 selection:bg-primary/30 selection:text-muted-foreground autofill:shadow-[inset_0_0_0px_1000px_hsl(var(--background))] autofill:[-webkit-text-fill-color:hsl(var(--muted-foreground))] [color-scheme:dark]"
                  value={companyName}
                  onChange={(e) => { setCompanyName(e.target.value); setError(""); }}
                  disabled={loading || Boolean(invite)}
                  autoComplete="organization"
                  required
                />
              </div>
            </div>

            {/* Contact Person Name */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold tracking-wider uppercase text-muted-foreground">
                Contact Person Name <span className="text-destructive">*</span>
              </label>
              <div className="relative">
                <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="e.g. Rajesh Kumar"
                  type="text"
                  className="pl-10 text-muted-foreground placeholder:text-muted-foreground/50 selection:bg-primary/30 selection:text-muted-foreground autofill:shadow-[inset_0_0_0px_1000px_hsl(var(--background))] autofill:[-webkit-text-fill-color:hsl(var(--muted-foreground))] [color-scheme:dark]"
                  value={contactName}
                  onChange={(e) => { setContactName(e.target.value); setError(""); }}
                  disabled={loading}
                  autoComplete="name"
                  required
                />
              </div>
            </div>

            {/* Business Email */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold tracking-wider uppercase text-muted-foreground">
                Business Email <span className="text-destructive">*</span>
              </label>
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="name@company.com"
                  type="email"
                  className="pl-10 text-muted-foreground placeholder:text-muted-foreground/50 selection:bg-primary/30 selection:text-muted-foreground autofill:shadow-[inset_0_0_0px_1000px_hsl(var(--background))] autofill:[-webkit-text-fill-color:hsl(var(--muted-foreground))] [color-scheme:dark]"
                  value={email}
                  onChange={(e) => { setEmail(e.target.value); setError(""); }}
                  disabled={loading || Boolean(invite)}
                  autoComplete="email"
                  required
                />
              </div>
            </div>

            {/* Phone Number */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold tracking-wider uppercase text-muted-foreground">
                Phone Number
              </label>
              <div className="relative">
                <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="+91 98765 43210"
                  type="tel"
                  className="pl-10 text-muted-foreground placeholder:text-muted-foreground/50 selection:bg-primary/30 selection:text-muted-foreground autofill:shadow-[inset_0_0_0px_1000px_hsl(var(--background))] autofill:[-webkit-text-fill-color:hsl(var(--muted-foreground))] [color-scheme:dark]"
                  value={phone}
                  onChange={(e) => { setPhone(e.target.value); setError(""); }}
                  disabled={loading}
                  autoComplete="tel"
                />
              </div>
            </div>

            {/* Password */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold tracking-wider uppercase text-muted-foreground">
                Password <span className="text-destructive">*</span>
              </label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="At least 6 characters"
                  type={showPassword ? "text" : "password"}
                  className="pl-10 pr-10 text-muted-foreground placeholder:text-muted-foreground/50 selection:bg-primary/30 selection:text-muted-foreground autofill:shadow-[inset_0_0_0px_1000px_hsl(var(--background))] autofill:[-webkit-text-fill-color:hsl(var(--muted-foreground))] [color-scheme:dark]"
                  value={password}
                  onChange={(e) => { setPassword(e.target.value); setError(""); }}
                  disabled={loading}
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors p-0.5"
                  tabIndex={-1}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>

              {/* Strength Indicator */}
              {password && (
                <div className="mt-1.5 flex items-center gap-2">
                  <div className="flex-1 h-1 bg-muted rounded-full overflow-hidden flex gap-0.5">
                    {[1, 2, 3, 4].map((step) => (
                      <div
                        key={step}
                        className={`flex-1 transition-all duration-300 ${
                          step <= strength.score ? strength.color.split(" ")[0] : "bg-muted-foreground/20"
                        }`}
                      />
                    ))}
                  </div>
                  <span className="text-[11px] font-medium text-muted-foreground">
                    {strength.label}
                  </span>
                </div>
              )}
            </div>

            {/* Confirm Password */}
            <div className="space-y-1.5">
              <label className="text-xs font-semibold tracking-wider uppercase text-muted-foreground">
                Confirm Password <span className="text-destructive">*</span>
              </label>
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Re-enter password"
                  type={showConfirmPassword ? "text" : "password"}
                  className="pl-10 pr-10 text-muted-foreground placeholder:text-muted-foreground/50 selection:bg-primary/30 selection:text-muted-foreground autofill:shadow-[inset_0_0_0px_1000px_hsl(var(--background))] autofill:[-webkit-text-fill-color:hsl(var(--muted-foreground))] [color-scheme:dark]"
                  value={confirmPassword}
                  onChange={(e) => { setConfirmPassword(e.target.value); setError(""); }}
                  disabled={loading}
                  autoComplete="new-password"
                  required
                />
                <button
                  type="button"
                  onClick={() => setShowConfirmPassword(!showConfirmPassword)}
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors p-0.5"
                  tabIndex={-1}
                  aria-label={showConfirmPassword ? "Hide confirm password" : "Show confirm password"}
                >
                  {showConfirmPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
              {confirmPassword && password !== confirmPassword && (
                <p className="text-[11px] text-destructive">Passwords do not match.</p>
              )}
              {confirmPassword && password === confirmPassword && (
                <p className="text-[11px] text-emerald-400 flex items-center gap-1">
                  <CheckCircle2 className="h-3 w-3" /> Passwords match
                </p>
              )}
            </div>

            {/* Error Banner */}
            <AnimatePresence>
              {error && (
                <motion.div
                  initial={{ opacity: 0, y: -6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  className="flex items-start gap-2 rounded-lg border border-destructive/40 bg-destructive/10 px-4 py-3 text-sm text-destructive"
                >
                  <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" />
                  <span>{error}</span>
                </motion.div>
              )}
            </AnimatePresence>

            {/* Submit Button */}
            <Button
              type="submit"
              className="w-full mt-2"
              size="lg"
              disabled={loading || !companyName || !contactName || !email || !password || !confirmPassword}
            >
              {loading ? (
                <span className="flex items-center gap-2">
                  <svg className="animate-spin h-4 w-4" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4" />
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z" />
                  </svg>
                  Creating Account...
                </span>
              ) : (
                <>
                  Create Industry Account <ArrowRight className="ml-2 h-4 w-4" />
                </>
              )}
            </Button>
          </form>

          {/* Footer - Link to Sign In */}
          <div className="pt-2 text-center text-sm text-muted-foreground border-t border-border">
            Already have an account?{" "}
            <Link
              to="/login"
              className="font-semibold text-primary hover:underline transition-colors inline-flex items-center gap-1"
            >
              Sign In
            </Link>
          </div>
        </motion.div>
      </div>
    </div>
  );
}
