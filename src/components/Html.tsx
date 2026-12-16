import DOMPurify from "dompurify";
import { useMemo, type MouseEvent } from "react";
import { openInBrowser } from "../lib/native";

/** Render HTML that GitHub produced from Markdown. Links open in the browser. */
export function Html({ html, className }: { html: string; className?: string }) {
  const clean = useMemo(() => DOMPurify.sanitize(html), [html]);

  function onClick(event: MouseEvent) {
    const link = (event.target as HTMLElement).closest("a");
    if (!link) return;
    event.preventDefault();
    openInBrowser(link.getAttribute("href") ?? "");
  }

  return (
    <div
      className={`markdown ${className ?? ""}`}
      onClick={onClick}
      dangerouslySetInnerHTML={{ __html: clean }}
    />
  );
}
