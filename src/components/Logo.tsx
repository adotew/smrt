// The app icon's three shapes from src/web/public/icon.svg, in one colour taken from the text colour.
export default function Logo({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 1024 1024" aria-hidden="true">
      <g transform="scale(1.24272) translate(-100 -100) rotate(90 512 512)" fill="currentColor">
        <circle cx="370" cy="370" r="125" />
        <polygon points="657.0,290.5 756.6,463.0 557.4,463.0" stroke="currentColor" strokeWidth="64" strokeLinejoin="round" />
        <rect x="245" y="545" width="537" height="234" rx="64" />
      </g>
    </svg>
  );
}
