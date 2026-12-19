import { Marked, type Token, type Tokens } from "marked";

// Only real web, email and same-page links may become clickable. Anything else
// (for example "javascript:" or "data:" links) is shown as plain text, so a
// link in AI output or a guide can never run code in your browser.
const SAFE_URL = /^(https?:|mailto:|#|\/|\.\/|\.\.\/|[\w-]+\.md(#|$))/i;
export const isSafeUrl = (url: string) => SAFE_URL.test(url.trim());

const md = new Marked({
  async: false,
  walkTokens(token: Token) {
    if (token.type === "link" || token.type === "image") {
      const t = token as Tokens.Link | Tokens.Image;
      if (!isSafeUrl(t.href)) t.href = "#unsafe-link-removed";
    }
  },
});

/** Markdown to HTML with raw HTML escaped and only safe links. */
export function renderMarkdown(text: string, { allowHtml = false } = {}): string {
  const src = allowHtml ? text : text.replace(/</g, "&lt;");
  return md.parse(src) as string;
}
