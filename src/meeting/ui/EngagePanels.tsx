import { useEffect, useState } from "react";
import type { Meeting, PollView } from "../engine";
import { Icon, Panel, useMeeting } from "./common";
import { Toggle } from "./PeoplePanels";

type Draft = { id?: string; question: string; options: string[]; multi: boolean; quiz: boolean; correct: number[]; anonymous: boolean };

function useErr(m: Meeting) {
  return async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (e) {
      m.say(e instanceof Error ? e.message : "That didn't work.");
    }
  };
}

// ---------------- Polls & quizzes ----------------

export function PollsPanel({ m, onClose }: { m: Meeting; onClose: () => void }) {
  useMeeting(m);
  const [editing, setEditing] = useState<Draft | null>(null);
  const run = useErr(m);
  useEffect(() => {
    m.pollsPanelOpen = true;
    m.engageBadge.polls = false;
    void m.refreshEngage();
    return () => {
      m.pollsPanelOpen = false;
    };
  }, [m]);
  const mod = m.canModerate;

  if (editing) return <PollEditor m={m} initial={editing} onDone={() => setEditing(null)} onClose={onClose} />;
  return (
    <Panel
      title="Polls & quizzes"
      onClose={onClose}
      actions={
        mod && (
          <button className="btn sm primary" onClick={() => setEditing({ question: "", options: ["", ""], multi: false, quiz: false, correct: [], anonymous: false })}>
            <Icon name="plus" size={14} /> New
          </button>
        )
      }
    >
      {m.polls.length === 0 && <p className="muted center">{mod ? "Create a poll or quiz to ask everyone a question." : "No polls yet."}</p>}
      {[...m.polls].reverse().map((p) => (
        <PollCard key={p.id} m={m} p={p} run={run} onEdit={() => setEditing({ ...p, correct: p.correct ?? [] })} />
      ))}
    </Panel>
  );
}

function PollCard({ m, p, run, onEdit }: { m: Meeting; p: PollView; run: (f: () => Promise<unknown>) => Promise<void>; onEdit: () => void }) {
  const mod = m.canModerate;
  const [pick, setPick] = useState<number[]>(p.myAnswer ?? []);
  const answered = !!p.myAnswer?.length;
  const save = (patch: Partial<PollView>) =>
    run(() => m.engage("pollSave", { poll: { id: p.id, question: p.question, options: p.options, multi: p.multi, quiz: p.quiz, correct: p.correct ?? [], anonymous: p.anonymous, status: p.status, shared: p.shared, ...patch } }));
  return (
    <section className="card">
      <div className="row between">
        <span className={`tag ${p.status}`}>
          {p.quiz ? "Quiz" : "Poll"} · {p.status === "open" ? "Live" : p.status === "closed" ? "Ended" : "Draft"}
        </span>
        <span className="muted">{p.total} answered</span>
      </div>
      <h3>{p.question}</h3>
      {p.status === "open" && !answered && !mod && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pick.length) void run(() => m.engage("pollAnswer", { pollId: p.id, choice: pick }));
          }}
        >
          {p.options.map((o, i) => (
            <label key={i} className="choice">
              <input
                type={p.multi ? "checkbox" : "radio"}
                name={p.id}
                checked={pick.includes(i)}
                onChange={() => setPick(p.multi ? (pick.includes(i) ? pick.filter((x) => x !== i) : [...pick, i]) : [i])}
              />
              {o}
            </label>
          ))}
          <button className="btn primary full" disabled={!pick.length}>
            Submit
          </button>
        </form>
      )}
      {answered && !p.counts && <p className="muted">Thanks, your answer is in.</p>}
      {p.counts && (
        <div className="results">
          {p.options.map((o, i) => {
            const pct = p.total ? Math.round((p.counts![i] / p.total) * 100) : 0;
            const correct = !!p.correct?.includes(i);
            return (
              <div key={i} className={`bar ${correct ? "correct" : ""} ${p.myAnswer?.includes(i) ? "picked" : ""}`}>
                <div className="bar-fill" style={{ width: `${pct}%` }} />
                <span>
                  {correct && "✓ "}
                  {o}
                </span>
                <span>
                  {pct}% ({p.counts![i]})
                </span>
              </div>
            );
          })}
          {p.myCorrect !== null && <p className={p.myCorrect ? "ok" : "bad"}>{p.myCorrect ? "You got it right 🎉" : "Not quite this time."}</p>}
          {mod && p.correctCount !== null && (
            <p className="muted">
              Correct: {p.correctCount} of {p.total}
            </p>
          )}
        </div>
      )}
      {mod && (
        <div className="row gap-s wrap">
          {p.status === "draft" && (
            <>
              <button className="btn sm primary" onClick={() => save({ status: "open" })}>
                Launch
              </button>
              <button className="btn sm" onClick={onEdit}>
                Edit
              </button>
            </>
          )}
          {p.status === "open" && (
            <button className="btn sm" onClick={() => save({ status: "closed" })}>
              End poll
            </button>
          )}
          {p.status === "closed" && (
            <button className="btn sm" onClick={() => save({ status: "open" })}>
              Re-open
            </button>
          )}
          {p.status !== "draft" && (
            <button className="btn sm" onClick={() => save({ shared: !p.shared })}>
              {p.shared ? "Stop sharing results" : "Share results"}
            </button>
          )}
          <button className="btn sm ghost" onClick={() => confirm("Delete this poll?") && run(() => m.engage("pollDelete", { pollId: p.id }))}>
            Delete
          </button>
        </div>
      )}
    </section>
  );
}

function PollEditor({ m, initial, onDone, onClose }: { m: Meeting; initial: Draft; onDone: () => void; onClose: () => void }) {
  const [p, setP] = useState<Draft>(initial);
  const [busy, setBusy] = useState(false);
  const valid = p.question.trim() && p.options.filter((o) => o.trim()).length >= 2 && (!p.quiz || p.correct.length > 0);
  const save = async (status: "draft" | "open") => {
    setBusy(true);
    try {
      const keep = p.options.map((o, i) => ({ o: o.trim(), i })).filter((x) => x.o);
      const correct = p.correct.map((c) => keep.findIndex((k) => k.i === c)).filter((c) => c >= 0);
      await m.engage("pollSave", { poll: { ...p, options: keep.map((k) => k.o), correct, status } });
      onDone();
    } catch (e) {
      m.say(e instanceof Error ? e.message : "Couldn't save the poll.");
    } finally {
      setBusy(false);
    }
  };
  return (
    <Panel title={initial.id ? "Edit poll" : "New poll"} onClose={onClose}>
      <label>
        Question
        <input value={p.question} onChange={(e) => setP({ ...p, question: e.target.value })} autoFocus maxLength={300} />
      </label>
      <div className="stack">
        {p.options.map((o, i) => (
          <div key={i} className="row gap-s">
            {p.quiz && (
              <input
                type={p.multi ? "checkbox" : "radio"}
                title="Correct answer"
                checked={p.correct.includes(i)}
                onChange={() => setP({ ...p, correct: p.multi ? (p.correct.includes(i) ? p.correct.filter((x) => x !== i) : [...p.correct, i]) : [i] })}
              />
            )}
            <input
              className="grow"
              placeholder={`Option ${i + 1}`}
              value={o}
              maxLength={150}
              onChange={(e) => setP({ ...p, options: p.options.map((x, j) => (j === i ? e.target.value : x)) })}
            />
            {p.options.length > 2 && (
              <button
                className="icon-btn"
                onClick={() => setP({ ...p, options: p.options.filter((_, j) => j !== i), correct: p.correct.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)) })}
                aria-label="Remove option"
              >
                <Icon name="close" size={16} />
              </button>
            )}
          </div>
        ))}
        {p.options.length < 10 && (
          <button className="btn sm ghost" onClick={() => setP({ ...p, options: [...p.options, ""] })}>
            + Add option
          </button>
        )}
      </div>
      <Toggle label="Allow more than one answer" on={p.multi} onChange={() => setP({ ...p, multi: !p.multi, correct: [] })} />
      <Toggle label="Quiz (mark correct answers)" on={p.quiz} onChange={() => setP({ ...p, quiz: !p.quiz, correct: [] })} />
      <Toggle label="Anonymous" on={p.anonymous} onChange={() => setP({ ...p, anonymous: !p.anonymous })} />
      {p.quiz && !p.correct.length && <p className="muted">Tick the correct answer(s) next to the options.</p>}
      <div className="row gap-s">
        <button className="btn primary" disabled={!valid || busy} onClick={() => save("open")}>
          Launch now
        </button>
        <button className="btn" disabled={!valid || busy} onClick={() => save("draft")}>
          Save draft
        </button>
        <button className="btn ghost" onClick={onDone}>
          Cancel
        </button>
      </div>
    </Panel>
  );
}

// ---------------- Q&A ----------------

export function QaPanel({ m, onClose }: { m: Meeting; onClose: () => void }) {
  useMeeting(m);
  const [text, setText] = useState("");
  const [anon, setAnon] = useState(false);
  const [tab, setTab] = useState<"open" | "answered">("open");
  const [typing, setTyping] = useState<string | null>(null);
  const [answer, setAnswer] = useState("");
  const [priv, setPriv] = useState(false);
  const run = useErr(m);
  useEffect(() => {
    m.qaPanelOpen = true;
    m.engageBadge.questions = false;
    void m.refreshEngage();
    return () => {
      m.qaPanelOpen = false;
    };
  }, [m]);
  const mod = m.canModerate;
  const qs = m.questions.filter((q) => (tab === "open" ? !q.answered && !q.dismissed : q.answered || q.dismissed));
  const upd = (id: string, patch: Record<string, unknown>) => run(() => m.engage("qUpdate", { questionId: id, patch }));
  return (
    <Panel title="Q&A" onClose={onClose}>
      <div className="tabs">
        <button className={tab === "open" ? "on" : ""} onClick={() => setTab("open")}>
          Open
        </button>
        <button className={tab === "answered" ? "on" : ""} onClick={() => setTab("answered")}>
          Answered
        </button>
      </div>
      {qs.length === 0 && <p className="muted center">{tab === "open" ? "No open questions." : "Nothing answered yet."}</p>}
      {qs.map((q) => (
        <section key={q.id} className={`card question ${q.live ? "live" : ""}`}>
          <div className="row between">
            <strong>{q.name}</strong>
            <button className={`vote ${q.voted ? "on" : ""}`} onClick={() => run(() => m.engage("vote", { questionId: q.id }))} disabled={q.mine}>
              ▲ {q.votes}
            </button>
          </div>
          <p>{q.text}</p>
          {q.live && <span className="tag open">Being answered live</span>}
          {q.answer && (
            <div className="answer">
              <strong>Answer:</strong> {q.answer}
            </div>
          )}
          {mod && tab === "open" && (
            <div className="row gap-s wrap">
              <button className="btn sm" onClick={() => upd(q.id, { live: !q.live })}>
                {q.live ? "Done answering" : "Answer live"}
              </button>
              <button className="btn sm" onClick={() => setTyping(typing === q.id ? null : q.id)}>
                Type answer
              </button>
              {q.live && (
                <button className="btn sm primary" onClick={() => upd(q.id, { live: false, answered: true })}>
                  Mark answered
                </button>
              )}
              <button className="btn sm ghost" onClick={() => upd(q.id, { dismissed: true })}>
                Dismiss
              </button>
            </div>
          )}
          {typing === q.id && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!answer.trim()) return;
                void run(() =>
                  priv ? m.engage("qAnswerPrivate", { questionId: q.id, text: answer.trim() }) : m.engage("qUpdate", { questionId: q.id, patch: { answer: answer.trim(), answered: true, live: false } }),
                );
                setAnswer("");
                setTyping(null);
              }}
            >
              <textarea value={answer} onChange={(e) => setAnswer(e.target.value)} rows={3} autoFocus />
              <label className="choice">
                <input type="checkbox" checked={priv} onChange={() => setPriv(!priv)} /> Send privately to the asker
              </label>
              <button className="btn sm primary">Send answer</button>
            </form>
          )}
        </section>
      ))}
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) void run(() => m.engage("ask", { text, anonymous: anon }));
          setText("");
        }}
      >
        <textarea value={text} onChange={(e) => setText(e.target.value)} placeholder="Ask a question…" rows={2} maxLength={500} />
        <div className="row between">
          <label className="choice">
            <input type="checkbox" checked={anon} onChange={() => setAnon(!anon)} /> Ask anonymously
          </label>
          <button className="btn primary sm" disabled={!text.trim()}>
            Ask
          </button>
        </div>
      </form>
    </Panel>
  );
}

// ---------------- Breakout rooms ----------------

export function BreakoutPanel({ m, onClose }: { m: Meeting; onClose: () => void }) {
  useMeeting(m);
  const b = m.state?.breakout;
  const mod = m.canModerate;
  const [count, setCount] = useState(4);
  const [mode, setMode] = useState<"auto" | "self">("auto");
  const [minutes, setMinutes] = useState(10);
  const [msg, setMsg] = useState("");
  const [status, setStatus] = useState<Record<string, { name: string; identity: string; userId: string }[]> | null>(null);
  const left = b?.endsAt ? Math.max(0, Math.round((b.endsAt - Date.now()) / 1000)) : 0;

  useEffect(() => {
    if (!mod || !b?.open) return;
    let stop = false;
    const load = async () => {
      const r = await m.host("roomsStatus");
      if (!stop && r) setStatus(r.rooms as typeof status);
    };
    void load();
    const t = setInterval(load, 5000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, [mod, b?.open, m]);

  if (!b) return null;
  if (!mod) {
    return (
      <Panel title="Breakout rooms" onClose={onClose}>
        {!b.open && <p className="muted center">Breakout rooms aren't open.</p>}
        {b.open && (
          <>
            {b.endsAt > 0 && <p className="muted">Rooms close in {fmtLeft(left)}</p>}
            {b.rooms.map((r, i) => (
              <section key={i} className={`card row between ${m.breakoutIndex === i ? "current" : ""}`}>
                <span>{r}</span>
                {m.breakoutIndex === i ? (
                  <span className="tag open">You're here</span>
                ) : (
                  (b.selfSelect || b.assign[m.userId] === i) && (
                    <button className="btn sm primary" onClick={() => m.switchRoom(i, `You joined ${r}.`)}>
                      Join
                    </button>
                  )
                )}
              </section>
            ))}
            {m.breakoutIndex !== -1 && (
              <button className="btn full" onClick={() => m.switchRoom(-1, "You're back in the main room.")}>
                Return to main room
              </button>
            )}
          </>
        )}
      </Panel>
    );
  }

  if (b.open) {
    const mainName = m.meetingId;
    return (
      <Panel title="Breakout rooms" onClose={onClose}>
        <p className="muted">{b.endsAt > 0 ? `Rooms close in ${fmtLeft(left)}` : "Rooms are open (no timer)."}</p>
        {b.rooms.map((r, i) => {
          const inRoom = status?.[`${mainName}__br${i}`] ?? [];
          return (
            <section key={i} className={`card ${m.breakoutIndex === i ? "current" : ""}`}>
              <div className="row between">
                <strong>
                  {r} <span className="muted">· {inRoom.length}</span>
                </strong>
                {m.breakoutIndex === i ? (
                  <button className="btn sm" onClick={() => m.switchRoom(-1)}>
                    Leave
                  </button>
                ) : (
                  <button className="btn sm" onClick={() => m.switchRoom(i, `You joined ${r}.`)}>
                    Join
                  </button>
                )}
              </div>
              <div className="muted small">{inRoom.slice(0, 12).map((x) => x.name).join(", ") || "Empty"}{inRoom.length > 12 ? ` +${inRoom.length - 12}` : ""}</div>
            </section>
          );
        })}
        <section className="card">
          <div className="muted small">In the main room: {(status?.[mainName] ?? []).length}</div>
        </section>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void m.host("breakoutBroadcast", { text: msg });
            setMsg("");
          }}
        >
          <label>
            Broadcast to all rooms
            <input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="e.g. 2 minutes left!" />
          </label>
          <button className="btn sm" disabled={!msg.trim()}>
            Broadcast
          </button>
        </form>
        <button className="btn danger full" onClick={() => m.host("breakoutClose")}>
          Close all rooms
        </button>
      </Panel>
    );
  }

  const people = m.peopleInRoom().filter((p) => p.role === "participant");
  const rooms = Array.from({ length: count }, (_, i) => `Room ${i + 1}`);
  return (
    <Panel title="Breakout rooms" onClose={onClose}>
      <label>
        Number of rooms
        <input type="number" min={1} max={50} value={count} onChange={(e) => setCount(Math.max(1, Math.min(50, +e.target.value || 1)))} />
      </label>
      <div className="tabs">
        <button className={mode === "auto" ? "on" : ""} onClick={() => setMode("auto")}>
          Assign automatically
        </button>
        <button className={mode === "self" ? "on" : ""} onClick={() => setMode("self")}>
          Let people choose
        </button>
      </div>
      <p className="muted">
        {mode === "auto" ? `${people.length} participants split into ${count} rooms (about ${Math.ceil(people.length / count)} each).` : "Participants pick a room themselves."}
      </p>
      <label>
        Close rooms automatically after (minutes, 0 = never)
        <input type="number" min={0} max={240} value={minutes} onChange={(e) => setMinutes(Math.max(0, +e.target.value || 0))} />
      </label>
      <button
        className="btn primary full"
        onClick={() => {
          const assign: Record<string, number> = {};
          if (mode === "auto") [...people].sort(() => Math.random() - 0.5).forEach((p, i) => (assign[p.userId] = i % count));
          void m.host("breakoutOpen", { rooms, assign, selfSelect: mode === "self", minutes });
        }}
      >
        Open all rooms
      </button>
      <p className="muted small">You can move people between rooms after they open.</p>
    </Panel>
  );
}

const fmtLeft = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
