import { cn } from "cn";
import { FcGoogle } from "react-icons/fc";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Field, FieldGroup } from "@/components/ui/field";
import { signInWithPopup } from "firebase/auth";
import { auth, googleProvider } from "@/firebase";
import { login } from "@/features/auth";
import { useDispatch } from "react-redux";
import { setUserData } from "@/redux/userSlice";
import { useState } from "react";

export function LoginForm({ className, ...props }) {
  const dispatch = useDispatch();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");

  const handleGoogleLogin = async () => {
    setError("");
    setLoading(true);
    try {
      const result = await signInWithPopup(auth, googleProvider);
      const token = await result.user.getIdToken();
      const data = await login(token);
      dispatch(setUserData(data?.user || data));
    } catch (err) {
      console.error("Google login error:", err);
      setError(
        err?.response?.data?.message ||
          err?.message ||
          "Sign-in failed. Please try again."
      );
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className={cn("flex flex-col gap-6", className)} {...props}>
      <Card className="border-0 bg-transparent shadow-none">
        <CardHeader className="space-y-3 text-center">
          <CardTitle className="text-2xl font-semibold tracking-tight text-white">
            Welcome to Automate AI
          </CardTitle>
          <CardDescription className="text-sm text-zinc-400">
            Sign in to build and manage your AI agents
          </CardDescription>
        </CardHeader>
        <CardContent className="pt-4">
          <form>
            <FieldGroup>
              <Field>
                <Button
                  onClick={handleGoogleLogin}
                  disabled={loading}
                  variant="outline"
                  type="button"
                  className="h-12 w-full gap-3 rounded-xl border border-white/15 bg-white/[0.04] text-sm font-medium text-white transition hover:border-violet-400/50 hover:bg-white/[0.08] hover:text-white"
                >
                  <FcGoogle />
                  {loading ? "Signing in..." : "Login with Google"}
                </Button>
              </Field>
              {error && (
                <p
                  role="alert"
                  className="rounded-xl border border-red-500/20 bg-red-500/[0.08] px-3 py-2 text-center text-xs text-red-300"
                >
                  {error}
                </p>
              )}
            </FieldGroup>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
