import { marked } from "marked";

// The Zoom guides in /docs are bundled into the app as a help library.
const docs = import.meta.glob("../../docs/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const bySlug = Object.fromEntries(
  Object.entries(docs)
    .map(([path, text]) => [path.split("/").pop()!.replace(/\.md$/, ""), text] as const)
    .filter(([slug]) => slug !== "ARCHITECTURE"), // technical doc, linked from the README instead
);

const KLAUZ_GUIDE = `# Using KlauzMeet

## Start or join
- **New meeting** starts a call right away, and you're the host. No account needed.
- **Join**: open the invite link, or type the 10-character meeting ID on the home page.
- Before joining, check your camera and microphone, pick devices and type your name.

## Big meetings (up to 1,000 people)
- **Gallery** shows up to 25 people per page (fewer on phones). Use **‹ ›** or **Alt+← / Alt+→** to change pages.
- **Speakers** shows the people who spoke most recently.
- You hear everyone who's unmuted, wherever they are in the gallery. Video only loads for the people on your screen, so big meetings stay smooth.
- **People** has search and filters (raised hands, hosts, unmuted, waiting) for finding anyone in a large meeting.

## In the meeting
| Button | What it does |
|---|---|
| Mute / Stop video | Turn your mic or camera on and off (shortcuts: **Alt+A**, **Alt+V**) |
| Share | Share a window, tab or your whole screen, with sound |
| People | Everyone in the meeting, raise your hand, rename yourself. Hosts get controls here |
| Chat | Message everyone, or search a name to message someone privately |
| React | Send an emoji or raise your hand |
| Polls | Hosts run polls and graded quizzes |
| Q&A | Ask and upvote questions; hosts answer live or in writing |
| Rooms | Breakout rooms |
| More | Klauz AI, captions & transcript, recording, invite info, security |

## Hosts
- **Anyone can be the host.** Whoever creates a meeting hosts it, and a host can make anyone else the host (**People → ⋯ → Make host**) or a co-host.
- **Sign in** (free) to keep host controls on every device. As a guest, you host from the browser you used.
- Host controls are checked by KlauzMeet's server, so nobody can fake them: waiting room, lock, mute all, ask to unmute, stop video, remove (they can't rejoin), spotlight, and turning off chat, screen sharing or unmuting for participants.
- **Suspend participant activities** mutes everyone, stops cameras and screen sharing, turns off chat and locks the meeting.
- **End → End meeting for all** closes the meeting for everyone.

## Klauz AI, captions and recording
- **Klauz AI** works straight away: *Catch me up*, *Action items*, *Live notes*, *Was I mentioned?*, or ask anything. Answers stream in as they're written. There's a daily fair-use allowance, which is larger when you're signed in.
- **Captions**: each person's browser transcribes their own voice (Chrome, Edge or Safari). Hosts can turn captions on for everyone.
- **Record** saves what's on your screen plus everyone's audio as a video file on your device.

## Scheduling & booking
- **Schedule** creates a meeting with a passcode, a calendar invite (.ics) with reminders, and ready-made WhatsApp and email invitations.
- **Booking page**: share one link; people pick a time from your availability and the meeting appears in **My meetings**, with you as host.

## Connection problems?
Run **Settings → Run a connection test**. KlauzMeet sets up relay servers automatically for strict mobile and office networks.
`;

const TITLES: Record<string, string> = {
  "01-feature-overview": "Zoom Workplace feature overview",
  "02-power-user-tips": "Zoom power-user tips",
  "03-make-webhooks": "Zoom webhooks with Make.com",
  "04-dual-stream-recording": "Zoom dual-stream recording",
  "05-zoom-scheduler": "Zoom Scheduler",
  SOURCES: "Sources",
};

function render(md: string) {
  const html = marked.parse(md, { async: false }) as string;
  // Turn links between guide files into in-app links.
  return html
    .replace(/href="(?:\.\.\/)?README\.md"/g, 'href="#/help"')
    .replace(/href="([\w-]+)\.md(#[^"]*)?"/g, (_m, slug) => `href="#/help/${slug}"`)
    .replace(/<a href="http/g, '<a target="_blank" rel="noopener noreferrer" href="http');
}

export function HelpPage({ slug }: { slug?: string }) {
  const text = slug ? bySlug[slug] : KLAUZ_GUIDE;
  if (!text)
    return (
      <div className="page narrow">
        <p>That help page doesn't exist.</p>
        <a href="#/help">Back to help</a>
      </div>
    );
  return (
    <div className="page help">
      <nav className="help-nav">
        <a href="#/help" className={!slug ? "on" : ""}>
          Using KlauzMeet
        </a>
        <div className="muted small help-sep">Zoom guides</div>
        {Object.keys(bySlug)
          .sort()
          .map((s) => (
            <a key={s} href={`#/help/${s}`} className={slug === s ? "on" : ""}>
              {TITLES[s] ?? s}
            </a>
          ))}
      </nav>
      <article className="md card" dangerouslySetInnerHTML={{ __html: render(text) }} />
    </div>
  );
}
