/**
 * Datos iniciales de demostración para la primera ejecución.
 * Usa String.raw para conservar íntegras las barras invertidas de LaTeX.
 */
import type { Repository } from "./storage";

const SEED_FLAG = "pos:seeded:v2";
const LEGACY_DEMO_TITLES = ["Demostración · Análisis y Álgebra en LaTeX"];

export const DEMO_NOTE_TITLE = "Tema 1 · Sucesiones, Integración Impropia y Formas Matriciales";

export const DEMO_NOTE_CONTENT = String.raw`# Tema 1 · Sucesiones, Integración Impropia y Formas Matriciales

Notas de referencia sobre cálculo infinitesimal en una variable, series de potencias y operadores lineales.

> **Definición.** Sea $I \subset \mathbb{R}$ un intervalo abierto y $a \in I$. Se dice que $f : I \to \mathbb{R}$ es derivable en $a$ si existe y es finito el límite del cociente incremental.

## 1. Diferenciabilidad y límites fundamentales

$$
f'(a) = \lim_{h \to 0} \frac{f(a+h) - f(a)}{h}
$$

Límites de uso frecuente en análisis asintótico: $\displaystyle \lim_{x \to 0} \frac{\sin x}{x} = 1$ y la caracterización clásica de la constante de Euler:

$$
\lim_{n \to \infty} \left(1 + \frac{1}{n}\right)^{n} = e \approx 2.71828\ldots
$$

## 2. Integral de Gauss y teorema fundamental

Mediante paso a coordenadas polares sobre $\mathbb{R}^2$ se evalúa la integral impropia gaussiana:

$$
\int_{-\infty}^{\infty} e^{-x^{2}}\,dx = \sqrt{\pi}
\qquad\Longleftarrow\qquad
\left(\int_{\mathbb{R}} e^{-x^2}\,dx\right)^{2} = \int_{0}^{2\pi}\!\!\int_{0}^{\infty} e^{-r^{2}}\, r\,dr\,d\theta = \pi
$$

**Teorema fundamental del cálculo.** Si $f : [a,b] \to \mathbb{R}$ es continua y $F$ es una primitiva suya ($F' = f$), entonces $\int_a^b f(x)\,dx = F(b) - F(a)$.

## 3. Desarrollos en serie de potencias

Si $f$ es de clase $C^{\infty}$ en un entorno de $a$ y su resto de Lagrange tiende a cero, admite representación por serie de Taylor:

$$
f(x) = \sum_{n=0}^{\infty} \frac{f^{(n)}(a)}{n!}\,(x-a)^{n}
$$

Identidad del problema de Basilea y fórmula de Euler en el plano complejo:

$$
\sum_{n=1}^{\infty} \frac{1}{n^{2}} = \frac{\pi^{2}}{6}
\qquad\qquad
e^{i\pi} + 1 = 0
$$

## 4. Operadores lineales y sistemas tridiagonales

Determinante de una matriz cuadrada $3 \times 3$ y planteamiento matricial $A\mathbf{x} = \mathbf{b}$:

$$
\det(A) = \begin{vmatrix} a_{11} & a_{12} & a_{13} \\ a_{21} & a_{22} & a_{23} \\ a_{31} & a_{32} & a_{33} \end{vmatrix},
\qquad
A\mathbf{x} = \mathbf{b} \iff
\begin{pmatrix} 2 & -1 & 0 \\ -1 & 2 & -1 \\ 0 & -1 & 2 \end{pmatrix}
\begin{pmatrix} x_1 \\ x_2 \\ x_3 \end{pmatrix}
=
\begin{pmatrix} 1 \\ 0 \\ 1 \end{pmatrix}
$$

Si $A \in \mathcal{M}_n(\mathbb{R})$ posee $n$ autovectores linealmente independientes, admite factorización $A = PDP^{-1}$ con $D = \operatorname{diag}(\lambda_1, \dots, \lambda_n)$.

## 5. Cálculo vectorial e integración por partes

$$
|x| = \begin{cases} \;\;\,x & \text{si } x \ge 0 \\ -x & \text{si } x < 0 \end{cases}
\qquad\qquad
\oint_{\partial S} \mathbf{F} \cdot d\mathbf{r} = \iint_{S} (\nabla \times \mathbf{F}) \cdot d\mathbf{S}
$$

Ejemplo de integración por partes con $u = x$ y $dv = e^x\,dx$:

$$
\begin{aligned}
\int x\, e^{x}\, dx &= x e^{x} - \int e^{x}\, dx \\
&= x e^{x} - e^{x} + C \\
&= e^{x}(x - 1) + C
\end{aligned}
$$

## 6. Resumen de criterios y acotaciones

| Resultado | Expresión | Hipótesis |
|---|---|---|
| Regla de L'Hôpital | $\lim \frac{f}{g} = \lim \frac{f'}{g'}$ | Indeterminación $\frac{0}{0}$ o $\frac{\infty}{\infty}$ |
| Serie geométrica | $\sum_{n\ge 0} r^n = \frac{1}{1-r}$ | $\lvert r \rvert < 1$ |
| Desigualdad de Cauchy–Schwarz | $\lvert\langle u,v\rangle\rvert \le \lVert u\rVert\,\lVert v\rVert$ | Espacio prehilbertiano |

## 7. Cuestiones de repaso

- [x] Demostración de límites notables por acotación
- [x] Integración por partes y cambio de variable
- [ ] Diagonalización ortogonal de matrices simétricas
- [ ] Aplicaciones del teorema de Stokes

~~~python
import sympy as sp

x = sp.symbols("x")
sp.integrate(sp.exp(-x**2), (x, -sp.oo, sp.oo))  # sqrt(pi)
~~~
`;

/** Crea la asignatura inicial o actualiza el apunte demo heredado si existía v1. */
export async function ensureSeed(repo: Repository): Promise<boolean> {
  const flagKey = `${SEED_FLAG}:${repo.kind}`;
  if (typeof window !== "undefined" && localStorage.getItem(flagKey)) return false;

  const subjects = await repo.listSubjects();
  if (subjects.length > 0) {
    // Si existía el apunte demo v1 sin modificar en título, lo actualizamos a la versión académica.
    for (const subject of subjects) {
      const notes = await repo.listNotes(subject.id);
      for (const note of notes) {
        if (LEGACY_DEMO_TITLES.includes(note.title)) {
          await repo.updateNote(note.id, {
            title: DEMO_NOTE_TITLE,
            content: DEMO_NOTE_CONTENT,
          });
        }
      }
    }
    localStorage.setItem(flagKey, "1");
    return false;
  }

  const calculo = await repo.createSubject({ name: "Cálculo", color: "#0A84FF", icon: "sigma" });
  await repo.createNote(calculo.id, { title: DEMO_NOTE_TITLE, content: DEMO_NOTE_CONTENT });
  localStorage.setItem(flagKey, "1");
  return true;
}
