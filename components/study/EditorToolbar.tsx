"use client";

import { useEffect, useRef, useState } from "react";
import {
  Bold,
  Code2,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  List,
  ListOrdered,
  Quote,
  Sigma,
  SquareCode,
  Table,
} from "lucide-react";
import { cn } from "@/lib/utils";

export interface SnippetInsertion {
  /** Prefijo que se coloca antes de la selección (o en el cursor) */
  before: string;
  /** Sufijo que se coloca después de la selección */
  after?: string;
  /** Texto por defecto si no hay nada seleccionado */
  placeholder?: string;
  /** Si true, asegura salto de línea previo */
  block?: boolean;
}

interface EditorToolbarProps {
  onInsert: (snippet: SnippetInsertion) => void;
}

const LATEX_TEMPLATES: { label: string; preview: string; snippet: SnippetInsertion }[] = [
  {
    label: "Fracción",
    preview: "\\frac{a}{b}",
    snippet: { before: "\\frac{", after: "}{b}", placeholder: "a" },
  },
  {
    label: "Integral",
    preview: "\\int_{a}^{b} f(x)\\,dx",
    snippet: { before: "\\int_{a}^{b} ", after: "\\,dx", placeholder: "f(x)" },
  },
  {
    label: "Sumatorio",
    preview: "\\sum_{n=1}^{\\infty} a_n",
    snippet: { before: "\\sum_{n=1}^{\\infty} ", after: "", placeholder: "a_n" },
  },
  {
    label: "Matriz 2×2",
    preview: "\\begin{pmatrix} a & b \\\\ c & d \\end{pmatrix}",
    snippet: {
      before: "\\begin{pmatrix}\n  a & b \\\\\n  c & d\n\\end{pmatrix}",
      block: true,
    },
  },
  {
    label: "Determinante 3×3",
    preview: "\\begin{vmatrix} ... \\end{vmatrix}",
    snippet: {
      before:
        "\\begin{vmatrix}\n  a_{11} & a_{12} & a_{13} \\\\\n  a_{21} & a_{22} & a_{23} \\\\\n  a_{31} & a_{32} & a_{33}\n\\end{vmatrix}",
      block: true,
    },
  },
  {
    label: "Vector (Física)",
    preview: "\\vec{F} = m\\,\\vec{a}",
    snippet: { before: "\\vec{", after: "}", placeholder: "F" },
  },
  {
    label: "Código Python",
    preview: "```python ... ```",
    snippet: {
      before: "```python\n",
      after: "\n```",
      placeholder: "def solve():\n    pass",
      block: true,
    },
  },
  {
    label: "Límite",
    preview: "\\lim_{x \\to 0} f(x)",
    snippet: { before: "\\lim_{x \\to 0} ", after: "", placeholder: "f(x)" },
  },
  {
    label: "Derivada",
    preview: "\\frac{df}{dx}",
    snippet: { before: "\\frac{d", after: "}{dx}", placeholder: "f" },
  },
  {
    label: "Raíz",
    preview: "\\sqrt{x}",
    snippet: { before: "\\sqrt{", after: "}", placeholder: "x" },
  },
  {
    label: "Casos / Sistema",
    preview: "\\begin{cases} ... \\end{cases}",
    snippet: {
      before: "\\begin{cases}\n  x & \\text{si } x \\ge 0 \\\\\n  -x & \\text{si } x < 0\n\\end{cases}",
      block: true,
    },
  },
  {
    label: "Fórmula en línea",
    preview: "$ ... $",
    snippet: { before: "$", after: "$", placeholder: "x^2 + y^2 = r^2" },
  },
  {
    label: "Bloque LaTeX",
    preview: "$$ ... $$",
    snippet: {
      before: "$$\n",
      after: "\n$$",
      placeholder: "\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}",
      block: true,
    },
  },
];

export function EditorToolbar({ onInsert }: EditorToolbarProps) {
  const [latexOpen, setLatexOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!latexOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setLatexOpen(false);
      }
    };
    window.addEventListener("mousedown", onDown);
    return () => window.removeEventListener("mousedown", onDown);
  }, [latexOpen]);

  const btnCls =
    "inline-flex items-center justify-center rounded-lg p-1.5 text-label-2 hover:text-label hover:bg-white/[0.07] transition-colors shrink-0";

  return (
    <div className="flex items-center gap-0.5 px-3 py-1.5 border-b border-white/[0.06] bg-surface/60 overflow-x-auto no-scrollbar">
      <button
        type="button"
        onClick={() => onInsert({ before: "# ", placeholder: "Título", block: true })}
        title="Encabezado 1"
        className={btnCls}
      >
        <Heading1 className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => onInsert({ before: "## ", placeholder: "Sección", block: true })}
        title="Encabezado 2"
        className={btnCls}
      >
        <Heading2 className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => onInsert({ before: "### ", placeholder: "Subsección", block: true })}
        title="Encabezado 3"
        className={btnCls}
      >
        <Heading3 className="w-4 h-4" />
      </button>

      <span className="mx-1.5 h-4 w-px bg-white/[0.08] shrink-0" />

      <button
        type="button"
        onClick={() => onInsert({ before: "**", after: "**", placeholder: "negrita" })}
        title="Negrita (⌘B)"
        className={btnCls}
      >
        <Bold className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => onInsert({ before: "*", after: "*", placeholder: "cursiva" })}
        title="Cursiva (⌘I)"
        className={btnCls}
      >
        <Italic className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => onInsert({ before: "`", after: "`", placeholder: "código" })}
        title="Código en línea"
        className={btnCls}
      >
        <Code2 className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => onInsert({ before: "```\n", after: "\n```", placeholder: "código", block: true })}
        title="Bloque de código"
        className={btnCls}
      >
        <SquareCode className="w-4 h-4" />
      </button>

      <span className="mx-1.5 h-4 w-px bg-white/[0.08] shrink-0" />

      <button
        type="button"
        onClick={() => onInsert({ before: "- ", placeholder: "Elemento", block: true })}
        title="Lista"
        className={btnCls}
      >
        <List className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => onInsert({ before: "1. ", placeholder: "Elemento", block: true })}
        title="Lista numerada"
        className={btnCls}
      >
        <ListOrdered className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() => onInsert({ before: "> ", placeholder: "Cita o definición", block: true })}
        title="Cita"
        className={btnCls}
      >
        <Quote className="w-4 h-4" />
      </button>
      <button
        type="button"
        onClick={() =>
          onInsert({
            before: "| Columna 1 | Columna 2 |\n|---|---|\n| Dato 1 | Dato 2 |",
            block: true,
          })
        }
        title="Tabla"
        className={btnCls}
      >
        <Table className="w-4 h-4" />
      </button>

      <span className="mx-1.5 h-4 w-px bg-white/[0.08] shrink-0" />

      {/* Accesos directos LaTeX más usados */}
      <button
        type="button"
        onClick={() => onInsert({ before: "$", after: "$", placeholder: "x" })}
        title="Fórmula en línea ($...$)"
        className="rounded-lg px-2 py-1 text-[12px] font-mono text-label-2 hover:text-label hover:bg-white/[0.07] transition-colors shrink-0"
      >
        $x$
      </button>
      <button
        type="button"
        onClick={() =>
          onInsert({ before: "$$\n", after: "\n$$", placeholder: "\\frac{a}{b}", block: true })
        }
        title="Bloque LaTeX ($$...$$)"
        className="rounded-lg px-2 py-1 text-[12px] font-mono text-label-2 hover:text-label hover:bg-white/[0.07] transition-colors shrink-0"
      >
        $$
      </button>

      {/* Menú desplegable de plantillas LaTeX */}
      <div className="relative shrink-0" ref={menuRef}>
        <button
          type="button"
          onClick={() => setLatexOpen((v) => !v)}
          className={cn(
            "inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[12px] font-medium border transition-colors",
            latexOpen
              ? "bg-elevated-2 border-white/[0.15] text-label"
              : "bg-elevated border-white/[0.08] text-label-2 hover:text-label hover:border-white/[0.14]",
          )}
        >
          <Sigma className="w-3.5 h-3.5 text-label-3" />
          <span>Plantillas LaTeX</span>
        </button>

        {latexOpen && (
          <div className="fixed sm:absolute right-4 sm:right-auto sm:left-0 mt-2 z-30 w-72 rounded-xl bg-elevated border border-white/[0.1] shadow-2xl shadow-black/75 p-2 animate-scale-in">
            <div className="px-2 py-1 text-[11px] font-medium text-label-3">
              Insertar expresión en el cursor
            </div>
            <div className="mt-1 space-y-0.5 max-h-80 overflow-y-auto">
              {LATEX_TEMPLATES.map((tpl) => (
                <button
                  key={tpl.label}
                  type="button"
                  onClick={() => {
                    onInsert(tpl.snippet);
                    setLatexOpen(false);
                  }}
                  className="w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left hover:bg-white/[0.06] transition-colors"
                >
                  <span className="text-[12.5px] font-medium text-label shrink-0">
                    {tpl.label}
                  </span>
                  <code className="text-[11px] font-mono text-label-3 truncate">
                    {tpl.preview}
                  </code>
                </button>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
