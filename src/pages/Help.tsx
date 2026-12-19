import { marked } from "marked";

// The KlauzMeet guides in /docs are bundled into the app as the help center.
const docs = import.meta.glob("../../docs/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const bySlug = Object.fromEntries(
  Object.entries(docs).map(([path, text]) => [path.split("/").pop()!.replace(/\.md$/, ""), text]),
);
const slugs = Object.keys(bySlug).sort();
const titleOf = (slug: string) => (bySlug[slug].match(/^#\s+(.+)$/m)?.[1] ?? slug).trim();

function render(md: string) {
  const html = marked.parse(md, { async: false }) as string;
  // Turn links between guide files into in-app links.
  return html
    .replace(/href="(?:\.\.\/)?README\.md"/g, 'href="#/help"')
    .replace(/href="([\w-]+)\.md(#[^"]*)?"/g, (_m, slug) => `href="#/help/${slug}"`)
    .replace(/<a href="http/g, '<a target="_blank" rel="noopener noreferrer" href="http');
}

export function HelpPage({ slug }: { slug?: string }) {
  const current = slug ?? slugs[0];
  const text = bySlug[current];
  if (!text)
    return (
      <div className="page narrow">
        <p>That help page doesn't exist.</p>
        <a href="#/help">Back to help</a>
      </div>
    );
  return (
    <div className="page help">
      <nav className="help-nav">
        {slugs.map((s) => (
          <a key={s} href={`#/help/${s}`} className={current === s ? "on" : ""}>
            {titleOf(s)}
          </a>
        ))}
      </nav>
      <article className="md card" dangerouslySetInnerHTML={{ __html: render(text) }} />
    </div>
  );
}
