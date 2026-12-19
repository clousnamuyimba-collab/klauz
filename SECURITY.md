# Security

KlauzMeet runs entirely in the browser. It has no server, no database and no accounts, and it never stores recordings or chat outside the user's own device.

## Reporting a problem

If you find a security problem, please don't open a public issue. Use **Security → Report a vulnerability** on this repository to tell us privately, with steps to reproduce it. We'll reply as soon as we can and credit you when it's fixed, if you'd like.

## How KlauzMeet protects users

- Calls, chat and files travel directly between browsers, encrypted end to end.
- Host actions and roles are signed with the meeting creator's key and checked by every browser.
- People in the waiting room receive no audio, video or chat.
- The published site uses a Content Security Policy, so only KlauzMeet's own scripts can run.
- Links in AI answers and guides are limited to real web and email addresses.
- API keys are kept only in the user's own browser and are never part of the site.
- The Claude API key can be locked with a PIN (AES-GCM, PBKDF2 600,000 rounds) or kept only for the open tab.
- Device links for moving the host role are encrypted and need a one-time code shown only on the original screen.
- Each pair of people can compare an emoji safety code taken from their encrypted connection to rule out eavesdropping.
- Floods of chat, reactions or captions from one person are blocked, names are cleaned of hidden characters, and names that pretend to be staff are flagged.
- New meetings get strong passcodes; a setting turns the waiting room on by default, and another hides your IP address behind a TURN server.
- KlauzMeet refuses to run inside another website's frame, or on any site other than the official one.
- Build tools are pinned to exact versions, and nothing is published unless the dependency audit, type check and tests pass.
- The host key can be locked with a PIN; booking links are signed by the host and checked by visitors' browsers.
- Chat history is only shared with admitted people, only taken from verified hosts, and cleaned before display.
- Everyone joins with a lasting key, so people removed by the meeting creator can't rejoin by reloading.
- KlauzMeet AI treats meeting content as information only and flags attempts to steer it.
- Dependabot and CodeQL watch the code for known weaknesses, and a daily copy watch looks for copies.
