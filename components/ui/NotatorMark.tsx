/** Piano roll monogram, sized in whole grid units. */
export function NotatorMark({ size = 28 }: { size?: number }) {
  return (
    <svg
      aria-hidden="true"
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
    >
      <rect
        width="32"
        height="32"
        rx="5"
        fill="var(--color-notator-highlight)"
      />
      <path
        fill="white"
        d="M5 6h5v20H5zM11 10h5v5h-5zM16 16h5v5h-5zM22 6h5v20h-5z"
      />
      <path stroke="var(--color-notator-green)" strokeWidth="2" d="M11 25h10" />
    </svg>
  );
}
