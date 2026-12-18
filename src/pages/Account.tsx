import { useState } from "react";
import { appBaseUrl } from "../lib/ids";
import { backendConfigured, supabase } from "../lib/backend";
import { useAuth } from "../lib/useAuth";
import { saveProfile } from "../lib/storage";

export function AccountPage() {
  const { user, ready, signedIn } = useAuth();
  const [mode, setMode] = useState<"signin" | "signup" | "magic">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [name, setName] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  if (!backendConfigured || !supabase)
    return (
      <div className="page narrow">
        <h1>Account</h1>
        <p className="muted">KlauzMeet's server isn't connected yet, so accounts aren't available.</p>
      </div>
    );
  if (!ready) return <div className="page narrow muted">Loading…</div>;

  const run = async (fn: () => Promise<{ error: { message: string } | null }>, ok: string) => {
    setBusy(true);
    setMsg(null);
    const { error } = await fn();
    setBusy(false);
    setMsg(error ? { ok: false, text: error.message } : { ok: true, text: ok });
  };
  const redirect = `${appBaseUrl()}#/account`;
  const isGuest = !!user?.is_anonymous;

  if (signedIn)
    return (
      <div className="page narrow">
        <h1>Your account</h1>
        <section className="card stack">
          <p>
            Signed in as <strong>{user!.email}</strong>
          </p>
          <p className="muted">
            You're the host of every meeting you create, on any device where you sign in. Hosts can also hand the host role to anyone in a
            meeting.
          </p>
          <label>
            Display name
            <input defaultValue={user!.user_metadata?.display_name ?? ""} onChange={(e) => setName(e.target.value)} maxLength={40} />
          </label>
          <div className="row gap-s">
            <button
              className="btn primary"
              disabled={!name.trim() || busy}
              onClick={() =>
                run(async () => {
                  saveProfile({ name: name.trim() });
                  const r = await supabase!.auth.updateUser({ data: { display_name: name.trim() } });
                  if (!r.error) await supabase!.from("users").update({ display_name: name.trim() }).eq("id", user!.id);
                  return r;
                }, "Saved.")
              }
            >
              Save name
            </button>
            <button className="btn" onClick={() => run(() => supabase!.auth.signOut(), "Signed out.")}>
              Sign out
            </button>
          </div>
          {msg && <p className={msg.ok ? "ok" : "bad"}>{msg.text}</p>}
        </section>
      </div>
    );

  return (
    <div className="page narrow">
      <h1>{mode === "signup" ? (isGuest ? "Save your guest session as an account" : "Create an account") : "Sign in"}</h1>
      <p className="muted">
        You don't need an account to join or even host a meeting. An account keeps your host controls, meetings and booking page on every device.
      </p>
      {isGuest && mode === "signup" && (
        <p className="card">You're using KlauzMeet as a guest. Creating an account keeps the meetings you already host, and lets you host them from other devices too.</p>
      )}
      <div className="tabs light">
        <button className={mode === "signin" ? "on" : ""} onClick={() => setMode("signin")}>
          Sign in
        </button>
        <button className={mode === "signup" ? "on" : ""} onClick={() => setMode("signup")}>
          Create account
        </button>
        <button className={mode === "magic" ? "on" : ""} onClick={() => setMode("magic")}>
          Email me a link
        </button>
      </div>
      <form
        className="card stack"
        onSubmit={(e) => {
          e.preventDefault();
          if (mode === "magic")
            void run(() => supabase!.auth.signInWithOtp({ email, options: { emailRedirectTo: redirect } }), "Check your email for a sign-in link.");
          else if (mode === "signin") void run(() => supabase!.auth.signInWithPassword({ email, password }), "Signed in.");
          else if (isGuest)
            // Upgrade the anonymous user in place: same user id, so their meetings stay theirs.
            void run(() => supabase!.auth.updateUser({ email, password, data: { display_name: name.trim() } }, { emailRedirectTo: redirect }), "Check your email to confirm your account.");
          else
            void run(
              () => supabase!.auth.signUp({ email, password, options: { emailRedirectTo: redirect, data: { display_name: name.trim() } } }),
              "Check your email to confirm your account.",
            );
        }}
      >
        {mode === "signup" && (
          <label>
            Your name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} required />
          </label>
        )}
        <label>
          Email
          <input type="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="email" />
        </label>
        {mode !== "magic" && (
          <label>
            Password
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              minLength={8}
              autoComplete={mode === "signin" ? "current-password" : "new-password"}
            />
          </label>
        )}
        <button className="btn primary big" disabled={busy}>
          {mode === "signin" ? "Sign in" : mode === "signup" ? "Create account" : "Send link"}
        </button>
        {msg && <p className={msg.ok ? "ok" : "bad"}>{msg.text}</p>}
      </form>
    </div>
  );
}
