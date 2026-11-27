import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-slate-950 p-6 text-center text-white">
      <h1 className="text-3xl font-bold tracking-wider">404</h1>
      <p className="mt-2 text-sm text-slate-400">Page not found.</p>
      <Link
        href="/"
        className="mt-5 rounded-md bg-amber-500 px-4 py-2 text-sm font-semibold text-slate-950 hover:bg-amber-400"
      >
        Back to Lobby
      </Link>
    </main>
  );
}
