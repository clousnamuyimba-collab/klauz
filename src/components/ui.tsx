import { marked } from "marked";

/** Markdown from Claude, with raw HTML escaped first (it's untrusted text). */
export function Markdown({ text }: { text: string }) {
  const safe = text.replace(/&/g, "&amp;").replace(/</g, "&lt;");
  return <div className="md" dangerouslySetInnerHTML={{ __html: marked.parse(safe, { async: false }) as string }} />;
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
