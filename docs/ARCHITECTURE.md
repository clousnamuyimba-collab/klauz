# KlauzMeet architecture

```
Browser (GitHub Pages)                      Supabase                               LiveKit Cloud (SFU)
──────────────────────                      ────────                               ───────────────────
supabase-js ── sign in / anonymous ───────▶ Auth (JWT)
           ── own meetings (RLS) ─────────▶ Postgres
           ── POST /functions/v1/… ───────▶ Edge Functions ── server API ────────▶ rooms, permissions,
                                              (service role)    (mute, remove,       mute, metadata, data
                                                                 metadata, data)
livekit-client ◀════ media (WebRTC) ════════════════════════════════════════════▶ forwards only the
                                                                                   layers each viewer needs
```

## 1. Database (`supabase/migrations/20261219000000_klauzmeet.sql`)

| Table | Purpose |
|---|---|
| `users` | Profile for every Supabase Auth user, including anonymous guests (created by trigger). |
| `meetings` | `host_id`, `co_host_ids[]`, title, schedule, `passcode` (hosts only) + `passcode_hash`, waiting room, lock, chat/screen/unmute rules, spotlight, breakout state, `ended_at`. |
| `meeting_participants` | Per meeting and user: role, status (`admitted` / `waiting` / `removed`). Removed users can't get a new token. |
| `polls`, `poll_answers` | Polls and quizzes; results computed on the server. |
| `questions`, `question_votes` | Moderated Q&A. |
| `ai_usage` | One row per Klauz AI request with token counts, used for rate limits and cost tracking. |
| `booking_pages`, `bookings` | Public booking pages and the meetings they create. |

**Row-level security.** Browsers can read and write only their own profile, meetings they host or co-host, their booking pages, and their own AI usage. Anyone signed in (anonymous included) can create a meeting, but only with themselves as `host_id` and no co-hosts. A trigger blocks changes to `host_id` / `co_host_ids` from browser sessions, so host and co-host changes only happen through `host-action`. Polls, questions, votes and AI usage have no browser write access at all. These rules are tested against a real Postgres in `tests/schema.test.ts`.

## 2. Authentication and roles

1. Every visitor gets a Supabase session: a real account (email + password or magic link), or an **anonymous** session created automatically. Guests can host. Converting a guest session to an account keeps the same user ID, so their meetings stay theirs.
2. To join, the browser calls `meeting-token` with its session JWT. The function looks up the meeting and computes the role **from the database**: `host` if `user_id = host_id`, `cohost` if in `co_host_ids`, otherwise `participant`. This works from any browser or device, because it's tied to the account, not the device.
3. The function applies passcode, lock, waiting room and ban rules, then signs a **LiveKit token** whose permissions enforce them:
   - waiting room: `canSubscribe = canPublish = canPublishData = false` until admitted
   - unmute disabled: `canPublishSources` excludes the microphone
   - screen share disabled: excludes `screen_share`
   - chat disabled: `canPublishData = false`
4. The participant identity is `userId.deviceId`, so one account can be in a meeting from several devices.
5. Every host control goes through `host-action`, which re-checks the role in the database and acts through the LiveKit **server** API (mute a track, remove a participant, update permissions, update room metadata). A modified browser can't fake any of it.

## 3. Endpoints (Supabase Edge Functions, `POST https://<project>.supabase.co/functions/v1/<name>`)

| Function | Does |
|---|---|
| `meeting-token` | `{ meetingId, name, passcode?, deviceId, breakout? }` → signed LiveKit token, role, admission status, room state. |
| `host-action` | `{ meetingId, action, … }`: `mute`, `muteAll`, `askUnmute`, `stopVideo`, `stopShare`, `remove`, `admit`, `admitAll`, `lowerHand`, `lowerAllHands`, `spotlight`, `settings`, `suspend`, `breakoutOpen/Close/Broadcast/Move`, `roomsStatus`; host only: `setCohost`, `makeHost`, `end`. |
| `ice-servers` | Short-lived STUN/TURN credentials from Cloudflare or Metered (or a static list). Includes TURN over TCP/TLS on port 443 for strict networks. Keys never reach the browser. This is the `/api/ice-servers` endpoint from the spec. |
| `klauz-ai` | Streams Claude's answer as Server-Sent Events, using the server's `ANTHROPIC_API_KEY`. Checks per-user per-minute and per-day limits (lower for guests) and per-meeting daily limits, and records token usage in `ai_usage`. Only admitted participants can spend a meeting's budget. This is the `/api/klauz-ai` endpoint from the spec. |
| `engage` | Polls, quizzes and Q&A (validated on the server). |
| `book` | Books a slot on a booking page (re-validated on the server) and creates a meeting hosted by the page owner. |

Handler logic lives in `supabase/functions/_shared/handlers/` and depends only on the small `Db` / `Lk` interfaces in `deps.ts`. Production wiring is `live.ts`; tests use in-memory fakes (`tests/fakes.ts`).

## 4. Scaling to 1,000 participants

- **Publishing**: simulcast (180p / 360p / 720p layers) with **dynacast**, so layers nobody watches aren't sent. RED and DTX keep audio robust and light.
- **Receiving**: `autoSubscribe: false`. The client subscribes to:
  - **audio** of everyone who's unmuted (muted people cost nothing)
  - **video** only for tiles on the current gallery page (6–25 depending on screen size) plus pinned and spotlighted people
  - the one active **screen share**
  - **Adaptive stream** picks the layer that fits each tile's size, and pauses video for hidden tiles.
- **Presence**: all 1,000 participants are in the roster (virtualised list with search and filters), but only on-screen rows are rendered.
- **UI**: updates are batched to one render per animation frame. Reactions are throttled; poll and Q&A notices are spread over a few seconds so 1,000 clients don't refresh at once, and individual votes aren't broadcast.
- **Gallery planning** is a pure function (`planGallery` in `_shared/core.ts`) with a 1,000-person unit test.

## 5. TURN / connectivity

When `TURN_PROVIDER` is set, the client fetches fresh credentials from `ice-servers` before joining and passes them to LiveKit as `rtcConfig.iceServers`. When it isn't set, LiveKit Cloud's own built-in TURN (TCP/TLS 443) is used. The **connection test** page measures server latency and which routes (direct, public, relay over UDP/TCP/TLS) are reachable, then runs a relay-only loopback to report round-trip time and packet loss.
