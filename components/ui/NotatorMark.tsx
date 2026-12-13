import { logoPath } from "@/lib/site/brand";

/** Keep the square footprint of the workstation and account toolbar icons. */
export function NotatorMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
    >
      <rect width="40" height="40" rx="8" fill="#ff632e" />
      <path transform="translate(4.9 5.5) scale(.8)" fill="#20201e" d={logoPath} />
    </svg>
  );
}
