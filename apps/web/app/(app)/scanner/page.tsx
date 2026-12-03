'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, errorMessage } from '@/lib/api';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';
import type { Batch, Item } from '@/lib/types';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  PageHeader,
  StatusBadge,
  Table,
  Td,
  Th,
  Tr,
  EmptyState,
} from '@/components/ui';
import { Icon } from '@/components/icon';

export default function ScannerPage() {
  const [code, setCode] = useState('');
  const [lookup, setLookup] = useState('');
  const [error, setError] = useState<string | null>(null);

  const item = useQuery({
    queryKey: ['scanner-item', lookup],
    queryFn: () => api.get<Item & { onHand: number; available: number }>(`/items/barcode/${encodeURIComponent(lookup)}`),
    enabled: Boolean(lookup),
    retry: false,
  });

  const batches = useQuery({
    queryKey: ['scanner-batches', item.data?.sku],
    queryFn: () => api.get<Batch[]>('/inventory/batches', { q: item.data?.sku, pageSize: 50 }),
    enabled: Boolean(item.data?.sku),
  });

  async function search(event?: React.FormEvent) {
    event?.preventDefault();
    const next = code.trim();
    if (!next) {
      setError('Enter or scan a barcode first');
      return;
    }
    setError(null);
    setLookup(next);
    try {
      await item.refetch();
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Barcode scanner"
        description="Scan or type a item barcode to inspect stock, batch lots and traceability in seconds."
      />

      <Card className="p-5">
        <form onSubmit={search} className="flex flex-wrap items-end gap-3">
          <Field label="Barcode" htmlFor="barcode" className="min-w-64 flex-1" error={error ?? undefined}>
            <div className="relative">
              <Icon name="scan" size={18} className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-ink-400" />
              <Input
                id="barcode"
                autoFocus
                value={code}
                onChange={(event) => setCode(event.target.value)}
                placeholder="e.g. AL-6061-BAR-001"
                className="pl-10 font-mono"
              />
            </div>
          </Field>
          <Button type="submit" icon="search" loading={item.isFetching}>Look up</Button>
        </form>
        <p className="mt-3 text-xs text-ink-400">
          Every seeded item has a barcode. Try <span className="font-mono text-ink-600">AL-6061-BAR-001</span>,{' '}
          <span className="font-mono text-ink-600">PUMP-CENT-001</span> or{' '}
          <span className="font-mono text-ink-600">VALVE-GATE-001</span>.
        </p>
      </Card>

      {item.error && !item.isFetching ? (
        <Alert tone="danger" title="Barcode not found">
          {errorMessage(item.error)}
        </Alert>
      ) : null}

      {!lookup ? (
        <Card>
          <EmptyState
            icon="scan"
            title="Scan an item to begin"
            description="The lookup hits the Express API, which resolves the barcode against the item master and returns live available stock."
          />
        </Card>
      ) : null}

      {item.data ? (
        <div className="space-y-6">
          <Card>
            <CardHeader
              title={item.data.name}
              description={`${item.data.sku} · ${item.data.category ?? 'Uncategorised'}`}
              action={<Badge tone="info">{item.data.itemType.replaceAll('_', ' ')}</Badge>}
            />
            <div className="grid gap-4 p-4 sm:grid-cols-2 lg:grid-cols-4">
              <Metric label="On hand" value={`${formatNumber(item.data.onHand)} ${item.data.uom}`} />
              <Metric label="Available" value={`${formatNumber(item.data.available)} ${item.data.uom}`} />
              <Metric label="Reorder point" value={formatNumber(item.data.reorderPoint)} />
              <Metric label="Standard cost" value={formatCurrency(item.data.standardCost)} />
            </div>
            <div className="flex flex-wrap gap-2 border-t border-ink-100 px-4 py-3">
              <Link href="/inventory" className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 px-2.5 py-1.5 text-xs font-medium text-ink-700 hover:bg-ink-50">
                <Icon name="inventory" size={14} /> Inventory balances
              </Link>
              <Link href="/production/work-orders" className="inline-flex items-center gap-1.5 rounded-lg border border-ink-200 px-2.5 py-1.5 text-xs font-medium text-ink-700 hover:bg-ink-50">
                <Icon name="factory" size={14} /> Work orders
              </Link>
            </div>
          </Card>

          <Card>
            <CardHeader title="Batch lots" description={`${batches.data?.length ?? 0} lots for this item`} />
            {batches.isLoading ? (
              <p className="px-4 py-8 text-center text-sm text-ink-500">Loading lots…</p>
            ) : (batches.data ?? []).length === 0 ? (
              <p className="px-4 py-8 text-center text-sm text-ink-400">No batch lots exist yet.</p>
            ) : (
              <Table>
                <thead>
                  <tr>
                    <Th>Batch</Th>
                    <Th>Status</Th>
                    <Th align="right">Quantity</Th>
                    <Th>Supplier</Th>
                    <Th>Expires</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {(batches.data ?? []).map((batch) => (
                    <Tr key={batch.id}>
                      <Td className="font-mono text-xs font-medium text-ink-900">{batch.batchNumber}</Td>
                      <Td><StatusBadge status={batch.status} /></Td>
                      <Td align="right">{formatNumber(batch.quantityOnHand)} {batch.uom}</Td>
                      <Td>{batch.supplierName ?? '—'}</Td>
                      <Td>{formatDate(batch.expiryDate)}</Td>
                      <Td align="right">
                        <Link href={`/inventory/traceability/${batch.id}`} className="text-xs font-medium text-brand-700 hover:underline">
                          Trace
                        </Link>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
            )}
          </Card>
        </div>
      ) : null}
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-ink-100 bg-ink-50/40 px-3 py-2.5">
      <p className="text-[10px] font-medium uppercase tracking-wide text-ink-400">{label}</p>
      <p className="mt-1 text-lg font-semibold text-ink-950">{value}</p>
    </div>
  );
}
