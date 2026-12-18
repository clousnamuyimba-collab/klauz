import { lazy, Suspense, useEffect, useState } from "react";
import { Home } from "./pages/Home";
import { MeetingsPage, SchedulePage } from "./pages/Schedule";
import { BookingSetup, BookPage } from "./pages/Booking";
import { SettingsPage } from "./pages/Settings";
import { HelpPage } from "./pages/Help";
import { SelfTest } from "./pages/SelfTest";
import { AccountPage } from "./pages/Account";
// The meeting (LiveKit) code loads only when someone joins a call.
const MeetingPage = lazy(() => import("./meeting/MeetingPage").then((m) => ({ default: m.MeetingPage })));
import { backendConfigured } from "./lib/backend";
import { useAuth } from "./lib/useAuth";

// Hash routing works on GitHub Pages with no server rewrites.
function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const h = () => {
      setHash(location.hash);
      window.scrollTo(0, 0);
    };
    window.addEventListener("hashchange", h);
    return () => window.removeEventListener("hashchange", h);
  }, []);
  return hash;
}

function parse(hash: string) {
  // Supabase puts sign-in tokens in the hash after email links; ignore those here.
  if (/access_token=|error_description=/.test(hash)) return { parts: ["account"], q: new URLSearchParams() };
  const raw = hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  return { parts: path.split("/").filter(Boolean).map(decodeURIComponent), q: new URLSearchParams(query) };
}

export function App() {
  const hash = useHash();
  const { parts, q } = parse(hash);
  const [route, arg] = parts;
  const { signedIn, user } = useAuth();

  if (route === "j" && arg) {
    const meetingId = arg.split("~")[0].toLowerCase(); // old Klauz links had "~hostkey" after the ID
    return (
      <Suspense fallback={<div className="center-screen"><div className="spinner" /><p className="muted">Loading…</p></div>}>
        <MeetingPage key={meetingId} meetingId={meetingId} passcode={q.get("pwd") ?? ""} />
      </Suspense>
    );
  }

  let page: React.ReactNode;
  switch (route) {
    case undefined:
      page = <Home />;
      break;
    case "schedule":
      page = <SchedulePage />;
      break;
    case "meetings":
      page = <MeetingsPage />;
      break;
    case "booking":
      page = <BookingSetup />;
      break;
    case "book":
      page = <BookPage pageId={arg ?? ""} />;
      break;
    case "settings":
      page = <SettingsPage />;
      break;
    case "account":
      page = <AccountPage />;
      break;
    case "help":
      page = <HelpPage slug={arg} />;
      break;
    case "selftest":
      page = <SelfTest />;
      break;
    default:
      page = (
        <div className="page narrow">
          <h1>Page not found</h1>
          <a href="#/">Go home</a>
        </div>
      );
  }
  const guest = route === "book";
  return (
    <div className="app">
      <header className="nav">
        <a href="#/" className="brand">
          <img src={`${import.meta.env.BASE_URL}favicon.svg`} alt="" width={28} height={28} />
          KlauzMeet
        </a>
        {!guest && (
          <nav>
            <a href="#/meetings" className={route === "meetings" || route === "schedule" ? "on" : ""}>
              Meetings
            </a>
            <a href="#/booking" className={route === "booking" ? "on" : ""}>
              Booking
            </a>
            <a href="#/help" className={route === "help" ? "on" : ""}>
              Help
            </a>
            <a href="#/settings" className={route === "settings" ? "on" : ""}>
              Settings
            </a>
            {backendConfigured && (
              <a href="#/account" className={`account-link ${route === "account" ? "on" : ""}`}>
                {signedIn ? (user?.user_metadata?.display_name || user?.email?.split("@")[0] || "Account") : "Sign in"}
              </a>
            )}
          </nav>
        )}
      </header>
      {!backendConfigured && (
        <div className="setup-banner">
          This copy of KlauzMeet isn't connected to its server yet. The site owner needs to finish setup (see the README).
        </div>
      )}
      <main>{page}</main>
      <footer className="foot muted small">
        KlauzMeet · video meetings in your browser ·{" "}
        <a href="https://github.com/clousnamuyimba-collab/klauz" target="_blank" rel="noopener noreferrer">
          Source
        </a>
      </footer>
    </div>
  );
}
