import { useState } from "react";
import type { Meeting, Poll } from "../engine";
import { Icon, Panel, useMeeting } from "./common";
import { Toggle } from "./PeoplePanels";

const newId = () => crypto.randomUUID().slice(0, 8);

// ---------------- Polls & quizzes ----------------

export function PollsPanel({ m, onClose }: { m: Meeting; onClose: () => void }) {
  useMeeting(m);
  const [editing, setEditing] = useState<Poll | null>(null);
  const mod = m.canModerate;
  const polls = m.polls.filter((p) => mod || p.status !== "draft");

  if (editing) return <PollEditor m={m} initial={editing} onDone={() => setEditing(null)} onClose={onClose} />;

  return (
    <Panel
      title="Polls & quizzes"
      onClose={onClose}
      actions={
        mod && (
          <button
            className="btn sm primary"
            onClick={() =>
              setEditing({
                id: newId(),
                question: "",
                options: ["", ""],
                multi: false,
                quiz: false,
                correct: [],
                status: "draft",
                shared: false,
                anonymous: false,
              })
            }
          >
            <Icon name="plus" size={14} /> New
          </button>
        )
      }
    >
      {polls.length === 0 && <p className="muted center">{mod ? "Create a poll or quiz to ask everyone a question." : "No polls yet."}</p>}
      {[...polls].reverse().map((p) => (
        <PollCard key={p.id} m={m} p={p} onEdit={() => setEditing(p)} />
      ))}
    </Panel>
  );
}

function PollCard({ m, p, onEdit }: { m: Meeting; p: Poll; onEdit: () => void }) {
  const mod = m.canModerate;
  const mine = m.myAnswer(p.id);
  const [pick, setPick] = useState<number[]>(mine ?? []);
  const r = m.pollResults(p);
  const showResults = mod || p.shared;
  const answered = !!mine?.length;
  return (
    <section className="card">
      <div className="row between">
        <span className={`tag ${p.status}`}>{p.quiz ? "Quiz" : "Poll"} · {p.status === "open" ? "Live" : p.status === "closed" ? "Ended" : "Draft"}</span>
        <span className="muted">{r.total} answered</span>
      </div>
      <h3>{p.question}</h3>
      {p.status === "open" && !answered && !mod && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (pick.length) void m.answerPoll(p.id, pick);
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
      {answered && !mod && !showResults && <p className="muted">Thanks, your answer is in.</p>}
      {showResults && (
        <div className="results">
          {p.options.map((o, i) => {
            const pct = r.total ? Math.round((r.counts[i] / r.total) * 100) : 0;
            const correct = p.quiz && p.correct.includes(i);
            return (
              <div key={i} className={`bar ${correct ? "correct" : ""} ${mine?.includes(i) ? "picked" : ""}`}>
                <div className="bar-fill" style={{ width: `${pct}%` }} />
                <span>
                  {correct && "✓ "}
                  {o}
                </span>
                <span>
                  {pct}% ({r.counts[i]})
                </span>
              </div>
            );
          })}
          {p.quiz && answered && p.shared && (
            <p className={r.voters.find((v) => v.userId === m.selfUserId)?.correct ? "ok" : "bad"}>
              {r.voters.find((v) => v.userId === m.selfUserId)?.correct ? "You got it right 🎉" : "Not quite this time."}
            </p>
          )}
          {mod && p.quiz && r.total > 0 && (
            <p className="muted">
              Correct: {r.voters.filter((v) => v.correct).length} of {r.total}
              {!p.anonymous && ` (${r.voters.filter((v) => v.correct).map((v) => v.name).join(", ") || "nobody yet"})`}
            </p>
          )}
          {mod && !p.anonymous && p.quiz === false && r.voters.length > 0 && (
            <details>
              <summary>Who answered what</summary>
              {r.voters.map((v) => (
                <div key={v.userId} className="muted">
                  {v.name}: {v.choice.map((i) => p.options[i]).join(", ")}
                </div>
              ))}
            </details>
          )}
        </div>
      )}
      {mod && (
        <div className="row gap-s wrap">
          {p.status === "draft" && (
            <>
              <button className="btn sm primary" onClick={() => m.savePoll({ ...p, status: "open" })}>
                Launch
              </button>
              <button className="btn sm" onClick={onEdit}>
                Edit
              </button>
            </>
          )}
          {p.status === "open" && (
            <button className="btn sm" onClick={() => m.savePoll({ ...p, status: "closed" })}>
              End poll
            </button>
          )}
          {p.status === "closed" && (
            <button className="btn sm" onClick={() => m.savePoll({ ...p, status: "open" })}>
              Re-open
            </button>
          )}
          {p.status !== "draft" && (
            <button className="btn sm" onClick={() => m.savePoll({ ...p, shared: !p.shared })}>
              {p.shared ? "Stop sharing results" : "Share results"}
            </button>
          )}
          <button className="btn sm ghost" onClick={() => confirm("Delete this poll?") && m.deletePoll(p.id)}>
            Delete
          </button>
        </div>
      )}
    </section>
  );
}

function PollEditor({ m, initial, onDone, onClose }: { m: Meeting; initial: Poll; onDone: () => void; onClose: () => void }) {
  const [p, setP] = useState<Poll>(initial);
  const valid = p.question.trim() && p.options.filter((o) => o.trim()).length >= 2 && (!p.quiz || p.correct.length > 0);
  const save = async (status: Poll["status"]) => {
    const options = p.options.map((o) => o.trim()).filter(Boolean);
    const correct = p.correct.filter((i) => i < options.length);
    await m.savePoll({ ...p, question: p.question.trim(), options, correct, status });
    onDone();
  };
  return (
    <Panel title={initial.question ? "Edit poll" : "New poll"} onClose={onClose}>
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
                onChange={() =>
                  setP({
                    ...p,
                    correct: p.multi ? (p.correct.includes(i) ? p.correct.filter((x) => x !== i) : [...p.correct, i]) : [i],
                  })
                }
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
                onClick={() =>
                  setP({
                    ...p,
                    options: p.options.filter((_, j) => j !== i),
                    correct: p.correct.filter((x) => x !== i).map((x) => (x > i ? x - 1 : x)),
                  })
                }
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
        <button className="btn primary" disabled={!valid} onClick={() => save("open")}>
          Launch now
        </button>
        <button className="btn" disabled={!valid} onClick={() => save("draft")}>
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
  const mod = m.canModerate;
  const qs = m.questions().filter((q) => (tab === "open" ? !q.meta.answered && !q.meta.dismissed : q.meta.answered || q.meta.dismissed));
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
        <section key={q.key} className={`card question ${q.meta.live ? "live" : ""}`}>
          <div className="row between">
            <strong>{q.name}</strong>
            <button className={`vote ${q.voted ? "on" : ""}`} onClick={() => m.vote(q.key)} disabled={q.from === m.selfUserId}>
              ▲ {q.votes}
            </button>
          </div>
          <p>{q.text}</p>
          {q.meta.live && <span className="tag open">Being answered live</span>}
          {q.meta.answer && (
            <div className="answer">
              <strong>Answer:</strong> {q.meta.answer}
            </div>
          )}
          {mod && tab === "open" && (
            <div className="row gap-s wrap">
              <button className="btn sm" onClick={() => m.setQa(q.key, { live: !q.meta.live })}>
                {q.meta.live ? "Done answering" : "Answer live"}
              </button>
              <button className="btn sm" onClick={() => setTyping(typing === q.key ? null : q.key)}>
                Type answer
              </button>
              {q.meta.live && (
                <button className="btn sm primary" onClick={() => m.setQa(q.key, { live: false, answered: true })}>
                  Mark answered
                </button>
              )}
              <button className="btn sm ghost" onClick={() => m.setQa(q.key, { dismissed: true })}>
                Dismiss
              </button>
            </div>
          )}
          {typing === q.key && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!answer.trim()) return;
                if (priv) void m.answerPrivately(q.key, answer.trim());
                else void m.setQa(q.key, { answer: answer.trim(), answered: true, live: false });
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
          void m.ask(text, anon);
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
  const b = m.breakouts;
  const mod = m.canModerate;
  const [count, setCount] = useState(2);
  const [mode, setMode] = useState<"auto" | "manual" | "self">("auto");
  const [minutes, setMinutes] = useState(10);
  const [assign, setAssign] = useState<Record<string, number>>({});
  const [msg, setMsg] = useState("");
  const people = m.people().filter((x) => m.isAdmitted(x.userId) && !m.isPrivileged(x.userId));
  const left = b.endsAt ? Math.max(0, Math.round((b.endsAt - Date.now()) / 1000)) : 0;

  if (!mod) {
    return (
      <Panel title="Breakout rooms" onClose={onClose}>
        {!b.open && <p className="muted center">Breakout rooms aren't open.</p>}
        {b.open && (
          <>
            {b.endsAt > 0 && <p className="muted">Rooms close in {fmtLeft(left)}</p>}
            {b.rooms.map((r, i) => (
              <section key={i} className={`card row between ${m.myRoom === i ? "current" : ""}`}>
                <span>
                  {r} · {m.people().filter((x) => x.p.room === i).length} people
                </span>
                {m.myRoom === i ? (
                  <span className="tag open">You're here</span>
                ) : (
                  (b.selfSelect || b.assign[m.selfUserId] === i) && (
                    <button className="btn sm primary" onClick={() => m.goToRoom(i)}>
                      Join
                    </button>
                  )
                )}
              </section>
            ))}
            {m.myRoom !== -1 && (
              <button className="btn full" onClick={() => m.goToRoom(-1)}>
                Return to main room
              </button>
            )}
          </>
        )}
      </Panel>
    );
  }

  if (b.open) {
    return (
      <Panel title="Breakout rooms" onClose={onClose}>
        <p className="muted">{b.endsAt > 0 ? `Rooms close in ${fmtLeft(left)}` : "Rooms are open (no timer)."}</p>
        {b.rooms.map((r, i) => {
          const inRoom = m.people().filter((x) => x.p.room === i);
          return (
            <section key={i} className={`card ${m.myRoom === i ? "current" : ""}`}>
              <div className="row between">
                <strong>{r}</strong>
                {m.myRoom === i ? (
                  <button className="btn sm" onClick={() => m.goToRoom(-1)}>
                    Leave
                  </button>
                ) : (
                  <button className="btn sm" onClick={() => m.goToRoom(i)}>
                    Join
                  </button>
                )}
              </div>
              <div className="muted">{inRoom.map((x) => x.p.name).join(", ") || "Empty"}</div>
            </section>
          );
        })}
        <section className="card">
          <div className="muted">In main room: {m.people().filter((x) => x.p.room === -1).map((x) => x.p.name).join(", ") || "nobody"}</div>
          {people.filter((x) => x.p.room === -1).map((x) => (
            <div key={x.userId} className="row between">
              <span>{x.p.name}</span>
              <select defaultValue="" onChange={(e) => e.target.value !== "" && m.moveTo(x.userId, +e.target.value)}>
                <option value="">Move to…</option>
                {b.rooms.map((r, i) => (
                  <option key={i} value={i}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
          ))}
        </section>
        <section className="card stack">
          <strong>Speak to all rooms</strong>
          <p className="muted small">Your voice goes live into every breakout room, for announcements like "5 minutes left".</p>
          {m.voiceBroadcaster === m.selfUserId ? (
            <button className="btn danger" onClick={() => void m.setVoiceBroadcast(false)}>
              🎙️ Stop speaking to all rooms
            </button>
          ) : (
            <button className="btn primary" disabled={!!m.voiceBroadcaster} onClick={() => void m.setVoiceBroadcast(true)}>
              🎙️ Start speaking to all rooms
            </button>
          )}
          {m.voiceBroadcaster && m.voiceBroadcaster !== m.selfUserId && <p className="muted small">{m.profile(m.voiceBroadcaster)?.name} is speaking to all rooms.</p>}
        </section>
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            void m.broadcast(msg);
            setMsg("");
          }}
        >
          <label>
            Broadcast a message to all rooms
            <input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="e.g. 2 minutes left!" />
          </label>
          <button className="btn sm" disabled={!msg.trim()}>
            Broadcast
          </button>
        </form>
        <button className="btn danger full" onClick={() => m.closeBreakouts()}>
          Close all rooms
        </button>
      </Panel>
    );
  }

  const rooms = Array.from({ length: count }, (_, i) => `Room ${i + 1}`);
  const autoAssign = () => {
    const shuffled = [...people].sort(() => Math.random() - 0.5);
    const a: Record<string, number> = {};
    shuffled.forEach((x, i) => (a[x.userId] = i % count));
    return a;
  };
  return (
    <Panel title="Breakout rooms" onClose={onClose}>
      <label>
        Number of rooms
        <input type="number" min={1} max={20} value={count} onChange={(e) => setCount(Math.max(1, Math.min(20, +e.target.value || 1)))} />
      </label>
      <div className="tabs">
        <button className={mode === "auto" ? "on" : ""} onClick={() => setMode("auto")}>
          Assign automatically
        </button>
        <button className={mode === "manual" ? "on" : ""} onClick={() => setMode("manual")}>
          Manually
        </button>
        <button className={mode === "self" ? "on" : ""} onClick={() => setMode("self")}>
          Let people choose
        </button>
      </div>
      {mode === "manual" &&
        people.map((x) => (
          <div key={x.userId} className="row between">
            <span>{x.p.name}</span>
            <select value={assign[x.userId] ?? 0} onChange={(e) => setAssign({ ...assign, [x.userId]: +e.target.value })}>
              {rooms.map((r, i) => (
                <option key={i} value={i}>
                  {r}
                </option>
              ))}
            </select>
          </div>
        ))}
      {mode === "auto" && <p className="muted">{people.length} participants will be split across {count} rooms.</p>}
      {mode === "self" && <p className="muted">Participants pick a room themselves from this panel.</p>}
      <label>
        Close rooms automatically after (minutes, 0 = never)
        <input type="number" min={0} max={240} value={minutes} onChange={(e) => setMinutes(Math.max(0, +e.target.value || 0))} />
      </label>
      {minutes > 0 && <p className="muted">Everyone returns to the main room 60 seconds after time is up.</p>}
      <button
        className="btn primary full"
        onClick={() => {
          const a =
            mode === "auto" ? autoAssign() : mode === "manual" ? Object.fromEntries(people.map((x) => [x.userId, assign[x.userId] ?? 0])) : {};
          void m.openBreakouts(rooms, a, mode === "self", minutes);
        }}
      >
        Open all rooms
      </button>
    </Panel>
  );
}

const fmtLeft = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
