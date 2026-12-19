# KlauzMeet

**Video meetings in your browser for up to 1,000 people. No download. Anyone can host.**

👉 **https://clousnamuyimba-collab.github.io/klauz/**

KlauzMeet runs on:

| Part | Service | Why |
|---|---|---|
| Website | GitHub Pages | Free static hosting |
| Video & audio | **LiveKit** SFU (LiveKit Cloud) | Simulcast + dynacast, scales to 1,000 participants |
| Accounts, database, server code | **Supabase** (Auth, Postgres, Edge Functions) | Cross-device host roles, server-enforced controls |
| Relays for strict networks | Cloudflare TURN or Metered (optional) | Short-lived credentials from the server |
| Klauz AI | Anthropic Claude (server-side key) | Works out of the box, rate-limited per user and meeting |

See **[docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)** for the schema, the role checks and every endpoint.

---

## Features

- **1,000-person meetings**: paginated gallery (up to 25 tiles per page), *Active speakers* view, pin, spotlight. The browser subscribes only to the video tiles on screen; audio and presence stay live for everyone.
- **Anyone can host**: whoever creates a meeting (even a guest without an account) is its host, and can hand host or co-host to anyone in the meeting. Sign in to keep host controls on every device.
- **Server-enforced host controls**: waiting room, passcodes, lock, mute / mute all, ask to unmute, stop video / share, remove (banned from rejoining), spotlight, co-hosts, turn off chat / screen share / unmuting, suspend participant activities, end for all.
- **Engagement**: chat (public and private), reactions, raise hand, polls and graded quizzes, moderated Q&A with upvotes and private answers, breakout rooms (up to 50, auto or self-select, timers, broadcast).
- **Klauz AI** (streaming): catch me up, action items, live notes, "was I mentioned?", summaries.
- **Live captions** and downloadable transcript, **recording** to your device.
- **Scheduling** with .ics invites and reminders, and **booking pages**.
- **Connection test** that checks latency, packet loss and relay fallback automatically.

---

## Setup (about 30 minutes)

You need free accounts at **Supabase**, **LiveKit Cloud** and **Anthropic**, plus optionally **Cloudflare** (TURN).

### 1. Supabase
1. Create a project at [supabase.com](https://supabase.com).
2. **Authentication → Sign In / Providers**: turn on **Email** and **Allow anonymous sign-ins**.
3. **Authentication → URL Configuration**: set *Site URL* to `https://clousnamuyimba-collab.github.io/klauz/`.
4. Install the [Supabase CLI](https://supabase.com/docs/guides/cli), then from this folder:
   ```bash
   supabase link --project-ref YOUR-PROJECT-REF
   supabase db push                      # creates the tables and security rules
   cp .env.example supabase/.env         # fill in the SERVER section
   supabase secrets set --env-file supabase/.env
   supabase functions deploy             # meeting-token, host-action, ice-servers, klauz-ai, engage, book
   ```

### 2. LiveKit Cloud
Create a project at [cloud.livekit.io](https://cloud.livekit.io) and copy the URL, API key and secret into `supabase/.env` (step 1.4).
The free plan allows 100 people at once; 1,000-person meetings need a paid plan.

### 3. Website
In GitHub: **Settings → Secrets and variables → Actions → Variables**, add
`VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` (Supabase → Project Settings → API). Push to `main`; the site rebuilds itself.

### 4. Automatic backend deploys (optional)
Add repository **secrets** `SUPABASE_ACCESS_TOKEN`, `SUPABASE_PROJECT_REF`, `SUPABASE_DB_PASSWORD`, and every push that changes `supabase/` redeploys the database and functions.

All settings are listed in **[.env.example](.env.example)**.

---

## Develop

```bash
npm install
cp .env.example .env.local   # fill in the two VITE_ values
npm run dev                  # http://localhost:5173/klauz/
npm test                     # server logic, security rules (real Postgres via PGlite), scheduling
npx deno check supabase/functions/*/index.ts
```

## License

Copyright © 2026 clousnamuyimba-collab. **All rights reserved.** KlauzMeet is proprietary: you may not copy, host, modify or redistribute any part of it without written permission. See [LICENSE](LICENSE).
