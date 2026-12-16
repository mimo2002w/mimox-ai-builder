"use client";

import { useState, type ReactNode } from "react";
import { Check, ChevronDown, Copy } from "lucide-react";

/**
 * Compact, safe Markdown renderer for agent messages.
 * Parses into React nodes (never innerHTML): fenced code blocks with a
 * copy button + collapse for long output, inline code, emphasis, links
 * (http/https only), headings, lists, blockquotes, rules and tables.
 */

const CODE_COLLAPSE_LINES = 22;

function CodeBlock({ code, lang }: { code: string; lang: string }) {
  const [copied, setCopied] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const lines = code.split("\n").length;
  const collapsible = lines > CODE_COLLAPSE_LINES;

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = code;
      document.body.appendChild(ta);
      ta.select();
      try { document.execCommand("copy"); } catch {}
      document.body.removeChild(ta);
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1400);
  };

  return (
    <div className="group/code relative my-2 overflow-hidden rounded-lg border border-white/[0.07] bg-[#0A0A0C]">
      <div className="flex items-center gap-2 border-b border-white/[0.06] bg-white/[0.03] px-2.5 py-1">
        <span className="font-mono text-[9.5px] font-semibold uppercase tracking-wider text-[#62626B]">{lang || "code"}</span>
        <span className="font-mono text-[9.5px] text-[#4B4B55]">{lines} lines</span>
        <button
          type="button"
          onClick={copy}
          className="ml-auto inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[10px] font-medium text-[#9A9AA3] transition-colors hover:bg-white/[0.06] hover:text-white"
          aria-label="Copy code"
        >
          {copied ? <Check className="h-3 w-3 text-[#1FCB7A]" aria-hidden="true" /> : <Copy className="h-3 w-3 opacity-60 group-hover/code:opacity-100" aria-hidden="true" />}
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className={`mimox-scroll overflow-auto p-0 ${collapsible && !expanded ? "max-h-[240px]" : "max-h-[480px]"}`}>
        <code>{code}</code>
      </pre>
      {collapsible && (
        <button
          type="button"
          onClick={() => setExpanded((v) => !v)}
          className="flex w-full items-center justify-center gap-1 border-t border-white/[0.06] bg-white/[0.02] py-1 text-[10px] font-medium text-[#9A9AA3] transition-colors hover:bg-white/[0.05] hover:text-white"
          aria-expanded={expanded}
        >
          {expanded ? "Collapse" : `Show all ${lines} lines`}
          <ChevronDown className={`h-3 w-3 transition-transform ${expanded ? "rotate-180" : ""}`} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}

/** Inline rendering: `code`, **bold**, *italic*, [label](url). */
function renderInline(text: string, keyPrefix: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\*[^*\n]+\*|\[[^\]\n]+\]\((?:https?:\/\/[^\s)]+)\))/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let n = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) parts.push(text.slice(last, m.index));
    const tok = m[0];
    const key = `${keyPrefix}-${n++}`;
    if (tok.startsWith("`")) {
      parts.push(<code key={key}>{tok.slice(1, -1)}</code>);
    } else if (tok.startsWith("**")) {
      parts.push(<strong key={key}>{tok.slice(2, -2)}</strong>);
    } else if (tok.startsWith("*")) {
      parts.push(<em key={key}>{tok.slice(1, -1)}</em>);
    } else {
      const link = tok.match(/^\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (link) {
        parts.push(
          <a key={key} href={link[2]} target="_blank" rel="noreferrer noopener">
            {link[1]}
          </a>
        );
      } else {
        parts.push(tok);
      }
    }
    last = m.index + tok.length;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

function renderBlock(block: string, key: string): ReactNode {
  const trimmed = block.trim();
  if (!trimmed) return null;

  const heading = trimmed.match(/^(#{1,4})\s+(.+)$/);
  if (heading) {
    const level = heading[1].length;
    const cls = level === 1 ? "text-[14px]" : level === 2 ? "text-[13px]" : "text-[12.5px]";
    const Tag = (level === 1 ? "h1" : level === 2 ? "h2" : "h3") as "h1" | "h2" | "h3";
    return (
      <Tag key={key} className={`${cls} font-semibold text-[#F0F0F4] mt-3 mb-1.5 leading-snug`}>
        {renderInline(heading[2].replace(/\*\*/g, ""), key)}
      </Tag>
    );
  }

  if (/^-{3,}$/.test(trimmed) || /^\*{3,}$/.test(trimmed)) return <hr key={key} />;

  const lines = trimmed.split("\n");

  // Table: header row + separator row of dashes
  if (lines.length >= 2 && lines[0].includes("|") && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[1]) && lines[1].includes("-")) {
    const parseRow = (r: string) =>
      r.trim().replace(/^\|/, "").replace(/\|$/, "").split("|").map((c) => c.trim());
    const head = parseRow(lines[0]);
    const rows = lines.slice(2).filter((r) => r.trim().includes("|")).map(parseRow);
    return (
      <table key={key}>
        <thead>
          <tr>{head.map((h, i) => <th key={i}>{renderInline(h, `${key}-h${i}`)}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((row, ri) => (
            <tr key={ri}>{row.map((c, ci) => <td key={ci}>{renderInline(c, `${key}-r${ri}-${ci}`)}</td>)}</tr>
          ))}
        </tbody>
      </table>
    );
  }

  // Blockquote
  if (lines.every((l) => /^\s*>/.test(l))) {
    const text = lines.map((l) => l.replace(/^\s*>\s?/, "")).join(" ");
    return <blockquote key={key}>{renderInline(text, key)}</blockquote>;
  }

  // Lists (checklist items excluded here — handled below)
  const isUnordered = lines.every((l) => /^\s*[-*+]\s+(?!\[[ xX]\])/.test(l) && l.trim());
  const isOrdered = lines.every((l) => /^\s*\d+[.)]\s+/.test(l) && l.trim());
  if (isUnordered || isOrdered) {
    const items = lines.map((l) => l.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, ""));
    const itemNodes = items.map((item, i) => (
      <li key={i}>{renderInline(item, `${key}-li${i}`)}</li>
    ));
    return isOrdered ? <ol key={key}>{itemNodes}</ol> : <ul key={key}>{itemNodes}</ul>;
  }

  // Checkbox list rendered as a compact list without markers
  const isChecklist = lines.every((l) => /^\s*[-*+]\s+\[[ xX]\]\s+/.test(l) && l.trim());
  if (isChecklist) {
    return (
      <ul key={key} className="list-none pl-0.5">
        {lines.map((l, i) => {
          const done = /\[x\]/i.test(l);
          const text = l.replace(/^\s*[-*+]\s+\[[ xX]\]\s+/, "");
          return (
            <li key={i} className={`flex items-start gap-1.5 ${done ? "text-[#62626B]" : ""}`}>
              <span className={`mt-[3px] grid h-3 w-3 shrink-0 place-items-center rounded-[3px] border ${done ? "border-[#1FCB7A]/50 bg-[#1FCB7A]/15 text-[#1FCB7A]" : "border-white/20"}`} aria-hidden="true">
                {done && <Check className="h-2.5 w-2.5" />}
              </span>
              <span className={done ? "line-through decoration-[#62626B]/60" : undefined}>{renderInline(text, `${key}-c${i}`)}</span>
            </li>
          );
        })}
      </ul>
    );
  }

  return (
    <p key={key}>
      {lines.map((line, i) => (
        <span key={i}>
          {renderInline(line, `${key}-p${i}`)}
          {i < lines.length - 1 && <br />}
        </span>
      ))}
    </p>
  );
}

export default function AgentMarkdown({ content }: { content: string }) {
  const blocks: ReactNode[] = [];
  const fenceRe = /```([a-zA-Z0-9_-]*)\n?([\s\S]*?)(?:```|$)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let bi = 0;
  const pushText = (text: string) => {
    for (const chunk of text.split(/\n{2,}/)) {
      const node = renderBlock(chunk, `b${bi++}`);
      if (node) blocks.push(node);
    }
  };
  while ((m = fenceRe.exec(content)) !== null) {
    if (m.index > last) pushText(content.slice(last, m.index));
    const code = m[2].replace(/\n$/, "");
    blocks.push(<CodeBlock key={`code${bi++}`} code={code} lang={m[1]} />);
    last = m.index + m[0].length;
    if (m[0] === "") break;
  }
  if (last < content.length) pushText(content.slice(last));

  return <div className="mimox-md">{blocks}</div>;
}
