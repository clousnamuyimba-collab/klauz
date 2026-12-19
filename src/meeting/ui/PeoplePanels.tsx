import { useEffect, useRef, useState } from "react";
import type { Meeting } from "../engine";
import { Avatar, Icon, Panel, fmtTime, useMeeting } from "./common";
import { downloadText } from "../../lib/ics";

const ROW = 52;

/** Draws only the rows in view, so long participant lists stay fast. */
function VirtualList<T>({ items, render, height, keyOf }: { items: T[]; render: (x: T) => React.ReactNode; height: number; keyOf: (x: T) => string }) {
  const [top, setTop] = useState(0);
  const start = Math.max(0, Math.floor(top / ROW) - 5);
  const end = Math.min(items.length, Math.ceil((top + height) / ROW) + 5);
  return (
    <div className="vlist" style={{ height }} onScroll={(e) => setTop((e.target as HTMLDivElement).scrollTop)}>
      <div style={{ height: items.length * ROW, position: "relative" }}>
        {items.slice(start, end).map((x, i) => (
          <div key={keyOf(x)} className="vrow" style={{ top: (start + i) * ROW, height: ROW }}>
            {render(x)}
          </div>
        ))}
      </div>
    </div>
  );
}

type Filter = "all" | "hands" | "hosts" | "unmuted";

export function ParticipantsPanel({ m, onClose }: { m: Meeting; onClose: () => void }) {
  useMeeting(m);
  const [menu, setMenu] = useState<string | null>(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(m.me?.name ?? "");
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [listH, setListH] = useState(360);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const ro = new ResizeObserver(() => box.current && setListH(Math.max(180, box.current.clientHeight)));
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, []);
  const mod = m.canModerate;
  const s = m.settings;
  const waiting = m.waitingPeople();
  const inside = m.people().filter((x) => m.isAdmitted(x.userId));
  const b = m.breakouts;
  const raised = inside.filter((x) => x.p.hand).length;
  type Row = (typeof inside)[number];

  const needle = q.trim().toLowerCase();
  let shown = inside;
  if (filter === "hands") shown = shown.filter((x) => x.p.hand).sort((a, c) => a.p.hand - c.p.hand);
  if (filter === "hosts") shown = shown.filter((x) => m.isPrivileged(x.userId));
  if (filter === "unmuted") shown = shown.filter((x) => x.p.mic);
  if (needle) shown = shown.filter((x) => x.p.name.toLowerCase().includes(needle));
  if (filter !== "hands") {
    const rank = (x: Row) => (x.self ? 0 : m.isHostUser(x.userId) ? 1 : m.isCohostUser(x.userId) ? 2 : x.p.hand ? 3 : 4);
    shown = [...shown].sort((a, c) => rank(a) - rank(c) || a.p.name.localeCompare(c.p.name));
  }

  const row = ({ userId, p, self }: Row) => {
    const host = m.isHostUser(userId);
    const cohost = m.isCohostUser(userId);
    return (
      <div className="person">
        <Avatar name={p.name} color={p.color} size={32} />
        <div className="grow">
          <div className="pname">
            {p.name}
            {self && " (You)"}
          </div>
          <div className="sub">
            {m.nameTwin(userId) && <span className="impostor" title="Someone who joined earlier already uses this name">⚠️ Same name as someone else · </span>}
            {m.impostor(userId) && <span className="impostor" title="This name looks like a host or staff member, but this person has no host role">⚠️ Not a host · </span>}
            {m.isCreator && self ? "🛡️ Host (creator)" : host ? "🛡️ Host" : cohost ? "🛡️ Co-host" : ""}
            {b.open && p.room >= 0 ? ` · ${b.rooms[p.room] ?? "Breakout"}` : ""}
          </div>
        </div>
        {p.hand > 0 && <span title={`Hand raised ${fmtTime(p.hand)}`}>✋</span>}
        {p.screen && <Icon name="share" size={16} />}
        <span className={p.cam ? "" : "dim"}>
          <Icon name={p.cam ? "cam" : "camOff"} size={16} />
        </span>
        <span className={p.mic ? "" : "dim red"}>
          <Icon name={p.mic ? "mic" : "micOff"} size={16} />
        </span>
        {(
          <button className="icon-btn" onClick={() => setMenu(menu === userId ? null : userId)} aria-label={`More for ${p.name}`}>
            <Icon name="more" size={18} />
          </button>
        )}
      </div>
    );
  };
  const target = menu ? inside.find((x) => x.userId === menu) : undefined;

  return (
    <Panel title={`Participants (${inside.length})`} onClose={onClose}>
      {mod && waiting.length > 0 && (
        <section className="card warn">
          <div className="row between">
            <strong>Waiting room ({waiting.length})</strong>
            <div className="row gap-s">
              <button className="btn sm" onClick={() => m.admit(waiting.map((w) => w.userId))}>
                Admit all
              </button>
              <button className="btn sm ghost" onClick={() => confirm(`Remove all ${waiting.length} people waiting?`) && void m.removeAllWaiting()}>
                Remove all
              </button>
            </div>
          </div>
          {waiting.slice(0, 20).map((w) => (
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
          {waiting.length > 20 && <p className="muted small">+{waiting.length - 20} more waiting</p>}
        </section>
      )}

      <input className="search" placeholder="Search people…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search participants" />
      <div className="chips">
        {(
          [
            ["all", `All ${inside.length}`],
            ["hands", `✋ ${raised}`],
            ["hosts", "Hosts"],
            ["unmuted", "Unmuted"],
          ] as [Filter, string][]
        ).map(([k, label]) => (
          <button key={k} className={`chip ${filter === k ? "on" : ""}`} onClick={() => setFilter(k)}>
            {label}
          </button>
        ))}
      </div>
      <div ref={box} className="vlist-box">
        {shown.length === 0 ? <p className="muted center">Nobody here.</p> : <VirtualList items={shown} render={row} height={listH} keyOf={(x) => x.userId} />}
      </div>

      {target && (
        <div className="menu sheet" role="menu" onClick={() => setMenu(null)}>
          <div className="sheet-title">{target.p.name}</div>
          {(() => {
            const { userId, p, self } = target;
            const host = m.isHostUser(userId);
            const cohost = m.isCohostUser(userId);
            const creator = userId === m.hostUserId;
            return (
              <>
                {self && <button onClick={() => setEditing(true)}>Rename</button>}
                {!self && <button onClick={() => void m.showSafetyCode(userId)}>Check safety code</button>}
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
                {m.isCreator && !self && !creator && (
                  <>
                    <button onClick={() => m.setHost(userId, !m.rolesOf(userId).includes("host"))}>
                      {m.rolesOf(userId).includes("host") ? "Remove host role" : "Make host"}
                    </button>
                    {!host && <button onClick={() => m.setCohost(userId, !cohost)}>{cohost ? "Remove co-host" : "Make co-host"}</button>}
                  </>
                )}
                {mod && !self && !creator && (m.isCreator || !host) && (
                  <button className="danger" onClick={() => confirm(`Remove ${p.name} from the meeting?`) && m.remove(userId)}>
                    Remove
                  </button>
                )}
                <button>Cancel</button>
              </>
            );
          })()}
        </div>
      )}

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
      {msgs.length > 0 && (
        <div className="row between small muted chat-tools">
          <span>Chat is saved on this device for this meeting.</span>
          <button className="link-btn" onClick={() => downloadText(`klauzmeet-chat-${new Date().toISOString().slice(0, 10)}.txt`, m.chatText())}>
            Save chat
          </button>
        </div>
      )}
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
