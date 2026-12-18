import { useEffect, useRef, useState } from "react";
import { speechSupported, type Meeting } from "../engine";
import { Panel, fmtTime, useMeeting } from "./common";
import { getSettings } from "../../lib/storage";
import { downloadText } from "../../lib/ics";

import { Markdown } from "../../components/ui";
export { Markdown };

type Turn = { q: string; a: string; error?: boolean; streaming?: boolean };

export function AiPanel({ m, onClose }: { m: Meeting; onClose: () => void }) {
  useMeeting(m);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [turns]);
  useEffect(() => () => abort.current?.abort(), []);

  const ask = async (mode: string, label: string, question = "") => {
    setBusy(true);
    abort.current = new AbortController();
    setTurns((t) => [...t, { q: label, a: "", streaming: true }]);
    const patch = (fn: (t: Turn) => Turn) => setTurns((all) => [...all.slice(0, -1), fn(all[all.length - 1])]);
    try {
      await m.askAi(mode, question, (chunk) => patch((t) => ({ ...t, a: t.a + chunk })), abort.current.signal);
      patch((t) => ({ ...t, streaming: false }));
    } catch (e) {
      patch((t) => ({ ...t, streaming: false, error: true, a: t.a || (e instanceof Error ? e.message : "Something went wrong.") }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="Klauz AI" onClose={onClose}>
      <p className="muted small">Private to you. Answers come from this meeting's captions, chat, Q&A and polls.</p>
      {!m.captionsOn && !m.state?.captionsForAll && <p className="muted small">Tip: turn on live captions so Klauz AI can follow what's said out loud.</p>}
      <div className="row gap-s wrap">
        <button className="btn sm" disabled={busy} onClick={() => ask("catchup", "Catch me up")}>
          Catch me up
        </button>
        <button className="btn sm" disabled={busy} onClick={() => ask("actions", "Action items")}>
          Action items
        </button>
        <button className="btn sm" disabled={busy} onClick={() => ask("notes", "Draft live notes")}>
          Live notes
        </button>
        <button className="btn sm" disabled={busy} onClick={() => ask("mentioned", "Was I mentioned?")}>
          Was I mentioned?
        </button>
        <button className="btn sm" disabled={busy} onClick={() => ask("summary", "Summary")}>
          Summary
        </button>
      </div>
      <div className="ai-turns">
        {turns.map((t, i) => (
          <div key={i} className="ai-turn">
            <div className="ai-q">{t.q}</div>
            <div className={`ai-a ${t.error ? "bad" : ""}`}>
              {t.a ? <Markdown text={t.a} /> : <span className="muted">Thinking…</span>}
              {!t.streaming && t.a && !t.error && (
                <button className="btn sm ghost" onClick={() => downloadText("klauzmeet-ai.md", `# ${t.q}\n\n${t.a}`)}>
                  Download
                </button>
              )}
            </div>
          </div>
        ))}
        <div ref={end} />
      </div>
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) void ask("ask", q.trim(), q.trim());
          setQ("");
        }}
      >
        <div className="row gap-s">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about this meeting…" />
          {busy ? (
            <button type="button" className="btn" onClick={() => abort.current?.abort()}>
              Stop
            </button>
          ) : (
            <button className="btn primary" disabled={!q.trim()}>
              Ask
            </button>
          )}
        </div>
      </form>
    </Panel>
  );
}

export function CaptionsPanel({ m, onClose }: { m: Meeting; onClose: () => void }) {
  useMeeting(m);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [m.captions.length]);
  const supported = speechSupported();
  return (
    <Panel
      title="Captions & transcript"
      onClose={onClose}
      actions={
        <button
          className="btn sm"
          disabled={!m.captions.length}
          onClick={() => downloadText(`klauzmeet-transcript-${new Date().toISOString().slice(0, 10)}.txt`, m.captions.map((c) => `[${fmtTime(c.ts)}] ${c.name}: ${c.text}`).join("\n"))}
        >
          Download
        </button>
      }
    >
      {!supported && <p className="card warn">Your browser can't make captions (use Chrome, Edge or Safari). You'll still see other people's captions.</p>}
      {supported && (
        <div className="row gap-s wrap">
          <button className="btn sm primary" onClick={() => (m.captionsOn ? m.stopCaptions() : m.startCaptions())}>
            {m.captionsOn ? "Stop my captions" : "Turn on my captions"}
          </button>
          {m.canModerate && m.state && (
            <button className="btn sm" onClick={() => m.host("settings", { settings: { captions_for_all: !m.state!.captionsForAll } })}>
              {m.state.captionsForAll ? "Stop asking everyone" : "Turn on for everyone"}
            </button>
          )}
        </div>
      )}
      <p className="muted small">Each person's browser transcribes their own voice and shares the text. Language: {getSettings().captionLang} (change in Settings).</p>
      <div className="transcript">
        {m.captions.length === 0 && <p className="muted center">No captions yet.</p>}
        {m.captions.slice(-500).map((c) => (
          <p key={c.from + c.id}>
            <span className="muted">{fmtTime(c.ts)}</span> <strong>{c.name}:</strong> {c.text}
          </p>
        ))}
        <div ref={end} />
      </div>
    </Panel>
  );
}

export function CaptionOverlay({ m }: { m: Meeting }) {
  useMeeting(m);
  const now = Date.now();
  const live = [...m.liveCaptions.values()].filter((c) => now - c.ts < 6000);
  const recent = m.captions.filter((c) => now - c.ts < 5000).slice(-2);
  const lines = [...recent.filter((r) => !live.some((l) => l.from === r.from)), ...live].slice(-3);
  if (!lines.length) return null;
  return (
    <div className="caption-overlay" aria-live="polite">
      {lines.map((c) => (
        <div key={c.id + c.from}>
          <strong>{c.name}:</strong> {c.text}
        </div>
      ))}
    </div>
  );
}
