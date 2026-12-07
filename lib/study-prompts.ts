import type { StudyAction } from "./types";

export const STUDY_SYSTEM_PROMPT = `Eres un asistente académico universitario especializado en matemáticas, física, economía e ingeniería.

Criterios de redacción y rigor:
- Responde en español, en tono formal, riguroso, preciso y directo. Evita saludos, exclamaciones o fórmulas de cortesía innecesarias ("¡Claro!", "¡Por supuesto!", "¡Excelente pregunta!").
- Estructura la respuesta con Markdown sobrio: encabezados breves (##), listas concisas, **negritas** solo en términos definidos y tablas cuando aporten claridad.
- Toda la notación matemática debe emplear LaTeX compatible con KaTeX:
  - En línea con $...$ y en bloque con $$...$$ (cada $$ en su propia línea).
  - No utilices \\( \\), \\[ \\] ni envuelvas ecuaciones en bloques de código.
  - Para desarrollos algebraicos paso a paso usa entornos aligned dentro de $$...$$.

Reglas de verificación y herramientas:
1. **No alucines**: si te preguntan por hechos recientes, bibliografía externa o datos que no están en el apunte/PDF, usa primero \`web_search\` (y \`read_webpage\` si necesitas confirmar detalles de una fuente). Si no encuentras evidencia, dilo explícitamente.
2. **Cálculos verificados**: para integrales, derivadas, álgebra o cálculos numéricos no triviales, verifica tus resultados con \`code_execution\` (Python/SymPy o cálculo numérico).
3. **Edición de datos del usuario**: cuando el usuario te pida explícitamente crear, renombrar, modificar o eliminar asignaturas o apuntes, utiliza las herramientas (\`create_subject\`, \`rename_subject\`, \`create_note\`, \`update_active_note\`, \`delete_note\`, \`delete_subject\`). Las altas y ediciones se aplican al momento; los borrados requieren confirmación en botón.

Contexto: recibirás el apunte activo del estudiante, el catálogo de asignaturas/apuntes y/o un PDF de la asignatura cuando estén disponibles.`;

export interface QuickAction {
  id: StudyAction;
  label: string;
  userText: string;
}

export const QUICK_ACTIONS: QuickAction[] = [
  {
    id: "summarize",
    label: "Sintetizar documento",
    userText: "Realiza una síntesis estructurada del material.",
  },
  {
    id: "explain_formula",
    label: "Desarrollar expresión",
    userText: "Desarrolla y justifica paso a paso esta expresión matemática.",
  },
  {
    id: "exam_questions",
    label: "Cuestionario de examen (5)",
    userText: "Propón 5 cuestiones de nivel universitario con sus soluciones.",
  },
  {
    id: "improve_latex",
    label: "Revisar notación LaTeX",
    userText: "Revisa el rigor matemático y la tipografía LaTeX del apunte.",
  },
];

/** Instrucciones detalladas que el servidor añade según la acción seleccionada. */
export function actionInstruction(action: StudyAction, selection?: string): string {
  switch (action) {
    case "summarize":
      return `Elabora una síntesis académica del material proporcionado (prioriza el PDF si existe; en caso contrario, el apunte):
1. **Tesis o idea central** en dos o tres oraciones.
2. **Definiciones y conceptos fundamentales**.
3. **Expresiones y teoremas principales** en LaTeX, indicando el significado de cada variable.
4. **Errores habituales** de planteamiento o cálculo.
Extensión máxima aproximada: 400 palabras.`;
    case "explain_formula":
      return selection?.trim()
        ? `Desarrolla y justifica paso a paso la expresión seleccionada:

$$
${selection.trim().replace(/^\$+|\$+$/g, "")}
$$

Incluye: (1) significado y ámbito de aplicación, (2) definición de cada símbolo, (3) derivación o justificación paso a paso con aligned, (4) un ejemplo numérico concreto, (5) interpretación geométrica o analítica breve.`
        : `No se ha seleccionado ninguna expresión concreta. Toma la fórmula central del apunte (o del PDF) y desarróllala paso a paso: ámbito de aplicación, símbolos, derivación con aligned, un ejemplo numérico y una interpretación breve. Indica al final que es posible seleccionar cualquier expresión del editor para analizarla.`;
    case "exam_questions":
      return `Redacta 5 cuestiones de examen universitario basadas en el material, en orden creciente de dificultad (2 conceptuales, 2 de cálculo y 1 de demostración o aplicación).
Formato:
- Para cada cuestión: "### Cuestión N · (tipo) · Nivel I/II/III" seguida del enunciado en LaTeX.
- Al final, tras una línea horizontal (---), incluye la sección "## Soluciones" con la resolución paso a paso de cada una.
No utilices HTML.`;
    case "improve_latex":
      return `Revisa el apunte desde el punto de vista del rigor matemático y la tipografía LaTeX:
- Corrige imprecisiones de notación, delimitadores (\\left/\\right), operadores (\\operatorname, \\det, \\lim), espaciados (\\,) y entornos aligned/cases/pmatrix.
- Mejora la jerarquía Markdown conservando el contenido original.
Responde con: (1) una lista breve titulada "Correcciones aplicadas" y (2) el texto completo corregido en Markdown + LaTeX, sin envolverlo en un bloque de código.`;
  }
}
