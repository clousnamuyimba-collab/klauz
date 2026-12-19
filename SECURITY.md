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
- Dependabot and CodeQL watch the code for known weaknesses.
