import { useState } from "react";
import { useDispatch } from "react-redux";
import { cn } from "cn";
import { FcGoogle } from "react-icons/fc";
import { CheckCircle2, Eye, EyeOff, RefreshCcw } from "lucide-react";
import {
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  updateProfile as updateFirebaseProfile,
} from "firebase/auth";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { auth, googleProvider } from "@/firebase";
import { login } from "@/features/auth";
import { setUserData } from "@/redux/userSlice";

const FIREBASE_ERROR_MAP = {
  "auth/popup-closed-by-user": "Sign-in popup was closed before finishing.",
  "auth/popup-blocked":
    "Popup was blocked by your browser. Please allow popups for this site.",
  "auth/cancelled-popup-request": "Another sign-in popup is already open.",
  "auth/network-request-failed":
    "Network error. Please check your internet connection.",
  "auth/invalid-credential": "Incorrect email or password.",
  "auth/wrong-password": "Incorrect password.",
  "auth/user-not-found": "No account found with this email.",
  "auth/email-already-in-use":
    "An account already exists with this email. Try signing in.",
  "auth/weak-password": "Password must be at least 6 characters.",
  "auth/invalid-email": "Please enter a valid email address.",
  "auth/too-many-requests":
    "Too many attempts. Please wait a moment and try again.",
  "auth/operation-not-allowed":
    "Email/Password sign-in is not enabled in Firebase Console yet. Use Continue with Google or enable Email/Password in Firebase Auth.",
};

const formatAuthError = (err) => {
  const code = err?.code || "";
  if (FIREBASE_ERROR_MAP[code]) return FIREBASE_ERROR_MAP[code];
  return (
    err?.response?.data?.message ||
    err?.message ||
    "Authentication failed. Please try again."
  );
};

const fieldCls =
  "h-10 rounded-xl border border-white/10 bg-white/[0.04] text-sm text-white placeholder:text-zinc-500 focus-visible:border-white/25 focus-visible:ring-0";

export function LoginForm({ className, ...props }) {
  const dispatch = useDispatch();
  const [mode, setMode] = useState("signin"); // "signin" | "signup" | "reset"
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [loadingAction, setLoadingAction] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const switchMode = (nextMode) => {
    setMode(nextMode);
    setError("");
    setNotice("");
  };

  const handleGoogleLogin = async () => {
    setError("");
    setNotice("");
    setLoadingAction("google");
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const token = await result.user.getIdToken();
      const data = await login(token);
      dispatch(setUserData(data?.user || data));
    } catch (err) {
      if (err?.code !== "auth/popup-closed-by-user") {
        console.error("Google login error:", err);
      }
      setError(formatAuthError(err));
    } finally {
      setLoadingAction("");
    }
  };

  const handleEmailSubmit = async (e) => {
    e.preventDefault();
    setError("");
    setNotice("");

    const trimmedEmail = email.trim();
    if (!trimmedEmail) {
      setError("Please enter your email address.");
      return;
    }

    if (mode === "reset") {
      setLoadingAction("email");
      try {
        await sendPasswordResetEmail(auth, trimmedEmail);
        setNotice(
          "Password reset link sent! Check your inbox (and spam folder)."
        );
      } catch (err) {
        setError(formatAuthError(err));
      } finally {
        setLoadingAction("");
      }
      return;
    }

    if (password.length < 6) {
      setError("Password must be at least 6 characters.");
      return;
    }

    if (mode === "signup" && name.trim().length < 2) {
      setError("Please enter your full name (at least 2 characters).");
      return;
    }

    setLoadingAction("email");
    try {
      let credential;
      if (mode === "signup") {
        credential = await createUserWithEmailAndPassword(
          auth,
          trimmedEmail,
          password
        );
        await updateFirebaseProfile(credential.user, {
          displayName: name.trim(),
        }).catch(() => {});
        sendEmailVerification(credential.user).catch(() => {});
      } else {
        credential = await signInWithEmailAndPassword(
          auth,
          trimmedEmail,
          password
        );
      }

      const token = await credential.user.getIdToken(true);
      const data = await login(token, mode === "signup" ? name.trim() : undefined);
      dispatch(setUserData(data?.user || data));
    } catch (err) {
      console.error("Email auth error:", err);
      setError(formatAuthError(err));
    } finally {
      setLoadingAction("");
    }
  };

  const isBusy = Boolean(loadingAction);

  return (
    <div className={cn("flex flex-col gap-5", className)} {...props}>
      <Card className="border-0 bg-transparent shadow-none">
        <CardHeader className="space-y-2 pb-4 text-center">
          <CardTitle className="text-2xl font-semibold tracking-tight text-white">
            {mode === "signup"
              ? "Create your account"
              : mode === "reset"
                ? "Reset password"
                : "Welcome to Automate AI"}
          </CardTitle>
          <CardDescription className="text-sm text-zinc-400">
            {mode === "signup"
              ? "Start building and managing your AI agents"
              : mode === "reset"
                ? "We'll email you a link to reset your password"
                : "Sign in to build and manage your AI agents"}
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-5 pt-0">
          {mode !== "reset" && (
            <>
              <Button
                onClick={handleGoogleLogin}
                disabled={isBusy}
                variant="outline"
                type="button"
                className="h-11 w-full gap-3 rounded-xl border border-white/15 bg-white/[0.04] text-sm font-medium text-white transition hover:border-violet-400/50 hover:bg-white/[0.08] hover:text-white"
              >
                {loadingAction === "google" ? (
                  <RefreshCcw size={15} className="animate-spin" />
                ) : (
                  <FcGoogle />
                )}
                {loadingAction === "google"
                  ? "Connecting to Google..."
                  : "Continue with Google"}
              </Button>

              <div className="flex items-center gap-3 text-[11px] uppercase tracking-wider text-zinc-500">
                <span className="h-px flex-1 bg-white/10" />
                <span>or with email</span>
                <span className="h-px flex-1 bg-white/10" />
              </div>
            </>
          )}

          <form onSubmit={handleEmailSubmit} className="space-y-3.5">
            {mode === "signup" && (
              <div>
                <label
                  htmlFor="auth-name"
                  className="mb-1.5 block text-xs font-medium text-zinc-300"
                >
                  Full name
                </label>
                <Input
                  id="auth-name"
                  type="text"
                  autoComplete="name"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Anmol Kumar"
                  required
                  className={fieldCls}
                />
              </div>
            )}

            <div>
              <label
                htmlFor="auth-email"
                className="mb-1.5 block text-xs font-medium text-zinc-300"
              >
                Email
              </label>
              <Input
                id="auth-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                required
                className={fieldCls}
              />
            </div>

            {mode !== "reset" && (
              <div>
                <div className="mb-1.5 flex items-center justify-between">
                  <label
                    htmlFor="auth-password"
                    className="text-xs font-medium text-zinc-300"
                  >
                    Password
                  </label>
                  {mode === "signin" && (
                    <button
                      type="button"
                      onClick={() => switchMode("reset")}
                      className="text-[11px] text-violet-300 transition hover:text-violet-200"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Input
                    id="auth-password"
                    type={showPassword ? "text" : "password"}
                    autoComplete={
                      mode === "signup" ? "new-password" : "current-password"
                    }
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    required
                    minLength={6}
                    className={`${fieldCls} pr-10`}
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((prev) => !prev)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-zinc-500 transition hover:text-zinc-200"
                  >
                    {showPassword ? <EyeOff size={15} /> : <Eye size={15} />}
                  </button>
                </div>
              </div>
            )}

            {error && (
              <p
                role="alert"
                className="rounded-xl border border-red-500/20 bg-red-500/[0.08] px-3 py-2 text-xs leading-5 text-red-300"
              >
                {error}
              </p>
            )}

            {notice && (
              <p
                role="status"
                className="flex items-start gap-2 rounded-xl border border-emerald-400/20 bg-emerald-500/10 px-3 py-2 text-xs leading-5 text-emerald-200"
              >
                <CheckCircle2 size={15} className="mt-0.5 shrink-0" />
                <span>{notice}</span>
              </p>
            )}

            <Button
              type="submit"
              disabled={isBusy}
              className="h-10 w-full gap-2 rounded-xl bg-white text-xs font-medium text-zinc-900 hover:bg-zinc-200 disabled:opacity-60"
            >
              {loadingAction === "email" && (
                <RefreshCcw size={14} className="animate-spin" />
              )}
              {mode === "signup"
                ? loadingAction === "email"
                  ? "Creating account..."
                  : "Create account"
                : mode === "reset"
                  ? loadingAction === "email"
                    ? "Sending link..."
                    : "Send reset link"
                  : loadingAction === "email"
                    ? "Signing in..."
                    : "Sign in"}
            </Button>
          </form>

          <p className="text-center text-xs text-zinc-400">
            {mode === "signin" ? (
              <>
                New here?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("signup")}
                  className="font-medium text-white underline underline-offset-4 hover:text-violet-200"
                >
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => switchMode("signin")}
                  className="font-medium text-white underline underline-offset-4 hover:text-violet-200"
                >
                  Back to sign in
                </button>
              </>
            )}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
