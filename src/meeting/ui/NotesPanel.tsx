import { useEffect, useRef, useState } from "react";
import type { Meeting } from "../engine";
import { Panel, fmtTime, useMeeting } from "./common";
import { downloadText } from "../../lib/ics";

/** Shared meeting notes everyone can edit live (e.g. an agenda, a group answer, a sign-up list). */
export function NotesPanel({ m, onClose }: { m: Meeting; onClose: () => void }) {
  useMeeting(m);
  const n = m.notes;
  const [text, setText] = useState(n.text);
  const lastLocal = useRef(0);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Take others' edits, unless I'm in the middle of typing.
  useEffect(() => {
    if (Date.now() - lastLocal.current > 1500 && n.text !== text) setText(n.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [n.at, n.text]);

  const onChange = (v: string) => {
    setText(v);
    lastLocal.current = Date.now();
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => void m.setNotes(v), 400);
  };
  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  const readOnly = !m.canEditNotes;
  return (
    <Panel title="Shared notes" onClose={onClose}>
      <p className="muted small">
        Everyone in the meeting can type here at the same time: agendas, group answers, links, sign-up lists. Notes are kept while the meeting is open.
      </p>
      <textarea
        className="notes-area"
        value={text}
        onChange={(e) => onChange(e.target.value)}
        readOnly={readOnly}
        placeholder={readOnly ? "Only hosts can edit the notes right now." : "Start typing…"}
        aria-label="Shared notes"
      />
      <div className="row between small muted">
        <span>{n.at ? `Last edit by ${n.by === m.selfUserId ? "you" : n.name} at ${fmtTime(n.at)}` : "No edits yet"}</span>
        {readOnly && <span>🔒 Hosts only</span>}
      </div>
      <div className="panel-foot">
        <button className="btn" onClick={() => downloadText(`klauzmeet-shared-notes-${new Date().toISOString().slice(0, 10)}.md`, text)} disabled={!text.trim()}>
          Download notes
        </button>
        {m.canModerate && (
          <button className="btn" onClick={() => void m.setNotesHostsOnly(!n.hostsOnly)}>
            {n.hostsOnly ? "Let everyone edit" : "Only hosts can edit"}
          </button>
        )}
      </div>
    </Panel>
  );
}
