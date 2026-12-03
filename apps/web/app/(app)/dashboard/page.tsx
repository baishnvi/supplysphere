'use client';

import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { formatCurrency, formatNumber, formatDate, titleCase } from '@/lib/format';
import type { DashboardData } from '@/lib/types';
import {
  Badge,
  Card,
  CardHeader,
  ErrorState,
  LoadingState,
  PageHeader,
  StatCard,
  StatusBadge,
  Table,
  Td,
  Th,
  Tr,
} from '@/components/ui';
import { BarChart, Donut, LineChart, ProgressBar } from '@/components/charts';

export default function DashboardPage() {
  const { user } = useAuth();
  const dashboard = useQuery({
    queryKey: ['dashboard'],
    queryFn: () => api.get<DashboardData>('/dashboard'),
  });

  if (dashboard.isLoading) return <LoadingState label="Loading operational dashboard…" />;
  if (dashboard.error || !dashboard.data) {
    return <ErrorState message={(dashboard.error as Error)?.message ?? 'Dashboard unavailable'} onRetry={() => void dashboard.refetch()} />;
  }

  const data = dashboard.data;

  if (data.scope === 'SUPPLIER') {
    const statusRows = data.ordersByStatus ?? [];
    const totalOrders = statusRows.reduce((sum, row) => sum + Number(row.count), 0);
    const totalValue = statusRows.reduce((sum, row) => sum + Number(row.value), 0);
    return (
      <div className="space-y-6">
        <PageHeader
          eyebrow="Supplier portal"
          title={`Welcome, ${user?.fullName?.split(' ')[0] ?? 'partner'}`}
          description="Your purchase orders, acknowledgements and quality status with the manufacturer."
        />
        <div className="grid gap-4 sm:grid-cols-3">
          <StatCard label="Purchase orders" value={formatNumber(totalOrders, 0)} icon="cart" />
          <StatCard label="Order value" value={formatCurrency(totalValue)} icon="chart" />
          <StatCard
            label="Awaiting your acknowledgement"
            value={formatNumber(statusRows.find((row) => row.status === 'SUBMITTED')?.count ?? 0, 0)}
            icon="clipboard"
            tone="warning"
          />
        </div>
        <Card>
          <CardHeader title="Orders by status" description="Every order shared with your company" />
          <Donut
            label="Orders by status"
            segments={statusRows.map((row, index) => ({
              label: titleCase(row.status),
              value: Number(row.count),
              color: ['#0ea89a', '#f0a900', '#6685a8', '#8b5cf6', '#ef4444'][index % 5]!,
            }))}
          />
        </Card>
        <Card>
          <CardHeader title="Recent purchase orders" action={<Link className="text-xs font-medium text-brand-700 hover:underline" href="/procurement/purchase-orders">View all</Link>} />
          {(data.recentOrders ?? []).length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-ink-400">No orders yet.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Order</Th>
                  <Th>Status</Th>
                  <Th align="right">Value</Th>
                  <Th>Expected</Th>
                  <Th>Created</Th>
                </tr>
              </thead>
              <tbody>
                {(data.recentOrders ?? []).map((order, index) => (
                  <Tr key={String(order.po_number ?? index)}>
                    <Td className="font-medium text-ink-900">{String(order.po_number)}</Td>
                    <Td>
                      <StatusBadge status={String(order.status)} />
                    </Td>
                    <Td align="right">{formatCurrency(Number(order.total_amount))}</Td>
                    <Td>{formatDate(order.expected_date as string)}</Td>
                    <Td>{formatDate(order.created_at as string)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    );
  }

  const counts = data.counts;
  const spend = data.spendByMonth ?? [];
  const woStatus = data.workOrdersByStatus ?? [];

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Operations overview"
        title={`Good ${greeting()}, ${user?.fullName?.split(' ')[0] ?? 'there'}`}
        description="Live position across procurement, inventory, production and quality. Every figure is read from PostgreSQL, not cached in the browser."
        actions={
          <>
            <Link href="/planning" className="inline-flex items-center gap-2 rounded-lg border border-ink-200 bg-white px-3.5 py-2 text-sm font-medium text-ink-800 hover:bg-ink-50">
              Run MRP
            </Link>
            <Link href="/procurement/purchase-orders" className="inline-flex items-center gap-2 rounded-lg bg-brand-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-brand-700">
              New purchase order
            </Link>
          </>
        }
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Inventory value" value={formatCurrency(data.inventoryValue)} hint={`${formatNumber(data.inventoryUnits)} units on hand`} icon="inventory" />
        <StatCard label="Open purchase orders" value={formatNumber(counts?.open_pos ?? 0, 0)} hint={`${counts?.active_suppliers ?? 0} active suppliers`} icon="cart" />
        <StatCard label="Open work orders" value={formatNumber(counts?.open_work_orders ?? 0, 0)} hint={`${counts?.pending_inspections ?? 0} inspections pending`} icon="factory" tone="warning" />
        <StatCard label="Pending approvals" value={formatNumber(data.pendingApprovals?.length ?? 0, 0)} hint={`${counts?.pending_dispatches ?? 0} dispatches to ship`} icon="clipboard" tone={data.pendingApprovals?.length ? 'warning' : 'default'} />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader title="Procurement spend" description="Purchase order value over the last six months" />
          <LineChart
            labels={spend.map((row) => row.month.slice(5))}
            series={[{ name: 'Spend', color: '#0ea89a', points: spend.map((row) => row.value) }]}
            valueFormatter={(value) => formatCurrency(value)}
          />
        </Card>
        <Card>
          <CardHeader title="Work order pipeline" description="Distribution across production states" />
          <Donut
            label="Work order pipeline"
            segments={woStatus.map((row, index) => ({
              label: titleCase(row.status),
              value: Number(row.count),
              color: ['#6685a8', '#0ea89a', '#f0a900', '#8b5cf6', '#22c55e', '#ef4444'][index % 6]!,
            }))}
          />
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader
            title="Low stock"
            description="Available quantity below reorder point"
            action={<Link href="/inventory" className="text-xs font-medium text-brand-700 hover:underline">Inventory</Link>}
          />
          {(data.lowStock ?? []).length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-ink-400">All items are above their reorder point.</p>
          ) : (
            <ul className="divide-y divide-ink-50">
              {(data.lowStock ?? []).map((row) => (
                <li key={`${row.sku}-${row.warehouseName}`} className="px-4 py-3">
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium text-ink-900">
                        {row.name} <span className="font-mono text-xs text-ink-400">{row.sku}</span>
                      </p>
                      <p className="text-xs text-ink-500">{row.warehouseName}</p>
                    </div>
                    <Badge tone="warning">
                      {formatNumber(row.available)} / {formatNumber(row.reorderPoint)} {row.uom}
                    </Badge>
                  </div>
                  <div className="mt-2">
                    <ProgressBar value={row.available} max={row.reorderPoint || 1} tone="amber" />
                  </div>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Approvals waiting" description="Submitted purchase orders requiring a decision" />
          {(data.pendingApprovals ?? []).length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-ink-400">No purchase orders are waiting for approval.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Order</Th>
                  <Th>Supplier</Th>
                  <Th align="right">Value</Th>
                  <Th>Raised</Th>
                </tr>
              </thead>
              <tbody>
                {(data.pendingApprovals ?? []).map((po) => (
                  <Tr key={po.id}>
                    <Td className="font-medium text-ink-900">{po.poNumber}</Td>
                    <Td className="max-w-40 truncate">{po.supplierName}</Td>
                    <Td align="right">{formatCurrency(po.totalAmount)}</Td>
                    <Td>{formatDate(po.createdAt)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card>
          <CardHeader title="Pending inspections" action={<Link href="/quality" className="text-xs font-medium text-brand-700 hover:underline">Quality</Link>} />
          {(data.pendingInspections ?? []).length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-ink-400">No inspections queued.</p>
          ) : (
            <ul className="divide-y divide-ink-50">
              {(data.pendingInspections ?? []).map((row, index) => (
                <li key={String(row.id ?? index)} className="px-4 py-2.5">
                  <p className="text-sm font-medium text-ink-900">{String(row.item_name ?? 'Item')}</p>
                  <p className="text-xs text-ink-500">
                    {String(row.batch_number ?? '')} · {formatDate(row.created_at as string)}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Ready to dispatch" action={<Link href="/dispatch" className="text-xs font-medium text-brand-700 hover:underline">Dispatch</Link>} />
          {(data.readyDispatches ?? []).length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-ink-400">Nothing waiting to ship.</p>
          ) : (
            <ul className="divide-y divide-ink-50">
              {(data.readyDispatches ?? []).map((row, index) => (
                <li key={String(row.id ?? index)} className="flex items-center justify-between gap-2 px-4 py-2.5">
                  <div>
                    <p className="text-sm font-medium text-ink-900">{String(row.customer_name ?? 'Customer')}</p>
                    <p className="text-xs text-ink-500">{String(row.dispatch_number ?? '')}</p>
                  </div>
                  <StatusBadge status={String(row.status ?? 'DRAFT')} />
                </li>
              ))}
            </ul>
          )}
        </Card>

        <Card>
          <CardHeader title="Recent activity" action={<Link href="/admin/audit" className="text-xs font-medium text-brand-700 hover:underline">Audit</Link>} />
          <ul className="divide-y divide-ink-50">
            {(data.recentActivity ?? []).slice(0, 6).map((row, index) => (
              <li key={index} className="px-4 py-2.5">
                <p className="text-xs font-medium text-ink-800">{titleCase(String(row.action ?? ''))}</p>
                <p className="text-[11px] text-ink-500">
                  {String(row.actor_name ?? 'System')} · {formatDate(row.created_at as string)}
                </p>
              </li>
            ))}
          </ul>
        </Card>
      </div>

      <Card>
        <CardHeader title="Throughput by status" description="Work orders in each production state" />
        <BarChart
          data={woStatus.map((row) => ({ label: titleCase(row.status), value: Number(row.count) }))}
          height={140}
        />
      </Card>
    </div>
  );
}

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'morning';
  if (hour < 18) return 'afternoon';
  return 'evening';
}
