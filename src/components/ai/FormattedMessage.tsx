import React, { useState } from 'react';
import { Check, Copy } from 'lucide-react';

interface FormattedMessageProps {
  content: string;
}

function renderInlineFormatting(text: string): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex = /(`[^`]+`|\*\*[^*]+\*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0]!;
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code key={`code-${key++}`} className="sos-inline-code">
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(<strong key={`bold-${key++}`}>{token.slice(2, -2)}</strong>);
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes;
}

function CodeBlock({ code, language }: { code: string; language: string }) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="sos-code-block">
      <div className="sos-code-header">
        <span>{language || 'text'}</span>
        <button type="button" className="sos-mini-action" onClick={() => void handleCopy()}>
          {copied ? <Check size={12} /> : <Copy size={12} />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre>
        <code>{code}</code>
      </pre>
    </div>
  );
}

function renderTextSegment(segment: string, keyPrefix: string): React.ReactNode[] {
  const lines = segment.split('\n');
  const elements: React.ReactNode[] = [];
  let listItems: { ordered: boolean; text: string }[] = [];
  let blockIdx = 0;

  const flushList = () => {
    if (listItems.length === 0) return;
    const isOrdered = listItems[0]!.ordered;
    const Tag = isOrdered ? 'ol' : 'ul';
    elements.push(
      <Tag key={`${keyPrefix}-list-${blockIdx++}`} className="sos-md-list">
        {listItems.map((item, idx) => (
          <li key={idx}>{renderInlineFormatting(item.text)}</li>
        ))}
      </Tag>
    );
    listItems = [];
  };

  for (const rawLine of lines) {
    const line = rawLine.trimEnd();
    const bulletMatch = line.match(/^\s*[-*•]\s+(.+)$/);
    const orderedMatch = line.match(/^\s*\d+[.)]\s+(.+)$/);

    if (bulletMatch) {
      if (listItems.length > 0 && listItems[0]!.ordered) flushList();
      listItems.push({ ordered: false, text: bulletMatch[1]! });
      continue;
    }

    if (orderedMatch) {
      if (listItems.length > 0 && !listItems[0]!.ordered) flushList();
      listItems.push({ ordered: true, text: orderedMatch[1]! });
      continue;
    }

    flushList();

    if (!line.trim()) {
      continue;
    }

    const headingMatch = line.match(/^(#{1,3})\s+(.+)$/);
    if (headingMatch) {
      const level = headingMatch[1]!.length;
      const headingText = renderInlineFormatting(headingMatch[2]!);
      if (level === 1) {
        elements.push(
          <h3 key={`${keyPrefix}-h-${blockIdx++}`} className="sos-md-h1">
            {headingText}
          </h3>
        );
      } else if (level === 2) {
        elements.push(
          <h4 key={`${keyPrefix}-h-${blockIdx++}`} className="sos-md-h2">
            {headingText}
          </h4>
        );
      } else {
        elements.push(
          <h5 key={`${keyPrefix}-h-${blockIdx++}`} className="sos-md-h3">
            {headingText}
          </h5>
        );
      }
      continue;
    }

    elements.push(
      <p key={`${keyPrefix}-p-${blockIdx++}`} className="sos-md-p">
        {renderInlineFormatting(line)}
      </p>
    );
  }

  flushList();
  return elements;
}

export function FormattedMessage({ content }: FormattedMessageProps) {
  if (!content) return null;

  const segments: React.ReactNode[] = [];
  const fenceRegex = /```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = fenceRegex.exec(content)) !== null) {
    if (match.index > lastIndex) {
      segments.push(
        ...renderTextSegment(content.slice(lastIndex, match.index), `seg-${idx++}`)
      );
    }
    segments.push(
      <CodeBlock
        key={`cb-${idx++}`}
        language={match[1] || 'text'}
        code={match[2]!.replace(/\n$/, '')}
      />
    );
    lastIndex = match.index + match[0]!.length;
  }

  if (lastIndex < content.length) {
    segments.push(...renderTextSegment(content.slice(lastIndex), `seg-${idx++}`));
  }

  return <div className="sos-md-root">{segments}</div>;
}
