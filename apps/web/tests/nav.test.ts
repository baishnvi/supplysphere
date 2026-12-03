import { describe, expect, it } from 'vitest';
import { canAccess, navForRole, navItemFor } from '../lib/nav';

describe('role-based navigation', () => {
  it('shows only admin destinations to administrators', () => {
    const groups = navForRole('ADMIN');
    const hrefs = groups.flatMap((group) => group.items.map((item) => item.href));
    expect(hrefs).toContain('/admin/users');
    expect(hrefs).toContain('/admin/audit');
  });

  it('hides admin and planning destinations from supplier users', () => {
    const hrefs = navForRole('SUPPLIER').flatMap((group) => group.items.map((item) => item.href));
    expect(hrefs).not.toContain('/admin/users');
    expect(hrefs).not.toContain('/production/work-orders');
    expect(hrefs).toContain('/procurement/purchase-orders');
  });

  it('rejects unauthenticated access', () => {
    expect(canAccess('/dashboard', null)).toBe(false);
    expect(canAccess('/dashboard', 'WAREHOUSE_OPERATOR')).toBe(true);
    expect(canAccess('/admin/users', 'WAREHOUSE_OPERATOR')).toBe(false);
  });

  it('matches nested paths to the most specific navigation entry', () => {
    expect(navItemFor('/inventory/traceability/123')?.href).toBe('/inventory');
    expect(navItemFor('/admin/audit')?.href).toBe('/admin/audit');
  });
});
