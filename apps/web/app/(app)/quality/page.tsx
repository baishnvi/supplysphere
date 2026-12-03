'use client';

import { useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction, useDetail, useList } from '@/lib/hooks';
import { formatDateTime, formatNumber, titleCase } from '@/lib/format';
import type { Batch, GoodsReceipt, QualityInspection } from '@/lib/types';
import {
  Alert,
  Badge,
  Button,
  Card,
  Field,
  Input,
  Modal,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Select,
  StatusBadge,
  Table,
  Tabs,
  Td,
  Textarea,
  Th,
  Tr,
} from '@/components/ui';

type Tab = 'inspections' | 'batches';

const CHECKLIST_KEYS = ['visual', 'dimensions', 'functional', 'packaging'];

export default function QualityPage() {
  const { user } = useAuth();
  const canInspect = user?.role === 'QUALITY_INSPECTOR' || user?.role === 'ADMIN';
  const [tab, setTab] = useState<Tab>('inspections');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('PENDING');
  const [referenceType, setReferenceType] = useState('');
  const [batchStatus, setBatchStatus] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [receiptId, setReceiptId] = useState('');
  const [receiptBatchId, setReceiptBatchId] = useState('');
  const [notes, setNotes] = useState('');
  const [checklist, setChecklist] = useState<Record<string, string>>({
    visual: 'pass',
    dimensions: 'pass',
    functional: 'pass',
    packaging: 'pass',
  });
  const [holdBatch, setHoldBatch] = useState<Batch | null>(null);
  const [holdReason, setHoldReason] = useState('');

  const inspectionParams = useMemo(
    () => ({ page, pageSize: 15, q: search || undefined, status: status || undefined, referenceType: referenceType || undefined }),
    [page, search, status, referenceType],
  );
  const inspections = useList<QualityInspection>(['quality-inspections'], '/quality/inspections', inspectionParams, tab === 'inspections');
  const batches = useList<Batch>(['quality-batches'], '/inventory/batches', {
    page,
    pageSize: 15,
    q: search || undefined,
    status: batchStatus || undefined,
  }, tab === 'batches');

  const selected = useDetail<QualityInspection>(['quality-inspection', selectedId], selectedId ? `/quality/inspections/${selectedId}` : null);

  const postedReceipts = useList<GoodsReceipt>(['quality-receipts'], '/goods-receipts', { pageSize: 100 }, createOpen);
  const receiptDetail = useDetail<GoodsReceipt>(['quality-receipt-detail', receiptId], receiptId ? `/goods-receipts/${receiptId}` : null);

  const complete = useAction(
    ({ id, verdict, note, checks }: { id: string; verdict: 'PASSED' | 'FAILED' | 'CONDITIONAL'; note: string; checks: Record<string, string> }) =>
      api.post<QualityInspection>(`/quality/inspections/${id}/complete`, {
        status: verdict,
        notes: note || null,
        checklist: checks,
      }),
    {
      successMessage: 'Inspection recorded — batch status updated',
      invalidate: [['list', 'quality-inspections'], ['detail', 'quality-inspection'], ['list', 'quality-batches'], ['list', 'inventory-batches'], ['dashboard']],
      onSuccess: () => setSelectedId(null),
    },
  );

  const createInspection = useAction(
    () =>
      api.post<QualityInspection>('/quality/inspections', {
        referenceType: 'GOODS_RECEIPT',
        referenceId: receiptId,
        batchId: receiptBatchId,
        notes: notes || null,
        checklist: CHECKLIST_KEYS.reduce<Record<string, string>>((acc, key) => ({ ...acc, [key]: 'pending' }), {}),
      }),
    {
      successMessage: 'Inspection requested',
      invalidate: [['list', 'quality-inspections'], ['dashboard']],
      onSuccess: () => {
        setCreateOpen(false);
        setReceiptId('');
        setReceiptBatchId('');
        setNotes('');
      },
    },
  );

  const batchAction = useAction(
    ({ id, action, reason }: { id: string; action: 'hold' | 'release'; reason?: string }) =>
      api.post(`/quality/batches/${id}/${action}`, action === 'hold' ? { reason } : {}),
    {
      successMessage: 'Batch status updated',
      invalidate: [['list', 'quality-batches'], ['list', 'inventory-batches'], ['list', 'quality-inspections']],
      onSuccess: () => {
        setHoldBatch(null);
        setHoldReason('');
      },
    },
  );

  const current = selected.data;
  const receiptBatches = (receiptDetail.data?.lines ?? []).filter((line) => line.batchId);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Quality"
        description="Incoming and production lots are held until inspected. Passing releases the batch for dispatch; failing rejects it and blocks customer shipment."
        actions={
          canInspect ? (
            <Button icon="plus" onClick={() => setCreateOpen(true)}>Request inspection</Button>
          ) : null
        }
      />

      <Card>
        <div className="px-4 pt-3">
          <Tabs
            value={tab}
            onChange={(value) => { setTab(value); setPage(1); }}
            tabs={[
              { value: 'inspections', label: 'Inspections' },
              { value: 'batches', label: 'Batch holds' },
            ]}
          />
        </div>

        {tab === 'inspections' ? (
          <>
            <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3">
              <div className="w-full max-w-xs">
                <SearchInput value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder="Search inspection, batch or item" />
              </div>
              <Select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }} aria-label="Status" className="max-w-40">
                <option value="">All statuses</option>
                {['PENDING', 'PASSED', 'FAILED', 'CONDITIONAL'].map((value) => (
                  <option key={value} value={value}>{titleCase(value)}</option>
                ))}
              </Select>
              <Select value={referenceType} onChange={(event) => { setReferenceType(event.target.value); setPage(1); }} aria-label="Reference type" className="max-w-48">
                <option value="">All sources</option>
                <option value="GOODS_RECEIPT">Goods receipt</option>
                <option value="PRODUCTION_BATCH">Production batch</option>
              </Select>
            </div>

            <QueryState isLoading={inspections.isLoading} error={inspections.error} isEmpty={!inspections.data?.data.length} onRetry={() => void inspections.refetch()}>
              <Table>
                <thead>
                  <tr>
                    <Th>Inspection</Th>
                    <Th>Item</Th>
                    <Th>Batch</Th>
                    <Th>Source</Th>
                    <Th>Status</Th>
                    <Th>Disposition</Th>
                    <Th>Requested</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {(inspections.data?.data ?? []).map((inspection) => (
                    <Tr key={inspection.id}>
                      <Td className="font-mono text-xs font-medium text-ink-900">{inspection.inspectionNumber}</Td>
                      <Td>
                        <p className="font-medium text-ink-900">{inspection.itemName}</p>
                        <p className="font-mono text-[11px] text-ink-400">{inspection.sku}</p>
                      </Td>
                      <Td className="font-mono text-xs">{inspection.batchNumber}</Td>
                      <Td className="text-xs">{inspection.referenceType === 'PRODUCTION_BATCH' ? `WO ${inspection.woNumber ?? ''}` : 'Goods receipt'}</Td>
                      <Td><StatusBadge status={inspection.status} /></Td>
                      <Td><Badge tone={inspection.disposition === 'RELEASE' ? 'success' : inspection.disposition === 'REJECT' ? 'danger' : 'warning'}>{titleCase(inspection.disposition)}</Badge></Td>
                      <Td className="text-xs">{formatDateTime(inspection.createdAt)}</Td>
                      <Td align="right">
                        <Button size="sm" variant="secondary" onClick={() => setSelectedId(inspection.id)}>
                          {inspection.status === 'PENDING' && canInspect ? 'Inspect' : 'View'}
                        </Button>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
              <Pagination meta={inspections.data?.meta} onPage={setPage} />
            </QueryState>
          </>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3">
              <div className="w-full max-w-xs">
                <SearchInput value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder="Search batch, SKU or item" />
              </div>
              <Select value={batchStatus} onChange={(event) => { setBatchStatus(event.target.value); setPage(1); }} aria-label="Batch status" className="max-w-48">
                <option value="">All batch statuses</option>
                {['AVAILABLE', 'QUALITY_HOLD', 'RELEASED', 'CONSUMED', 'REJECTED'].map((value) => (
                  <option key={value} value={value}>{titleCase(value)}</option>
                ))}
              </Select>
            </div>
            <QueryState isLoading={batches.isLoading} error={batches.error} isEmpty={!batches.data?.data.length} onRetry={() => void batches.refetch()}>
              <Table>
                <thead>
                  <tr>
                    <Th>Batch</Th>
                    <Th>Item</Th>
                    <Th>Status</Th>
                    <Th align="right">On hand</Th>
                    <Th>Supplier</Th>
                    <Th />
                  </tr>
                </thead>
                <tbody>
                  {(batches.data?.data ?? []).map((batch) => (
                    <Tr key={batch.id}>
                      <Td className="font-mono text-xs font-medium text-ink-900">{batch.batchNumber}</Td>
                      <Td>
                        <p className="font-medium text-ink-900">{batch.itemName}</p>
                        <p className="font-mono text-[11px] text-ink-400">{batch.sku}</p>
                      </Td>
                      <Td><StatusBadge status={batch.status} /></Td>
                      <Td align="right">{formatNumber(batch.quantityOnHand)} {batch.uom}</Td>
                      <Td>{batch.supplierName ?? '—'}</Td>
                      <Td align="right">
                        {canInspect && batch.status !== 'CONSUMED' ? (
                          <div className="flex justify-end gap-1">
                            {batch.status !== 'RELEASED' ? (
                              <Button size="sm" variant="success" loading={batchAction.isPending} onClick={() => batchAction.mutate({ id: batch.id, action: 'release' })}>
                                Release
                              </Button>
                            ) : null}
                            {batch.status !== 'QUALITY_HOLD' ? (
                              <Button size="sm" variant="secondary" onClick={() => { setHoldBatch(batch); setHoldReason(''); }}>
                                Hold
                              </Button>
                            ) : null}
                          </div>
                        ) : null}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
              <Pagination meta={batches.data?.meta} onPage={setPage} />
            </QueryState>
          </>
        )}
      </Card>

      <Modal
        open={Boolean(selectedId)}
        onClose={() => setSelectedId(null)}
        title={current ? current.inspectionNumber : 'Quality inspection'}
        description={current ? `${current.itemName} · batch ${current.batchNumber}` : undefined}
        size="lg"
        footer={
          current ? (
            <Button size="sm" variant="secondary" onClick={() => setSelectedId(null)}>Close</Button>
          ) : null
        }
      >
        {selected.isLoading ? (
          <p className="py-8 text-center text-sm text-ink-500">Loading inspection…</p>
        ) : current ? (
          <InspectionPanel
            inspection={current}
            canInspect={canInspect}
            pending={complete.isPending}
            onComplete={(verdict, note, checks) => complete.mutate({ id: current.id, verdict, note, checks })}
          />
        ) : null}
      </Modal>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Request quality inspection"
        description="Inspections are normally created automatically when a receipt is posted or a work order is completed. Use this for a manual re-inspection request against a received batch."
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button
              loading={createInspection.isPending}
              disabled={!receiptId || !receiptBatchId}
              onClick={() => createInspection.mutate(undefined as never)}
            >
              Request inspection
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Posted goods receipt" htmlFor="qi-receipt" required>
            <Select id="qi-receipt" value={receiptId} onChange={(event) => { setReceiptId(event.target.value); setReceiptBatchId(''); }}>
              <option value="">Select receipt…</option>
              {(postedReceipts.data?.data ?? []).filter((receipt) => receipt.status === 'POSTED').map((receipt) => (
                <option key={receipt.id} value={receipt.id}>{receipt.receiptNumber} · {receipt.supplierName}</option>
              ))}
            </Select>
          </Field>
          <Field label="Batch" htmlFor="qi-batch" required>
            <Select id="qi-batch" value={receiptBatchId} onChange={(event) => setReceiptBatchId(event.target.value)}>
              <option value="">Select batch…</option>
              {receiptBatches.map((line) => (
                <option key={line.batchId ?? line.id} value={line.batchId ?? ''}>{line.batchNumber} · {line.itemName}</option>
              ))}
            </Select>
          </Field>
          <Field label="Notes" htmlFor="qi-notes">
            <Textarea id="qi-notes" rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />
          </Field>
          <Alert tone="info">The chosen batch is placed on quality hold while the inspection is pending.</Alert>
        </div>
      </Modal>

      <Modal
        open={Boolean(holdBatch)}
        onClose={() => setHoldBatch(null)}
        title={`Place ${holdBatch?.batchNumber ?? 'batch'} on hold`}
        description="Held stock is removed from available quantity immediately and cannot be reserved or dispatched."
        footer={
          <>
            <Button variant="secondary" onClick={() => setHoldBatch(null)}>Cancel</Button>
            <Button
              variant="danger"
              disabled={holdReason.trim().length < 3}
              loading={batchAction.isPending}
              onClick={() => holdBatch && batchAction.mutate({ id: holdBatch.id, action: 'hold', reason: holdReason })}
            >
              Confirm hold
            </Button>
          </>
        }
      >
        <Field label="Reason" htmlFor="hold-reason" required>
          <Textarea id="hold-reason" rows={3} value={holdReason} onChange={(event) => setHoldReason(event.target.value)} placeholder="Suspected contamination in incoming lot…" />
        </Field>
      </Modal>
    </div>
  );
}

function InspectionPanel({
  inspection,
  canInspect,
  pending,
  onComplete,
}: {
  inspection: QualityInspection;
  canInspect: boolean;
  pending: boolean;
  onComplete: (verdict: 'PASSED' | 'FAILED' | 'CONDITIONAL', note: string, checks: Record<string, string>) => void;
}) {
  const [verdict, setVerdict] = useState<'PASSED' | 'FAILED' | 'CONDITIONAL'>('PASSED');
  const [note, setNote] = useState(inspection.notes ?? '');
  const [checks, setChecks] = useState<Record<string, string>>(() => {
    const source = inspection.checklist ?? {};
    return CHECKLIST_KEYS.reduce<Record<string, string>>((acc, key) => {
      const value = source[key];
      acc[key] = typeof value === 'string' ? value : value === true ? 'pass' : value === false ? 'fail' : 'pending';
      return acc;
    }, {});
  });
  const isPending = inspection.status === 'PENDING';

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <Info label="Status" value={<StatusBadge status={inspection.status} />} />
        <Info label="Batch status" value={<StatusBadge status={inspection.batchStatus} />} />
        <Info label="Disposition" value={titleCase(inspection.disposition)} />
      </div>

      {isPending && canInspect ? (
        <>
          <div className="rounded-lg border border-ink-100 p-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-500">Checklist</p>
            <div className="space-y-2">
              {CHECKLIST_KEYS.map((key) => (
                <div key={key} className="flex items-center justify-between gap-3">
                  <label htmlFor={`check-${key}`} className="text-sm capitalize text-ink-700">{key}</label>
                  <Select
                    id={`check-${key}`}
                    value={checks[key]}
                    onChange={(event) => setChecks((current) => ({ ...current, [key]: event.target.value }))}
                    className="max-w-32"
                  >
                    <option value="pending">Pending</option>
                    <option value="pass">Pass</option>
                    <option value="fail">Fail</option>
                    <option value="n/a">N/A</option>
                  </Select>
                </div>
              ))}
            </div>
          </div>

          <Field label="Verdict" htmlFor="verdict">
            <Select id="verdict" value={verdict} onChange={(event) => setVerdict(event.target.value as typeof verdict)}>
              <option value="PASSED">Passed — release batch</option>
              <option value="CONDITIONAL">Conditional — keep on hold</option>
              <option value="FAILED">Failed — reject batch</option>
            </Select>
          </Field>
          <Field label="Inspector notes" htmlFor="qi-complete-notes">
            <Textarea id="qi-complete-notes" rows={3} value={note} onChange={(event) => setNote(event.target.value)} />
          </Field>
          <Alert tone={verdict === 'PASSED' ? 'success' : verdict === 'FAILED' ? 'danger' : 'warning'}>
            {verdict === 'PASSED'
              ? 'The batch becomes RELEASED and can be dispatched.'
              : verdict === 'FAILED'
                ? 'The batch becomes REJECTED. Dispatch is permanently blocked for this lot.'
                : 'The batch stays on quality hold and remains unavailable.'}
          </Alert>
          <div className="flex justify-end gap-2">
            <Button
              variant={verdict === 'FAILED' ? 'danger' : verdict === 'PASSED' ? 'success' : 'primary'}
              loading={pending}
              onClick={() => onComplete(verdict, note, checks)}
            >
              Record result
            </Button>
          </div>
        </>
      ) : (
        <>
          {inspection.notes ? <Alert tone="info" title="Notes">{inspection.notes}</Alert> : null}
          <div className="rounded-lg border border-ink-100">
            <Table>
              <thead>
                <tr>
                  <Th>Check</Th>
                  <Th>Result</Th>
                </tr>
              </thead>
              <tbody>
                {CHECKLIST_KEYS.map((key) => (
                  <Tr key={key}>
                    <Td className="capitalize">{key}</Td>
                    <Td><StatusBadge status={String((inspection.checklist ?? {})[key] ?? 'PENDING').toUpperCase()} /></Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </div>
          <p className="text-xs text-ink-500">
            Inspected by {inspection.inspectorName ?? '—'} on {formatDateTime(inspection.inspectedAt)}
          </p>
        </>
      )}
    </div>
  );
}

function Info({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-ink-100 px-3 py-2">
      <p className="text-[10px] font-medium uppercase tracking-wide text-ink-400">{label}</p>
      <div className="mt-0.5 text-sm text-ink-800">{value}</div>
    </div>
  );
}
