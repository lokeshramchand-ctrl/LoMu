import type { Metadata } from 'next';
import { Legal } from '@/components/Legal';

export const metadata: Metadata = { title: 'Privacy', description: 'What the LoMu server stores, logs and shares.' };

export default function Privacy() {
  return (
    <Legal title="Privacy" updated="29 November 2026">
      <p>
        LoMu is run by whoever hosts this server, called the operator on this page. If someone gave you an account, they are the operator. This page lists what the software stores and who else can see it. Ask the operator about anything specific to their server.
      </p>

      <h2>What the server stores</h2>
      <ul>
        <li>Your account: username, a salted scrypt hash of your password (the password itself is never kept), your role and the date you joined.</li>
        <li>Your sessions: a hash of each sign-in token with its expiry and a short device label such as web or android. An account keeps at most 25.</li>
        <li>Your library: liked songs, playlists, saved albums and artists, blocked artists, songs you hid for a while, which recommended songs you were already shown, your listening history (what you played, when and for how long) and your current queue. This is what syncs your devices and builds your recommendations.</li>
        <li>Caches: public YouTube Music results, and recommendation results built from your history, so pages load fast and keep working when YouTube is unreachable.</li>
        <li>Backups: seven daily copies of the database on the same server.</li>
      </ul>

      <h2>What the server logs</h2>
      <p>
        Security events go to the server log: sign-ins and failures, rate limiting, password changes and admin actions. Entries include your IP address. Failed sign-ins also record the username that was tried and the name of the browser or app. API errors are logged too. The operator decides how long logs are kept.
      </p>

      <h2>Cookies and browser storage</h2>
      <p>
        Two cookies keep you signed in, a short-lived access cookie and a longer refresh cookie. Both are httpOnly, which hides them from page scripts, and both are marked Secure on HTTPS. Your browser also stores your settings and a copy of your library so the app opens quickly. There are no advertising or analytics cookies.
      </p>

      <h2>Other services</h2>
      <p>
        Music, video and artwork come from YouTube. The LoMu server asks YouTube for song details and audio on your behalf, so YouTube sees the server&apos;s address. Cover images load straight from YouTube and Google image servers, so those servers see your IP address and browser. LoMu sends your account, history and library to no one. There are no analytics, ads or tracking tools, and nothing is sold.
      </p>

      <h2>Your choices</h2>
      <p>
        In Settings you can export your library, clear your listening history, change your password and sign out. Signing out or changing your password ends your other sessions. To delete your account, ask the operator. Deleting it removes your library, history and sessions from the live database, and copies in the daily backups disappear within seven days.
      </p>
    </Legal>
  );
}
