# LoMu

A self-hosted music player for YouTube Music. You run one small server, and your Android phone, your browser and your Windows PC all share the same library, history, playlists and recommendations. No ads, no subscription, and your listening data stays in one SQLite file you own.

LoMu is made of three parts that talk to the same server:

| Part | What it is | Folder |
|---|---|---|
| Server and web player | Next.js app with the API, the sync server and the browser UI | `web/` |
| Android app | Kotlin and Jetpack Compose player built on Media3 | `app/`, `innertube/` |
| Windows app | Electron shell that bundles its own copy of the server, so it keeps working when your home server is off | `desktop/` |

## Features

- **Search and browse** the YouTube Music catalogue: home, explore, moods, albums, artists, playlists, radio and synced lyrics.
- **Playback** with whole-file streaming, seeking, queue, crossfade, an equalizer on Android, a sleep timer and background playback.
- **Your own accounts.** The first account is the owner. The owner can add guests (4 accounts by default), and each account keeps its own library and history.
- **Sync across devices.** Likes, history and playlists live in a document log on the server with last-write-wins merging. Clients stay current over server-sent events.
- **LoMu Connect.** See your other signed-in devices and control what they play, from any device.
- **Recommendations.** Daily mixes, time-of-day mixes, Discover Weekly, "because you played", and a yearly Wrapped. The server builds them for each account from its own plays, skips and likes, using YouTube radio results as candidates. Each play counts by where it came from (search, your library, playlists, LoMu's mixes, the radio) and by how that account behaves there, and each account's mix balance and the songs it keeps ignoring are learned too. `GET /api/recs/profile` shows how the server models the signed-in account. The [recommendations review](#recommendations-review) rates it against published systems.
- **Bring your history.** Import a YouTube Music library, a Google Takeout archive or a Spotify export.
- **Offline-friendly.** The desktop app caches catalogue answers and the songs you really listen to, and queues edits until the home server is back.

## How it fits together

```
 Android app ─┐
 Browser ─────┼──►  LoMu server (Next.js + node:sqlite)  ──►  YouTube Music
 Windows app ─┘      accounts · sync · recommendations        (youtubei.js / InnerTube)
   └ own local copy of the server, syncs with the home server in the background
```

- The server keeps everything in one SQLite file (`lomu.db`). Back that file up and you have backed up the whole system.
- Auth is a username and password stored with scrypt, short-lived JWT access tokens and rotating refresh tokens.
- Audio is streamed through the server with range support, so clients never talk to YouTube directly.

## Run the server

Requirements: Node.js 24 or newer (the server uses the built-in `node:sqlite`).

```bash
cd web
npm install
npm run dev            # http://localhost:4100
```

Open the page and create the owner account. For a real deployment build once and start:

```bash
npm run build
npm start              # listens on 0.0.0.0:4100
```

### Docker

`web/Dockerfile` builds a standalone image that runs as a non-root user and stores data in `/data`. The image sets `LOMU_SECURE_COOKIES=1`, so serve it over HTTPS, or add `-e LOMU_SECURE_COOKIES=0` to try it over plain HTTP.

```bash
docker build -t lomu web
docker run -d -p 4100:4100 -v lomu-data:/data -e LOMU_SETUP_CODE=pick-a-secret lomu
```

### Linux server without Docker

`deploy/install.sh` installs LoMu into a fresh Debian or Ubuntu machine as a systemd service (`deploy/lomu.service`). `deploy/nginx-lomu.conf` is a reverse proxy site for it with the settings audio streaming and live events need (no buffering, long timeouts). Put the server behind HTTPS and set `LOMU_SECURE_COOKIES=1`.

```bash
REPO=<git url of this repo> bash deploy/install.sh
```

Re-run the same command to update.

### Configuration

All settings are environment variables.

| Variable | Default | Meaning |
|---|---|---|
| `LOMU_DATA_DIR` | `~/.lomu` | Where `lomu.db` lives |
| `LOMU_CACHE_DIR` | OS temp | youtubei.js cache |
| `LOMU_SETUP_CODE` | unset | Code required to create the owner account, so nobody who finds the URL first can claim it. When unset on a public deployment (`LOMU_REQUIRE_HTTPS=1`) a one-time code is generated and printed in the server log |
| `LOMU_SECURE_COOKIES` | off | Set to `1` behind HTTPS |
| `LOMU_MAX_USERS` | `4` | Accounts allowed (owner plus guests) |
| `LOMU_MAX_DOCS` | `300000` | Per-account row ceiling |
| `LOMU_PROXY_HOPS` | `1` | Reverse proxies in front of the app, used by the sign-in rate limit |
| `LOMU_REGION` | `IN` | YouTube catalogue region |
| `LOMU_LAN_ADDRESS` | unset | Comma-separated private addresses of the server, advertised to signed-in clients as a way in from inside your network |
| `KEYCLOAK_ISSUER` | unset | Realm URL, for example `https://sso.example.com/realms/home`. With `KEYCLOAK_CLIENT_ID` set, the web sign-in shows a Keycloak button. Register the redirect URI `https://<your-host>/api/auth/keycloak/callback` on the client. People signing in this way get a guest account (counts toward `LOMU_MAX_USERS`) and only after the owner account exists |
| `KEYCLOAK_CLIENT_ID` | unset | Client ID of the Keycloak client (standard flow with PKCE) |
| `KEYCLOAK_CLIENT_SECRET` | unset | Only for a confidential client; leave unset for a public one |
| `KEYCLOAK_LABEL` | `Keycloak` | Text on the sign-in button |
| `LOMU_AUDIO_CACHE_MB` | `2048` | Size of the on-disk audio cache (desktop app) |

## Android app

Requirements: JDK 21 and the Android SDK (compile SDK 37, min SDK 26).

```bash
./gradlew :app:assembleDebug
adb install -r app/build/outputs/apk/debug/app-debug.apk
```

The app asks for your server address on the sign-in screen. To change the address it starts with, set it in `local.properties` or in the environment before building:

```properties
MUSIC_SERVER_URL=https://music.example.com
```

The app only allows plain HTTP to the example addresses in `app/src/main/res/xml/network_security_config.xml`. Replace them with your own server's LAN address if you use the home network fallback; everything else must be HTTPS.

Unit tests: `./gradlew :app:testDebugUnitTest :innertube:testDebugUnitTest`. `app/smoke-test.sh` installs a build on a connected device and fails if it crashes on launch.

## Windows app

```bash
cd desktop
npm install
npm run dev      # run against an existing web build
npm run pack     # unpacked app in dist/win-unpacked
npm run dist     # installer in dist/
```

The Electron window starts its own copy of the server on a free `127.0.0.1` port and authenticates with a per-launch secret, so there is no login screen. Data lives in `%APPDATA%\LoMu`. In Settings you can point it at your home server to sync in the background. The installed app updates itself from GitHub Releases through `electron-updater`.

## Tests

```bash
cd web
npm run typecheck
npm test               # vitest unit tests
npm run e2e            # Playwright end-to-end tests
```

The `web-audit` workflow also builds the app on a throwaway data directory and runs a black-box audit (account isolation, auth, body limits, live streams, security headers, concurrency).

## Architecture decisions

Each entry gives the decision, why it was made and what it costs.

1. **One server process, one SQLite file (modular monolith).** The server is a single deployable partitioned by domain (`hub`, `sync`, `connect`, `recs`, `catalog`, `stream`). LoMu serves a handful of accounts, so one set of operational characteristics fits and a distributed system would only add failure modes. Cost: no independent scaling. The domain split keeps a later move to services possible.
2. **Every client works offline and syncs to a hub.** The web client, the Android app and the Windows app each keep a local library and exchange documents with the server by sequence number. Cost: conflicts are resolved by last-writer-wins on a per-document timestamp. Plays are the exception at equal timestamps: the first copy stays, so a device re-sending a play it downloaded cannot erase where the play came from.
3. **Layered web client with one-way dependencies.** `components` use `player` and `data`, which use `lib`. Nothing client-side imports `server`, and the server imports no client code. `tests/unit/architecture.test.ts` enforces this, forbids import cycles and checks that dependencies point toward more stable layers, so the rule does not depend on review.
4. **Server auth is split by responsibility.** `server/users.ts` holds accounts, `server/auth.ts` holds tokens, cookies and request gating, and `server/health.ts` holds the health probe. API routes never open the database directly.
5. **The auth store has no dependency on sync.** `player/auth.ts` holds the session state and `lib/http.ts` the fetch wrapper. `AuthGate` starts and stops sync when the session becomes ready or ends. This removed the only import cycle in the client.
6. **The Android playback service is being split.** `MusicService` is the largest class in the repository. Pure logic is moved out first (`PlaybackErrors.kt`, covered by unit tests), because the stateful parts have no test coverage yet.
7. **Recommendations call YouTube through a budgeted pool.** Building mixes fetches at most 4 radios at once and at most 16 uncached ones per request. Seeds over the budget are fetched slowly in the background, and a mix built from partial data is not cached for the day. Accounts with fewer than 25 finished plays also get starter shelves (trending, new releases, charts), and accounts with no history get only those.
8. **The Windows app wraps the web build.** It adds only native shell concerns (tray, updates, local mode) with `contextIsolation` and `sandbox` on. Cost: it needs the web build to ship with it.
9. **Recommendations weigh each play by where it came from, per account.** Players record a source (search, library, album, artist, playlist, explore, mix, radio) and a device with every play, and imports record their origin. The server groups sources by who chose the song, calibrates each group's weight to the account's own skip and finish rates, learns each account's mix balance with Thompson sampling and discounts songs it keeps ignoring. Plays without a source count as they always did. Cost: the weights are reasoned defaults until they are tuned on real exports, and the Android app records the device but not yet the source.

## Architecture characteristics

Three characteristics drive the design, in this order. Each has an objective measure so it can be checked instead of argued about.

| Characteristic | Meaning here | Measured by |
|---|---|---|
| Availability | Playback and the library keep working with the hub down or unreachable | Offline-first clients, LAN fallback, `offline.test.ts`, `lan-fallback.test.ts` |
| Recoverability | Losing the server never loses a listener's data | Nightly backup with 7 copies (`backup.test.ts`), full local copy on every client, `lastBackup` on `/api/health` |
| Performance | Sound starts quickly and the client stays light | Client JS budget of 360 KB gzipped (`scripts/budget.mjs`, run in CI), range-request streaming (`stream-range.test.ts`) |

Supporting characteristics are modularity, security and deployability.

## Fitness functions

Run by `npm test` in `web/` and in CI:

| Rule | Test |
|---|---|
| No import cycles | `architecture.test.ts` |
| Layers only depend downward, and client code never imports `server` | `architecture.test.ts` |
| Dependencies point toward more stable layers (instability of the target is not above the source) | `architecture.test.ts` |
| API routes reach the database only through `server/` modules | `architecture.test.ts` |
| No source file over 450 lines | `architecture.test.ts` |
| Client JS stays under the gzip budget | `scripts/budget.mjs` |
| Playback error classification on Android | `PlaybackErrorsTest` |

Not yet automated: time to first sound, and a restore drill from a backup file.

## Risk register

Scored as impact times likelihood, each from 1 to 3 (1-2 low, 3-4 medium, 6-9 high). A plus means the risk is falling, a minus that it is rising, and no sign that it is stable. The scores are the maintainer's judgement and should be revisited when something changes.

| Risk | Impact | Likelihood | Score | Mitigation |
|---|---|---|---|---|
| YouTube Music's unofficial interfaces change or are blocked | 3 | 3 | 9 | Responses are cached, tokens and ciphers are isolated in their own modules, errors are classified and retried |
| `MusicService` is one 3,200-line class with little test coverage | 2 | 3 | 6 + | Pure logic is being extracted and covered first |
| Hub unreachable (network, DNS, tunnel) | 2 | 2 | 4 | Clients keep working offline, LAN fallback to the server address |
| Android code has far fewer tests than the web app | 2 | 2 | 4 + | New extractions come with tests |
| Server database lost | 3 | 1 | 3 | Nightly backup, and clients hold a full copy that re-syncs |
| Account takeover | 3 | 1 | 3 | scrypt hashes, rate limiting, short-lived access tokens, rotating refresh tokens |
| Sync conflicts resolved by last writer | 1 | 2 | 2 | Per-document timestamps, deletions are recorded |

## Evaluating recommendations

`npm run eval:recs` in `web/` replays your own listening history. For each of the last 12 fortnights it trains on everything before the cut-off and asks how well the taste model ranks the songs you then actually finished. It reports recall, precision, nDCG, artist recall and diversity (distinct artists among the top songs) at 10, 20 and 50, next to four baselines: the same model with every play counted the same (`flat`), an ACT-R memory model (power-law decay over how often and how recently you played a song, the model Reiter-Haas et al. used to predict music relistening), most played and most recent. Use `-- --tune` to grid-search the scoring weights on the older windows and confirm on the newer ones, and `-- --tune-sources` to do the same for the weights of each play source.

A Spotify export that includes the Extended Streaming History (`Streaming_History_Audio_*.json`) is used in preference to the basic one, because it says how each song started and whether it ran to its end. The report then also shows, per source group, the finish and skip rates and the weights the account gets from them.

```
npm run eval:recs -- --source spotify
npm run eval:recs -- --source both --tune
```

Options: `--source spotify|ytm|both`, `--spotify <dir>`, `--ytm <watch-history.html>`, `--window <days>`, `--windows <count>`. By default it reads the `Spotify/` and `YouTube and YouTube Music/` export folders at the repository root, which are git-ignored.

What it measures is how well the model ranks songs you already know. It does not judge candidates fetched from YouTube or how good the discovery shelves are, because those cannot be replayed offline. On the maintainer's history the model beat the most-played and most-recent baselines, and tuning the weights gained under one percent on held-out windows, so the defaults stay. The source weights and the new baselines have not been run on that history yet.

## Recommendations review

December 2026, against what Spotify, YouTube, Meta and Kuaishou publish. 10 means a dimension matches that practice and 5 is a sound heuristic with known gaps. Like the risk register, the scores are judgement, and the source weights still need confirming with `--tune-sources` on real history.

| Dimension | Weight | Before | With source-aware recommendations |
|---|---|---|---|
| Feedback signals | 15% | 6 | 8 |
| Per-account personalisation | 10% | 6 | 8 |
| Candidate generation | 15% | 5 | 5 |
| Ranking | 15% | 5 | 6 |
| Exploration and feedback loops | 10% | 5 | 7.5 |
| Context and session | 10% | 5 | 7 |
| Diversity and calibration | 5% | 6 | 7.5 |
| Cold start | 5% | 5 | 5.5 |
| Evaluation and observability | 10% | 6 | 8 |
| Explanations and control | 5% | 7 | 7.5 |
| **Weighted** | | **5.5** | **6.9** |

Adopted, and from where: weighing chosen and recommended listening apart (Anderson et al., WWW 2020, on organic and programmed listening at Spotify; Chaney, Stewart and Engelhardt, RecSys 2018, on feedback loops), a 30-second success signal and a bandit for the balance of each mix (Spotify's BaRT, McInerney et al., RecSys 2018; Thompson sampling, Chapelle and Li, NeurIPS 2011), session context (Hansen et al., RecSys 2020), impression discounting (Lee et al., KDD 2014), calibrated lists (Steck, RecSys 2018) and an ACT-R baseline (Reiter-Haas et al., RecSys 2021).

Not adopted: learned candidate generation and multitask ranking (Covington, Adams and Sargin, RecSys 2016; Zhao et al., RecSys 2019, at YouTube) and generative recommenders (Meta's HSTU, Zhai et al., ICML 2024, 1.5 trillion parameters and +12.4% in online tests; Kuaishou's OneRec, 2025) learn from billions of interactions. One LoMu server holds a household's history, and its accounts are different people, so pooling their data should be opt-in.

Next, by value for the effort: run `--tune-sources` on real exports, record the source on Android, log skips under 5 seconds, reward discoveries still played a week later (Impatient Bandits, McDonald et al., KDD 2023), a small learned re-ranker per account, embeddings from co-listening, and a semi-personalised start for new accounts (Briand et al., KDD 2021, at Deezer).

## Repository layout

```
web/        Next.js server and web player (src/server, src/app/api, src/player, src/components)
app/        Android app (Compose UI, Room database, Media3 playback, sync client)
innertube/  Kotlin client for the YouTube Music API
desktop/    Electron shell for Windows
deploy/     install script, systemd unit, nginx site
scripts/    helper scripts for icon generation and phone updates
```

## Contributing

Issues and pull requests are welcome. Please keep changes focused, add or update tests for behavior you change, and make sure `npm run typecheck` and `npm test` pass in `web/` before opening a pull request. Do not commit personal data such as listening-history exports, keystores or `.env` files.

## Disclaimer

LoMu is not affiliated with or endorsed by Google, YouTube or Spotify. It reads YouTube Music through unofficial interfaces, which can change or stop working without notice, and using it may be against the terms of service of those platforms. Use it for your own library and at your own risk.

## License

GPL-3.0, see [LICENSE](LICENSE). The Android app started as a fork of BeatWave, which is also GPL-3.0.
