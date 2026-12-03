'use client';

import { useRef, useState } from 'react';
import { api, errorMessage } from '@/lib/api';
import { useAction, useReferenceData } from '@/lib/hooks';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardHeader,
  Field,
  Input,
  PageHeader,
  Select,
  Table,
  Td,
  Th,
  Tr,
} from '@/components/ui';
import { Icon } from '@/components/icon';

interface ImportResult {
  created: number;
  updated: number;
  total: number;
}

interface SyncResult {
  supplierId: string;
  syncedOrders: number;
  orders: Array<{
    poNumber: string;
    status: string;
    currency: string;
    totalAmount: number;
    expectedDate: string;
    supplier: { name: string; code: string };
  }>;
  syncedAt: string;
}

const SAMPLE_CSV = `sku,name,item_type,uom,category,standard_cost,reorder_point,safety_stock,lead_time_days,is_batch_tracked,requires_quality_check,barcode
RM-CU-01,Copper Tube 12mm,RAW_MATERIAL,M,Metals,12.5,250,80,9,true,false,CU-TUBE-12
COMP-GASKET,Sealing Gasket,COMPONENT,PCS,Seals,0.9,1200,400,5,true,false,GASKET-SEAL
`;

export default function IntegrationsPage() {
  const reference = useReferenceData();
  const fileRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(null);
  const [importResult, setImportResult] = useState<ImportResult | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [supplierId, setSupplierId] = useState('');
  const [syncResult, setSyncResult] = useState<SyncResult | null>(null);
  const [labelDispatch, setLabelDispatch] = useState('DSP-DEMO-1001');
  const [label, setLabel] = useState<{ trackingNumber: string; carrier: string; labelUrl: string } | null>(null);
  const [downloading, setDownloading] = useState(false);

  const upload = useAction(
    (selected: File) => api.upload<ImportResult>('/integrations/imports/items', selected),
    {
      successMessage: 'CSV imported',
      invalidate: [['list', 'items'], ['reference', 'items']],
      onSuccess: (result) => {
        setImportResult(result);
        setImportError(null);
        setFile(null);
        if (fileRef.current) fileRef.current.value = '';
      },
    },
  );

  const sync = useAction(
    (id: string) => api.post<SyncResult>(`/integrations/suppliers/${id}/sync`),
    {
      successMessage: 'Supplier portal synchronised',
      onSuccess: (result) => setSyncResult(result),
    },
  );

  const createLabel = useAction(
    () =>
      api.post<{ trackingNumber: string; carrier: string; labelUrl: string }>(
        '/integrations/mock-shipping/labels',
        { dispatchNumber: labelDispatch, carrier: 'SupplySphere Sandbox Freight' },
        { headers: { 'x-api-key': 'mock-shipping-token' } },
      ),
    {
      successMessage: 'Sandbox label generated',
      onSuccess: (result) => setLabel(result),
    },
  );

  async function downloadStock() {
    setDownloading(true);
    try {
      const csv = await api.get<string>('/integrations/exports/stock.csv');
      const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `supplysphere-stock-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (cause) {
      setImportError(errorMessage(cause));
    } finally {
      setDownloading(false);
    }
  }

  function downloadSample() {
    const blob = new Blob([SAMPLE_CSV], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = 'supplysphere-item-import-template.csv';
    anchor.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-6">
      <PageHeader
        title="Integrations"
        description="CSV item onboarding, stock export, supplier portal sync and the sandbox carrier label API. All outbound calls use bounded retries with timeouts and idempotency keys."
      />

      <div className="grid gap-6 xl:grid-cols-2">
        <Card>
          <CardHeader
            title="Bulk item import"
            description="Validate and upsert up to 2,000 items in a single transaction. Any invalid row rolls back the whole file."
            action={<Button size="sm" variant="ghost" icon="download" onClick={downloadSample}>Template</Button>}
          />
          <div className="space-y-3 p-4">
            <Field label="CSV file" htmlFor="csv" hint="Columns: sku, name, item_type, uom, category, standard_cost, reorder_point, safety_stock, lead_time_days, is_batch_tracked, requires_quality_check, barcode">
              <input
                id="csv"
                ref={fileRef}
                type="file"
                accept=".csv,text/csv"
                onChange={(event) => {
                  setImportError(null);
                  setImportResult(null);
                  setFile(event.target.files?.[0] ?? null);
                }}
                className="block w-full rounded-lg border border-ink-200 bg-white px-3 py-2 text-sm file:mr-3 file:rounded-md file:border-0 file:bg-ink-100 file:px-2.5 file:py-1 file:text-xs file:font-medium"
              />
            </Field>
            <div className="flex flex-wrap gap-2">
              <Button
                loading={upload.isPending}
                disabled={!file}
                onClick={() => file && upload.mutate(file)}
              >
                Import items
              </Button>
              <Button variant="secondary" icon="download" loading={downloading} onClick={() => void downloadStock()}>
                Export stock CSV
              </Button>
            </div>
            {upload.error ? <Alert tone="danger">{errorMessage(upload.error)}</Alert> : null}
            {importError ? <Alert tone="danger">{importError}</Alert> : null}
            {importResult ? (
              <Alert tone="success" title="Import complete">
                {importResult.created} created · {importResult.updated} updated · {importResult.total} rows processed.
              </Alert>
            ) : null}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Supplier portal sync"
            description="Calls the supplier sandbox over HTTP with a 3 second timeout, two retries and an idempotency key."
          />
          <div className="space-y-3 p-4">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Supplier" htmlFor="sync-supplier" className="min-w-52 flex-1">
                <Select id="sync-supplier" value={supplierId} onChange={(event) => setSupplierId(event.target.value)}>
                  <option value="">Select supplier…</option>
                  {reference.suppliers.map((supplier) => (
                    <option key={supplier.id} value={supplier.id}>{supplier.name}</option>
                  ))}
                </Select>
              </Field>
              <Button loading={sync.isPending} disabled={!supplierId} onClick={() => sync.mutate(supplierId)}>
                Sync now
              </Button>
            </div>
            {sync.error ? <Alert tone="danger">{errorMessage(sync.error)}</Alert> : null}
            {syncResult ? (
              <>
                <Alert tone="success" title="Sync complete">
                  {syncResult.syncedOrders} shared orders retrieved at {formatDate(syncResult.syncedAt)}.
                </Alert>
                <Table>
                  <thead>
                    <tr>
                      <Th>Order</Th>
                      <Th>Status</Th>
                      <Th align="right">Value</Th>
                      <Th>Expected</Th>
                    </tr>
                  </thead>
                  <tbody>
                    {syncResult.orders.length === 0 ? (
                      <Tr><Td colSpan={4} className="text-center text-sm text-ink-400">No shared orders for this supplier.</Td></Tr>
                    ) : (
                      syncResult.orders.map((order) => (
                        <Tr key={order.poNumber}>
                          <Td className="font-medium text-ink-900">{order.poNumber}</Td>
                          <Td><Badge tone="info">{order.status.replaceAll('_', ' ')}</Badge></Td>
                          <Td align="right">{formatCurrency(order.totalAmount, order.currency)}</Td>
                          <Td>{formatDate(order.expectedDate)}</Td>
                        </Tr>
                      ))
                    )}
                  </tbody>
                </Table>
              </>
            ) : null}
          </div>
        </Card>

        <Card>
          <CardHeader
            title="Sandbox carrier label"
            description="The same API the dispatch service calls when a dispatch ships. API key protected; returns a tracking number and label URL."
          />
          <div className="space-y-3 p-4">
            <div className="flex flex-wrap items-end gap-3">
              <Field label="Dispatch number" htmlFor="label-dispatch" className="min-w-52 flex-1">
                <Input id="label-dispatch" value={labelDispatch} onChange={(event) => setLabelDispatch(event.target.value)} />
              </Field>
              <Button loading={createLabel.isPending} onClick={() => createLabel.mutate(undefined as never)}>Request label</Button>
            </div>
            {createLabel.error ? <Alert tone="danger">{errorMessage(createLabel.error)}</Alert> : null}
            {label ? (
              <div className="rounded-lg border border-dashed border-ink-200 p-3 text-sm">
                <div className="flex items-center gap-2">
                  <Icon name="truck" size={18} className="text-brand-600" />
                  <p className="font-medium text-ink-900">{label.carrier}</p>
                  <Badge tone="success" dot>sandbox</Badge>
                </div>
                <p className="mt-2 font-mono text-xs text-ink-700">{label.trackingNumber}</p>
                <p className="mt-1 break-all text-xs text-ink-400">{label.labelUrl}</p>
              </div>
            ) : null}
          </div>
        </Card>

        <Card>
          <CardHeader title="Signed shipping webhook" description="POST /api/v1/integrations/webhooks/shipping — HMAC-SHA256 signature in x-webhook-signature" />
          <div className="space-y-3 p-4">
            <p className="text-sm text-ink-600">
              The carrier sandbox can push delivery events. Requests are verified with a timing-safe HMAC comparison against{' '}
              <code className="rounded bg-ink-100 px-1 py-0.5 font-mono text-[11px]">SHIPPING_WEBHOOK_SECRET</code>, then recorded in the audit trail.
            </p>
            <pre className="overflow-x-auto rounded-lg bg-ink-950 p-3 text-[11px] leading-relaxed text-ink-100">
{`curl -X POST http://localhost:4100/api/v1/integrations/webhooks/shipping \\
  -H "content-type: application/json" \\
  -H "x-webhook-signature: <hmac>" \\
  -d '{"dispatchNumber":"DSP-20261203-0001","event":"DELIVERED","occurredAt":"2026-12-03T10:00:00Z"}'`}
            </pre>
            <p className="text-xs text-ink-400">Invalid or stale signatures are rejected with 401; unknown dispatch numbers return 404 without leaking data.</p>
          </div>
        </Card>
      </div>

      <Card>
        <CardHeader title="Integration contract" description="Scheduled worker jobs and their triggers" />
        <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
          {[
            ['recalculate-stock-alerts', 'Queued after stock movements and adjustments to refresh low-stock alerts.'],
            ['sync-shipping-provider', 'Queued when a dispatch ships to reconcile carrier tracking.'],
            ['notify-material-reservation', 'Queued on work order release with the reserved component list.'],
            ['notify-quality-hold', 'Queued when production creates a new quality-held lot.'],
            ['notify-quality-result', 'Queued when an inspector records a verdict.'],
          ].map(([job, description]) => (
            <div key={job} className="rounded-lg border border-ink-100 p-3">
              <p className="font-mono text-xs font-medium text-ink-900">{job}</p>
              <p className="mt-1 text-xs text-ink-500">{description}</p>
            </div>
          ))}
        </div>
        <div className="border-t border-ink-100 px-4 py-3 text-xs text-ink-500">
          Jobs are executed by the BullMQ worker with per-job database tracking, exponential backoff and graceful shutdown.
        </div>
      </Card>
    </div>
  );
}
