"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth";
import { Button, ErrorNote, Field, Input } from "@/components/ui";
import { Icon } from "@/components/icons";

const HOME = "/email-accounts";
const IS_DEV = process.env.NODE_ENV === "development";

const POINTS = [
  { icon: "tag", title: "Every batch at a glance", text: "Tags per workspace with mailbox counts, warmup and errors, live from Instantly." },
  { icon: "rotation", title: "Rotate with confidence", text: "See which batch is ready next and swap it into campaigns in one step." },
  { icon: "server", title: "Plan the infrastructure", text: "Work back from meetings to the mailboxes and spend you need." },
];

export default function LoginPage() {
  const { user, loading, login } = useAuth();
  const router = useRouter();
  // Seeded dev logins are pre-filled only when running locally.
  const [email, setEmail] = useState(IS_DEV ? "admin@revcadence.local" : "");
  const [password, setPassword] = useState(IS_DEV ? "password" : "");
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!loading && user) router.replace(HOME);
  }, [loading, user, router]);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      await login(email, password);
      router.replace(HOME);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="grid min-h-screen bg-[var(--bg)] lg:grid-cols-[1.1fr_1fr]">
      {/* Brand panel */}
      <div className="relative hidden overflow-hidden bg-[#0f0e1a] p-12 text-white lg:flex lg:flex-col">
        <div className="pointer-events-none absolute -left-32 -top-32 h-96 w-96 rounded-full bg-[#4f46e5] opacity-30 blur-3xl" />
        <div className="pointer-events-none absolute -bottom-40 right-0 h-96 w-96 rounded-full bg-[#7c3aed] opacity-20 blur-3xl" />
        <div className="relative flex items-center gap-3">
          <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-[#6366f1] to-[#7c3aed] text-sm font-bold">
            RC
          </div>
          <div>
            <div className="font-semibold">RevCadence</div>
            <div className="text-[10px] font-medium uppercase tracking-wider text-white/50">Deliverability OS</div>
          </div>
        </div>
        <div className="relative mt-auto max-w-md">
          <h2 className="text-3xl font-semibold leading-tight tracking-tight">
            One place to run every sending batch.
          </h2>
          <div className="mt-8 space-y-5">
            {POINTS.map((p) => (
              <div key={p.title} className="flex gap-3">
                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-white/10 text-white/90">
                  <Icon name={p.icon} size={16} />
                </div>
                <div>
                  <div className="text-sm font-medium">{p.title}</div>
                  <div className="text-sm text-white/60">{p.text}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Form */}
      <div className="flex items-center justify-center p-6">
        <div className="w-full max-w-sm">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-gradient-to-br from-[var(--accent)] to-[#7c3aed] text-sm font-bold text-white">
              RC
            </div>
            <div>
              <div className="font-semibold">RevCadence</div>
              <div className="text-[10px] font-medium uppercase tracking-wider text-[var(--text-faint)]">Deliverability OS</div>
            </div>
          </div>

          <h1 className="text-2xl font-semibold tracking-tight">Sign in</h1>
          <p className="mt-1 text-sm text-[var(--text-muted)]">Welcome back. Use your RevCadence account.</p>

          <form onSubmit={submit} className="mt-8 space-y-4">
            {error && <ErrorNote message={error} />}
            <Field label="Email">
              <Input
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="py-2"
                required
              />
            </Field>
            <Field label="Password">
              <Input
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="py-2"
                required
              />
            </Field>
            <Button type="submit" variant="primary" disabled={submitting} className="w-full py-2">
              {submitting ? "Signing in…" : "Sign in"}
            </Button>
          </form>

          {IS_DEV && (
            <p className="mt-6 rounded-lg bg-[var(--surface-2)] px-3 py-2 text-center text-xs text-[var(--text-muted)]">
              Dev seed: admin / manager / operator / viewer @revcadence.local · password
            </p>
          )}
        </div>
      </div>
    </div>
  );
}
