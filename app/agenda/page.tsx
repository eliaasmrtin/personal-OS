import { ModeHeader } from "@/components/ui/ModePlaceholder";

const SCHEDULE_ITEMS = [
  { time: "09:00", title: "Bloque de estudio · Análisis Matemático", source: "Calendario" },
  { time: "12:30", title: "Seminario y revisión bibliográfica", source: "Calendario" },
  { time: "17:00", title: "Resolución de ejercicios y redacción de apuntes", source: "Planificación" },
] as const;

const MAIL_ITEMS = [
  { sender: "Dirección académica", subject: "Convocatoria y fechas de evaluación parcial" },
  { sender: "Secretaría de departamento", subject: "Documentación actualizada del seminario" },
  { sender: "Resumen de correspondencia", subject: "Clasificación diaria de hilos pendientes" },
] as const;

export default function AgendaPage() {
  return (
    <div className="h-full overflow-y-auto bg-base">
      <div className="max-w-4xl mx-auto px-5 sm:px-8 py-8 sm:py-10 space-y-8">
        <ModeHeader
          badge="Módulo previsto · Fase IV"
          title="Agenda y Correspondencia"
          subtitle="Integración prevista con Google Calendar y Gmail mediante OAuth 2.0."
        />

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {/* Agenda */}
          <section className="rounded-lg bg-surface border border-white/[0.07] overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.07]">
              <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
                Agenda del día
              </h2>
              <span className="text-[11px] font-mono text-label-3">Google Calendar</span>
            </div>

            <div className="divide-y divide-white/[0.06]">
              {SCHEDULE_ITEMS.map((item) => (
                <div key={item.time} className="flex items-baseline gap-4 px-4 py-3.5">
                  <span className="font-mono text-[12.5px] tabular-nums text-label-2 w-12 shrink-0">
                    {item.time}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[13.5px] font-medium text-label truncate">
                      {item.title}
                    </div>
                    <div className="text-[11.5px] text-label-3 mt-0.5">{item.source}</div>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Correo */}
          <section className="rounded-lg bg-surface border border-white/[0.07] overflow-hidden">
            <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.07]">
              <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
                Bandeja prioritaria
              </h2>
              <span className="text-[11px] font-mono text-label-3">Gmail</span>
            </div>

            <div className="divide-y divide-white/[0.06]">
              {MAIL_ITEMS.map((item) => (
                <div key={item.sender} className="px-4 py-3.5">
                  <div className="text-[13px] font-medium text-label">{item.sender}</div>
                  <div className="text-[12.5px] text-label-2 mt-0.5">{item.subject}</div>
                </div>
              ))}
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
