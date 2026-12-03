'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction, useList, useReferenceData } from '@/lib/hooks';
import { cn, formatCurrency, formatDate, formatDateTime, formatNumber, titleCase } from '@/lib/format';
import type { Adjustment, Batch, LedgerEntry, StockBalance } from '@/lib/types';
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

type Tab = 'balances' | 'ledger' | 'batches' | 'adjustments';

const TRANSACTION_TYPES = ['PURCHASE_RECEIPT', 'PRODUCTION_ISSUE', 'PRODUCTION_OUTPUT', 'ADJUSTMENT', 'DISPATCH', 'RETURN'];

export default function InventoryPage() {
  const { user } = useAuth();
  const [tab, setTab] = useState<Tab>('balances');
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [lowStock, setLowStock] = useState(false);
  const [batchStatus, setBatchStatus] = useState('');
  const [ledgerType, setLedgerType] = useState('');
  const [adjustOpen, setAdjustOpen] = useState(false);
  const [adjustForm, setAdjustForm] = useState({ itemId: '', warehouseId: '', batchId: '', quantityDelta: '', reason: '' });
  const reference = useReferenceData();

  const balances = useList<StockBalance>(['inventory-balances'], '/inventory/balances', {
    page,
    pageSize: 25,
    q: search || undefined,
    warehouseId: warehouseId || undefined,
    lowStock: lowStock ? 'true' : undefined,
  }, tab === 'balances');

  const ledger = useList<LedgerEntry>(['inventory-ledger'], '/inventory/ledger', {
    page,
    pageSize: 25,
    warehouseId: warehouseId || undefined,
    transactionType: ledgerType || undefined,
  }, tab === 'ledger');

  const batches = useList<Batch>(['inventory-batches'], '/inventory/batches', {
    page,
    pageSize: 25,
    q: search || undefined,
    status: batchStatus || undefined,
  }, tab === 'batches');

  const adjustments = useList<Adjustment>(['inventory-adjustments'], '/inventory/adjustments', {
    page,
    pageSize: 25,
  }, tab === 'adjustments');

  const allBatches = useList<Batch>(['batch-options'], '/inventory/batches', { pageSize: 200 }, adjustOpen && Boolean(adjustForm.itemId));
  const itemBatches = useMemo(
    () => (allBatches.data?.data ?? []).filter((batch) => batch.itemId === adjustForm.itemId),
    [allBatches.data, adjustForm.itemId],
  );

  const createAdjustment = useAction(
    () =>
      api.post<Adjustment>('/inventory/adjustments', {
        itemId: adjustForm.itemId,
        warehouseId: adjustForm.warehouseId,
        batchId: adjustForm.batchId || null,
        quantityDelta: Number(adjustForm.quantityDelta),
        reason: adjustForm.reason,
      }),
    {
      successMessage: 'Adjustment requested — awaiting finance approval',
      invalidate: [['list', 'inventory-adjustments'], ['dashboard']],
      onSuccess: () => {
        setAdjustOpen(false);
        setAdjustForm({ itemId: '', warehouseId: '', batchId: '', quantityDelta: '', reason: '' });
      },
    },
  );

  const decide = useAction(
    ({ id, decision }: { id: string; decision: 'approve' | 'reject' }) =>
      api.post(`/inventory/adjustments/${id}/${decision}`),
    {
      successMessage: 'Adjustment decision recorded',
      invalidate: [['list', 'inventory-adjustments'], ['list', 'inventory-balances'], ['list', 'inventory-ledger'], ['dashboard']],
    },
  );

  const canAdjust = user?.role === 'WAREHOUSE_OPERATOR' || user?.role === 'PRODUCTION_PLANNER' || user?.role === 'ADMIN';
  const canApprove = user?.role === 'FINANCE_OFFICER' || user?.role === 'ADMIN';

  return (
    <div className="space-y-6">
      <PageHeader
        title="Inventory"
        description="Multi-warehouse stock balances, the immutable ledger, batch lots and adjustment workflow. Available quantity subtracts both quality holds and work order reservations."
        actions={
          canAdjust ? (
            <Button icon="plus" onClick={() => setAdjustOpen(true)}>Request adjustment</Button>
          ) : null
        }
      />

      <Card>
        <div className="px-4 pt-3">
          <Tabs
            value={tab}
            onChange={(value) => {
              setTab(value);
              setPage(1);
            }}
            tabs={[
              { value: 'balances', label: 'Balances' },
              { value: 'ledger', label: 'Stock ledger' },
              { value: 'batches', label: 'Batches & lots' },
              { value: 'adjustments', label: 'Adjustments' },
            ]}
          />
        </div>

        {tab === 'balances' ? (
          <>
            <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3">
              <div className="w-full max-w-xs">
                <SearchInput value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder="Search SKU, name or barcode" />
              </div>
              <Select value={warehouseId} onChange={(event) => { setWarehouseId(event.target.value); setPage(1); }} aria-label="Warehouse" className="max-w-52">
                <option value="">All warehouses</option>
                {reference.warehouses.map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
                ))}
              </Select>
              <label className="flex items-center gap-2 text-xs text-ink-600">
                <input type="checkbox" checked={lowStock} onChange={(event) => { setLowStock(event.target.checked); setPage(1); }} />
                Only below reorder point
              </label>
            </div>
            <QueryState isLoading={balances.isLoading} error={balances.error} isEmpty={!balances.data?.data.length} onRetry={() => void balances.refetch()}>
              <Table>
                <thead>
                  <tr>
                    <Th>Item</Th>
                    <Th>Warehouse</Th>
                    <Th align="right">On hand</Th>
                    <Th align="right">Held</Th>
                    <Th align="right">Reserved</Th>
                    <Th align="right">Available</Th>
                    <Th align="right">Value</Th>
                    <Th>Status</Th>
                  </tr>
                </thead>
                <tbody>
                  {(balances.data?.data ?? []).map((row) => (
                    <Tr key={`${row.itemId}-${row.warehouseId}`}>
                      <Td>
                        <p className="font-medium text-ink-900">{row.name}</p>
                        <p className="font-mono text-[11px] text-ink-400">{row.sku}</p>
                      </Td>
                      <Td>{row.warehouseName}</Td>
                      <Td align="right">{formatNumber(row.onHand)} {row.uom}</Td>
                      <Td align="right">{row.heldQty ? <span className="text-amber-700">{formatNumber(row.heldQty)}</span> : '—'}</Td>
                      <Td align="right">{row.reservedQty ? <span className="text-sky-700">{formatNumber(row.reservedQty)}</span> : '—'}</Td>
                      <Td align="right" className="font-medium">{formatNumber(row.available)}</Td>
                      <Td align="right">{formatCurrency(row.onHand * row.standardCost)}</Td>
                      <Td>
                        {row.belowReorder ? <Badge tone="warning">Below reorder</Badge> : <Badge tone="success">Healthy</Badge>}
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
              <Pagination meta={balances.data?.meta} onPage={setPage} />
            </QueryState>
          </>
        ) : null}

        {tab === 'ledger' ? (
          <>
            <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3">
              <Select value={warehouseId} onChange={(event) => { setWarehouseId(event.target.value); setPage(1); }} aria-label="Warehouse" className="max-w-52">
                <option value="">All warehouses</option>
                {reference.warehouses.map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
                ))}
              </Select>
              <Select value={ledgerType} onChange={(event) => { setLedgerType(event.target.value); setPage(1); }} aria-label="Transaction type" className="max-w-52">
                <option value="">All transaction types</option>
                {TRANSACTION_TYPES.map((type) => (
                  <option key={type} value={type}>{titleCase(type)}</option>
                ))}
              </Select>
              <p className="ml-auto text-xs text-ink-500">{formatNumber(Number(ledger.data?.meta?.total ?? 0), 0)} entries</p>
            </div>
            <QueryState isLoading={ledger.isLoading} error={ledger.error} isEmpty={!ledger.data?.data.length} onRetry={() => void ledger.refetch()}>
              <Table>
                <thead>
                  <tr>
                    <Th>When</Th>
                    <Th>Item</Th>
                    <Th>Type</Th>
                    <Th align="right">Quantity</Th>
                    <Th>Warehouse</Th>
                    <Th>Batch</Th>
                    <Th>Reference</Th>
                    <Th>Actor</Th>
                  </tr>
                </thead>
                <tbody>
                  {(ledger.data?.data ?? []).map((entry) => (
                    <Tr key={entry.id}>
                      <Td className="whitespace-nowrap text-xs">{formatDateTime(entry.createdAt)}</Td>
                      <Td>
                        <p className="font-medium text-ink-900">{entry.itemName}</p>
                        <p className="font-mono text-[11px] text-ink-400">{entry.sku}</p>
                      </Td>
                      <Td><Badge tone={entry.quantity >= 0 ? 'success' : 'danger'}>{titleCase(entry.transactionType)}</Badge></Td>
                      <Td align="right" className={cn('font-medium', entry.quantity >= 0 ? 'text-emerald-700' : 'text-rose-700')}>
                        {entry.quantity > 0 ? '+' : ''}{formatNumber(entry.quantity)} {entry.uom}
                      </Td>
                      <Td>{entry.warehouseName}</Td>
                      <Td className="font-mono text-[11px]">{entry.batchNumber ?? '—'}</Td>
                      <Td className="text-xs">{entry.referenceNumber ?? entry.referenceType}</Td>
                      <Td className="text-xs">{entry.actorName ?? 'System'}</Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
              <Pagination meta={ledger.data?.meta} onPage={setPage} />
            </QueryState>
          </>
        ) : null}

        {tab === 'batches' ? (
          <>
            <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3">
              <div className="w-full max-w-xs">
                <SearchInput value={search} onChange={(value) => { setSearch(value); setPage(1); }} placeholder="Search batch, SKU or item" />
              </div>
              <Select value={batchStatus} onChange={(event) => { setBatchStatus(event.target.value); setPage(1); }} aria-label="Batch status" className="max-w-48">
                <option value="">All batch statuses</option>
                {['AVAILABLE', 'QUALITY_HOLD', 'RELEASED', 'CONSUMED', 'REJECTED'].map((status) => (
                  <option key={status} value={status}>{titleCase(status)}</option>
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
                    <Th>Manufactured</Th>
                    <Th>Expires</Th>
                    <Th>Source</Th>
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
                      <Td className="max-w-40 truncate">{batch.supplierName ?? '—'}</Td>
                      <Td>{formatDate(batch.manufactureDate)}</Td>
                      <Td>{formatDate(batch.expiryDate)}</Td>
                      <Td className="text-xs">{titleCase(batch.sourceType)}</Td>
                      <Td align="right">
                        <Link href={`/inventory/traceability/${batch.id}`} className="text-xs font-medium text-brand-700 hover:underline">
                          Trace
                        </Link>
                      </Td>
                    </Tr>
                  ))}
                </tbody>
              </Table>
              <Pagination meta={batches.data?.meta} onPage={setPage} />
            </QueryState>
          </>
        ) : null}

        {tab === 'adjustments' ? (
          <QueryState isLoading={adjustments.isLoading} error={adjustments.error} isEmpty={!adjustments.data?.data.length} onRetry={() => void adjustments.refetch()}>
            <Table>
              <thead>
                <tr>
                  <Th>Adjustment</Th>
                  <Th>Item</Th>
                  <Th>Warehouse</Th>
                  <Th align="right">Delta</Th>
                  <Th>Reason</Th>
                  <Th>Requested by</Th>
                  <Th>Status</Th>
                  <Th />
                </tr>
              </thead>
              <tbody>
                {(adjustments.data?.data ?? []).map((adjustment) => (
                  <Tr key={adjustment.id}>
                    <Td className="font-mono text-xs font-medium text-ink-900">{adjustment.adjustmentNumber}</Td>
                    <Td>
                      <p className="font-medium text-ink-900">{adjustment.itemName}</p>
                      <p className="font-mono text-[11px] text-ink-400">{adjustment.sku}</p>
                    </Td>
                    <Td>{adjustment.warehouseName}</Td>
                    <Td align="right" className={cn('font-medium', adjustment.quantityDelta >= 0 ? 'text-emerald-700' : 'text-rose-700')}>
                      {adjustment.quantityDelta > 0 ? '+' : ''}{formatNumber(adjustment.quantityDelta)} {adjustment.uom}
                    </Td>
                    <Td className="max-w-64 truncate text-xs">{adjustment.reason}</Td>
                    <Td>{adjustment.requestedByName}</Td>
                    <Td><StatusBadge status={adjustment.status} /></Td>
                    <Td align="right">
                      {adjustment.status === 'PENDING' && canApprove ? (
                        <div className="flex justify-end gap-1">
                          <Button size="sm" variant="success" loading={decide.isPending} onClick={() => decide.mutate({ id: adjustment.id, decision: 'approve' })}>
                            Approve
                          </Button>
                          <Button size="sm" variant="danger" onClick={() => decide.mutate({ id: adjustment.id, decision: 'reject' })}>
                            Reject
                          </Button>
                        </div>
                      ) : (
                        <span className="text-xs text-ink-400">{adjustment.approvedByName ?? '—'}</span>
                      )}
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
            <Pagination meta={adjustments.data?.meta} onPage={setPage} />
          </QueryState>
        ) : null}
      </Card>

      <Modal
        open={adjustOpen}
        onClose={() => setAdjustOpen(false)}
        title="Request stock adjustment"
        description="Adjustments need a distinct finance approver. Negative adjustments to batch-tracked items must reference a lot."
        footer={
          <>
            <Button variant="secondary" onClick={() => setAdjustOpen(false)}>Cancel</Button>
            <Button loading={createAdjustment.isPending} onClick={() => createAdjustment.mutate(undefined as never)}>
              Submit request
            </Button>
          </>
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Item" htmlFor="adj-item" required>
            <Select id="adj-item" value={adjustForm.itemId} onChange={(event) => setAdjustForm((form) => ({ ...form, itemId: event.target.value, batchId: '' }))}>
              <option value="">Select item…</option>
              {reference.items.map((item) => (
                <option key={item.id} value={item.id}>{item.sku} · {item.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Warehouse" htmlFor="adj-wh" required>
            <Select id="adj-wh" value={adjustForm.warehouseId} onChange={(event) => setAdjustForm((form) => ({ ...form, warehouseId: event.target.value }))}>
              <option value="">Select warehouse…</option>
              {reference.warehouses.map((warehouse) => (
                <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
              ))}
            </Select>
          </Field>
          <Field label="Batch (required for negative)" htmlFor="adj-batch">
            <Select id="adj-batch" value={adjustForm.batchId} onChange={(event) => setAdjustForm((form) => ({ ...form, batchId: event.target.value }))}>
              <option value="">No batch</option>
              {itemBatches.map((batch) => (
                <option key={batch.id} value={batch.id}>{batch.batchNumber} · {formatNumber(batch.quantityOnHand)} {batch.uom}</option>
              ))}
            </Select>
          </Field>
          <Field label="Quantity delta" htmlFor="adj-delta" required hint="Use a negative number to reduce stock">
            <Input id="adj-delta" type="number" step="0.01" value={adjustForm.quantityDelta} onChange={(event) => setAdjustForm((form) => ({ ...form, quantityDelta: event.target.value }))} placeholder="-5" />
          </Field>
          <Field label="Reason" htmlFor="adj-reason" required className="sm:col-span-2">
            <Textarea id="adj-reason" rows={2} value={adjustForm.reason} onChange={(event) => setAdjustForm((form) => ({ ...form, reason: event.target.value }))} placeholder="Cycle count variance, damaged goods…" />
          </Field>
          <div className="sm:col-span-2">
            <Alert tone="info">
              The non-negative stock trigger runs on approval. A rejected request never touches the ledger.
            </Alert>
          </div>
        </div>
      </Modal>
    </div>
  );
}
