import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

interface ModeHeaderProps {
  badge: string;
  title: string;
  subtitle: string;
  ctaHref?: string;
  ctaLabel?: string;
}

export function ModeHeader({
  badge,
  title,
  subtitle,
  ctaHref = "/estudio",
  ctaLabel = "Abrir Estudio",
}: ModeHeaderProps) {
  return (
    <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-5 pb-6 border-b border-white/[0.08]">
      <div className="space-y-2">
        <span className="block text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
          {badge}
        </span>
        <h1 className="text-[22px] sm:text-[26px] font-semibold tracking-tight text-label">
          {title}
        </h1>
        <p className="text-[13.5px] text-label-2 max-w-2xl leading-relaxed">{subtitle}</p>
      </div>
      <Link
        href={ctaHref}
        className="inline-flex items-center gap-1.5 self-start sm:self-auto rounded-lg bg-surface hover:bg-elevated border border-white/[0.09] px-3 py-1.5 text-[12.5px] font-medium text-label-2 hover:text-label transition-colors shrink-0"
      >
        <span>{ctaLabel}</span>
        <ArrowUpRight className="w-3.5 h-3.5 text-label-3" />
      </Link>
    </header>
  );
}
