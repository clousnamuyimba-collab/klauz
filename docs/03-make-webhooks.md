# 3. Connect Zoom Webhooks to Make.com (Alerts & Follow-Ups)

[← Back to README](../README.md)

Zoom requires every custom webhook URL to pass a **Challenge-Response Check (CRC)** within **3 seconds** when you save it (and every 72 hours afterward). Build the receiver in Make.com first so validation succeeds on the first try.

```
Zoom event ──► Make.com Custom webhook ──► Router
                                            ├─ [event = endpoint.url_validation] ──► Webhook response (CRC)
                                            └─ [event ≠ endpoint.url_validation] ──► Your action (Sheets, Gmail, WhatsApp…)
```

---

## Step 1: Create the webhook listener in Make.com

1. Log in to Make.com and click **+ Create a new scenario** (top-right).
2. Click the large **+** in the center, search for **Webhooks**, and select **Custom webhook**.
3. Click **Add** next to the Webhook field, name it `Zoom Event Listener`, and click **Save**.
4. Make shows a unique URL. Click **Copy address to clipboard**.
5. Leave this Make tab open; you'll return after grabbing your Zoom Secret Token.

## Step 2: Create a webhook app in the Zoom Marketplace

1. In a new tab, go to the **Zoom App Marketplace** and sign in.
2. Top-right: **Develop → Build App**.
3. Choose **Webhook Only** (or **General App** if you'll make API calls later) and click **Create**.
4. Enter an **App Name** (e.g., `Make Automation`), your **Company Name**, and **Developer Contact Email**, then click **Continue**.
5. On the **Feature** tab, find the **Secret Token** box and click **Copy**.
   > Don't copy the Verification Token; the CRC uses the **Secret Token**.
6. Turn **Event Subscriptions** on, then click **+ Add Event Subscription**.
7. Enter a **Subscription Name** (e.g., `Booking and Meeting Alerts`) and paste your Make.com URL into **Event notification endpoint URL**.
8. Click **+ Add Events** and choose your triggers:
   - **Booking/attendance alerts:** open **Meeting** and check *Meeting has been created*, *Participant/Host joined meeting*, and *Meeting has ended*.
   - **Video/transcript follow-ups:** open **Recording** and check *All Recordings have completed*.
9. Click **Done**. **Don't click Validate yet**; go back to Make.com first.

## Step 3: Configure Make.com to pass Zoom's 3-second validation

1. In your scenario, click **+** after the Custom webhook, search **Flow Control**, and select **Router**.
2. Click **+** on the top branch of the Router, search **Webhooks**, and select **Webhook response**.
3. Configure the Webhook response:
   - **Status:** `200`
   - **Body:** paste the JSON below, replacing `YOUR_ZOOM_SECRET_TOKEN` with the token from Step 2 (keep the semicolons):

   ```json
   {
     "plainToken": "{{1.payload.plainToken}}",
     "encryptedToken": "{{sha256(1.payload.plainToken; hex; YOUR_ZOOM_SECRET_TOKEN)}}"
   }
   ```

   > In Make's `sha256` function, slot 1 is the text to hash, slot 2 is the output encoding (`hex`), and slot 3 is the HMAC key: your Zoom Secret Token.

   > 🔐 **Security:** never commit your real Secret Token to this or any repository.

4. Click **OK**, then click the **wrench** icon on the dotted line between the Router and Webhook response to add a filter:
   - **Label:** `URL Validation`
   - **Condition:** `{{1.event}}` → **Text operators: Equal to** → `endpoint.url_validation`
5. Click **OK** to save the filter.

## Step 4: Build your alert & follow-up branch

1. Click **+** on the second (bottom) branch to add your real action, for example:
   - **WhatsApp Business Cloud / Gmail:** send an instant confirmation or post-call follow-up.
   - **Google Sheets / Notion:** log the participant's name, email, meeting topic, and join time.
2. Click the **wrench** on the dotted line into this branch to add a filter:
   - **Label:** `Live Zoom Events`
   - **Condition:** `{{1.event}}` → **Text operators: Not equal to** → `endpoint.url_validation`
3. Click **Save** (floppy-disk icon) and turn the scenario **ON** (bottom-left switch).

## Step 5: Validate & activate in Zoom

1. Switch back to the Zoom App Marketplace tab.
2. Click **Validate** next to your endpoint URL. You should see a green **Validated** checkmark within 1–2 seconds.
3. Click **Save**, continue to the **Activation** tab, and click **Activate your app**.

---

## Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| Validation fails / times out | Scenario is OFF, or not saved | Turn the scenario ON and click Save before validating |
| Validation fails with a token error | Verification Token used instead of Secret Token | Re-copy the **Secret Token** into the `sha256` formula |
| Real events also return the CRC body | Filters missing | Add both Router filters exactly as above |
| Events stop arriving after a few days | Periodic re-validation failed | Make sure the scenario stays ON and isn't out of operations |

## Example event names

| Event | Use it for |
|---|---|
| `meeting.created` | Booking confirmations |
| `meeting.participant_joined` | Attendance logging |
| `meeting.ended` | Post-call follow-up messages |
| `recording.completed` | Uploading recordings / sending transcripts |
