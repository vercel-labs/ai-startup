"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  type FormEvent,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { authClient } from "@/lib/auth/client";

type AuthFormProps = {
  mode: "sign-in" | "sign-up";
  inviteOnly?: boolean;
};

const subscribeToHydration = () => () => {};

export function AuthForm({ mode, inviteOnly = false }: AuthFormProps) {
  // SSR and the initial hydration render must agree. Only enable controls once
  // React has installed handleSubmit; a native POST cannot use Better Auth's API.
  const isHydrated = useSyncExternalStore(
    subscribeToHydration,
    () => true,
    () => false,
  );
  const router = useRouter();
  const id = useId();
  const submitting = useRef(false);
  const [isPending, setIsPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const isSignUp = mode === "sign-up";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!isHydrated || submitting.current) return;

    setError(null);
    const formData = new FormData(event.currentTarget);
    const email = formData.get("email");
    const password = formData.get("password");
    const name = formData.get("name");

    if (typeof email !== "string" || !email.trim()) {
      setError("Enter your email address.");
      return;
    }
    if (
      typeof password !== "string" ||
      password.length < 8 ||
      password.length > 128
    ) {
      setError("Use a password between 8 and 128 characters.");
      return;
    }
    if (isSignUp && (typeof name !== "string" || !name.trim())) {
      setError("Enter your name.");
      return;
    }

    submitting.current = true;
    setIsPending(true);

    try {
      const result = isSignUp
        ? await authClient.signUp.email({
            name: typeof name === "string" ? name.trim() : "",
            email: email.trim(),
            password,
          })
        : await authClient.signIn.email({ email: email.trim(), password });

      if (result.error) {
        setError(
          result.error.message ||
            (isSignUp
              ? "Unable to create your account. Please try again."
              : "Unable to sign in. Check your details and try again."),
        );
        return;
      }

      router.replace("/dashboard/agent");
      router.refresh();
    } catch {
      setError("Unable to connect. Check your connection and try again.");
    } finally {
      submitting.current = false;
      setIsPending(false);
    }
  }

  return (
    <Card className="mx-auto w-full max-w-md">
      <CardHeader>
        <CardTitle>
          <h1 className="text-2xl font-semibold tracking-tight">
            {isSignUp ? "Create your account" : "Welcome back"}
          </h1>
        </CardTitle>
        <CardDescription>
          {isSignUp
            ? inviteOnly
              ? "Open your invite link and enter the email address it was issued to."
              : "Enter your details to get started."
            : "Sign in with your email and password."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form
          method="post"
          onSubmit={handleSubmit}
          aria-busy={!isHydrated || isPending}
          aria-describedby={error ? `${id}-error` : undefined}
          className="space-y-5"
        >
          <fieldset disabled={!isHydrated || isPending} className="space-y-5">
            <legend className="sr-only">
              {isSignUp ? "Sign up" : "Sign in"}
            </legend>
            {isSignUp && (
              <div className="space-y-2">
                <Label htmlFor={`${id}-name`}>Name</Label>
                <Input
                  id={`${id}-name`}
                  name="name"
                  type="text"
                  autoComplete="name"
                  required
                />
              </div>
            )}
            <div className="space-y-2">
              <Label htmlFor={`${id}-email`}>Email</Label>
              <Input
                id={`${id}-email`}
                name="email"
                type="email"
                autoComplete="email"
                autoCapitalize="none"
                spellCheck={false}
                required
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor={`${id}-password`}>Password</Label>
              <Input
                id={`${id}-password`}
                name="password"
                type="password"
                autoComplete={isSignUp ? "new-password" : "current-password"}
                minLength={8}
                maxLength={128}
                aria-describedby={`${id}-password-hint`}
                required
              />
              <p
                id={`${id}-password-hint`}
                className="text-xs text-muted-foreground"
              >
                Use between 8 and 128 characters.
              </p>
            </div>
            <Button
              type="submit"
              disabled={!isHydrated || isPending}
              className="w-full"
            >
              {isPending
                ? isSignUp
                  ? "Creating account…"
                  : "Signing in…"
                : isSignUp
                  ? "Create account"
                  : "Sign in"}
            </Button>
          </fieldset>
          <div aria-live="polite" role="status" className="sr-only">
            {!isHydrated
              ? "Preparing the form."
              : isPending
                ? "Please wait while we submit your details."
                : ""}
          </div>
          <noscript>
            <p className="text-sm text-muted-foreground">
              JavaScript is required to sign in or create an account. Enable it
              and reload this page.
            </p>
          </noscript>
          {error && (
            <p
              id={`${id}-error`}
              role="alert"
              className="text-sm text-destructive"
            >
              {error}
            </p>
          )}
        </form>
      </CardContent>
      <CardFooter className="justify-center gap-1 text-sm text-muted-foreground">
        {inviteOnly && !isSignUp ? (
          "Ask the workspace owner for an invitation."
        ) : (
          <>
            <span>{isSignUp ? "Already have an account?" : "New here?"}</span>
            <Button asChild variant="link" className="px-1">
              <Link href={isSignUp ? "/sign-in" : "/sign-up"}>
                {isSignUp ? "Sign in" : "Create an account"}
              </Link>
            </Button>
          </>
        )}
      </CardFooter>
    </Card>
  );
}
