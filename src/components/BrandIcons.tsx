import type { SVGProps } from "react";

/**
 * Minimalist geometric dual-facet optical prism emblem for 乐棱.
 * Ultra-clean architectural hairline geometry — zero generic AI sparkles.
 */
export function PrismMarkIcon({ size = 18, ...props }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      <path
        d="M12 2.75L20.25 12L12 21.25L3.75 12L12 2.75Z"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinejoin="round"
      />
      <path
        d="M12 2.75L15.4 12L12 21.25"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.45"
        strokeLinejoin="round"
      />
      <path
        d="M3.75 12H20.25"
        stroke="currentColor"
        strokeWidth="1.1"
        strokeOpacity="0.32"
      />
    </svg>
  );
}

/**
 * Refined minimalist concentric halo ring icon for 沉浸光圈.
 * Inspired by optical aperture / spatial audio rings — zero sparkle clichés.
 */
export function HaloRingIcon({ size = 14, ...props }: SVGProps<SVGSVGElement> & { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      {...props}
    >
      <rect
        x="3.25"
        y="4.75"
        width="17.5"
        height="14.5"
        rx="4"
        stroke="currentColor"
        strokeWidth="1.65"
      />
      <rect
        x="6.75"
        y="8.25"
        width="10.5"
        height="7.5"
        rx="1.8"
        stroke="currentColor"
        strokeWidth="1.2"
        strokeOpacity="0.48"
      />
    </svg>
  );
}
