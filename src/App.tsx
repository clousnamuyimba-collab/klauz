import { MovedPage, MoveInPage, OLD_HOST } from "./pages/Move";
import { isOfficialHost } from "./lib/official";
import { FramedNotice, UnauthorizedCopy } from "./components/CopyGuard";
import { UnlockHostScreen, useHostKeyState } from "./components/HostKeyLock";
import { DeviceClaimPage } from "./pages/DeviceLink";
import { useEffect, useState } from "react";
import { Home } from "./pages/Home";
import { MeetingsPage, SchedulePage } from "./pages/Schedule";
import { BookingSetup, BookPage } from "./pages/Booking";
import { SettingsPage } from "./pages/Settings";
import { HelpPage } from "./pages/Help";
import { SelfTest } from "./pages/SelfTest";
import { MeetingPage } from "./meeting/MeetingPage";
import { customRelays, parseRelays } from "./lib/storage";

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
  const raw = hash.replace(/^#\/?/, "");
  const [path, query = ""] = raw.split("?");
  return { parts: path.split("/").filter(Boolean).map(decodeURIComponent), q: new URLSearchParams(query) };
}

export function App() {
  if (!isOfficialHost()) return <UnauthorizedCopy />;
  if (isFramed()) return <FramedNotice />;
  if (location.hostname === OLD_HOST) return <MovedPage />;
  return <OfficialApp />;
}

function isFramed() {
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

function OfficialApp() {
  const hash = useHash();
  const { parts, q } = parse(hash);
  const [route, arg] = parts;
  const { locked } = useHostKeyState();
  if (route === "move") return <MoveInPage encoded={arg ?? ""} />;
  // A PIN-locked host key must be unlocked first (booking pages and help stay open to everyone).
  if (locked && !["book", "help", "device"].includes(route ?? "")) return <UnlockHostScreen />;

  if (route === "j" && arg) {
    return (
      <MeetingPage
        key={arg}
        roomId={arg}
        passcode={q.get("pwd") ?? ""}
        waitingRoom={q.get("wr") === "1"}
        title={q.get("title") ?? undefined}
        relays={q.get("r") ? parseRelays(q.get("r")!) : customRelays()}
      />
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
      page = <BookPage encoded={arg ?? ""} />;
      break;
    case "settings":
      page = <SettingsPage />;
      break;
    case "help":
      page = <HelpPage slug={arg} />;
      break;
    case "device":
      page = <DeviceClaimPage encoded={arg ?? ""} />;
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
          </nav>
        )}
      </header>
      <main>{page}</main>
      <footer className="foot muted small">
        KlauzMeet · AI-powered, peer-to-peer video meetings · no accounts, no servers ·{" "}
        <a href="https://github.com/klauzmeet/klauzmeet.github.io" target="_blank" rel="noopener noreferrer">
          Source
        </a>
      </footer>
    </div>
  );
}
