# KlauzMeet

**AI-powered video meetings that open in your browser. Free, private, nothing to install.**

👉 **Start a call: https://clousnamuyimba-collab.github.io/klauz/**

KlauzMeet is a complete, AI-powered meeting platform that lives entirely on GitHub Pages. Its built-in assistant, KlauzMeet AI, was built by a team of experts: it catches latecomers up, finds the action items and writes the summary, and live captions turn speech into text as people talk. When you join a call, your browser connects straight to the other people in it, and everything you send is encrypted end to end. There are no accounts, no meeting servers and no stored recordings. You don't need a paid plan, and calls have no time limit.

---

## What you can do

**Meet**
- Start a call in one tap, or join from a link after checking your camera and mic
- Page through a gallery of up to 25 faces at a time, or follow whoever is speaking
- Pin someone for yourself, spotlight them for everyone, or double-click to go full screen
- Share a tab, a window or your whole screen, with sound, and switch tabs without stopping
- Chat with the group or one person, send reactions, raise your hand
- Turn on live captions and download the transcript
- Record the call to your device as MP4, with an optional audio file for each speaker
- Use low-bandwidth mode on mobile data

**Present with confidence** ([presenter's guide](docs/06-presenters-guide.md))
- Presenter view keeps your audience in sight while you share
- The toolbar fades while you present, with shortcuts for everything (Alt+A, V, S, H, ←, →)
- Companion device mode lets your phone watch chat and faces silently
- Speak live into every breakout room at once
- Shared notes the whole group edits together
- Chat is kept per meeting on your device, with Save chat and auto-save when you leave

**Host**
- Anyone can start a meeting and host it, and the creator can make others hosts or co-hosts
- Carry your host role to another device with a private link
- Waiting room, passcodes and meeting lock
- Mute one person or everyone, ask to unmute, stop video or sharing, lower hands
- Switch off chat, sharing or unmuting for participants
- Search and filter a long participant list
- Remove people for good, or suspend all activity in an emergency
- End the call for everyone

Every host action is signed, and each browser checks the signature, so nobody can fake host powers.

**Engage**
- Polls (single or multiple answers, anonymous if you like) and graded quizzes
- Q&A with upvotes, written or live answers, and private replies
- Breakout rooms assigned automatically, by hand or by choice, with timers and announcements

**KlauzMeet AI** (Claude, with your own API key)
- During the call, privately: catch me up, list the action items, was I mentioned?
- Afterwards: a clear summary of decisions, actions and open questions

**Plan ahead**
- Scheduled meetings with calendar files and reminders, plus ready-made WhatsApp and email invitations
- A booking page where people pick a time that suits you, in their own time zone, and each booking gets its own meeting

**Help** built into the app, from the guides in [docs/](docs/).

---

## Under the hood

| Job | How KlauzMeet handles it without a server |
|---|---|
| Introducing browsers | [Trystero](https://github.com/dmotz/trystero) uses public Nostr relays just to put browsers in touch. The handshake is encrypted with the meeting passcode |
| Carrying sound, video and data | Direct WebRTC links between participants, with video sent only to people who have you on screen |
| Proving who the host is | The meeting ID ends in the creator's key fingerprint. Roles and host actions are signed and verified by everyone |
| Remembering you | Your name, settings, meetings and chat stay in your own browser |
| Reminders | Built into the calendar file |
| AI | Your browser talks to the Claude API with your key |

**Connection test:** open **Settings → Run a connection test** (or `#/selftest`) to see whether a browser and network can handle calls.

**Your own relay (optional):** `npm run relay` starts a small signalling relay (`tools/relay.mjs`). Serve it over `wss://`, add it under **Settings → Custom relays**, and your invite links will include it.

**Know the limits:** direct calls are smooth for about 10–15 people with cameras on, and more with cameras off. For hundreds on video, the `sfu-platform` branch has a media-server version. Your host key lives in your browser, so use **Settings → Use your host role on another device** to move it. On very strict networks, add a TURN server in **Settings**.

---

## Working on the code

This section is for the KlauzMeet team and anyone the owner has given written permission.

```bash
npm install
npm run dev      # http://localhost:5173/klauz/
npm test         # unit tests
npm run build    # static site in dist/
```

Every push to `main` builds the site and publishes it to GitHub Pages through `.github/workflows/pages.yml`. In a new copy of the repo, set **Settings → Pages → Source** to **GitHub Actions** once.

Built with React 19, TypeScript, Vite, Trystero and marked. There is no backend.

## License

Copyright © 2026 clousnamuyimba-collab. **All rights reserved.** KlauzMeet is proprietary: you may use it through the official website, but you may not copy, host, modify or redistribute any part of it without written permission. See [LICENSE](LICENSE).
