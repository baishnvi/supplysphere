'use client';

import Link from 'next/link';
import { useParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { formatDate, formatDateTime, formatNumber, titleCase } from '@/lib/format';
import {
  Badge,
  Card,
  CardHeader,
  ErrorState,
  LoadingState,
  PageHeader,
  StatusBadge,
  Table,
  Td,
  Th,
  Tr,
} from '@/components/ui';
import { Icon } from '@/components/icon';

interface TraceabilityPayload {
  batch: {
    id: string;
    batchNumber: string;
    itemId: string;
    sku: string;
    itemName: string;
    uom: string;
    status: string;
    supplierName?: string | null;
    manufactureDate?: string | null;
    expiryDate?: string | null;
    quantityOnHand: number;
    createdAt: string;
  };
  goodsReceipt: Record<string, unknown> | null;
  ledger: Array<{
    id: string;
    transactionType: string;
    quantity: number;
    warehouseName: string;
    referenceNumber?: string | null;
    actorName?: string | null;
    createdAt: string;
  }>;
  consumedIn: Array<{
    quantity: number;
    productionBatchNumber: string;
    workOrderId: string;
    woNumber: string;
    status: string;
    productionDate: string;
  }>;
  dispatchedIn: Array<{
    quantity: number;
    dispatchNumber: string;
    customerName: string;
    status: string;
    shippedAt?: string | null;
    carrier?: string | null;
    trackingNumber?: string | null;
  }>;
}

export default function TraceabilityPage() {
  const params = useParams<{ batchId: string }>();
  const batchId = params?.batchId;
  const query = useQuery({
    queryKey: ['traceability', batchId],
    queryFn: () => api.get<TraceabilityPayload>(`/inventory/traceability/${batchId}`),
    enabled: Boolean(batchId),
  });

  if (query.isLoading) return <LoadingState label="Building batch traceability…" />;
  if (query.error || !query.data) {
    return <ErrorState message={(query.error as Error)?.message ?? 'Batch not found'} onRetry={() => void query.refetch()} />;
  }

  const { batch, ledger, consumedIn, dispatchedIn, goodsReceipt } = query.data;
  const inbound = ledger.filter((entry) => entry.quantity > 0).reduce((sum, entry) => sum + entry.quantity, 0);
  const outbound = ledger.filter((entry) => entry.quantity < 0).reduce((sum, entry) => sum + Math.abs(entry.quantity), 0);

  return (
    <div className="space-y-6">
      <div>
        <Link href="/inventory" className="inline-flex items-center gap-1 text-xs font-medium text-ink-500 hover:text-ink-800">
          <Icon name="arrowLeft" size={13} /> Back to inventory
        </Link>
      </div>

      <PageHeader
        eyebrow="Batch traceability"
        title={batch.batchNumber}
        description={`${batch.itemName} (${batch.sku}) · recount of every movement from receipt to customer dispatch.`}
        actions={<StatusBadge status={batch.status} />}
      />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <Summary label="On hand now" value={`${formatNumber(batch.quantityOnHand)} ${batch.uom}`} />
        <Summary label="Total received" value={`${formatNumber(inbound)} ${batch.uom}`} />
        <Summary label="Total issued / shipped" value={`${formatNumber(outbound)} ${batch.uom}`} />
        <Summary label="Supplier" value={batch.supplierName ?? 'Internal production'} />
      </div>

      <div className="grid gap-6 xl:grid-cols-3">
        <Card className="xl:col-span-1">
          <CardHeader title="Lot identity" description="Origin and shelf-life data captured at receipt" />
          <dl className="divide-y divide-ink-50 text-sm">
            <Row label="Item" value={`${batch.itemName}`} />
            <Row label="SKU" value={batch.sku} mono />
            <Row label="Unit" value={batch.uom} />
            <Row label="Manufactured" value={formatDate(batch.manufactureDate)} />
            <Row label="Expires" value={formatDate(batch.expiryDate)} />
            <Row label="Created" value={formatDateTime(batch.createdAt)} />
            {goodsReceipt ? (
              <>
                <Row label="Receipt" value={String(goodsReceipt.receipt_number ?? '—')} mono />
                <Row label="Received at" value={formatDateTime(goodsReceipt.received_at as string)} />
              </>
            ) : null}
          </dl>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader title="Movement ledger" description="Every ledger entry that touched this batch, newest first" />
          {ledger.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-ink-400">No movements recorded for this batch.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>When</Th>
                  <Th>Type</Th>
                  <Th align="right">Quantity</Th>
                  <Th>Warehouse</Th>
                  <Th>Reference</Th>
                  <Th>Actor</Th>
                </tr>
              </thead>
              <tbody>
                {ledger.map((entry) => (
                  <Tr key={entry.id}>
                    <Td className="whitespace-nowrap text-xs">{formatDateTime(entry.createdAt)}</Td>
                    <Td><Badge tone={entry.quantity >= 0 ? 'success' : 'purple'}>{titleCase(entry.transactionType)}</Badge></Td>
                    <Td align="right" className={entry.quantity >= 0 ? 'font-medium text-emerald-700' : 'font-medium text-rose-700'}>
                      {entry.quantity > 0 ? '+' : ''}{formatNumber(entry.quantity)}
                    </Td>
                    <Td>{entry.warehouseName}</Td>
                    <Td className="text-xs">{entry.referenceNumber ?? '—'}</Td>
                    <Td className="text-xs">{entry.actorName ?? 'System'}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader title="Consumed in production" description="Downstream lots that used this material" />
          {consumedIn.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-ink-400">Not consumed by any work order.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Work order</Th>
                  <Th>Production batch</Th>
                  <Th align="right">Quantity</Th>
                  <Th>Status</Th>
                  <Th>Date</Th>
                </tr>
              </thead>
              <tbody>
                {consumedIn.map((row) => (
                  <Tr key={`${row.productionBatchNumber}-${row.woNumber}`}>
                    <Td className="font-medium text-ink-900">{row.woNumber}</Td>
                    <Td className="font-mono text-xs">{row.productionBatchNumber}</Td>
                    <Td align="right">{formatNumber(row.quantity)}</Td>
                    <Td><StatusBadge status={row.status} /></Td>
                    <Td>{formatDate(row.productionDate)}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>

        <Card>
          <CardHeader title="Shipped to customers" description="Forward trace for recall and customer notification" />
          {dispatchedIn.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-ink-400">Not dispatched to any customer.</p>
          ) : (
            <Table>
              <thead>
                <tr>
                  <Th>Dispatch</Th>
                  <Th>Customer</Th>
                  <Th align="right">Quantity</Th>
                  <Th>Status</Th>
                  <Th>Carrier / tracking</Th>
                </tr>
              </thead>
              <tbody>
                {dispatchedIn.map((row) => (
                  <Tr key={row.dispatchNumber}>
                    <Td className="font-medium text-ink-900">{row.dispatchNumber}</Td>
                    <Td>{row.customerName}</Td>
                    <Td align="right">{formatNumber(row.quantity)}</Td>
                    <Td><StatusBadge status={row.status} /></Td>
                    <Td className="text-xs">
                      {row.carrier ?? '—'}
                      {row.trackingNumber ? ` · ${row.trackingNumber}` : ''}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </Card>
      </div>
    </div>
  );
}

function Summary({ label, value }: { label: string; value: string }) {
  return (
    <Card className="p-4">
      <p className="text-xs font-medium uppercase tracking-wide text-ink-500">{label}</p>
      <p className="mt-1.5 text-lg font-semibold text-ink-950">{value}</p>
    </Card>
  );
}

function Row({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-4 px-4 py-2.5">
      <dt className="text-xs text-ink-500">{label}</dt>
      <dd className={mono ? 'font-mono text-xs text-ink-800' : 'text-sm text-ink-800'}>{value}</dd>
    </div>
  );
}
