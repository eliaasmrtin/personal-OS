import {
  Atom,
  BookOpen,
  Brain,
  Calculator,
  Code,
  FlaskConical,
  Globe,
  Landmark,
  Sigma,
  TrendingUp,
  type LucideIcon,
} from "lucide-react";

export const SUBJECT_COLORS = [
  { id: "#0A84FF", label: "Azul" },
  { id: "#30D158", label: "Verde" },
  { id: "#FF9F0A", label: "Naranja" },
  { id: "#BF5AF2", label: "Morado" },
  { id: "#FF375F", label: "Rosa" },
  { id: "#5E5CE6", label: "Índigo" },
  { id: "#40C8E0", label: "Cian" },
  { id: "#FFD60A", label: "Amarillo" },
] as const;

export const SUBJECT_ICONS: { id: string; label: string; Icon: LucideIcon }[] = [
  { id: "sigma", label: "Análisis", Icon: Sigma },
  { id: "book-open", label: "Apuntes", Icon: BookOpen },
  { id: "calculator", label: "Cálculo", Icon: Calculator },
  { id: "atom", label: "Física", Icon: Atom },
  { id: "trending-up", label: "Economía", Icon: TrendingUp },
  { id: "code", label: "Código", Icon: Code },
  { id: "brain", label: "Teoría", Icon: Brain },
  { id: "globe", label: "Historia / Geo", Icon: Globe },
  { id: "landmark", label: "Derecho / Macro", Icon: Landmark },
  { id: "flask-conical", label: "Química", Icon: FlaskConical },
];

const ICON_MAP = Object.fromEntries(SUBJECT_ICONS.map((entry) => [entry.id, entry.Icon]));

export function SubjectIcon({
  icon,
  className,
  style,
}: {
  icon: string;
  className?: string;
  style?: React.CSSProperties;
}) {
  const Icon = ICON_MAP[icon] ?? BookOpen;
  return <Icon className={className} style={style} strokeWidth={1.8} />;
}
