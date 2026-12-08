"use client";

import React from "react";
import ReactMarkdown from "react-markdown";
import rehypeKatex from "rehype-katex";
import remarkGfm from "remark-gfm";
import remarkMath from "remark-math";
import { cn, sanitizeExternalUrl } from "@/lib/utils";
import { MermaidDiagram } from "./MermaidDiagram";

interface MarkdownRendererProps {
  content: string;
  compact?: boolean;
  className?: string;
}

const REMARK_PLUGINS = [remarkGfm, remarkMath];
const REHYPE_PLUGINS = [[rehypeKatex, { throwOnError: false, strict: false }]] as const;

function extractTextContent(node: React.ReactNode): string {
  if (typeof node === "string") return node;
  if (typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractTextContent).join("");
  if (React.isValidElement<{ children?: React.ReactNode }>(node)) {
    return extractTextContent(node.props.children);
  }
  return "";
}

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
          pre: ({ children, ...props }) => {
            const firstChild = Array.isArray(children) ? children[0] : children;
            if (
              React.isValidElement<{ className?: string; children?: React.ReactNode }>(firstChild) &&
              typeof firstChild.props.className === "string" &&
              /(?:^|\s)language-mermaid(?:\s|$)/.test(firstChild.props.className)
            ) {
              const rawCode = extractTextContent(firstChild.props.children).replace(/\n$/, "");
              return <MermaidDiagram code={rawCode} />;
            }
            return <pre {...props}>{children}</pre>;
          },
          img: ({ src, alt }) => {
            if (typeof src !== "string") return null;
            const trimmed = src.trim();
            const isDataImage = trimmed.startsWith("data:image/");
            const safeSrc = isDataImage ? trimmed : sanitizeExternalUrl(trimmed);
            if (!safeSrc) return null;
            return (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={safeSrc}
                alt={alt || "Imagen"}
                loading="lazy"
                className="max-w-full max-h-96 object-contain rounded-xl border border-white/[0.1] bg-black/20 my-2"
              />
            );
          },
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
        }}
      >
        {content}
      </ReactMarkdown>
    </div>
  );
});
