![LoMu: your music, your server](branding/banner.webp)

**A self-hosted music player for YouTube Music.** One small server, and your phone, browser and PC share the same library, history and mixes. No ads, no subscription.

[Download](https://github.com/lokeshramchand-ctrl/LoMu/releases/latest) · [Watch the film](https://lokeshrc.me/work/lomu) · [Run the server](#run-the-server)

<a href="https://lokeshrc.me/work/lomu">
  <picture>
    <source media="(prefers-reduced-motion: reduce)" srcset="branding/film-still.webp">
    <img src="branding/film.webp" alt="Watch the LoMu film, 1 minute 15 seconds" width="100%">
  </picture>
</a>

## What it does

- **Plays everything** on YouTube Music: search, albums, artists, radio and synced lyrics.
- **Makes mixes for you:** daily mixes, Discover Weekly and a yearly Wrapped, built from your own listening.
- **Changes device, keeps the song:** see your other devices and control them from any one.
- **Works offline:** keep your mixes on the device and edit your library without a connection.
- **Brings your history:** import from YouTube Music, Google Takeout or Spotify.
- **Keeps accounts apart:** an owner and guests, each with their own library.

## Run the server

Needs Docker. Put it behind HTTPS, then open the address and create the owner account.

```bash
docker build -t lomu web
docker run -d -p 4100:4100 -v lomu-data:/data lomu
```

To try it over plain HTTP, add `-e LOMU_SECURE_COOKIES=0`. Everything you own is in one file, `lomu.db`, so back that up.

**Close sign-up when your people are in.** Anyone who can reach the server can create an account until `LOMU_MAX_USERS` is reached, so set it to the number of accounts you have.

<details>
<summary>All settings</summary>

| Variable | Default | Meaning |
|---|---|---|
| `LOMU_DATA_DIR` | `~/.lomu` | Where `lomu.db` lives |
| `LOMU_CACHE_DIR` | OS temp | YouTube client cache |
| `LOMU_SECURE_COOKIES` | off | `1` behind HTTPS. The Docker image sets it |
| `LOMU_MAX_USERS` | `4` | Accounts allowed, owner included |
| `LOMU_MAX_DOCS` | `300000` | Rows allowed per account |
| `LOMU_PROXY_HOPS` | `1` | Reverse proxies in front, for the sign-in limit |
| `LOMU_REGION` | `IN` | YouTube catalogue region |
| `LOMU_LAN_ADDRESS` | unset | Home addresses offered to signed-in apps as a backup |
| `LOMU_AUDIO_CACHE_MB` | `2048` | Audio cache on disk (desktop app) |

</details>

<details>
<summary>Without Docker</summary>

On a fresh Debian or Ubuntu machine, this installs LoMu as a service. Run it again to update. `deploy/nginx-lomu.conf` is a ready reverse proxy.

```bash
REPO=https://github.com/lokeshramchand-ctrl/LoMu bash deploy/install.sh
```

</details>

## How it's built

| Part | Made with | Folder |
|---|---|---|
| Server and web player | Next.js, SQLite | `web/` |
| Android app | Kotlin, Jetpack Compose, Media3 | `app/`, `innertube/` |
| Windows and Mac app | Electron, with its own copy of the server | `desktop/` |

## Develop

```bash
cd web && npm install && npm run dev     # Node 24, http://localhost:4100
cd desktop && npm install && npm run dev # needs a web build
./gradlew :app:assembleDebug             # JDK 21 and the Android SDK
```

Before a pull request, run `npm run typecheck` and `npm test` in `web/`. Never commit listening history, keystores or `.env` files.

Design decisions, risks and the recommendations review are in the [full notes](https://github.com/lokeshramchand-ctrl/LoMu/blob/fae60e7/README.md#architecture-decisions).

## Good to know

LoMu is not affiliated with Google, YouTube or Spotify. It uses unofficial interfaces that can stop working and may be against their terms, so use it at your own risk. Album covers shown above belong to their owners.

[GPL-3.0](LICENSE). The Android app started as a fork of BeatWave.
