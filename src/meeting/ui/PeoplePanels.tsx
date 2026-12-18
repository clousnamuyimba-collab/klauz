import { useEffect, useMemo, useRef, useState } from "react";
import type { Meeting, Person } from "../engine";
import { Avatar, Icon, Panel, fmtTime, useMeeting } from "./common";

const ROW = 52;

/** Renders only the rows in view: smooth with 1,000 participants. */
function VirtualList<T>({ items, render, height }: { items: T[]; render: (x: T) => React.ReactNode; height: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [top, setTop] = useState(0);
  const start = Math.max(0, Math.floor(top / ROW) - 5);
  const end = Math.min(items.length, Math.ceil((top + height) / ROW) + 5);
  return (
    <div ref={ref} className="vlist" style={{ height }} onScroll={(e) => setTop((e.target as HTMLDivElement).scrollTop)}>
      <div style={{ height: items.length * ROW, position: "relative" }}>
        {items.slice(start, end).map((x, i) => (
          <div key={start + i} className="vrow" style={{ top: (start + i) * ROW, height: ROW }}>
            {render(x)}
          </div>
        ))}
      </div>
    </div>
  );
}

type Filter = "all" | "hands" | "hosts" | "unmuted" | "waiting";

export function ParticipantsPanel({ m, onClose }: { m: Meeting; onClose: () => void }) {
  useMeeting(m);
  const [q, setQ] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [menu, setMenu] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(m.me?.name ?? "");
  const [listH, setListH] = useState(400);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const ro = new ResizeObserver(() => box.current && setListH(Math.max(200, box.current.clientHeight)));
    if (box.current) ro.observe(box.current);
    return () => ro.disconnect();
  }, []);

  const mod = m.canModerate;
  const all = m.allPeople();
  const inside = all.filter((p) => !p.waiting);
  const waiting = m.waitingPeople();
  const hands = inside.filter((p) => p.hand).length;

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    let list = filter === "waiting" ? waiting : inside;
    if (filter === "hands") list = list.filter((p) => p.hand).sort((a, b) => a.hand - b.hand);
    if (filter === "hosts") list = list.filter((p) => p.role !== "participant");
    if (filter === "unmuted") list = list.filter((p) => p.mic);
    if (needle) list = list.filter((p) => p.name.toLowerCase().includes(needle));
    const rank = (p: Person) => (p.isLocal ? 0 : p.role === "host" ? 1 : p.role === "cohost" ? 2 : p.hand ? 3 : 4);
    return filter === "hands" ? list : [...list].sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name));
  }, [m.version, q, filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const row = (p: Person) => (
    <div className="person">
      <Avatar name={p.name} color={p.color} size={32} />
      <div className="grow">
        <div className="pname">
          {p.name}
          {p.isLocal && " (You)"}
        </div>
        <div className="sub">
          {p.role === "host" ? "Host" : p.role === "cohost" ? "Co-host" : p.waiting ? "Waiting" : p.guest ? "Guest" : ""}
        </div>
      </div>
      {p.hand > 0 && <span title={`Hand raised ${fmtTime(p.hand)}`}>✋</span>}
      {p.screen && <Icon name="share" size={16} />}
      {!p.waiting && (
        <>
          <span className={p.cam ? "" : "dim"}>
            <Icon name={p.cam ? "cam" : "camOff"} size={16} />
          </span>
          <span className={p.mic ? "" : "dim red"}>
            <Icon name={p.mic ? "mic" : "micOff"} size={16} />
          </span>
        </>
      )}
      {p.waiting && mod ? (
        <button className="btn sm primary" onClick={() => m.host("admit", { userIds: [p.userId] })}>
          Admit
        </button>
      ) : (
        (mod || p.isLocal) && (
          <button className="icon-btn" onClick={() => setMenu(menu === p.identity ? null : p.identity)} aria-label={`More for ${p.name}`}>
            <Icon name="more" size={18} />
          </button>
        )
      )}
    </div>
  );

  const target = menu ? all.find((p) => p.identity === menu) : null;
  const spot = m.state?.spotlight ?? [];

  return (
    <Panel title={`Participants (${inside.length})`} onClose={onClose}>
      <input className="search" placeholder="Search people…" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search participants" />
      <div className="chips">
        {(
          [
            ["all", `All ${inside.length}`],
            ["hands", `✋ ${hands}`],
            ["hosts", "Hosts"],
            ["unmuted", "Unmuted"],
            ...(mod ? [["waiting", `Waiting ${waiting.length}`]] : []),
          ] as [Filter, string][]
        ).map(([k, label]) => (
          <button key={k} className={`chip ${filter === k ? "on" : ""} ${k === "waiting" && waiting.length ? "warn" : ""}`} onClick={() => setFilter(k)}>
            {label}
          </button>
        ))}
      </div>
      {mod && waiting.length > 0 && filter !== "waiting" && (
        <div className="card warn row between">
          <span>{waiting.length} waiting to join</span>
          <div className="row gap-s">
            <button className="btn sm" onClick={() => setFilter("waiting")}>
              View
            </button>
            <button className="btn sm primary" onClick={() => m.host("admitAll")}>
              Admit all
            </button>
          </div>
        </div>
      )}
      <div ref={box} className="vlist-box">
        {shown.length === 0 ? <p className="muted center">Nobody here.</p> : <VirtualList items={shown} render={row} height={listH} />}
      </div>

      {target && (
        <div className="menu sheet" role="menu">
          <div className="sheet-title">{target.name}</div>
          {target.isLocal && <button onClick={() => (setRenaming(true), setMenu(null))}>Rename</button>}
          {target.isLocal && target.hand > 0 && <button onClick={() => (m.toggleHand(), setMenu(null))}>Lower my hand</button>}
          {mod && !target.isLocal && (
            <>
              {target.mic ? (
                <button onClick={() => (m.host("mute", { identity: target.identity }), setMenu(null))}>Mute</button>
              ) : (
                <button onClick={() => (m.host("askUnmute", { identity: target.identity }), setMenu(null))}>Ask to unmute</button>
              )}
              {target.cam && <button onClick={() => (m.host("stopVideo", { identity: target.identity }), setMenu(null))}>Stop video</button>}
              {target.screen && <button onClick={() => (m.host("stopShare", { identity: target.identity }), setMenu(null))}>Stop screen share</button>}
              {target.hand > 0 && <button onClick={() => (m.host("lowerHand", { identity: target.identity }), setMenu(null))}>Lower hand</button>}
            </>
          )}
          {mod &&
            (spot.includes(target.identity) ? (
              <button onClick={() => (m.host("spotlight", { identities: spot.filter((x) => x !== target.identity) }), setMenu(null))}>Remove spotlight</button>
            ) : (
              <>
                <button onClick={() => (m.host("spotlight", { identities: [target.identity] }), setMenu(null))}>Spotlight for everyone</button>
                {spot.length === 1 && <button onClick={() => (m.host("spotlight", { identities: [...spot, target.identity] }), setMenu(null))}>Add spotlight</button>}
              </>
            ))}
          {m.isHost && !target.isLocal && target.role !== "host" && (
            <>
              <button onClick={() => (m.host("setCohost", { userId: target.userId, on: target.role !== "cohost" }), setMenu(null))}>
                {target.role === "cohost" ? "Remove co-host" : "Make co-host"}
              </button>
              <button
                onClick={() => {
                  if (confirm(`Make ${target.name} the host? You'll become a co-host.`)) void m.host("makeHost", { userId: target.userId });
                  setMenu(null);
                }}
              >
                Make host
              </button>
            </>
          )}
          {mod && !target.isLocal && target.role !== "host" && (m.isHost || target.role !== "cohost") && (
            <button
              className="danger"
              onClick={() => {
                if (confirm(`Remove ${target.name} from the meeting? They won't be able to rejoin.`)) void m.host("remove", { userId: target.userId });
                setMenu(null);
              }}
            >
              Remove
            </button>
          )}
          <button onClick={() => setMenu(null)}>Cancel</button>
        </div>
      )}

      {renaming && (
        <form
          className="card"
          onSubmit={(e) => {
            e.preventDefault();
            void m.rename(name);
            setRenaming(false);
          }}
        >
          <label>
            Your name
            <input value={name} onChange={(e) => setName(e.target.value)} maxLength={40} autoFocus />
          </label>
          <div className="row gap-s">
            <button className="btn primary sm">Save</button>
            <button type="button" className="btn sm ghost" onClick={() => setRenaming(false)}>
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
            <button className="btn" onClick={() => m.host("muteAll")}>
              Mute all
            </button>
            {hands > 0 && (
              <button className="btn" onClick={() => m.host("lowerAllHands")}>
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
  const s = m.state;
  if (!s) return null;
  const set = (k: string, v: boolean) => m.host("settings", { settings: { [k]: v } });
  return (
    <section className="card">
      <h3 className="row gap-s">
        <Icon name="shield" size={16} /> Security
      </h3>
      <Toggle label="Lock meeting" on={s.locked} onChange={() => set("locked", !s.locked)} />
      <Toggle label="Waiting room" on={s.waitingRoom} onChange={() => set("waiting_room", !s.waitingRoom)} />
      <Toggle label="Participants can chat" on={s.allowChat} onChange={() => set("allow_chat", !s.allowChat)} />
      <Toggle label="Participants can share screen" on={s.allowScreen} onChange={() => set("allow_screen", !s.allowScreen)} />
      <Toggle label="Participants can unmute themselves" on={s.allowUnmute} onChange={() => set("allow_unmute", !s.allowUnmute)} />
      <button
        className="btn danger full"
        onClick={() =>
          confirm("Suspend participant activities? Everyone is muted, cameras and screen sharing stop, chat turns off and the meeting locks.") && m.host("suspend")
        }
      >
        Suspend participant activities
      </button>
      <p className="muted small">These rules are enforced by the server, not just this screen.</p>
    </section>
  );
}

import { Toggle } from "../../components/ui";
export { Toggle };

export function ChatPanel({ m, onClose }: { m: Meeting; onClose: () => void }) {
  useMeeting(m);
  const [text, setText] = useState("");
  const [to, setTo] = useState("");
  const [toSearch, setToSearch] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const msgs = m.chat;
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
  // With 1,000 people a dropdown is useless: search for the private recipient instead.
  const candidates = toSearch.trim()
    ? m
        .peopleInRoom()
        .filter((p) => !p.isLocal && p.name.toLowerCase().includes(toSearch.trim().toLowerCase()))
        .slice(0, 8)
    : [];
  const toName = to ? m.allPeople().find((p) => p.userId === to)?.name : null;
  const disabled = !!m.state && !m.state.allowChat && !m.canModerate;
  return (
    <Panel title="Chat" onClose={onClose}>
      <div className="chat-list">
        {msgs.length === 0 && <p className="muted center">No messages yet. Say hello 👋</p>}
        {msgs.map((x) => {
          const mine = x.fromUser === m.userId;
          return (
            <div key={x.id} className={`msg ${mine ? "mine" : ""} ${x.toUser ? "private" : ""}`}>
              <div className="msg-head">
                <strong>{mine ? "You" : x.name}</strong>
                {x.toUser && <span className="tag">{mine ? "private" : "to you, privately"}</span>}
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
        <div className="row gap-s">
          <span className="small muted">To:</span>
          {to ? (
            <span className="tag">
              {toName ?? "someone"} (private){" "}
              <button type="button" className="icon-btn" onClick={() => setTo("")} aria-label="Send to everyone instead">
                <Icon name="close" size={12} />
              </button>
            </span>
          ) : (
            <input className="grow" value={toSearch} onChange={(e) => setToSearch(e.target.value)} placeholder="Everyone (or search a name for a private message)" />
          )}
        </div>
        {candidates.length > 0 && !to && (
          <div className="suggest">
            {candidates.map((p) => (
              <button
                type="button"
                key={p.identity}
                onClick={() => {
                  setTo(p.userId);
                  setToSearch("");
                }}
              >
                {p.name}
              </button>
            ))}
          </div>
        )}
        <div className="row gap-s">
          <input value={text} onChange={(e) => setText(e.target.value)} placeholder={disabled ? "The host turned off chat" : "Type a message…"} disabled={disabled} maxLength={2000} />
          <button className="btn primary" disabled={disabled || !text.trim()}>
            Send
          </button>
        </div>
        <p className="muted small">Chat is shared live with people in the meeting and isn't saved on a server.</p>
      </form>
    </Panel>
  );
}

function linkify(text: string) {
  return text.split(/(https?:\/\/[^\s]+)/g).map((p, i) =>
    /^https?:\/\//.test(p) ? (
      <a key={i} href={p} target="_blank" rel="noopener noreferrer">
        {p}
      </a>
    ) : (
      p
    ),
  );
}
