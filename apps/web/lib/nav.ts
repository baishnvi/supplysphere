import type { IconName } from '@/components/icon';
import type { Role } from './types';

export interface NavItem {
  href: string;
  label: string;
  icon: IconName;
  roles: Role[];
  description?: string;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
}

const ALL_ROLES: Role[] = [
  'ADMIN',
  'PROCUREMENT_OFFICER',
  'SUPPLIER',
  'WAREHOUSE_OPERATOR',
  'PRODUCTION_PLANNER',
  'QUALITY_INSPECTOR',
  'FINANCE_OFFICER',
];

export const NAV_GROUPS: NavGroup[] = [
  {
    label: 'Overview',
    items: [
      {
        href: '/dashboard',
        label: 'Dashboard',
        icon: 'dashboard',
        roles: ALL_ROLES,
        description: 'Operational health and pending work',
      },
      {
        href: '/analytics',
        label: 'Analytics',
        icon: 'chart',
        roles: ['ADMIN', 'PROCUREMENT_OFFICER', 'PRODUCTION_PLANNER', 'FINANCE_OFFICER'],
        description: 'Supplier, inventory and production reporting',
      },
    ],
  },
  {
    label: 'Procurement',
    items: [
      {
        href: '/suppliers',
        label: 'Suppliers',
        icon: 'suppliers',
        roles: ['ADMIN', 'PROCUREMENT_OFFICER', 'SUPPLIER', 'FINANCE_OFFICER'],
        description: 'Supplier master and performance',
      },
      {
        href: '/procurement/purchase-orders',
        label: 'Purchase orders',
        icon: 'cart',
        roles: ['ADMIN', 'PROCUREMENT_OFFICER', 'SUPPLIER', 'FINANCE_OFFICER', 'WAREHOUSE_OPERATOR'],
        description: 'Create, approve and acknowledge orders',
      },
      {
        href: '/procurement/goods-receipts',
        label: 'Goods receipts',
        icon: 'receipt',
        roles: ['ADMIN', 'PROCUREMENT_OFFICER', 'WAREHOUSE_OPERATOR', 'FINANCE_OFFICER'],
        description: 'Receive and inspect incoming stock',
      },
    ],
  },
  {
    label: 'Operations',
    items: [
      {
        href: '/items',
        label: 'Item master',
        icon: 'box',
        roles: ['ADMIN', 'PROCUREMENT_OFFICER', 'WAREHOUSE_OPERATOR', 'PRODUCTION_PLANNER'],
        description: 'Raw materials, components and finished goods',
      },
      {
        href: '/inventory',
        label: 'Inventory',
        icon: 'inventory',
        roles: ['ADMIN', 'WAREHOUSE_OPERATOR', 'PRODUCTION_PLANNER', 'QUALITY_INSPECTOR', 'PROCUREMENT_OFFICER', 'FINANCE_OFFICER'],
        description: 'Balances, ledger, batches and traceability',
      },
      {
        href: '/scanner',
        label: 'Barcode scanner',
        icon: 'scan',
        roles: ['ADMIN', 'WAREHOUSE_OPERATOR', 'PRODUCTION_PLANNER', 'QUALITY_INSPECTOR'],
        description: 'Scan a barcode to inspect stock and lots',
      },
      {
        href: '/planning',
        label: 'Planning & MRP',
        icon: 'planning',
        roles: ['ADMIN', 'PRODUCTION_PLANNER', 'PROCUREMENT_OFFICER'],
        description: 'Run MRP, forecast demand and capacity',
      },
      {
        href: '/production/boms',
        label: 'Bills of materials',
        icon: 'layers',
        roles: ['ADMIN', 'PRODUCTION_PLANNER'],
        description: 'Versioned BOMs with unit conversions',
      },
      {
        href: '/production/work-orders',
        label: 'Work orders',
        icon: 'factory',
        roles: ['ADMIN', 'PRODUCTION_PLANNER', 'WAREHOUSE_OPERATOR', 'QUALITY_INSPECTOR'],
        description: 'Release, issue materials and complete production',
      },
      {
        href: '/quality',
        label: 'Quality',
        icon: 'clipboard',
        roles: ['ADMIN', 'QUALITY_INSPECTOR', 'PRODUCTION_PLANNER'],
        description: 'Inspect lots and release or reject batches',
      },
      {
        href: '/dispatch',
        label: 'Dispatch',
        icon: 'truck',
        roles: ['ADMIN', 'WAREHOUSE_OPERATOR', 'PRODUCTION_PLANNER'],
        description: 'Pack, ship and confirm customer deliveries',
      },
    ],
  },
  {
    label: 'Administration',
    items: [
      {
        href: '/integrations',
        label: 'Integrations',
        icon: 'plug',
        roles: ['ADMIN', 'PROCUREMENT_OFFICER', 'WAREHOUSE_OPERATOR'],
        description: 'CSV import/export and sandbox APIs',
      },
      {
        href: '/admin/users',
        label: 'Users',
        icon: 'users',
        roles: ['ADMIN'],
        description: 'Accounts, roles and approval limits',
      },
      {
        href: '/admin/audit',
        label: 'Audit trail',
        icon: 'clipboard',
        roles: ['ADMIN', 'FINANCE_OFFICER'],
        description: 'Immutable activity history',
      },
    ],
  },
];

export function navForRole(role: Role | null | undefined): NavGroup[] {
  if (!role) return [];
  return NAV_GROUPS.map((group) => ({
    ...group,
    items: group.items.filter((item) => item.roles.includes(role)),
  })).filter((group) => group.items.length > 0);
}

export function canAccess(pathname: string, role: Role | null | undefined): boolean {
  if (!role) return false;
  const item = NAV_GROUPS.flatMap((group) => group.items).find(
    (entry) => pathname === entry.href || pathname.startsWith(`${entry.href}/`),
  );
  return item ? item.roles.includes(role) : true;
}

export function navItemFor(pathname: string): NavItem | undefined {
  return NAV_GROUPS.flatMap((group) => group.items)
    .filter((item) => pathname === item.href || pathname.startsWith(`${item.href}/`))
    .sort((a, b) => b.href.length - a.href.length)[0];
}
