'use client';

import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { formatCurrency, formatDate, formatDateTime, formatNumber, titleCase } from '@/lib/format';
import type {
  DowntimeReport,
  FulfillmentReport,
  InventoryAging,
  SupplierPerformance,
  YieldReport,
} from '@/lib/types';
import {
  Badge,
  Button,
  Card,
  CardHeader,
  PageHeader,
  QueryState,
  StatCard,
  StatusBadge,
  Table,
  Tabs,
  Td,
  Th,
  Tr,
} from '@/components/ui';
import { BarChart, Donut, LineChart, ProgressBar } from '@/components/charts';
import { Icon } from '@/components/icon';

type Tab = 'suppliers' | 'aging' | 'yield' | 'fulfillment' | 'downtime';

export default function AnalyticsPage() {
  const [tab, setTab] = useState<Tab>('suppliers');

  const suppliers = useQuery({
    queryKey: ['analytics-suppliers'],
    queryFn: () => api.get<SupplierPerformance[]>('/analytics/supplier-performance'),
    enabled: tab === 'suppliers',
  });
  const aging = useQuery({
    queryKey: ['analytics-aging'],
    queryFn: () => api.get<InventoryAging>('/analytics/inventory-aging'),
    enabled: tab === 'aging',
  });
  const yieldReport = useQuery({
    queryKey: ['analytics-yield'],
    queryFn: () => api.get<YieldReport>('/analytics/production-yield'),
    enabled: tab === 'yield',
  });
  const fulfillment = useQuery({
    queryKey: ['analytics-fulfillment'],
    queryFn: () => api.get<FulfillmentReport>('/analytics/order-fulfillment'),
    enabled: tab === 'fulfillment',
  });
  const downtime = useQuery({
    queryKey: ['analytics-downtime'],
    queryFn: () => api.get<DowntimeReport>('/analytics/downtime'),
    enabled: tab === 'downtime',
  });

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Reporting"
        title="Analytics"
        description="Cross-module reporting computed by the FastAPI service from PostgreSQL. Supplier scorecards, inventory ageing, production yield and fulfilment performance."
      />

      <Card>
        <div className="px-4 pt-3">
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              { value: 'suppliers', label: 'Supplier performance' },
              { value: 'aging', label: 'Inventory ageing' },
              { value: 'yield', label: 'Production yield' },
              { value: 'fulfillment', label: 'Fulfilment' },
              { value: 'downtime', label: 'Downtime' },
            ]}
          />
        </div>

        {tab === 'suppliers' ? (
          <QueryState isLoading={suppliers.isLoading} error={suppliers.error} isEmpty={!suppliers.data?.length} onRetry={() => void suppliers.refetch()}>
            <Table>
              <thead>
                <tr>
                  <Th>Supplier</Th>
                  <Th>Band</Th>
                  <Th align="right">Score</Th>
                  <Th align="right">Orders</Th>
                  <Th align="right">Value</Th>
                  <Th align="right">On-time</Th>
                  <Th align="right">Quality</Th>
                  <Th align="right">Fill rate</Th>
                  <Th align="right">Lead time</Th>
                </tr>
              </thead>
              <tbody>
                {(suppliers.data ?? []).map((supplier) => (
                  <Tr key={supplier.supplier_id}>
                    <Td className="font-medium text-ink-900">{supplier.supplier_name}</Td>
                    <Td><StatusBadge status={supplier.band} /></Td>
                    <Td align="right" className="font-medium">{formatNumber(supplier.score, 1)}</Td>
                    <Td align="right">{supplier.purchase_orders}</Td>
                    <Td align="right">{formatCurrency(supplier.purchase_value)}</Td>
                    <Td align="right">{formatNumber(supplier.on_time_rate, 1)}%</Td>
                    <Td align="right">{formatNumber(supplier.quality_pass_rate, 1)}%</Td>
                    <Td align="right">{formatNumber(supplier.fill_rate, 1)}%</Td>
                    <Td align="right">{supplier.average_lead_time_days === null ? '—' : `${formatNumber(supplier.average_lead_time_days, 1)}d`}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </QueryState>
        ) : null}

        {tab === 'aging' ? (
          <QueryState isLoading={aging.isLoading} error={aging.error} isEmpty={!aging.data?.buckets.length} onRetry={() => void aging.refetch()}>
            <div className="space-y-5 p-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <StatCard label="Inventory value" value={formatCurrency(aging.data?.totalValue)} icon="inventory" />
                <StatCard label="Age buckets" value={formatNumber(aging.data?.buckets.length ?? 0, 0)} icon="chart" />
                <StatCard label="Lots traced" value={formatNumber(aging.data?.oldestLots.length ?? 0, 0)} icon="box" />
              </div>
              <div className="grid gap-6 lg:grid-cols-2">
                <Card>
                  <CardHeader title="Value by age bucket" />
                  <BarChart
                    data={(aging.data?.buckets ?? []).map((bucket) => ({
                      label: bucket.bucket,
                      value: bucket.value,
                      tone: bucket.bucket === '90+' ? 'rose' : bucket.bucket === '61-90' ? 'amber' : 'brand',
                    }))}
                    valueFormatter={(value) => formatCurrency(value)}
                  />
                </Card>
                <Card>
                  <CardHeader title="Bucket quantities" />
                  <Donut
                    segments={(aging.data?.buckets ?? []).map((bucket, index) => ({
                      label: bucket.bucket,
                      value: bucket.quantity,
                      color: ['#0ea89a', '#f0a900', '#6685a8', '#ef4444'][index % 4]!,
                    }))}
                  />
                </Card>
              </div>
              <Card>
                <CardHeader title="Oldest lots" description="Candidates for use-first or write-off review" />
                <Table>
                  <thead>
                    <tr>
                      <Th>Batch</Th>
                      <Th>Item</Th>
                      <Th>Warehouse</Th>
                      <Th align="right">Quantity</Th>
                      <Th align="right">Age</Th>
                      <Th align="right">Value</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {(aging.data?.oldestLots ?? []).map((lot) => (
                      <Tr key={lot.batchNumber}>
                        <Td className="font-mono text-xs font-medium text-ink-900">{lot.batchNumber}</Td>
                        <Td>
                          <p className="font-medium text-ink-900">{lot.itemName}</p>
                          <p className="font-mono text-[11px] text-ink-400">{lot.sku}</p>
                        </Td>
                        <Td>{lot.warehouseName}</Td>
                        <Td align="right">{formatNumber(lot.quantity)} {lot.uom}</Td>
                        <Td align="right">
                          <Badge tone={lot.ageDays > 90 ? 'danger' : lot.ageDays > 60 ? 'warning' : 'info'}>{lot.ageDays}d</Badge>
                        </Td>
                        <Td align="right">{formatCurrency(lot.value)}</Td>
                      </Tr>
                    ))}
                  </tbody>
                </Table>
              </Card>
            </div>
          </QueryState>
        ) : null}

        {tab === 'yield' ? (
          <QueryState isLoading={yieldReport.isLoading} error={yieldReport.error} isEmpty={!yieldReport.data} onRetry={() => void yieldReport.refetch()}>
            <div className="space-y-5 p-4">
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard label="Completed orders" value={formatNumber(yieldReport.data?.summary.completedOrders ?? 0, 0)} icon="factory" />
                <StatCard label="Planned quantity" value={formatNumber(yieldReport.data?.summary.plannedQty ?? 0)} icon="box" />
                <StatCard label="Produced quantity" value={formatNumber(yieldReport.data?.summary.producedQty ?? 0)} icon="check" />
                <StatCard label="Yield" value={`${formatNumber(yieldReport.data?.summary.yieldPercent ?? 0, 1)}%`} icon="chart" tone="success" />
              </div>
              <div className="grid gap-6 lg:grid-cols-2">
                <Card>
                  <CardHeader title="Yield trend" />
                  <LineChart
                    labels={(yieldReport.data?.trend ?? []).map((row) => row.period)}
                    series={[{ name: 'Yield %', color: '#0ea89a', points: (yieldReport.data?.trend ?? []).map((row) => row.yieldPercent) }]}
                    valueFormatter={(value) => `${formatNumber(value, 1)}%`}
                  />
                </Card>
                <Card>
                  <CardHeader title="Yield by item" />
                  <div className="space-y-3 p-4">
                    {(yieldReport.data?.items ?? []).map((row) => (
                      <div key={row.sku}>
                        <div className="mb-1 flex justify-between text-xs">
                          <span className="font-medium text-ink-800">{row.sku} · {row.itemName}</span>
                          <span className="text-ink-500">{formatNumber(row.yieldPercent, 1)}%</span>
                        </div>
                        <ProgressBar value={row.yieldPercent} tone={row.yieldPercent >= 95 ? 'emerald' : row.yieldPercent >= 85 ? 'amber' : 'rose'} />
                      </div>
                    ))}
                    {(yieldReport.data?.items ?? []).length === 0 ? <p className="text-sm text-ink-400">No completed orders.</p> : null}
                  </div>
                </Card>
              </div>
            </div>
          </QueryState>
        ) : null}

        {tab === 'fulfillment' ? (
          <QueryState isLoading={fulfillment.isLoading} error={fulfillment.error} isEmpty={!fulfillment.data} onRetry={() => void fulfillment.refetch()}>
            <div className="space-y-5 p-4">
              <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
                <StatCard label="Purchase orders" value={formatNumber(fulfillment.data?.purchaseSummary.purchaseOrders ?? 0, 0)} icon="cart" />
                <StatCard label="Fill rate" value={`${formatNumber(fulfillment.data?.purchaseSummary.fillRate ?? 0, 1)}%`} icon="check" tone="success" />
                <StatCard label="Dispatches" value={formatNumber(fulfillment.data?.dispatchSummary.dispatches ?? 0, 0)} icon="truck" />
                <StatCard label="Avg hours to ship" value={formatNumber(fulfillment.data?.dispatchSummary.averageHoursToShip ?? 0, 1)} icon="chart" />
              </div>
              <div className="grid gap-6 lg:grid-cols-2">
                <Card>
                  <CardHeader title="Purchase order status" />
                  <Donut
                    segments={(fulfillment.data?.purchaseStatusBreakdown ?? []).map((row, index) => ({
                      label: titleCase(row.status),
                      value: row.count,
                      color: ['#0ea89a', '#f0a900', '#6685a8', '#8b5cf6', '#ef4444'][index % 5]!,
                    }))}
                  />
                </Card>
                <Card>
                  <CardHeader title="Ordered vs received" />
                  <div className="space-y-4 p-4">
                    <div>
                      <div className="mb-1 flex justify-between text-xs">
                        <span className="text-ink-500">Ordered quantity</span>
                        <span className="font-medium text-ink-900">{formatNumber(fulfillment.data?.purchaseSummary.orderedQty ?? 0)}</span>
                      </div>
                      <ProgressBar value={100} tone="brand" />
                    </div>
                    <div>
                      <div className="mb-1 flex justify-between text-xs">
                        <span className="text-ink-500">Received quantity</span>
                        <span className="font-medium text-ink-900">{formatNumber(fulfillment.data?.purchaseSummary.receivedQty ?? 0)}</span>
                      </div>
                      <ProgressBar value={fulfillment.data?.purchaseSummary.fillRate ?? 0} tone="emerald" />
                    </div>
                    <div className="rounded-lg bg-ink-50 p-3 text-xs text-ink-600">
                      <p>Purchase value: <span className="font-medium text-ink-900">{formatCurrency(fulfillment.data?.purchaseSummary.purchaseValue ?? 0)}</span></p>
                      <p className="mt-1">Shipped: {fulfillment.data?.dispatchSummary.shipped ?? 0} · Delivered: {fulfillment.data?.dispatchSummary.delivered ?? 0}</p>
                      <p className="mt-1">Average days to deliver: {formatNumber(fulfillment.data?.dispatchSummary.averageDaysToDeliver ?? 0, 1)}</p>
                    </div>
                  </div>
                </Card>
              </div>
            </div>
          </QueryState>
        ) : null}

        {tab === 'downtime' ? (
          <QueryState isLoading={downtime.isLoading} error={downtime.error} isEmpty={!downtime.data} onRetry={() => void downtime.refetch()}>
            <div className="space-y-5 p-4">
              <div className="grid gap-4 sm:grid-cols-3">
                <StatCard label="Recorded downtime" value={`${formatNumber(downtime.data?.totalMinutes ?? 0, 0)} min`} icon="pause" tone="warning" />
                <StatCard label="Events" value={formatNumber(downtime.data?.events.length ?? 0, 0)} icon="alert" />
                <StatCard label="Reasons" value={formatNumber(downtime.data?.byReason.length ?? 0, 0)} icon="chart" />
              </div>
              {(downtime.data?.events.length ?? 0) === 0 ? (
                <Card>
                  <div className="flex flex-col items-center px-4 py-10 text-center">
                    <span className="rounded-full bg-emerald-50 p-3 text-emerald-600"><Icon name="check" size={22} /></span>
                    <p className="mt-3 text-sm font-medium text-ink-900">No downtime recorded</p>
                    <p className="mt-1 text-sm text-ink-500">Held work orders appear here with their hold reason and duration.</p>
                  </div>
                </Card>
              ) : (
                <>
                  <Card>
                    <CardHeader title="Downtime by reason" />
                    <BarChart data={(downtime.data?.byReason ?? []).map((row) => ({ label: row.reason, value: row.total_minutes, tone: 'amber' }))} valueFormatter={(value) => `${formatNumber(value, 0)}m`} />
                  </Card>
                  <Card>
                    <CardHeader title="Event log" />
                    <Table>
                      <thead>
                        <tr>
                          <Th>Work order</Th>
                          <Th>Reason</Th>
                          <Th>Started</Th>
                          <Th align="right">Duration</Th>
                        </tr>
                      </thead>
                      <tbody>
                        {(downtime.data?.events ?? []).map((event, index) => (
                          <Tr key={`${event.workOrderNumber}-${index}`}>
                            <Td className="font-medium text-ink-900">{event.workOrderNumber}</Td>
                            <Td>{event.reason}</Td>
                            <Td>{formatDateTime(event.startedAt)}</Td>
                            <Td align="right">{formatNumber(event.durationMinutes, 0)} min</Td>
                          </Tr>
                        ))}
                      </tbody>
                    </Table>
                  </Card>
                </>
              )}
            </div>
          </QueryState>
        ) : null}
      </Card>

      <div className="flex items-center justify-between text-xs text-ink-400">
        <span>Source: FastAPI planning service · read-only analytics over PostgreSQL</span>
        <Button size="sm" variant="ghost" icon="refresh" onClick={() => { void suppliers.refetch(); void aging.refetch(); void yieldReport.refetch(); void fulfillment.refetch(); void downtime.refetch(); }}>
          Refresh all
        </Button>
      </div>
    </div>
  );
}
