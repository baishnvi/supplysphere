'use client';

import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { errorMessage } from '@/lib/api';
import { Button, Field, Input, Alert } from '@/components/ui';
import { Icon } from '@/components/icon';

const DEMO_ACCOUNTS = [
  { role: 'Administrator', email: 'admin@supplysphere.io', description: 'Full access to every module' },
  { role: 'Procurement', email: 'procurement@supplysphere.io', description: 'Suppliers, purchase orders, approvals' },
  { role: 'Warehouse', email: 'warehouse@supplysphere.io', description: 'Receiving, stock, adjustments, dispatch' },
  { role: 'Planner', email: 'planner@supplysphere.io', description: 'BOMs, work orders, MRP and capacity' },
  { role: 'Quality', email: 'quality@supplysphere.io', description: 'Inspections, batch release and holds' },
  { role: 'Finance', email: 'finance@supplysphere.io', description: 'Approvals, spend and audit trail' },
  { role: 'Supplier portal', email: 'supplier@supplysphere.io', description: 'Own orders and acknowledgements' },
];

const HIGHLIGHTS = [
  { icon: 'cart' as const, title: 'Procure with control', copy: 'Approval limits, supplier acknowledgement and receipt posting in one flow.' },
  { icon: 'factory' as const, title: 'Plan without over-allocation', copy: 'Work order material reservations are locked per item, so stock never double-books.' },
  { icon: 'clipboard' as const, title: 'Trace every batch', copy: 'Quality holds, release decisions and a full stock ledger for recall investigations.' },
];

export default function LoginPage() {
  const { login, status } = useAuth();
  const router = useRouter();
  const [email, setEmail] = useState('admin@supplysphere.io');
  const [password, setPassword] = useState('Password123!');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (status === 'authenticated') router.replace('/dashboard');
  }, [status, router]);

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email.trim(), password);
      router.replace('/dashboard');
    } catch (cause) {
      setError(errorMessage(cause));
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="grid min-h-screen bg-white lg:grid-cols-[1.05fr_1fr]">
      <section className="relative hidden flex-col justify-between overflow-hidden bg-ink-950 p-10 text-white lg:flex">
        <div
          className="pointer-events-none absolute inset-0 opacity-40"
          style={{
            backgroundImage:
              'radial-gradient(circle at 15% 15%, rgba(14,168,154,0.45), transparent 45%), radial-gradient(circle at 85% 80%, rgba(38,196,179,0.28), transparent 40%)',
          }}
        />
        <div className="relative">
          <div className="flex items-center gap-3">
            <span className="grid h-10 w-10 place-items-center rounded-xl bg-brand-500 text-lg font-bold text-ink-950">
              S
            </span>
            <div>
              <p className="text-lg font-semibold tracking-tight">SupplySphere</p>
              <p className="text-xs text-ink-300">Procurement · Warehouse · Production · Quality</p>
            </div>
          </div>

          <h1 className="mt-16 max-w-lg text-4xl font-semibold leading-tight tracking-tight">
            One operational picture from purchase order to shipped batch.
          </h1>
          <p className="mt-4 max-w-md text-sm leading-relaxed text-ink-300">
            Manufacturers run suppliers, receipts, raw materials, bills of materials, work orders, quality
            inspections and dispatch on a single transaction-safe platform.
          </p>

          <ul className="mt-10 space-y-5">
            {HIGHLIGHTS.map((item) => (
              <li key={item.title} className="flex gap-4">
                <span className="mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/10 text-brand-300">
                  <Icon name={item.icon} size={18} />
                </span>
                <div>
                  <p className="text-sm font-medium">{item.title}</p>
                  <p className="mt-0.5 max-w-sm text-xs leading-relaxed text-ink-400">{item.copy}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>

        <p className="relative text-xs text-ink-500">
          Project 15 capstone · PostgreSQL · Express · FastAPI · Redis · Next.js
        </p>
      </section>

      <section className="flex items-center justify-center px-5 py-10 sm:px-10">
        <div className="w-full max-w-md">
          <div className="mb-8 flex items-center gap-3 lg:hidden">
            <span className="grid h-9 w-9 place-items-center rounded-lg bg-brand-600 text-base font-bold text-white">
              S
            </span>
            <p className="text-lg font-semibold tracking-tight text-ink-950">SupplySphere</p>
          </div>

          <h2 className="text-2xl font-semibold tracking-tight text-ink-950">Sign in</h2>
          <p className="mt-1 text-sm text-ink-500">
            Use a seeded demo account below, or your own credentials.
          </p>

          <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate>
            {error ? (
              <Alert tone="danger" title="Unable to sign in">
                {error}
              </Alert>
            ) : null}

            <Field label="Work email" htmlFor="email" required>
              <Input
                id="email"
                name="email"
                type="email"
                autoComplete="username"
                value={email}
                onChange={(event) => setEmail(event.target.value)}
                required
                placeholder="you@company.com"
              />
            </Field>

            <Field label="Password" htmlFor="password" required>
              <Input
                id="password"
                name="password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(event) => setPassword(event.target.value)}
                required
                placeholder="••••••••"
              />
            </Field>

            <Button type="submit" loading={submitting} className="w-full" size="md">
              Sign in
            </Button>

            <p className="flex items-center justify-center gap-1.5 text-xs text-ink-400">
              <Icon name="lock" size={13} />
              Access tokens are short-lived; refresh tokens are rotated in an httpOnly cookie.
            </p>
          </form>

          <div className="mt-8">
            <p className="text-xs font-semibold uppercase tracking-wide text-ink-500">Demo accounts</p>
            <p className="mt-1 text-xs text-ink-400">
              Password for every account: <span className="font-mono font-medium text-ink-700">Password123!</span>
            </p>
            <div className="mt-3 grid gap-2">
              {DEMO_ACCOUNTS.map((account) => (
                <button
                  key={account.email}
                  type="button"
                  onClick={() => {
                    setEmail(account.email);
                    setPassword('Password123!');
                    setError(null);
                  }}
                  className="flex items-center justify-between gap-3 rounded-lg border border-ink-200 px-3 py-2 text-left transition hover:border-brand-300 hover:bg-brand-50/40"
                >
                  <span className="min-w-0">
                    <span className="block text-xs font-medium text-ink-800">{account.role}</span>
                    <span className="block truncate font-mono text-[11px] text-ink-500">{account.email}</span>
                  </span>
                  <Icon name="chevronRight" size={14} className="shrink-0 text-ink-300" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}
