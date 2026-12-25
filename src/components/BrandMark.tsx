import React from 'react';

interface BrandMarkProps {
  size?: number;
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({ size = 20, className }) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 64 64"
    fill="none"
    xmlns="http://www.w3.org/2000/svg"
    className={className}
    aria-hidden="true"
    style={{ display: 'block', flexShrink: 0 }}
  >
    <rect x="6" y="6" width="52" height="52" rx="14" fill="#FAF8F4" stroke="#E2DDD3" strokeWidth="2" />
    <path
      d="M20 15H37L46 24V49C46 50.1046 45.1046 51 44 51H20C18.8954 51 18 50.1046 18 49V17C18 15.8954 18.8954 15 20 15Z"
      fill="#FFFFFF"
      stroke="#2D2A26"
      strokeWidth="2.2"
      strokeLinejoin="round"
    />
    <path d="M37 15V22C37 23.1046 37.8954 24 39 24H46" fill="#F2E4D9" />
    <path
      d="M37 15V22C37 23.1046 37.8954 24 39 24H46"
      stroke="#B85D3B"
      strokeWidth="2.2"
      strokeLinecap="round"
      strokeLinejoin="round"
    />
    <path d="M24 31H40" stroke="#2D2A26" strokeWidth="2.2" strokeLinecap="round" />
    <path d="M24 37.5H37" stroke="#6E6A63" strokeWidth="2" strokeLinecap="round" />
    <path d="M24 43.5H32.5" stroke="#B85D3B" strokeWidth="2" strokeLinecap="round" />
  </svg>
);
