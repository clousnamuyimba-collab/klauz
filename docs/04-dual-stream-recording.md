# 4. Dual-Stream Recording (Separate Facecam & Screen)

[← Back to README](../README.md)

To edit your facecam and screen independently in **CapCut** or **Premiere Pro**, Zoom needs to record two separate `.mp4` tracks instead of burning your webcam into a corner of the screen share.

> **Requirement:** dual-stream video recording needs a Zoom **Pro, Business, or Enterprise** plan with **Cloud Recording**. On a free plan, see the [alternative](#free-plan-alternative) at the end.

---

## Step 1: Enable separate video streams in cloud settings

1. Sign in to the **Zoom Web Portal**.
2. In the left sidebar, click **Settings**, then the **Recording** tab.
3. Turn **Cloud recording** on.
4. Under the Cloud recording checkboxes:
   - ☐ Uncheck **Record active speaker with shared screen** (avoids an extra combined file).
   - ☐ Uncheck **Record gallery view with shared screen**.
   - ☑ Check **Record active speaker, gallery view and shared screen separately**.
   - In that expanded list, ☑ check **Active speaker** and ☑ **Shared screen**.
5. Under **Advanced cloud recording settings**, check:
   - ☑ **Record a separate audio file of each participant** (clean isolated mic audio).
   - ☑ **Optimize for 3rd party video editor** (constant frame rate and standard codecs so audio doesn't drift out of sync).
6. Click **Save**.

## Step 2: Record your session

1. Start your Zoom meeting and share your screen.
2. **Solo-recording tip:** open **Participants**, hover over your own name, and click **More → Spotlight for Everyone**. This keeps your webcam as the "active speaker" for the whole recording, so background noise never switches the facecam file away from you.
3. Click **Record** (or **More → Record**) and choose **Record to the Cloud**.
4. When finished, click **Stop Recording** and end the meeting.

## Step 3: Download & edit both tracks

1. Wait a few minutes for processing, then open **Recordings & Transcripts** in the Web Portal.
2. Click your meeting title and download both video files:
   - `…_shared_screen_….mp4`: full-resolution screen capture
   - `…_speaker_….mp4`: full-screen facecam
3. In CapCut (desktop or mobile) or Premiere Pro:
   - Drag the **shared screen** file onto **Video Track 1** (bottom layer).
   - Drag the **speaker** file onto **Video Track 2**, lined up at `00:00:00`.
   - Select the speaker clip, scale it to ~25%, and move it to a corner, or apply a circle mask:
     - **CapCut:** Video → Mask → Circle
     - **Premiere Pro:** Opacity → Ellipse Mask
   - To make your face fill the screen for emphasis, split Track 2 and scale that section back up to 100%; the screen recording underneath stays untouched.

---

## Free-plan alternative

Record your screen in Zoom **locally** while recording your facecam on your phone at the same time. **Clap once on camera** before you start speaking; the sharp spike in both audio tracks lets you line them up in CapCut or Premiere in seconds.
