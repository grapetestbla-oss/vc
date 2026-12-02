import { type Emblem } from "@/lib/emblem";

/**
 * Щит герба в SVG. Деления рисуются фигурами поверх поля и обрезаются по
 * контуру щита — так любое деление само повторяет форму, без расчётов на
 * каждый случай.
 */
export default function EmblemShield({ emblem, size = 64, title }: { emblem: Emblem; size?: number; title?: string }) {
  const id = `shield-${emblem.field.slice(1)}${emblem.tincture.slice(1)}${emblem.pattern}`;
  const t = emblem.tincture;
  const parts: Record<string, React.ReactNode> = {
    plain: null,
    pale: <rect x="38" y="0" width="24" height="120" fill={t} />,
    fess: <rect x="0" y="42" width="100" height="26" fill={t} />,
    "per-pale": <rect x="50" y="0" width="50" height="120" fill={t} />,
    "per-fess": <rect x="0" y="55" width="100" height="65" fill={t} />,
    bend: <polygon points="0,0 22,0 100,92 100,120 78,120 0,28" fill={t} />,
    cross: (
      <>
        <rect x="40" y="0" width="20" height="120" fill={t} />
        <rect x="0" y="40" width="100" height="20" fill={t} />
      </>
    ),
    saltire: (
      <>
        <polygon points="0,0 16,0 100,104 100,120 84,120 0,16" fill={t} />
        <polygon points="100,0 84,0 0,104 0,120 16,120 100,16" fill={t} />
      </>
    ),
    chevron: <polygon points="0,96 50,40 100,96 100,120 50,64 0,120" fill={t} />,
    chief: <rect x="0" y="0" width="100" height="32" fill={t} />,
    quarterly: (
      <>
        <rect x="50" y="0" width="50" height="55" fill={t} />
        <rect x="0" y="55" width="50" height="65" fill={t} />
      </>
    ),
    bordure: <path d="M0 0H100V70C100 100 50 120 50 120C50 120 0 100 0 70Z M12 12V68C12 90 50 106 50 106C50 106 88 90 88 68V12Z" fill={t} fillRule="evenodd" />,
  };
  const shield = "M4 4H96V68C96 96 50 116 50 116C50 116 4 96 4 68Z";
  return (
    <svg viewBox="0 0 100 120" width={size} height={size * 1.2} role="img" aria-label={title ?? "Герб"}>
      <defs>
        <clipPath id={id}>
          <path d={shield} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${id})`}>
        <rect width="100" height="120" fill={emblem.field} />
        {parts[emblem.pattern]}
      </g>
      <path d={shield} fill="none" stroke="rgba(0,0,0,0.55)" strokeWidth="5" />
      <path d={shield} fill="none" stroke="rgba(255,255,255,0.25)" strokeWidth="1.5" transform="translate(0 1)" />
      {emblem.charge && (
        <text x="50" y="63" textAnchor="middle" dominantBaseline="middle" fontSize="44">
          {emblem.charge}
        </text>
      )}
    </svg>
  );
}
