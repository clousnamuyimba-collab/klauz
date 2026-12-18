import { useEffect, useRef, useState } from "react";
import type { Meeting } from "../engine";
import { Avatar, Icon, Panel, fmtTime, useMeeting } from "./common";

export function ParticipantsPanel({ m, onClose }: { m: Meeting; onClose: () => void }) {
  useMeeting(m);
  const [menu, setMenu] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(m.me?.name ?? "");
  const mod = m.canModerate;
  const s = m.settings;
  const waiting = m.waitingPeople();
  const inside = m.people().filter((x) => m.isAdmitted(x.userId));
  const b = m.breakouts;
  const raised = inside.filter((x) => x.p.hand).length;

  return (
    <Panel title={`Participants (${inside.length})`} onClose={onClose}>
      {mod && waiting.length > 0 && (
        <section className="card warn">
          <div className="row between">
            <strong>Waiting room ({waiting.length})</strong>
            <button className="btn sm" onClick={() => m.admit(waiting.map((w) => w.userId))}>
              Admit all
            </button>
          </div>
          {waiting.map((w) => (
            <div key={w.userId} className="row between person">
              <span>{w.p.name}</span>
              <div className="row gap-s">
                <button className="btn sm primary" onClick={() => m.admit([w.userId])}>
                  Admit
                </button>
                <button className="btn sm ghost" onClick={() => m.remove(w.userId)}>
                  Remove
                </button>
              </div>
            </div>
          ))}
        </section>
      )}

      <ul className="people">
        {inside.map(({ userId, p, self }) => {
          const host = m.isHostUser(userId);
          const cohost = m.isCohostUser(userId);
          return (
            <li key={userId} className="person">
              <Avatar name={p.name} color={p.color} size={32} />
              <div className="grow">
                <div className="pname">
                  {p.name}
                  {self && " (You)"}
                </div>
                <div className="sub">
                  {host ? "Host" : cohost ? "Co-host" : ""}
                  {b.open && p.room >= 0 ? ` · ${b.rooms[p.room] ?? "Breakout"}` : ""}
                </div>
              </div>
              {p.hand > 0 && <span title="Hand raised">✋</span>}
              {p.screen && <Icon name="share" size={16} />}
              <span className={p.cam ? "" : "dim"}>
                <Icon name={p.cam ? "cam" : "camOff"} size={16} />
              </span>
              <span className={p.mic ? "" : "dim red"}>
                <Icon name={p.mic ? "mic" : "micOff"} size={16} />
              </span>
              {(mod || self) && (
                <div className="menu-wrap">
                  <button className="icon-btn" onClick={() => setMenu(menu === userId ? null : userId)} aria-label="More">
                    <Icon name="more" size={18} />
                  </button>
                  {menu === userId && (
                    <div className="menu" onClick={() => setMenu(null)}>
                      {self && <button onClick={() => setEditing(true)}>Rename</button>}
                      {self && p.hand > 0 && <button onClick={() => m.toggleHand()}>Lower my hand</button>}
                      {mod && !self && p.mic && <button onClick={() => m.muteUser(userId)}>Mute</button>}
                      {mod && !self && !p.mic && <button onClick={() => m.askUnmute(userId)}>Ask to unmute</button>}
                      {mod && !self && p.cam && <button onClick={() => m.stopVideo(userId)}>Stop video</button>}
                      {mod && !self && p.screen && <button onClick={() => m.stopShareOf(userId)}>Stop screen share</button>}
                      {mod && !self && p.hand > 0 && <button onClick={() => m.lowerHand(userId)}>Lower hand</button>}
                      {mod &&
                        (s.spotlight.includes(userId) ? (
                          <button onClick={() => m.spotlight(userId, false)}>Remove spotlight</button>
                        ) : (
                          <>
                            <button onClick={() => m.updateSettings({ spotlight: [userId] })}>Spotlight for everyone</button>
                            {s.spotlight.length > 0 && <button onClick={() => m.spotlight(userId, true)}>Add spotlight</button>}
                          </>
                        ))}
                      {m.isHost && !self && !host && (
                        <button onClick={() => m.setCohost(userId, !cohost)}>{cohost ? "Remove co-host" : "Make co-host"}</button>
                      )}
                      {mod && !self && !host && (
                        <button className="danger" onClick={() => confirm(`Remove ${p.name} from the meeting?`) && m.remove(userId)}>
                          Remove
                        </button>
                      )}
                    </div>
                  )}
                </div>
              )}
            </li>
          );
        })}
      </ul>

      {editing && (
        <form
          className="card"
          onSubmit={(e) => {
            e.preventDefault();
            void m.rename(name);
            setEditing(false);
          }}
        >
          <label>
            Your name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus />
          </label>
          <div className="row gap-s">
            <button className="btn primary sm">Save</button>
            <button type="button" className="btn sm ghost" onClick={() => setEditing(false)}>
              Cancel
            </button>
          </div>
        </form>
      )}

      <div className="panel-foot">
        <button className="btn" onClick={() => m.toggleHand()}>
          {m.me?.hand ? "Lower hand" : "✋ Raise hand"}
        </button>
        {mod && (
          <>
            <button className="btn" onClick={() => m.muteAll()}>
              Mute all
            </button>
            {raised > 0 && (
              <button className="btn" onClick={() => m.lowerAllHands()}>
                Lower all hands
              </button>
            )}
          </>
        )}
      </div>
      {mod && <SecurityOptions m={m} />}
    </Panel>
  );
}

export function SecurityOptions({ m }: { m: Meeting }) {
  const s = m.settings;
  const toggle = (k: "waitingRoom" | "locked" | "allowChat" | "allowScreen" | "allowUnmute") => m.updateSettings({ [k]: !s[k] });
  return (
    <section className="card">
      <h3 className="row gap-s">
        <Icon name="shield" size={16} /> Security
      </h3>
      <Toggle label="Lock meeting" on={s.locked} onChange={() => toggle("locked")} />
      <Toggle label="Waiting room" on={s.waitingRoom} onChange={() => toggle("waitingRoom")} />
      <Toggle label="Participants can chat" on={s.allowChat} onChange={() => toggle("allowChat")} />
      <Toggle label="Participants can share screen" on={s.allowScreen} onChange={() => toggle("allowScreen")} />
      <Toggle label="Participants can unmute themselves" on={s.allowUnmute} onChange={() => toggle("allowUnmute")} />
      <button
        className="btn danger full"
        onClick={() =>
          confirm("Suspend participant activities? Everyone is muted, cameras and screen sharing stop, chat turns off and the meeting locks.") &&
          m.suspendActivities()
        }
      >
        Suspend participant activities
      </button>
    </section>
  );
}

export function Toggle({ label, on, onChange }: { label: string; on: boolean; onChange: () => void }) {
  return (
    <label className="toggle">
      <span>{label}</span>
      <input type="checkbox" checked={on} onChange={onChange} />
      <span className="switch" aria-hidden />
    </label>
  );
}

export function ChatPanel({ m, onClose }: { m: Meeting; onClose: () => void }) {
  useMeeting(m);
  const [text, setText] = useState("");
  const [to, setTo] = useState<string>("");
  const end = useRef<HTMLDivElement>(null);
  const msgs = m.chat.filter((x) => m.visibleChat(x));
  useEffect(() => {
    m.chatOpen = true;
    m.unread = 0;
    return () => {
      m.chatOpen = false;
    };
  }, [m]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: "end" });
  }, [msgs.length]);
  const others = m.roomPeople().filter((x) => !x.self);
  const disabled = !m.settings.allowChat && !m.canModerate;
  return (
    <Panel title="Chat" onClose={onClose}>
      <div className="chat-list">
        {msgs.length === 0 && <p className="muted center">No messages yet. Say hello 👋</p>}
        {msgs.map((x) => {
          const mine = x.from === m.selfUserId;
          return (
            <div key={x.id} className={`msg ${mine ? "mine" : ""} ${x.to ? "private" : ""}`}>
              <div className="msg-head">
                <strong>{mine ? "You" : x.name}</strong>
                {x.to && <span className="tag">{mine ? `to ${m.profile(x.to)?.name ?? "someone"}` : "privately"}</span>}
                <span className="muted">{fmtTime(x.ts)}</span>
              </div>
              <div className="msg-text">{linkify(x.text)}</div>
            </div>
          );
        })}
        <div ref={end} />
      </div>
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          void m.sendChat(text, to || null);
          setText("");
        }}
      >
        <select value={to} onChange={(e) => setTo(e.target.value)} aria-label="Send to">
          <option value="">To: Everyone</option>
          {others.map((o) => (
            <option key={o.userId} value={o.userId}>
              To: {o.p.name} (private)
            </option>
          ))}
        </select>
        <div className="row gap-s">
          <input
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={disabled ? "The host turned off chat" : "Type a message…"}
            disabled={disabled}
            maxLength={2000}
          />
          <button className="btn primary" disabled={disabled || !text.trim()}>
            Send
          </button>
        </div>
      </form>
    </Panel>
  );
}

function linkify(text: string) {
  const parts = text.split(/(https?:\/\/[^\s]+)/g);
  return parts.map((p, i) =>
    /^https?:\/\//.test(p) ? (
      <a key={i} href={p} target="_blank" rel="noopener noreferrer">
        {p}
      </a>
    ) : (
      p
    ),
  );
}
