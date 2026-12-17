import React from 'react';

interface IconProps {
  className?: string;
}

/** 1. قضية جديدة — ميزان العدالة النحاسي وحقيبة الملفات */
export const ClayCaseIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="clayGoldA" x1="12" y1="8" x2="50" y2="52" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#E6BD74" />
        <stop offset="55%" stopColor="#B6833A" />
        <stop offset="100%" stopColor="#8A5D21" />
      </linearGradient>
      <linearGradient id="clayLeatherA" x1="28" y1="30" x2="58" y2="56" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#704B41" />
        <stop offset="100%" stopColor="#3B2520" />
      </linearGradient>
    </defs>
    {/* Scale pillar */}
    <rect x="23" y="14" width="4" height="32" rx="2" fill="url(#clayGoldA)" />
    <rect x="14" y="44" width="22" height="5" rx="2.5" fill="url(#clayGoldA)" />
    <circle cx="25" cy="13" r="3.2" fill="#E6BD74" />
    {/* Balance beam */}
    <rect x="10" y="17" width="30" height="3.2" rx="1.6" fill="url(#clayGoldA)" />
    {/* Left & right pans */}
    <path d="M13 20 L8 31 H18 L13 20Z" stroke="#9B6C28" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M7.5 31 C7.5 34.5 18.5 34.5 18.5 31 Z" fill="url(#clayGoldA)" />
    <path d="M37 20 L32 29 H42 L37 20Z" stroke="#9B6C28" strokeWidth="1.6" strokeLinejoin="round" />
    <path d="M31.5 29 C31.5 32.5 42.5 32.5 42.5 29 Z" fill="url(#clayGoldA)" />
    {/* Lawyer Briefcase */}
    <path d="M35 33 C35 30.5 37 29 39.5 29 H44.5 C47 29 49 30.5 49 33 V35 H35 V33Z" stroke="#53352D" strokeWidth="2.5" />
    <rect x="27" y="34" width="30" height="20" rx="5" fill="url(#clayLeatherA)" />
    <path d="M27 40 C35 43.5 49 43.5 57 40" stroke="#9A6C5C" strokeWidth="1.3" opacity="0.7" />
    <rect x="39.5" y="40.5" width="5" height="4.5" rx="1.5" fill="#E6BD74" />
  </svg>
);

/** 2. موكل جديد — بطاقة تعريف بختم شمعي طيني */
export const ClayClientIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="clayCardB" x1="10" y1="14" x2="54" y2="50" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FFFBF6" />
        <stop offset="100%" stopColor="#E6D5C4" />
      </linearGradient>
      <linearGradient id="clayWaxB" x1="40" y1="34" x2="56" y2="54" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#BE614D" />
        <stop offset="100%" stopColor="#853525" />
      </linearGradient>
    </defs>
    <rect x="8" y="15" width="44" height="32" rx="7" fill="url(#clayCardB)" stroke="#CBB3A1" strokeWidth="1.4" />
    <circle cx="20" cy="27" r="4.8" fill="#B55B46" />
    <path d="M12.5 39 C12.5 34.5 27.5 34.5 27.5 39" fill="#9E4735" />
    <rect x="31" y="24" width="14" height="3.2" rx="1.6" fill="#B89F8F" />
    <rect x="31" y="30.5" width="10" height="3" rx="1.5" fill="#CDB8A8" />
    <rect x="31" y="36.5" width="12" height="3" rx="1.5" fill="#CDB8A8" />
    {/* Wax Seal */}
    <circle cx="48" cy="43" r="9.5" fill="url(#clayWaxB)" />
    <circle cx="48" cy="43" r="6.2" stroke="#F8E7DC" strokeWidth="1.2" opacity="0.7" />
    <path d="M45 43 L47.2 45.2 L51.4 41" stroke="#FFF9F2" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);

/** 3. جدولة جلسة — مطرقة القاضي مع تقويم المحكمة */
export const ClayHearingIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="clayWoodC" x1="12" y1="22" x2="38" y2="50" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#B87A56" />
        <stop offset="100%" stopColor="#6D3F27" />
      </linearGradient>
      <linearGradient id="clayTerraC" x1="28" y1="10" x2="54" y2="24" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#B95A46" />
        <stop offset="100%" stopColor="#8C3928" />
      </linearGradient>
    </defs>
    {/* Calendar back */}
    <rect x="26" y="12" width="28" height="28" rx="6" fill="#FBF5EE" stroke="#CCB5A3" strokeWidth="1.4" />
    <path d="M26 18 C26 14.7 28.7 12 32 12 H48 C51.3 12 54 14.7 54 18 V22 H26 V18Z" fill="url(#clayTerraC)" />
    <rect x="33" y="9" width="3.5" height="6" rx="1.75" fill="#E2B976" />
    <rect x="44" y="9" width="3.5" height="6" rx="1.75" fill="#E2B976" />
    <circle cx="33" cy="27.5" r="2" fill="#B89F8F" />
    <circle cx="40" cy="27.5" r="2" fill="#B89F8F" />
    <circle cx="47" cy="27.5" r="2" fill="#9E4735" />
    <circle cx="33" cy="34" r="2" fill="#B89F8F" />
    <circle cx="40" cy="34" r="2" fill="#B89F8F" />
    {/* Gavel */}
    <g transform="rotate(-32 23 35)">
      <rect x="13" y="23" width="20" height="10" rx="3.5" fill="url(#clayWoodC)" />
      <rect x="11.5" y="24" width="3.5" height="8" rx="1.5" fill="#D5A65E" />
      <rect x="31" y="24" width="3.5" height="8" rx="1.5" fill="#D5A65E" />
      <rect x="21" y="33" width="4.5" height="20" rx="2.2" fill="url(#clayWoodC)" />
    </g>
    {/* Sound block */}
    <rect x="10" y="48" width="22" height="5.5" rx="2.75" fill="#7D4930" />
  </svg>
);

/** 4. المدد القانونية — الساعة الرملية الذهبية */
export const ClayDeadlineIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="clayFrameD" x1="16" y1="10" x2="48" y2="54" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#6D4437" />
        <stop offset="100%" stopColor="#3B231D" />
      </linearGradient>
      <linearGradient id="claySandD" x1="22" y1="22" x2="42" y2="50" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#ECC882" />
        <stop offset="100%" stopColor="#B6833A" />
      </linearGradient>
    </defs>
    {/* Glass body */}
    <path
      d="M21 15 H43 V21 C43 27 35 30 35 32 C35 34 43 37 43 43 V49 H21 V43 C21 37 29 34 29 32 C29 30 21 27 21 21 V15Z"
      fill="#FBF5EE"
      stroke="#C8B09E"
      strokeWidth="1.6"
    />
    {/* Top & Bottom Sand */}
    <path d="M24 21 C26 26.5 38 26.5 40 21 H24Z" fill="url(#claySandD)" />
    <rect x="31.3" y="31" width="1.5" height="9" rx="0.75" fill="#D4A255" />
    <path d="M23 48 C25 41.5 39 41.5 41 48 H23Z" fill="url(#claySandD)" />
    {/* Caps */}
    <rect x="16" y="10" width="32" height="6" rx="3" fill="url(#clayFrameD)" />
    <rect x="16" y="48" width="32" height="6" rx="3" fill="url(#clayFrameD)" />
  </svg>
);

/** 5. توثيق وكالة — وثيقة رسمية مع ختم خشبي */
export const ClayPoaIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="clayScrollE" x1="14" y1="10" x2="46" y2="50" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FFFDF9" />
        <stop offset="100%" stopColor="#E7D7C7" />
      </linearGradient>
      <linearGradient id="clayStampE" x1="36" y1="24" x2="54" y2="54" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#B85C48" />
        <stop offset="100%" stopColor="#7C3223" />
      </linearGradient>
    </defs>
    <rect x="12" y="11" width="32" height="40" rx="5" fill="url(#clayScrollE)" stroke="#CBB3A0" strokeWidth="1.4" />
    <rect x="18" y="19" width="20" height="3.2" rx="1.6" fill="#A98C7A" />
    <rect x="18" y="26" width="16" height="3" rx="1.5" fill="#C7B0A1" />
    <rect x="18" y="32.5" width="14" height="3" rx="1.5" fill="#C7B0A1" />
    <circle cx="24" cy="42" r="4.2" fill="#9E4735" opacity="0.88" />
    {/* Stamp */}
    <path d="M44 25 C41 25 39 27.5 40.5 31 L42 36 H48 L49.5 31 C51 27.5 49 25 46 25 H44Z" fill="url(#clayStampE)" />
    <rect x="35" y="36" width="20" height="7" rx="3" fill="#6F4133" />
    <rect x="34" y="42" width="22" height="3.5" rx="1.75" fill="#B6833A" />
  </svg>
);

/** 6. رفع مستند — حافظة ملفات ومستندات */
export const ClayDocumentIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="clayFolderF" x1="10" y1="20" x2="54" y2="54" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#D6A259" />
        <stop offset="100%" stopColor="#A6722E" />
      </linearGradient>
    </defs>
    {/* Back folder tab */}
    <path d="M10 21 C10 17.7 12.7 15 16 15 H27 L31 20 H48 C51.3 20 54 22.7 54 26 V46 C54 49.3 51.3 52 48 52 H16 C12.7 52 10 49.3 10 46 V21Z" fill="#8C5F24" />
    {/* Paper inside */}
    <rect x="18" y="13" width="28" height="28" rx="4" fill="#FFFBF5" stroke="#D1BDAF" strokeWidth="1.2" />
    <rect x="23" y="19" width="18" height="2.8" rx="1.4" fill="#B69F90" />
    <rect x="23" y="24.5" width="13" height="2.8" rx="1.4" fill="#D1BEB1" />
    {/* Front folder flap */}
    <rect x="10" y="27" width="44" height="25" rx="5.5" fill="url(#clayFolderF)" />
    <path d="M16 33 H48" stroke="#F8E2BC" strokeWidth="1.4" strokeLinecap="round" opacity="0.5" />
  </svg>
);

/** 7. سند أتعاب — عملة الدينار البرونزية وإيصال مالي */
export const ClayFinanceIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="clayReceiptG" x1="22" y1="12" x2="54" y2="52" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FFFDF9" />
        <stop offset="100%" stopColor="#E6D6C6" />
      </linearGradient>
      <linearGradient id="clayCoinG" x1="10" y1="24" x2="36" y2="50" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#E5BC73" />
        <stop offset="100%" stopColor="#9E6D28" />
      </linearGradient>
    </defs>
    {/* Receipt */}
    <path d="M24 12 H52 V50 L47.5 47 L43 50 L38.5 47 L34 50 L29.5 47 L24 50 V12Z" fill="url(#clayReceiptG)" stroke="#CBB4A3" strokeWidth="1.3" />
    <rect x="30" y="20" width="16" height="3" rx="1.5" fill="#AC9180" />
    <rect x="30" y="27" width="14" height="2.8" rx="1.4" fill="#C9B4A6" />
    <rect x="30" y="33.5" width="11" height="2.8" rx="1.4" fill="#C9B4A6" />
    {/* Bronze Coin */}
    <circle cx="22" cy="39" r="12.5" fill="url(#clayCoinG)" />
    <circle cx="22" cy="39" r="9" stroke="#FCE7BD" strokeWidth="1.3" opacity="0.7" />
    <text x="22" y="42.5" textAnchor="middle" fill="#FFF8E8" fontSize="10" fontWeight="700" fontFamily="IBM Plex Sans Arabic, sans-serif">
      د.أ
    </text>
  </svg>
);

/** 8. المساعد القانوني الذكي — الريشة الذهبية المتوهجة */
export const ClayAiPenIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="clayNibH" x1="16" y1="14" x2="48" y2="50" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#F0CA82" />
        <stop offset="60%" stopColor="#C18C3F" />
        <stop offset="100%" stopColor="#8C5D1E" />
      </linearGradient>
    </defs>
    <g transform="rotate(-35 32 34)">
      {/* Pen collar */}
      <rect x="26" y="13" width="12" height="9" rx="3" fill="#3B2B28" />
      <rect x="25" y="21" width="14" height="3.5" rx="1.5" fill="#D5A65E" />
      {/* Fountain nib */}
      <path d="M25 24.5 H39 L42 36 L32 52 L22 36 L25 24.5Z" fill="url(#clayNibH)" />
      <line x1="32" y1="36" x2="32" y2="52" stroke="#5D3C13" strokeWidth="1.5" />
      <circle cx="32" cy="35" r="2.3" fill="#5D3C13" />
    </g>
    {/* Warm Sparkles */}
    <path d="M17 15 L18.7 19.3 L23 21 L18.7 22.7 L17 27 L15.3 22.7 L11 21 L15.3 19.3 Z" fill="#C98F3B" />
    <path d="M47 38 L48.1 40.9 L51 42 L48.1 43.1 L47 46 L45.9 43.1 L43 42 L45.9 40.9 Z" fill="#9E4735" />
  </svg>
);

/** 9. بوابة العدل واللوائح — ميزان القضاء مع لائحة مختومة */
export const ClayMojPortalIcon: React.FC<IconProps> = ({ className = 'w-11 h-11' }) => (
  <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
    <defs>
      <linearGradient id="clayMojBronze" x1="10" y1="10" x2="48" y2="52" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#E9C27B" />
        <stop offset="55%" stopColor="#B6833A" />
        <stop offset="100%" stopColor="#85581E" />
      </linearGradient>
      <linearGradient id="clayMojPaper" x1="28" y1="22" x2="54" y2="54" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#FFFDF9" />
        <stop offset="100%" stopColor="#E7D7C5" />
      </linearGradient>
      <linearGradient id="clayMojSeal" x1="36" y1="36" x2="54" y2="54" gradientUnits="userSpaceOnUse">
        <stop offset="0%" stopColor="#BD5E4A" />
        <stop offset="100%" stopColor="#893626" />
      </linearGradient>
    </defs>
    {/* Pedestal & Balance */}
    <rect x="21" y="13" width="3.8" height="34" rx="1.9" fill="url(#clayMojBronze)" />
    <rect x="13" y="45" width="20" height="5" rx="2.5" fill="url(#clayMojBronze)" />
    <circle cx="23" cy="12" r="3" fill="#E9C27B" />
    <rect x="9" y="16" width="28" height="3" rx="1.5" fill="url(#clayMojBronze)" />
    <path d="M12 19 L7.5 29 H16.5 L12 19Z" stroke="#9B6C28" strokeWidth="1.5" strokeLinejoin="round" />
    <path d="M7 29 C7 32.3 17 32.3 17 29 Z" fill="url(#clayMojBronze)" />
    <path d="M34 19 L29.5 29 H38.5 L34 19Z" stroke="#9B6C28" strokeWidth="1.5" strokeLinejoin="round" />
    <path d="M29 29 C29 32.3 39 32.3 39 29 Z" fill="url(#clayMojBronze)" />
    {/* Legal Filing Sheet */}
    <rect x="30" y="22" width="24" height="30" rx="5" fill="url(#clayMojPaper)" stroke="#CBB3A0" strokeWidth="1.3" />
    <rect x="34.5" y="28" width="15" height="2.8" rx="1.4" fill="#9E4735" opacity="0.75" />
    <rect x="34.5" y="34" width="12" height="2.6" rx="1.3" fill="#C4AD9D" />
    <rect x="34.5" y="39.5" width="9" height="2.6" rx="1.3" fill="#C4AD9D" />
    {/* Wax Seal */}
    <circle cx="48" cy="46" r="7.5" fill="url(#clayMojSeal)" />
    <path d="M45.5 46 L47.3 47.8 L50.8 44.3" stroke="#FFF9F2" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
  </svg>
);
