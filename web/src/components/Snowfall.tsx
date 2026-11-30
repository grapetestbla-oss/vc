/**
 * Снег поверх фона сайта на время зимнего сезона. Только CSS: точки с
 * разной скоростью и сносом. Положения вычисляются из номера, а не случайно —
 * иначе сервер и браузер нарисовали бы разное, и React ругался бы на
 * расхождение разметки.
 */
export default function Snowfall({ depth = 0.3 }: { depth?: number }) {
  // Чем глубже зима, тем гуще снег: в начале декабря редкие снежинки, к
  // концу февраля — метель.
  const count = Math.round(20 + 70 * Math.min(1, Math.max(0, depth)));
  const flakes = Array.from({ length: count }, (_, index) => {
    const seed = (index * 2654435761) % 1000;
    return {
      left: (index * 37) % 100,
      size: 2 + (seed % 4),
      duration: 9 + (seed % 13),
      delay: -((seed * 7) % 20),
      sway: ((seed % 9) - 4) * 12,
      opacity: 0.35 + (seed % 5) / 10,
    };
  });

  return (
    <div className="snowfall" aria-hidden="true">
      {flakes.map((flake, index) => (
        <span
          key={index}
          style={{
            left: `${flake.left}%`,
            width: flake.size,
            height: flake.size,
            opacity: flake.opacity,
            animationDuration: `${flake.duration}s`,
            animationDelay: `${flake.delay}s`,
            ["--sway" as string]: `${flake.sway}px`,
          }}
        />
      ))}
    </div>
  );
}
