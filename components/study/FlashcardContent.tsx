"use client";

import React from "react";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { CLOZE_BLANK_TOKEN } from "@/lib/remnote-parser";
import { cn, sanitizeExternalUrl } from "@/lib/utils";

interface FlashcardContentProps {
  content: string;
  compact?: boolean;
  className?: string;
}

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [[rehypeKatex, { throwOnError: false, strict: false }]] as const;

export const FlashcardContent = React.memo(function FlashcardContent({
  content,
  compact = false,
  className,
}: FlashcardContentProps) {
  return (
    <div className={cn("md", compact && "md-compact", className)}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        // @ts-expect-error -- rehype-katex tuple plugin options typing
        rehypePlugins={REHYPE_PLUGINS}
        components={{
          a: ({ href, children, ...props }) => {
            if (href && (href.startsWith("#") || (href.startsWith("/") && !href.startsWith("//")))) {
              return (
                <a href={href} {...props}>
                  {children}
                </a>
              );
            }
            const safeHref = sanitizeExternalUrl(href);
            if (!safeHref) {
              return <span>{children}</span>;
            }
            return (
              <a href={safeHref} target="_blank" rel="noopener noreferrer" {...props}>
                {children}
              </a>
            );
          },
          code: ({ children, className: codeCls, ...props }) => {
            const raw = String(children).trim();
            if (raw === CLOZE_BLANK_TOKEN) {
              return (
                <span className="inline-flex items-center px-2.5 py-0.5 mx-0.5 rounded-md bg-accent/18 border border-accent/40 text-accent font-mono text-[0.85em] font-semibold tracking-wider align-baseline select-none">
                  [ … ]
                </span>
              );
            }
            return (
              <code className={codeCls} {...props}>
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
