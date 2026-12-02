import Link from 'next/link';

export function Legal({ title, updated, children }: { title: string; updated: string; children: React.ReactNode }) {
  return (
    <article className="legal">
      <nav aria-label="Legal">
        <Link href="/">LoMu</Link>
        <Link href="/terms">Terms of use</Link>
        <Link href="/privacy">Privacy</Link>
      </nav>
      <h1>{title}</h1>
      <p className="updated">Last updated {updated}</p>
      {children}
    </article>
  );
}
