import type { Metadata } from 'next';
import { Legal } from '@/components/Legal';

export const metadata: Metadata = { title: 'Terms of use', description: 'The rules for using this LoMu server.' };

export default function Terms() {
  return (
    <Legal title="Terms of use" updated="29 November 2026">
      <p>
        LoMu is a personal music player. Whoever hosts this server, called the operator on this page, runs it for themselves and the people they invite. By signing in you agree to these terms.
      </p>

      <h2>Using LoMu</h2>
      <ul>
        <li>Accounts are personal. Keep your password to yourself and do not share your account.</li>
        <li>Use LoMu for your own listening. Do not resell or redistribute music, scrape data from it, work around its limits, or try to break into the server or other accounts.</li>
        <li>The operator can pause or remove an account at any time, for example to protect the server.</li>
      </ul>

      <h2>Music</h2>
      <p>
        LoMu does not host any music. Songs, video and artwork come from YouTube, and YouTube&apos;s own terms also apply to that content. You are responsible for using it lawfully where you live.
      </p>

      <h2>Your data</h2>
      <p>
        What you add, such as playlists and your library, stays yours. The operator can see and manage what is stored on their server, as the Privacy page describes.
      </p>

      <h2>No warranty</h2>
      <p>
        LoMu is provided as it is. The operator does not promise it will always be available or free of errors, and is not liable for lost data or interrupted playback. Export your library from Settings if you want your own copy.
      </p>

      <h2>Software licence</h2>
      <p>The LoMu software is free software under the GNU General Public License, version 3.</p>

      <h2>Changes</h2>
      <p>The operator may update these terms. The date at the top shows the latest version.</p>
    </Legal>
  );
}
