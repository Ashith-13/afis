import { useState, useEffect } from "react";
import { motion, AnimatePresence } from "framer-motion";
import { Factory, Train, Eye, EyeOff, ArrowRight, Lock, Mail, AlertCircle, CheckCircle2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NetworkMap } from "@/components/shared/NetworkMap";
import { useNavigate, useLocation, Link } from "react-router-dom";
import API from "@/api/axiosConfig";

type Role = "industry" | "operator" | null;

/** First screen for railway operators: the incoming industrial request inbox. */
const OPERATOR_HOME = "/operations/approvals";

export default function Login() {
  const location = useLocation();
  const navigate = useNavigate();

  const [selectedRole, setSelectedRole] = useState<Role>(
    (location.state as any)?.registered ? "industry" : null
  );
  const [email, setEmail] = useState((location.state as any)?.email || "");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const verifiedFromEmail = new URLSearchParams(location.search).get("verified") === "true";
  const registrationMessage = (location.state as any)?.message ||
    ((location.state as any)?.registered ? "Account created successfully! Please sign in with your industrial credentials." : null) ||
    (verifiedFromEmail ? "Email address verified. You can now sign in." : null);

  useEffect(() => {
    if ((location.state as any)?.email) {
      setEmail((location.state as any).email);
      setSelectedRole("industry");
    }
  }, [location.state]);

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  const handleLogin = async () => {
    if (loading) return;
    setError("");

    if (!email.trim()) {
      setError("Email address is required.");
      return;
    }
    if (!emailRegex.test(email.trim())) {
      setError("Please enter a valid email address (e.g. name@company.com).");
      return;
    }
    if (!password.trim()) {
      setError("Password is required.");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }

    setLoading(true);
    try {
      const { data } = await API.post("/auth/login", {
        email: email.trim().toLowerCase(),
        password,
      });

      const user = data.data.user;

      if (selectedRole) {
        const roleMatches =
          user.role === selectedRole ||
          (user.role === "admin" && selectedRole === "operator");

        if (!roleMatches) {
          setError(`This account is registered as a "${user.role}" account. Please select the correct portal role.`);
          return;
        }
      }

      localStorage.setItem("afis_token", data.data.accessToken);
      localStorage.setItem("afis_user", JSON.stringify(data.data.user));

      // Operators land on the incoming-request inbox; the Operations Dashboard stays in the sidebar.
      navigate(
        user.role === "operator" || user.role === "admin"
          ? OPERATOR_HOME
          : "/industry"
      );
    } catch (err: any) {
      if (!err.response) {
        setError("Cannot reach server. Make sure the backend is running on port 5001.");
      } else if (err.response.status === 401) {
        setError("Invalid email or password. Please try again.");
      } else if (err.response.status === 423) {
        setError(err.response.data?.message || "Account is temporarily locked due to consecutive failed logins. Please try again later.");
      } else {
        setError(err.response.data?.message || "Login failed. Please try again.");
      }
    } finally {
      setLoading(false);
    }
  };

  const handleDemo = async (role: Role) => {
    if (!role || loading) return;
    setError("");
    setLoading(true);
    const creds = {
      industry: { email: "industry@afis.com", password: "industry123" },
      operator: { email: "operator@afis.com", password: "operator123" },
    };
    try {
      const { data } = await API.post("/auth/login", creds[role]);
      localStorage.setItem("afis_token", data.data.accessToken);
      localStorage.setItem("afis_user", JSON.stringify(data.data.user));
      navigate(role === "operator" ? OPERATOR_HOME : "/industry");
    } catch (err: any) {
      if (!err.response) {
        setError("Backend not running. Start it: cd afis-backend && npm run dev");
      } else {
        setError("Demo login failed. Please verify demo user seed data.");
      }
    } finally {
      setLoading(false);
    }
  };

  const roles = [
    { id: "industry" as const, icon: Factory, label: "Industry User", desc: "Book & Track Freight" },
    { id: "operator" as const, icon: Train, label: "Railway Operator", desc: "Manage & Optimize Network" },
  ];

  return (
    <div className="flex min-h-svh dark">
      {/* Left - Animated Map */}
      <div className="hidden lg:flex lg:w-[60%] relative bg-background overflow-hidden">
        <div className="absolute inset-0">
          <NetworkMap dark animated showLabels />
        </div>
        <div className="absolute inset-0 bg-gradient-to-r from-background/80 via-transparent to-background/40" />
        <div className="relative z-10 flex flex-col justify-end p-12">
          <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.3 }}>
            <div className="flex items-center gap-2 mb-4">
              <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-primary/10 border border-primary/20 text-primary text-xs font-medium">
                AFIS 2.0 • Autonomous Freight Platform
              </span>
            </div>
            <h1 className="text-4xl font-bold text-foreground leading-tight">
              Autonomous Freight<br />Intelligence System
            </h1>
            <p className="mt-3 text-muted-foreground text-sm max-w-md">
              AI-driven railway logistics platform for autonomous network orchestration and freight optimization.
            </p>
          </motion.div>
        </div>
      </div>

      {/* Right - Login Form */}
      <div className="flex-1 flex items-center justify-center p-8 bg-card">
        <motion.div
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          transition={{ duration: 0.5, ease: [0.2, 0, 0, 1] }}
          className="w-full max-w-md space-y-7"
        >
          <div>
            <h2 className="text-2xl font-bold text-card-foreground">Sign In</h2>
            <p className="mt-1 text-sm text-muted-foreground">Access AFIS 2.0 Command & Logistics Platform</p>
          </div>

          {/* Registration Success Banner */}
          {registrationMessage && (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              className="flex items-start gap-2.5 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-400"
            >
              <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0 text-emerald-400" />
              <span>{registrationMessage}</span>
            </motion.div>
          )}

          {/* Role Selection */}
          <div className="space-y-3">
            <label className="text-xs font-semibold tracking-wider uppercase text-muted-foreground">
              Select Role
            </label>
            <div className="flex gap-3">
              {roles.map((role) => (
                <motion.button
                  key={role.id}
                  type="button"
                  whileHover={{ y: -2 }}
                  whileTap={{ scale: 0.98 }}
                  onClick={() => { setSelectedRole(role.id); setError(""); }}
                  className={`flex-1 p-4 rounded-xl border-2 transition-all duration-200 text-left ${
                    selectedRole === role.id
                      ? "border-primary bg-primary/10 glow-primary"
                      : "border-border hover:border-muted-foreground/30"
                  }`}
                >
                  <role.icon className={`h-6 w-6 mb-2 ${selectedRole === role.id ? "text-primary" : "text-muted-foreground"}`} />
                  <div className="text-sm font-semibold text-card-foreground">{role.label}</div>
                  <div className="text-xs text-muted-foreground mt-0.5">{role.desc}</div>
                </motion.button>
              ))}
            </div>
          </div>

          {/* Inputs */}
          <div className="space-y-4 text-muted-foreground">
            <div className="relative">
              <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Email address"
                type="email"
                className="pl-10 text-muted-foreground placeholder:text-muted-foreground/50 selection:bg-primary/30 selection:text-muted-foreground autofill:shadow-[inset_0_0_0px_1000px_hsl(var(--background))] autofill:[-webkit-text-fill-color:hsl(var(--muted-foreground))] [color-scheme:dark]"
                value={email}
                onChange={(e) => { setEmail(e.target.value); setError(""); }}
                onKeyDown={(e) => e.key === "Enter" && handleLogin()}
                disabled={loading}
                autoComplete="email"
              />
            </div>
            <div className="relative">
              <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
              <Input
                placeholder="Password"
                type={showPassword ? "text" : "password"}
                className="pl-10 pr-10 text-muted-foreground placeholder:text-muted-foreground/50 selection:bg-primary/30 selection:text-muted-foreground autofill:shadow-[inset_0_0_0px_1000px_hsl(var(--background))] autofill:[-webkit-text-fill-color:hsl(var(--muted-foreground))] [color-scheme:dark]"
                value={password}
                onChange={(e) => { setPassword(e.target.value); setError(""); }}
                onKeyDown={(e) => e.key === "Enter" && handleLogin()}
                disabled={loading}
                autoComplete="current-password"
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
            <div className="text-right text-xs">
              <Link to="/forgot-password" className="text-primary hover:underline">Forgot password?</Link>
            </div>
          </div>

          {/* Error */}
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

          {/* Buttons */}
          <div className="space-y-3">
            <Button
              className="w-full"
              size="lg"
              onClick={handleLogin}
              disabled={loading || !email || !password}
            >
              {loading ? (
                <span className="flex items-center gap-2">
                  <svg className="animate-spin h-4 w-4" fill="none" viewBox="0 0 24 24">
                    <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"/>
                    <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8v8z"/>
                  </svg>
                  Signing in...
                </span>
              ) : (
                <>Sign In <ArrowRight className="ml-2 h-4 w-4" /></>
              )}
            </Button>
          </div>

          {/* Link to Sign Up */}
          <div className="pt-2 text-center text-sm text-muted-foreground border-t border-border">
            New industrial customer?{" "}
            <Link
              to="/register"
              className="font-semibold text-primary hover:underline transition-colors inline-flex items-center gap-1"
            >
              Create Account
            </Link>
          </div>
        </motion.div>
      </div>
    </div>
  );
}