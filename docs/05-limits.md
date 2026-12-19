# Limits and how KlauzMeet works

[← Back to help](../README.md)

KlauzMeet runs entirely as a website on GitHub Pages. There's no media server, so each browser connects directly to the others.

- **Video**: smooth for about 10–15 people with cameras on. Everyone still hears everyone, but each person only receives video for the tiles on their screen (up to 25 per page).
- **Audio-only**: larger groups work best with cameras off.
- **Privacy**: media is encrypted end-to-end between browsers. Public relays are only used to help browsers find each other.
- **Hosts**: host and co-host roles are signed by the creator's key and checked by every browser.
- **Bigger meetings**: hundreds of people with video need a media server (an SFU). The `sfu-platform` branch has that version, ready for when a server is set up.
