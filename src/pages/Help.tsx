import { marked } from "marked";

// The Zoom guides in /docs are bundled into the app as a help library.
const docs = import.meta.glob("../../docs/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const bySlug = Object.fromEntries(
  Object.entries(docs).map(([path, text]) => [path.split("/").pop()!.replace(/\.md$/, ""), text]),
);

const KLAUZ_GUIDE = `# Using KlauzMeet

## Start or join
- **New meeting** starts a call right away. Share the invite link from **Invite & meeting info**.
- **Join**: open the invite link you were sent, or paste it on the home page.
- Before joining, check your camera and microphone, choose devices, and type your name.

## In the meeting
| Button | What it does |
|---|---|
| Mute / Stop video | Turn your mic or camera on and off (shortcuts: **Alt+A**, **Alt+V**) |
| Share | Share a window, tab or your whole screen. **More → Share screen with sound** includes computer audio |
| People | See everyone, raise your hand, rename yourself. Hosts can mute, spotlight, make co-hosts and remove people |
| Chat | Message everyone or one person privately |
| React | Send an emoji or raise your hand |
| Polls | Hosts create polls and graded quizzes; everyone answers live |
| Q&A | Ask questions, upvote, see answers. Hosts answer live or in writing |
| Rooms | Hosts open breakout rooms (automatic, manual or self-select) with a timer |
| More | KlauzMeet AI, captions & transcript, recording, invite info, security |

Double-click any video to make it fill the screen. Use the 📌 pin to keep someone large just for you.

## Host tools
- **Waiting room**: people wait until you admit them. Turn it on when scheduling, or any time under **People → Security**.
- **Lock meeting**: stop anyone new from joining.
- **Suspend participant activities**: in an emergency, mutes everyone, stops cameras and screen sharing, turns off chat and locks the meeting.
- **End**: leave, or end the meeting for everyone.
- You're the host of meetings you create **from this browser**. Open them from the same browser to keep host powers.

## Captions, AI and recording
- **Captions**: each person's browser transcribes their own voice (Chrome, Edge or Safari). Hosts can turn captions on for everyone.
- **KlauzMeet AI** uses your own Claude API key (add it in **Settings**). Ask "Catch me up", list action items, or get a summary after the call.
- **Record** saves the meeting as a video file on your device. Tell people you're recording (KlauzMeet posts a notice in chat for you).

## Scheduling & booking
- **Schedule** creates a meeting link with a passcode, a calendar invite (.ics) with reminders, and ready-to-send WhatsApp and email invitations.
- **Booking page** gives you one link where people pick a time that suits your availability. Each booking gets its own meeting with you as host.

## Good to know
- Calls go **directly between browsers**, encrypted end-to-end. KlauzMeet has no servers and keeps no recordings.
- Best for up to about **6 people with video** (more with cameras off). Turn on **Low-bandwidth mode** in Settings on mobile data.
- If people can't see or hear each other on a strict network, add a free **TURN server** in Settings.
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
