export type IconName =
  | 'dashboard'
  | 'suppliers'
  | 'cart'
  | 'receipt'
  | 'inventory'
  | 'planning'
  | 'factory'
  | 'clipboard'
  | 'truck'
  | 'chart'
  | 'scan'
  | 'plug'
  | 'users'
  | 'logout'
  | 'menu'
  | 'close'
  | 'plus'
  | 'check'
  | 'alert'
  | 'search'
  | 'refresh'
  | 'chevronRight'
  | 'chevronLeft'
  | 'box'
  | 'arrowLeft'
  | 'download'
  | 'upload'
  | 'play'
  | 'pause'
  | 'lock'
  | 'layers'
  | 'settings'
  | 'info';

const paths: Record<IconName, string> = {
  dashboard: 'M3 3h7v7H3V3Zm11 0h7v4h-7V3ZM3 14h7v7H3v-7Zm11-3h7v10h-7V11Z',
  suppliers: 'M3 21V8l6-4 6 4v13M9 21v-5h3v5M3 12h12M16 9h5v12h-5M18 13h1M18 17h1',
  cart: 'M3 4h2l2.4 10.2a2 2 0 0 0 2 1.6h7.7a2 2 0 0 0 2-1.6L21 7H6M10 20a1 1 0 1 0 0-2 1 1 0 0 0 0 2Zm8 0a1 1 0 1 0 0-2 1 1 0 0 0 0 2Z',
  receipt: 'M6 2h12v20l-3-2-3 2-3-2-3 2V2Zm3 5h6M9 11h6M9 15h4',
  inventory: 'M4 7.5 12 3l8 4.5v9L12 21l-8-4.5v-9ZM4 7.5l8 4.5m0 0 8-4.5M12 12v9',
  planning: 'M3 3v18h18M7 15l4-5 3 3 5-7',
  factory: 'M3 21V9l5 3V9l5 3V9l5 3v9H3Zm4-4h2m3 0h2m3 0h2',
  clipboard: 'M9 4h6v3H9V4Zm-2 0H5v17h14V4h-2M8 11h8M8 15h8M8 19h5',
  truck: 'M2 6h12v10H2V6Zm12 4h4l3 3v3h-7v-6ZM6 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Zm11 0a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z',
  chart: 'M3 3v18h18M7 16v-5m4 5V7m4 9v-3m4 3V9',
  scan: 'M3 8V4h4M17 4h4v4M21 16v4h-4M7 20H3v-4M7 12h10',
  plug: 'M9 3v6M15 3v6M6 9h12v3a6 6 0 0 1-12 0V9Zm6 9v3',
  users: 'M8 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 9a7 7 0 0 1 14 0M17 4a4 4 0 0 1 0 7M18 14a6 6 0 0 1 4 6',
  logout: 'M9 4H4v16h5M14 8l4 4-4 4M8 12h10',
  menu: 'M4 6h16M4 12h16M4 18h16',
  close: 'M5 5l14 14M19 5 5 19',
  plus: 'M12 5v14M5 12h14',
  check: 'M4 12l5 5L20 6',
  alert: 'M12 3 2 21h20L12 3Zm0 6v6m0 3v.5',
  search: 'M11 19a8 8 0 1 0 0-16 8 8 0 0 0 0 16Zm10 2-5-5',
  refresh: 'M20 11a8 8 0 1 0-2.3 6M20 4v7h-7',
  chevronRight: 'M9 5l7 7-7 7',
  chevronLeft: 'M15 5l-7 7 7 7',
  box: 'M4 7.5 12 3l8 4.5v9L12 21l-8-4.5v-9ZM4 7.5l8 4.5m0 0 8-4.5M12 12v9',
  arrowLeft: 'M19 12H5m6-6-6 6 6 6',
  download: 'M12 3v12m0 0 5-5m-5 5-5-5M4 20h16',
  upload: 'M12 21V9m0 0 5 5m-5-5-5 5M4 4h16',
  play: 'M8 5v14l11-7L8 5Z',
  pause: 'M7 5v14M17 5v14',
  lock: 'M6 10V7a6 6 0 0 1 12 0v3M5 10h14v11H5V10Zm7 4v3',
  layers: 'M12 3 2 8l10 5 10-5-10-5ZM2 13l10 5 10-5M2 18l10 5 10-5',
  settings: 'M12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6Zm8.4-3a8.4 8.4 0 0 0-.1-1.3l2-1.6-2-3.4-2.4 1a8 8 0 0 0-2.2-1.3L15.3 2h-4l-.4 2.5a8 8 0 0 0-2.2 1.3l-2.4-1-2 3.4 2 1.6A8.4 8.4 0 0 0 6.2 12c0 .4 0 .9.1 1.3l-2 1.6 2 3.4 2.4-1a8 8 0 0 0 2.2 1.3l.4 2.4h4l.4-2.4a8 8 0 0 0 2.2-1.3l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.3Z',
  info: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20Zm0-14v1m0 3v6',
};

export function Icon({
  name,
  size = 18,
  className,
  strokeWidth = 1.8,
  fill = 'none',
  'aria-hidden': ariaHidden = true,
}: {
  name: IconName;
  size?: number;
  className?: string;
  strokeWidth?: number;
  fill?: string;
  'aria-hidden'?: boolean;
}) {
  return (
    <svg
      viewBox="0 0 24 24"
      width={size}
      height={size}
      className={className}
      fill={fill}
      stroke="currentColor"
      strokeWidth={strokeWidth}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={ariaHidden}
      focusable="false"
    >
      <path d={paths[name]} />
    </svg>
  );
}
