import { ModeHeader } from "@/components/ui/ModePlaceholder";

const PORTFOLIO = [
  {
    name: "Vanguard Global All-Cap",
    exposure: "Renta variable global",
    target: 45,
  },
  {
    name: "Nasdaq 100",
    exposure: "Tecnología y crecimiento EE. UU.",
    target: 25,
  },
  {
    name: "Oro (XAU)",
    exposure: "Reserva de valor / cobertura",
    target: 15,
  },
  {
    name: "Mercados Emergentes",
    exposure: "Asia y economías en desarrollo",
    target: 15,
  },
] as const;

export default function EconomiaPage() {
  return (
    <div className="h-full overflow-y-auto bg-base">
      <div className="max-w-4xl mx-auto px-5 sm:px-8 py-8 sm:py-10 space-y-8">
        <ModeHeader
          badge="Módulo previsto · Fase II"
          title="Patrimonio y Cartera"
          subtitle="Contabilidad patrimonial, flujo de caja mensual y seguimiento de asignación estratégica."
        />

        {/* Banda superior de indicadores */}
        <section className="rounded-lg bg-surface border border-white/[0.07] grid grid-cols-1 sm:grid-cols-3 divide-y sm:divide-y-0 sm:divide-x divide-white/[0.07]">
          <div className="p-5 space-y-1.5">
            <div className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
              Patrimonio neto
            </div>
            <div className="text-[22px] font-semibold tracking-tight text-label font-mono tabular-nums">
              — €
            </div>
            <div className="text-[12px] text-label-3">Efectivo y cartera indexada</div>
          </div>

          <div className="p-5 space-y-1.5">
            <div className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
              Ingresos del periodo
            </div>
            <div className="text-[22px] font-semibold tracking-tight text-label font-mono tabular-nums">
              — €
            </div>
            <div className="text-[12px] text-label-3">Registro manual o CSV</div>
          </div>

          <div className="p-5 space-y-1.5">
            <div className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
              Gastos del periodo
            </div>
            <div className="text-[22px] font-semibold tracking-tight text-label font-mono tabular-nums">
              — €
            </div>
            <div className="text-[12px] text-label-3">Clasificación por partidas</div>
          </div>
        </section>

        {/* Tabla financiera formal de cartera */}
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-[11px] font-mono uppercase tracking-[0.12em] text-label-3">
              Asignación objetivo de cartera
            </h2>
            <span className="text-[11.5px] text-label-3">Rebalanceo en Fase II</span>
          </div>

          <div className="rounded-lg bg-surface border border-white/[0.07] overflow-hidden">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-white/[0.07] text-[11px] font-mono uppercase tracking-[0.08em] text-label-3">
                  <th className="py-3 px-4 font-medium">Instrumento</th>
                  <th className="py-3 px-4 font-medium hidden sm:table-cell">Exposición</th>
                  <th className="py-3 px-4 font-medium text-right">Objetivo</th>
                  <th className="py-3 px-4 font-medium w-32 hidden md:table-cell">Peso</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06] text-[13.5px]">
                {PORTFOLIO.map((asset) => (
                  <tr key={asset.name}>
                    <td className="py-3.5 px-4 font-medium text-label">
                      <div>{asset.name}</div>
                      <div className="sm:hidden text-[12px] text-label-3 font-normal mt-0.5">
                        {asset.exposure}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-label-2 hidden sm:table-cell">
                      {asset.exposure}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-label">
                      {asset.target} %
                    </td>
                    <td className="py-3.5 px-4 hidden md:table-cell">
                      <div className="h-1 w-full rounded-full bg-white/[0.07] overflow-hidden">
                        <div
                          className="h-full bg-white/45"
                          style={{ width: `${asset.target}%` }}
                        />
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr className="border-t border-white/[0.08] bg-canvas/50 text-[12.5px]">
                  <td className="py-2.5 px-4 font-medium text-label-2">Total asignado</td>
                  <td className="py-2.5 px-4 hidden sm:table-cell" />
                  <td className="py-2.5 px-4 text-right font-mono tabular-nums font-semibold text-label">
                    100 %
                  </td>
                  <td className="py-2.5 px-4 hidden md:table-cell" />
                </tr>
              </tfoot>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
