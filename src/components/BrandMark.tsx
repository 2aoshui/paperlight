import React, { useId } from 'react';

interface BrandMarkProps {
  size?: number;
  className?: string;
}

export const BrandMark: React.FC<BrandMarkProps> = ({ size = 20, className }) => {
  const uid = useId().replace(/:/g, '');
  const id = (name: string) => `pl-bm-${uid}-${name}`;

  return (
    <svg
      width={size}
      height={size}
      viewBox="24 24 464 464"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
      style={{ display: 'block', flexShrink: 0 }}
    >
      <defs>
        <linearGradient id={id('bg')} x1="48" y1="28" x2="464" y2="484" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#11131B" />
          <stop offset="48%" stopColor="#1A1923" />
          <stop offset="100%" stopColor="#271B19" />
        </linearGradient>
        <radialGradient id={id('ambient')} cx="386" cy="112" r="285" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFD08A" stopOpacity="0.62" />
          <stop offset="28%" stopColor="#EA7C44" stopOpacity="0.34" />
          <stop offset="62%" stopColor="#A84225" stopOpacity="0.1" />
          <stop offset="100%" stopColor="#11131B" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={id('cool')} cx="96" cy="436" r="220" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#8FA8D8" stopOpacity="0.14" />
          <stop offset="55%" stopColor="#FFF2E0" stopOpacity="0.04" />
          <stop offset="100%" stopColor="#11131B" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={id('sheen')} x1="120" y1="28" x2="390" y2="484" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.08" />
          <stop offset="28%" stopColor="#FFE6C9" stopOpacity="0.03" />
          <stop offset="50%" stopColor="#FFFFFF" stopOpacity="0" />
          <stop offset="100%" stopColor="#FFB978" stopOpacity="0.05" />
        </linearGradient>
        <linearGradient id={id('rim')} x1="56" y1="36" x2="456" y2="476" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF0DC" stopOpacity="0.45" />
          <stop offset="32%" stopColor="#F6A266" stopOpacity="0.32" />
          <stop offset="68%" stopColor="#FFFFFF" stopOpacity="0.09" />
          <stop offset="100%" stopColor="#F29B63" stopOpacity="0.26" />
        </linearGradient>
        <linearGradient id={id('back')} x1="106" y1="142" x2="292" y2="408" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF5E8" stopOpacity="0.24" />
          <stop offset="60%" stopColor="#E2B08C" stopOpacity="0.12" />
          <stop offset="100%" stopColor="#B86B49" stopOpacity="0.06" />
        </linearGradient>
        <linearGradient id={id('paper')} x1="156" y1="104" x2="372" y2="414" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFFDF9" />
          <stop offset="55%" stopColor="#FAF2E7" />
          <stop offset="100%" stopColor="#EDE0CE" />
        </linearGradient>
        <linearGradient id={id('wash')} x1="366" y1="118" x2="188" y2="306" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFD49A" stopOpacity="0.48" />
          <stop offset="35%" stopColor="#FFF4E0" stopOpacity="0.2" />
          <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={id('fold')} x1="288" y1="104" x2="372" y2="188" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFE0A3" />
          <stop offset="44%" stopColor="#ED8149" />
          <stop offset="100%" stopColor="#B64924" />
        </linearGradient>
        <linearGradient id={id('foldShadow')} x1="292" y1="188" x2="372" y2="214" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#6E2B14" stopOpacity="0.24" />
          <stop offset="100%" stopColor="#6E2B14" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={id('accent')} x1="184" y1="342" x2="292" y2="342" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#C8552E" />
          <stop offset="55%" stopColor="#EA8048" />
          <stop offset="100%" stopColor="#F9BC74" />
        </linearGradient>
        <clipPath id={id('clip')}>
          <rect x="28" y="28" width="456" height="456" rx="108" />
        </clipPath>
      </defs>

      <g clipPath={`url(#${id('clip')})`}>
        <rect x="28" y="28" width="456" height="456" rx="108" fill={`url(#${id('bg')})`} />
        <rect x="28" y="28" width="456" height="456" rx="108" fill={`url(#${id('ambient')})`} />
        <rect x="28" y="28" width="456" height="456" rx="108" fill={`url(#${id('cool')})`} />
        <rect x="28" y="28" width="456" height="456" rx="108" fill={`url(#${id('sheen')})`} />

        <g transform="rotate(-9.5 232 282)">
          <rect
            x="116"
            y="144"
            width="194"
            height="264"
            rx="26"
            fill={`url(#${id('back')})`}
            stroke="#FFF2E2"
            strokeOpacity="0.24"
            strokeWidth="2"
          />
        </g>

        <path
          d="M174 104 H288 L372 188 V386 C372 401.464 359.464 414 344 414 H174 C158.536 414 146 401.464 146 386 V132 C146 116.536 158.536 104 174 104 Z"
          fill={`url(#${id('paper')})`}
        />
        <path
          d="M174 104 H288 L372 188 V386 C372 401.464 359.464 414 344 414 H174 C158.536 414 146 401.464 146 386 V132 C146 116.536 158.536 104 174 104 Z"
          fill={`url(#${id('wash')})`}
        />
        <path
          d="M174 105.5 H287.4 L370.5 188.6 V386 C370.5 400.636 358.636 412.5 344 412.5 H174 C159.364 412.5 147.5 400.636 147.5 386 V132 C147.5 117.364 159.364 105.5 174 105.5 Z"
          stroke="#FFFFFF"
          strokeOpacity="0.78"
          strokeWidth="2"
        />

        <path d="M288 188 H372 V214 L298 197 C291 195 288 191.5 288 188 Z" fill={`url(#${id('foldShadow')})`} />
        <path d="M288 104 V164 C288 177.255 298.745 188 312 188 H372 L288 104 Z" fill={`url(#${id('fold')})`} />
        <path d="M290 106.5 L369.5 186" stroke="#FFF0CF" strokeOpacity="0.75" strokeWidth="2.5" strokeLinecap="round" />

        <rect x="184" y="220" width="134" height="17" rx="8.5" fill="#211D1A" />
        <rect x="184" y="258" width="150" height="13" rx="6.5" fill="#6D645B" fillOpacity="0.88" />
        <rect x="184" y="290" width="118" height="13" rx="6.5" fill="#9A8F82" fillOpacity="0.8" />

        <rect x="184" y="332" width="100" height="14" rx="7" fill={`url(#${id('accent')})`} />
        <circle cx="300" cy="339" r="7" fill="#F8B064" />

        <path
          d="M394 86 C396 106 404 114 424 116 C404 118 396 126 394 146 C392 126 384 118 364 116 C384 114 392 106 394 86 Z"
          fill="#FFF9ED"
        />
        <path
          d="M420 148 C421 156 424 159 432 160 C424 161 421 164 420 172 C419 164 416 161 408 160 C416 159 419 156 420 148 Z"
          fill="#FFD598"
          fillOpacity="0.92"
        />
      </g>

      <rect x="29.5" y="29.5" width="453" height="453" rx="106.5" stroke={`url(#${id('rim')})`} strokeWidth="3" />
    </svg>
  );
};
