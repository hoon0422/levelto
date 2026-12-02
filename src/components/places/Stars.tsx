const STAR =
  "M12 2.5l2.94 5.96 6.58.96-4.76 4.64 1.12 6.55L12 17.5l-5.88 3.1 1.12-6.55L2.48 9.42l6.58-.96L12 2.5z";

function Star({
  color,
  size,
  style,
}: {
  color: string;
  size: number;
  style?: React.CSSProperties;
}) {
  return (
    <svg
      viewBox="2.48 2.5 19.04 19.04"
      width={size}
      height={size}
      fill={color}
      className="absolute inset-0"
      style={style}
    >
      <path d={STAR} />
    </svg>
  );
}

/** Five stars; star i is filled by clamp(rating - i, 0, 1), so 4.2 is four full stars and a fifth at 20%. */
export function Stars({ rating, size = 12 }: { rating: number; size?: number }) {
  return (
    <span className="inline-flex gap-px" aria-hidden>
      {Array.from({ length: 5 }, (_, i) => {
        const fill = Math.min(1, Math.max(0, rating - i));
        return (
          <span key={i} className="relative" style={{ width: size, height: size }}>
            <Star color="#dadae4" size={size} />
            <Star
              color="#f2be38"
              size={size}
              style={{ clipPath: `inset(0 ${(1 - fill) * 100}% 0 0)` }}
            />
          </span>
        );
      })}
    </span>
  );
}
