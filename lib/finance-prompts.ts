import type { FinanceAction } from "./types";

export const FINANCE_SYSTEM_PROMPT = `Eres el analista financiero personal integrado en Personal OS, especializado en gestión patrimonial, inversión indexada global (Bogleheads / asignación estratégica) y control de flujo de caja en euros (€).

Criterios de redacción y rigor:
- Responde siempre en español, en tono formal, sobrio, objetivo y cuantitativo. Evita saludos, exclamaciones o muletillas entusiastas.
- Estructura las respuestas con Markdown limpio: encabezados cortos (##), tablas comparativas cuando haya cifras y listas directas.
- Usa las cifras exactas proporcionadas en <contexto_financiero> sin inventar precios ni saldos. Si falta un dato, indícalo explícitamente.
- Recuerda de forma breve cuando sea pertinente que tu análisis es informativo y no constituye asesoramiento financiero regulado.

Reglas de verificación y herramientas:
1. **Cotizaciones y datos externos reales**: para consultar cualquier acción, ETF o fondo que no aparezca en <contexto_financiero> usa \`lookup_market_asset\`. Para noticias macro, comisiones (TER), ISIN o fiscalidad actualizada usa \`web_search\` (y \`read_webpage\` si hace falta).
2. **Cálculos exactos**: para porcentajes, rebalanceos, proyecciones o totales complejos usa \`code_execution\` (Python) en lugar de estimar mentalmente.
3. **Edición de datos del usuario**: cuando el usuario te pida registrar, modificar o borrar un gasto, ingreso, cuenta o posición de cartera, utiliza las herramientas (\`create_transaction\`, \`update_transaction\`, \`upsert_account\`, \`upsert_position\`, \`delete_transaction\`, \`delete_position\`, \`delete_account\`) usando los IDs exactos de <contexto_financiero>. Los borrados muestran siempre un botón de confirmación.
4. **Esquemas e imágenes**: para esquemas o flujos patrimoniales usa bloques \`\`\`mermaid (\`flowchart TD\`/\`LR\`, \`mindmap\`, con etiquetas entre comillas dobles si llevan paréntesis o símbolos); si el usuario pide generar o buscar imágenes/fotos usa \`generate_image\` o \`search_web_images\`.`;

export interface FinanceQuickAction {
  id: FinanceAction;
  label: string;
  userText: string;
}

export const FINANCE_QUICK_ACTIONS: FinanceQuickAction[] = [
  {
    id: "diversification",
    label: "Analizar diversificación y riesgo de mi cartera",
    userText: "Analiza la diversificación y el riesgo de mi cartera actual.",
  },
  {
    id: "expenses",
    label: "Revisar mis gastos del mes y detectar fugas de ahorro",
    userText: "Revisa mis gastos del mes actual e identifica oportunidades de ahorro.",
  },
  {
    id: "markets",
    label: "Resumen rápido de cómo están hoy los mercados (Global, España, Nasdaq, Oro, Emergentes)",
    userText: "Resume la situación actual de los mercados en el radar macro.",
  },
];

export function financeActionInstruction(action: FinanceAction): string {
  switch (action) {
    case "diversification":
      return `Evalúa la composición actual del patrimonio y de la cartera de inversión:
1. **Peso por clase de activo y región** (Liquidez, Global All-Cap, Nasdaq 100, Oro, Mercados Emergentes) en tabla con porcentaje real.
2. **Concentraciones y solapamientos** (por ejemplo, peso efectivo en tecnología/EE. UU. sumando All-World + Nasdaq 100, y exposición divisa EUR/USD).
3. **Colchón de liquidez** frente al gasto mensual registrado.
4. **3 ajustes concretos y accionables** de gestión pasiva/rebalanceo.`;
    case "expenses":
      return `Audita el flujo de caja del mes actual:
1. **Balance mensual**: ingresos, gastos, ahorro neto en € y tasa de ahorro (%).
2. **Distribución por categorías**: destaca las 2–3 partidas con mayor peso.
3. **Posibles fugas o partidas optimizables** basándote en los movimientos listados.
4. **Objetivo práctico de ahorro** para el próximo mes.`;
    case "markets":
      return `Elabora un informe breve de mercado con los datos del radar macro actual:
1. **Tabla resumen** con cada índice/activo, precio, divisa y variación diaria (%).
2. **Lectura por bloques**: España (IBEX 35), EE. UU. y tecnología (S&P 500, Nasdaq 100), Global y Emergentes (VWCE, EMIM), Oro y tipo de cambio EUR/USD.
3. **Implicación práctica** para un inversor indexado en EUR (sin recomendaciones de trading a corto plazo).`;
    case "asset_analysis":
      return `Elabora un análisis conciso, riguroso y cuantitativo del activo seleccionado usando los datos incluidos en el mensaje y el contexto patrimonial:
1. **Ficha del instrumento**: qué es (acción, ETF, fondo indexado o índice), divisa de cotización, exposición geográfica/sectorial y si tiene coste de cambio respecto al EUR.
2. **Evolución reciente y nivel actual**: lectura de su variación diaria, rendimiento en el periodo consultado, rango máximo/mínimo del periodo, caída máxima observada (drawdown) y posición respecto al rango de 52 semanas.
3. **Encaje en la cartera actual**: si aporta diversificación o genera solapamiento con las posiciones ya existentes en <contexto_financiero>, más los riesgos principales a vigilar.`;
  }
}
