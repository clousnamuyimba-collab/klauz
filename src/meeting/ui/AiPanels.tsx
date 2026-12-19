import { useEffect, useRef, useState } from "react";
import { renderMarkdown } from "../../lib/safeMarkdown";
import { speechSupported, type Meeting } from "../engine";
import { Panel, fmtTime, useMeeting } from "./common";
import { askClaude, AiError, MEETING_SYSTEM, SUMMARY_PROMPT } from "../../lib/ai";
import { keyState, onKeyChange } from "../../lib/keyVault";
import { getSettings } from "../../lib/storage";
import { UnlockKey } from "../../components/AiKeyCard";
import { downloadText } from "../../lib/ics";

export function Markdown({ text }: { text: string }) {
  // AI text: raw HTML is escaped and only safe links are kept.
  return <div className="md" dangerouslySetInnerHTML={{ __html: renderMarkdown(text) }} />;
}

type Turn = { q: string; a: string; error?: boolean };

export function AiPanel({ m, onClose, onOpenSettings }: { m: Meeting; onClose: () => void; onOpenSettings: () => void }) {
  useMeeting(m);
  const [turns, setTurns] = useState<Turn[]>([]);
  const [q, setQ] = useState("");
  const [busy, setBusy] = useState(false);
  const [ks, setKs] = useState(keyState());
  useEffect(() => onKeyChange(() => setKs(keyState())), []);
  const hasKey = ks === "unlocked" || ks === "tab" || ks === "plain";
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [turns.length, busy]);

  const ask = async (question: string, label = question) => {
    setBusy(true);
    try {
      const a = await askClaude(MEETING_SYSTEM, `${m.record()}\n\n---\nMy name: ${m.me?.name}\nQuestion: ${question}`);
      setTurns((t) => [...t, { q: label, a }]);
    } catch (e) {
      setTurns((t) => [...t, { q: label, a: e instanceof AiError ? e.message : "Something went wrong.", error: true }]);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Panel title="KlauzMeet AI" onClose={onClose}>
      <p className="muted small">
        Private to you. Answers come from what people said and typed in this meeting, so double-check anything important before acting on it.
      </p>
      {ks === "locked" && (
        <section className="card warn stack">
          <p>🔒 Your Claude key is locked. Type your PIN to use KlauzMeet AI.</p>
          <UnlockKey compact />
        </section>
      )}
      {ks === "none" && (
        <section className="card warn">
          <p>Add your Claude API key to use KlauzMeet AI.</p>
          <button className="btn sm primary" onClick={onOpenSettings}>
            Open settings
          </button>
        </section>
      )}
      {!m.captionsOn && !m.settings.captionsForAll && (
        <p className="muted small">Tip: turn on live captions so KlauzMeet AI can follow what's said out loud.</p>
      )}
      <div className="row gap-s wrap">
        <button className="btn sm" disabled={busy || !hasKey} onClick={() => ask("Catch me up: what has happened so far? Keep it short.", "Catch me up")}>
          Catch me up
        </button>
        <button className="btn sm" disabled={busy || !hasKey} onClick={() => ask("List the action items so far, with owners if stated.", "List action items")}>
          Action items
        </button>
        <button className="btn sm" disabled={busy || !hasKey} onClick={() => ask(`Was my name (${m.me?.name}) mentioned? Quote where.`, "Was my name mentioned?")}>
          Was I mentioned?
        </button>
        <button className="btn sm" disabled={busy || !hasKey} onClick={() => ask(SUMMARY_PROMPT, "Summarize the meeting")}>
          Summary
        </button>
      </div>
      <div className="ai-turns">
        {turns.map((t, i) => (
          <div key={i} className="ai-turn">
            <div className="ai-q">{t.q}</div>
            <div className={`ai-a ${t.error ? "bad" : ""}`}>
              <Markdown text={t.a} />
            </div>
          </div>
        ))}
        {busy && <div className="muted">Thinking…</div>}
        <div ref={end} />
      </div>
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) void ask(q.trim());
          setQ("");
        }}
      >
        <div className="row gap-s">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Ask about this meeting…" disabled={!hasKey} />
          <button className="btn primary" disabled={busy || !q.trim() || !hasKey}>
            Ask
          </button>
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
          onClick={() =>
            downloadText(
              `klauzmeet-transcript-${new Date().toISOString().slice(0, 10)}.txt`,
              m.captions.map((c) => `[${fmtTime(c.ts)}] ${c.name}: ${c.text}`).join("\n"),
            )
          }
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
          {m.canModerate && (
            <button className="btn sm" onClick={() => m.updateSettings({ captionsForAll: !m.settings.captionsForAll })}>
              {m.settings.captionsForAll ? "Stop asking everyone" : "Turn on for everyone"}
            </button>
          )}
        </div>
      )}
      <p className="muted small">Each person's browser transcribes their own voice and shares the text. Language: {getSettings().captionLang} (change in Settings).</p>
      <div className="transcript">
        {m.captions.length === 0 && <p className="muted center">No captions yet.</p>}
        {m.captions.map((c) => (
          <p key={c.id}>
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
  const live = [...m.liveCaptions.values()].filter((c) => Date.now() - c.ts < 6000);
  const recent = m.captions.filter((c) => Date.now() - c.ts < 5000).slice(-2);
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
