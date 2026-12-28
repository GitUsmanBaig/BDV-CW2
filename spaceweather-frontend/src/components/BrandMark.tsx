/** Site mark: a planet inside an aurora ring. The same drawing is used for the tab icon (src/app/icon.svg). */
export default function BrandMark({ size = 28, className }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none" aria-hidden className={className}>
      <g transform="rotate(-24 16 16)">
        <path d="M2 16a14 5.4 0 0 1 28 0" stroke="var(--ink)" strokeOpacity="0.45" strokeWidth="1.8" strokeLinecap="round" />
        <circle cx="16" cy="16" r="7.6" fill="var(--accent)" />
        <path d="M2 16a14 5.4 0 0 0 28 0" stroke="var(--bg)" strokeWidth="4.6" />
        <path d="M2 16a14 5.4 0 0 0 28 0" stroke="var(--ink)" strokeWidth="1.8" strokeLinecap="round" />
      </g>
    </svg>
  );
}
