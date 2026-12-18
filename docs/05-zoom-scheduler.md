# 5. Zoom Scheduler (Calendar Sync & Booking Links)

[← Back to README](../README.md)

Zoom Scheduler connects to Google Calendar or Outlook so clients can book open slots and automatically receive a unique Zoom link.

---

## Step 1: Connect your external calendar

1. Open the **Zoom Workplace** desktop app and click the **Scheduler** tab in the left navigation (if hidden: **More (…) → Scheduler**), or go to `scheduler.zoom.us`.
2. Click **Get Started**.
3. Choose your calendar provider: **Sign in with Google** or **Sign in with Microsoft**.
4. Sign in and click **Allow** on the permissions screen so Zoom can read your busy times and add new appointments.
5. *(Optional)* To check conflicts across several calendars (e.g., personal Gmail and a business calendar): **Settings → Calendar → + Add Calendar**, then choose which calendars to **Check for conflicts** and which to **Add events to**.

## Step 2: Create & customize your booking page

1. Click **+ Create** (or **Create Schedule**) and select **One-on-One**.
2. **Details**
   - **Schedule Name:** what the guest sees (e.g., `1-on-1 Strategy Call`).
   - **Link:** customize the slug (e.g., `scheduler.zoom.us/yourname/strategy-call`).
   - **Duration:** 15, 30, 45, 60 minutes, or custom.
   - **Location:** keep **Zoom Meeting** so every booking gets a unique, passcode-protected link.
3. **Availability**
   - **Schedule:** your working days and hours (e.g., Mon–Fri, 9:00 AM–5:00 PM).
   - **Date Range:** how far ahead guests can book (e.g., within 30 rolling days).
   - **Buffer Time:** 10–15 minutes **after** (and **before** if needed) so calls never run back to back.
   - **Minimum Scheduling Notice:** at least 2 or 24 hours so nobody books 5 minutes ahead.

> 💡 **Time zones:** Scheduler shows slots in each guest's local time. Double-check your own time zone in Scheduler settings before publishing.

## Step 3: Add intake questions & automated reminders

1. **Notifications**
   - Choose **Calendar invitation** (recommended: puts the event straight on the guest's calendar with RSVP) or **Email confirmation**.
   - Turn on **Email reminders** and set two intervals (e.g., 24 hours and 1 hour before) to reduce no-shows.
2. **More Options**
   - Click **+ Add Question** to collect details before the call (e.g., WhatsApp / phone number, website or social handle, main goal for the session), and mark essential fields **Required**.
3. Click **Finish** to publish your booking page.

## Step 4: Share or embed your booking link

1. On the **Booking pages** dashboard, click **Copy Link** on your schedule and paste it into your Instagram bio, WhatsApp auto-reply, or email signature.
2. To embed on a website: click **Share** on the booking card, open the **Embed** tab, choose **Inline Embed** or **Pop-up Widget**, then **Copy Code** and paste it into WordPress, Wix, or your HTML.

---

## Next: automate what happens after a booking

Combine Scheduler with [Make.com Webhooks](03-make-webhooks.md): subscribe to `meeting.created` to log every new booking to Google Sheets and send a WhatsApp or Gmail confirmation automatically.
