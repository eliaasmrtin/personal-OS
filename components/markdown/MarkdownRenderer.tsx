"use client";

import React from "react";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { cn } from "@/lib/utils";

interface MarkdownRendererProps {
  content: string;
  compact?: boolean;
  className?: string;
}

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [[rehypeKatex, { throwOnError: false, strict: false }]] as const;

export const MarkdownRenderer = React.memo(function MarkdownRenderer({
  content,
  compact = false,
  className,
}: MarkdownRendererProps) {
  return (
    <div className={cn("md", compact && "md-compact", className)}>
      <ReactMarkdown
        remarkPlugins={REMARK_PLUGINS}
        // @ts-expect-error -- rehype-katex tuple plugin options typing
        rehypePlugins={REHYPE_PLUGINS}
        components={{
          a: ({ href, children, ...props }) => (
            <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
              {children}
            </a>
          ),
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
