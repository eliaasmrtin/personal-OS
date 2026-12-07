import { ModeHeader } from "@/components/ui/ModePlaceholder";

const TOPICS = [
  {
    area: "Geopolítica",
    title: "Cadenas de suministro, energía y equilibrios regionales",
    summary: "Seguimiento de decisiones diplomáticas, acuerdos comerciales y estabilidad estratégica.",
  },
  {
    area: "Macroeconomía",
    title: "Política monetaria, inflación y flujos de capital",
    summary: "Evolución de tipos de interés reales, balances de bancos centrales y actividad global.",
  },
  {
    area: "Tecnología",
    title: "Computación, semiconductores e infraestructura digital",
    summary: "Novedades técnicas en arquitectura de sistemas, hardware y modelos de frontera.",
  },
  {
    area: "Ciencia y Matemáticas",
    title: "Publicaciones relevantes, física y resultados formales",
    summary: "Avances contrastados en investigación básica y matemática aplicada.",
  },
  {
    area: "Filosofía",
    title: "Lectura breve de ética, epistemología o historia intelectual",
    summary: "Referencia diaria para contrastar la actualidad con el pensamiento clásico y contemporáneo.",
  },
] as const;

export default function BriefingPage() {
  const todayLabel = new Intl.DateTimeFormat("es-ES", {
    weekday: "long",
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(new Date());

  const formattedDate = todayLabel.charAt(0).toUpperCase() + todayLabel.slice(1);

  return (
    <div className="h-full overflow-y-auto bg-base">
      <div className="max-w-4xl mx-auto px-5 sm:px-8 py-8 sm:py-10 space-y-8">
        <ModeHeader
          badge="Módulo previsto · Fase III"
          title="Briefing"
          subtitle={`${formattedDate}. Edición diaria de cinco piezas multidisciplinares y síntesis ejecutiva de la jornada.`}
        />

        {/* Síntesis ejecutiva */}
        <section className="rounded-lg bg-surface border border-white/[0.07] p-5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
              Síntesis ejecutiva
            </h2>
            <span className="text-[11px] font-mono text-label-3">Edición diaria</span>
          </div>
          <p className="text-[14px] text-label-2 leading-relaxed max-w-3xl">
            En la Fase III este espacio consolidará cinco informaciones verificadas de distintas
            disciplinas junto con un resumen de tres líneas, actualizado una vez al día.
          </p>
        </section>

        {/* Índice editorial de 5 áreas */}
        <section className="space-y-3">
          <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
            Secciones previstas
          </h2>
          <div className="border-t border-b border-white/[0.08] divide-y divide-white/[0.07]">
            {TOPICS.map((topic, idx) => (
              <article
                key={topic.area}
                className="py-4 grid grid-cols-1 sm:grid-cols-[3rem_11rem_1fr] gap-1.5 sm:gap-4 items-baseline"
              >
                <span className="text-[12px] font-mono tabular-nums text-label-3">
                  0{idx + 1}
                </span>
                <span className="text-[13px] font-medium text-label">{topic.area}</span>
                <div className="space-y-1">
                  <h3 className="text-[14px] font-medium text-label">{topic.title}</h3>
                  <p className="text-[13px] text-label-2 leading-relaxed">{topic.summary}</p>
                </div>
              </article>
            ))}
          </div>
        </section>
      </div>
    </div>
  );
}
