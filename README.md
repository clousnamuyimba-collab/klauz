# KlauzMeet

**Free video meetings in your browser. No sign-up, no downloads, no servers.**

👉 **Live app: https://clousnamuyimba-collab.github.io/klauz/**

KlauzMeet (formerly Klauz) is a full-featured video meeting platform that runs entirely on GitHub Pages. Calls connect directly between the people in them (peer-to-peer WebRTC) and are encrypted end-to-end. There's no account system or meeting server to pay for, and KlauzMeet keeps no recordings.

---

## Features

**Meetings**
- Instant meetings and join-by-link, with a pre-join camera and mic check and device picker
- Paged gallery ("Page 2 of 5", up to 25 tiles per page) and an Active speakers view, pin, spotlight for everyone, double-click for fullscreen
- Smart video: you only receive video for the tiles on your screen, and hear everyone
- Screen sharing (window, tab or whole screen), with computer sound
- Chat to everyone or privately, emoji reactions, raise hand
- Live captions and a downloadable transcript (Chrome, Edge, Safari)
- Record the whole meeting to your device (composed video plus everyone's audio)
- Low-bandwidth mode for mobile data

**Host controls** (cryptographically verified, so participants can't fake them)
- Waiting room with admit / admit all, passcodes, lock meeting
- Mute, mute all, ask to unmute, stop video, stop screen share, lower hands
- **Anyone can host**: the creator can make anyone a host or co-host, and use the host role on another device with a private device link
- Participant list with search and filters (raised hands, hosts, unmuted), fast even for long lists
- Remove participants (they're banned from rejoining)
- Turn off chat, screen sharing or unmuting for participants
- **Suspend participant activities** emergency button
- End the meeting for everyone

**Fixes for common meeting problems** (see [docs/06-common-problems-solved.md](docs/06-common-problems-solved.md))
- Presenter view, tab switching while sharing, toolbar that fades while you present, Alt+S / Alt+H shortcuts
- Companion device mode (join from your phone with no sound to watch chat and faces)
- Hosts speak live into all breakout rooms
- Shared notes everyone edits live; chat kept per meeting, Save chat, auto-save on leave
- Recordings straight to MP4, optional separate audio file per person, no time limits

**Engagement**
- Polls (single or multiple choice, anonymous) and graded quizzes, with shared results
- Moderated Q&A: upvotes, answer live or in writing, send answers privately, dismiss
- Breakout rooms: automatic, manual or self-select, timers, broadcast to all rooms, move people

**KlauzMeet AI** (powered by Claude, with your own API key)
- In-meeting, private to you: *Catch me up*, *Action items*, *Was I mentioned?*, or any question
- After the meeting: a structured summary with decisions, action items and open questions

**Scheduling**
- Schedule meetings with passcodes and waiting rooms, calendar invites (.ics) with reminders, Google Calendar, WhatsApp and email invitations
- **Booking pages**: share one link, guests pick a time in their own time zone, answer your questions and send the booking to you on WhatsApp or email. Each booking gets its own meeting with you as host.

**Help center** with KlauzMeet guides ([docs/](docs/)).

---

## How it works

| Piece | How KlauzMeet does it without a server |
|---|---|
| Finding each other | [Trystero](https://github.com/dmotz/trystero) uses public Nostr relays only to introduce browsers; the handshake is encrypted with the meeting passcode |
| Video, audio, data | Direct WebRTC connections between participants (mesh) |
| Who's the host | The meeting ID ends with the host's public-key fingerprint; host actions are signed and checked by everyone |
| Accounts | None. Your name, settings and meetings are saved in your browser |
| Reminders | Built into the calendar invite |
| AI | Your browser calls the Claude API directly with your own key |

**Connection test:** open `#/selftest` (or **Settings → Run a connection test**) to check whether a browser and network can run calls.

**Self-hosting a relay (optional):** `npm run relay` starts a tiny signaling relay (`tools/relay.mjs`). Put it behind `wss://` and add it under **Settings → Custom relays**; it's then included in your invite links.

**Limits to know:** a direct (mesh) call suits about 10–15 people on video (more with cameras off). For hundreds of people with video, the `sfu-platform` branch has a media-server version. Your host key lives in your browser; move it with **Settings → Use your host role on another device**. On very strict networks, add a TURN server in **Settings** (e.g. free [Open Relay](https://www.metered.ca/tools/openrelay/) credentials).

---

## Develop

```bash
npm install
npm run dev      # http://localhost:5173/klauz/
npm test         # unit tests (calendar, booking time zones, links)
npm run build    # static site in dist/
```

Pushing to `main` builds and deploys to GitHub Pages via `.github/workflows/pages.yml`. In the repo, go to **Settings → Pages → Source: GitHub Actions** once.

Tech: React 19, TypeScript, Vite, Trystero, marked. No backend.

## Disclaimer

KlauzMeet is an independent project.

## License

Code: MIT. Guide text in `docs/`: CC BY 4.0 (see [LICENSE](LICENSE)).
