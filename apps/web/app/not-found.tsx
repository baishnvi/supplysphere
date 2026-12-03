import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-ink-50 px-6 text-center">
      <p className="font-mono text-xs font-medium uppercase tracking-[0.3em] text-brand-600">SupplySphere</p>
      <h1 className="mt-4 text-6xl font-semibold tracking-tight text-ink-950">404</h1>
      <p className="mt-3 max-w-md text-sm text-ink-600">
        That page is not part of the workspace. It may have been moved, archived, or you may not have access with your
        current role.
      </p>
      <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
        <Link
          href="/dashboard"
          className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-brand-700"
        >
          Back to dashboard
        </Link>
        <Link
          href="/login"
          className="rounded-lg border border-ink-200 bg-white px-4 py-2 text-sm font-medium text-ink-700 transition hover:bg-ink-50"
        >
          Sign in
        </Link>
      </div>
    </main>
  );
}
