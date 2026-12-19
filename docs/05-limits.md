# How KlauzMeet works, and its limits

[← Back to help](../README.md)

KlauzMeet is a website and nothing more. GitHub Pages delivers it to your browser, and from then on the browsers in a call talk to each other directly.

## Privacy
Sound, video, chat and files travel straight between the people in the call, encrypted from end to end. A few public relays help browsers find each other at the start, but they never see the call itself. KlauzMeet keeps no recordings, no chat and no accounts.

## Checking a call is private
In **People**, tap **⋯** beside someone and choose **Check safety code**. You both see a short row of emojis taken from your encrypted connection. Read them to each other: if they match, nobody is secretly in the middle.

For extra privacy, **Settings → Privacy & safety** can hide your IP address from others (it needs a TURN server) and start your meetings with the waiting room on.

## How many people
- With cameras on, calls run smoothly for about 10 to 15 people.
- Each browser only pulls video for the tiles on screen (up to 25 at a time), and everyone hears everyone.
- With cameras off, larger groups work well.

## Hosts
Host and co-host roles are signed with the creator's key, and every browser in the call checks that signature before obeying a host action.

## Growing bigger
Hundreds of people on video at once need a media server in the middle. A version built for that lives on the `sfu-platform` branch of the project, ready for the day a server is set up.
