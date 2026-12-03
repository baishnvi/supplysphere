'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useAuth } from '@/lib/auth';
import { useAction, useDetail, useList, useReferenceData } from '@/lib/hooks';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';
import type { GoodsReceipt, PurchaseOrder } from '@/lib/types';
import {
  Alert,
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
  Td,
  Textarea,
  Th,
  Tr,
} from '@/components/ui';

interface ReceiptDraftLine {
  poLineId: string;
  sku: string;
  itemName: string;
  remaining: number;
  uom: string;
  unitPrice: number;
  quantity: string;
  unitCost: string;
  batchNumber: string;
  manufactureDate: string;
  expiryDate: string;
}

export default function GoodsReceiptsPage() {
  const { user } = useAuth();
  const canReceive = user?.role === 'WAREHOUSE_OPERATOR' || user?.role === 'PROCUREMENT_OFFICER' || user?.role === 'ADMIN';
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [detailId, setDetailId] = useState<string | null>(null);
  const [createOpen, setCreateOpen] = useState(false);
  const [selectedPo, setSelectedPo] = useState('');
  const [warehouseId, setWarehouseId] = useState('');
  const [notes, setNotes] = useState('');
  const [draftLines, setDraftLines] = useState<ReceiptDraftLine[]>([]);

  const reference = useReferenceData();
  const params = useMemo(() => ({ page, pageSize: 15, q: search || undefined }), [page, search]);
  const list = useList<GoodsReceipt>(['goods-receipts'], '/goods-receipts', params);
  const detail = useDetail<GoodsReceipt>(['goods-receipt', detailId], detailId ? `/goods-receipts/${detailId}` : null);

  const approved = useList<PurchaseOrder>(['po-options-approved'], '/purchase-orders', { status: 'APPROVED', pageSize: 100 }, createOpen);
  const partial = useList<PurchaseOrder>(['po-options-partial'], '/purchase-orders', { status: 'PARTIALLY_RECEIVED', pageSize: 100 }, createOpen);
  const poOptions = [...(approved.data?.data ?? []), ...(partial.data?.data ?? [])];

  const poDetail = useDetail<PurchaseOrder>(['po-for-receipt', selectedPo], selectedPo ? `/purchase-orders/${selectedPo}` : null);

  useEffect(() => {
    if (!poDetail.data?.lines) {
      setDraftLines([]);
      return;
    }
    setDraftLines(
      poDetail.data.lines.map((line) => {
        const remaining = Math.max(0, line.orderedQty - line.receivedQty);
        return {
          poLineId: line.id,
          sku: line.sku,
          itemName: line.itemName,
          remaining,
          uom: line.uom,
          unitPrice: line.unitPrice,
          quantity: remaining ? String(remaining) : '',
          unitCost: String(line.unitPrice),
          batchNumber: '',
          manufactureDate: '',
          expiryDate: '',
        };
      }),
    );
  }, [poDetail.data]);

  const create = useAction(
    () => {
      if (!selectedPo) throw new Error('Select an approved purchase order');
      if (!warehouseId) throw new Error('Select the receiving warehouse');
      const lines = draftLines
        .filter((line) => Number(line.quantity) > 0)
        .map((line) => ({
          poLineId: line.poLineId,
          quantity: Number(line.quantity),
          uom: line.uom,
          unitCost: Number(line.unitCost),
          batchNumber: line.batchNumber || undefined,
          manufactureDate: line.manufactureDate || undefined,
          expiryDate: line.expiryDate || undefined,
        }));
      if (lines.length === 0) throw new Error('Enter a quantity for at least one line');
      return api.post<GoodsReceipt>('/goods-receipts', {
        poId: selectedPo,
        warehouseId,
        notes: notes || undefined,
        lines,
        idempotencyKey: crypto.randomUUID(),
      });
    },
    {
      successMessage: 'Goods receipt created as a draft',
      invalidate: [['list', 'goods-receipts'], ['dashboard']],
      onSuccess: (receipt) => {
        setCreateOpen(false);
        setSelectedPo('');
        setWarehouseId('');
        setNotes('');
        setDraftLines([]);
        setDetailId(receipt.id);
      },
    },
  );

  const post = useAction(
    (id: string) => api.post<GoodsReceipt>(`/goods-receipts/${id}/post`),
    {
      successMessage: 'Receipt posted — stock ledger updated',
      invalidate: [['list', 'goods-receipts'], ['detail', 'goods-receipt'], ['list', 'inventory'], ['list', 'batches'], ['dashboard']],
    },
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title="Goods receipts"
        description="Receive against approved purchase orders. Posting writes batches and stock ledger entries inside one transaction."
        actions={
          canReceive ? (
            <Button icon="plus" onClick={() => setCreateOpen(true)}>
              Receive goods
            </Button>
          ) : null
        }
      />

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3">
          <div className="w-full max-w-xs">
            <SearchInput
              value={search}
              onChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
              placeholder="Search receipt or order"
            />
          </div>
          <p className="ml-auto text-xs text-ink-500">{formatNumber(Number(list.data?.meta?.total ?? 0), 0)} receipts</p>
        </div>

        <QueryState
          isLoading={list.isLoading}
          error={list.error}
          isEmpty={!list.data?.data.length}
          empty={<p className="px-4 py-12 text-center text-sm text-ink-500">No goods receipts yet.</p>}
          onRetry={() => void list.refetch()}
        >
          <Table>
            <thead>
              <tr>
                <Th>Receipt</Th>
                <Th>Purchase order</Th>
                <Th>Supplier</Th>
                <Th>Warehouse</Th>
                <Th>Status</Th>
                <Th align="right">Lines</Th>
                <Th>Received</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {(list.data?.data ?? []).map((receipt) => (
                <Tr key={receipt.id}>
                  <Td className="font-medium text-ink-900">{receipt.receiptNumber}</Td>
                  <Td>{receipt.poNumber}</Td>
                  <Td className="max-w-44 truncate">{receipt.supplierName}</Td>
                  <Td>{receipt.warehouseName}</Td>
                  <Td><StatusBadge status={receipt.status} /></Td>
                  <Td align="right">{receipt.lineCount ?? 0}</Td>
                  <Td>{formatDate(receipt.receivedAt)}</Td>
                  <Td align="right">
                    <Button size="sm" variant="secondary" onClick={() => setDetailId(receipt.id)}>Open</Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          <Pagination meta={list.data?.meta} onPage={setPage} />
        </QueryState>
      </Card>

      <Modal
        open={createOpen}
        onClose={() => setCreateOpen(false)}
        title="Receive goods"
        description="Quantities are validated against the ordered quantity with a 5% over-receipt tolerance. Batch-tracked items create a lot that starts on quality hold if inspection is required."
        size="xl"
        footer={
          <>
            <Button variant="secondary" onClick={() => setCreateOpen(false)}>Cancel</Button>
            <Button loading={create.isPending} onClick={() => create.mutate(undefined as never)}>
              Create draft receipt
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Purchase order" htmlFor="po" required>
              <Select
                id="po"
                value={selectedPo}
                onChange={(event) => setSelectedPo(event.target.value)}
              >
                <option value="">Select approved order…</option>
                {poOptions.map((po) => (
                  <option key={po.id} value={po.id}>
                    {po.poNumber} · {po.supplierName} · {formatCurrency(po.totalAmount, po.currency)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Receiving warehouse" htmlFor="warehouse" required>
              <Select
                id="warehouse"
                value={warehouseId}
                onChange={(event) => setWarehouseId(event.target.value)}
              >
                <option value="">Select warehouse…</option>
                {reference.warehouses.map((warehouse) => (
                  <option key={warehouse.id} value={warehouse.id}>{warehouse.name}</option>
                ))}
              </Select>
            </Field>
          </div>

          {poDetail.isLoading ? (
            <p className="py-6 text-center text-sm text-ink-500">Loading order lines…</p>
          ) : poDetail.error ? (
            <Alert tone="danger">{(poDetail.error as Error).message}</Alert>
          ) : draftLines.length > 0 ? (
            <div className="space-y-3">
              {draftLines.map((line, index) => (
                <div key={line.poLineId} className="rounded-lg border border-ink-100 bg-ink-50/40 p-3">
                  <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="text-sm font-medium text-ink-900">{line.itemName}</p>
                      <p className="font-mono text-[11px] text-ink-400">
                        {line.sku} · remaining {formatNumber(line.remaining)} {line.uom}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setDraftLines((current) =>
                          current.map((row, rowIndex) =>
                            rowIndex === index ? { ...row, quantity: '', batchNumber: '' } : row,
                          ),
                        );
                      }}
                    >
                      Skip line
                    </Button>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-5">
                    <Field label="Quantity" htmlFor={`qty-${index}`}>
                      <Input
                        id={`qty-${index}`}
                        type="number"
                        min={0}
                        step="0.01"
                        value={line.quantity}
                        onChange={(event) =>
                          setDraftLines((current) =>
                            current.map((row, rowIndex) =>
                              rowIndex === index ? { ...row, quantity: event.target.value } : row,
                            ),
                          )
                        }
                      />
                    </Field>
                    <Field label="Unit cost" htmlFor={`cost-${index}`}>
                      <Input
                        id={`cost-${index}`}
                        type="number"
                        min={0}
                        step="0.01"
                        value={line.unitCost}
                        onChange={(event) =>
                          setDraftLines((current) =>
                            current.map((row, rowIndex) =>
                              rowIndex === index ? { ...row, unitCost: event.target.value } : row,
                            ),
                          )
                        }
                      />
                    </Field>
                    <Field label="Batch number" htmlFor={`batch-${index}`}>
                      <Input
                        id={`batch-${index}`}
                        placeholder="Auto-generated"
                        value={line.batchNumber}
                        onChange={(event) =>
                          setDraftLines((current) =>
                            current.map((row, rowIndex) =>
                              rowIndex === index ? { ...row, batchNumber: event.target.value } : row,
                            ),
                          )
                        }
                      />
                    </Field>
                    <Field label="Manufactured" htmlFor={`mfg-${index}`}>
                      <Input
                        id={`mfg-${index}`}
                        type="date"
                        value={line.manufactureDate}
                        onChange={(event) =>
                          setDraftLines((current) =>
                            current.map((row, rowIndex) =>
                              rowIndex === index ? { ...row, manufactureDate: event.target.value } : row,
                            ),
                          )
                        }
                      />
                    </Field>
                    <Field label="Expires" htmlFor={`exp-${index}`}>
                      <Input
                        id={`exp-${index}`}
                        type="date"
                        value={line.expiryDate}
                        onChange={(event) =>
                          setDraftLines((current) =>
                            current.map((row, rowIndex) =>
                              rowIndex === index ? { ...row, expiryDate: event.target.value } : row,
                            ),
                          )
                        }
                      />
                    </Field>
                  </div>
                </div>
              ))}
              <Field label="Receipt notes" htmlFor="receipt-notes">
                <Textarea id="receipt-notes" rows={2} value={notes} onChange={(event) => setNotes(event.target.value)} />
              </Field>
            </div>
          ) : selectedPo ? (
            <Alert tone="warning">This order has no remaining quantity to receive.</Alert>
          ) : (
            <Alert tone="info">Choose an approved purchase order to load its open lines.</Alert>
          )}
        </div>
      </Modal>

      <Modal
        open={Boolean(detailId)}
        onClose={() => setDetailId(null)}
        title={detail.data ? detail.data.receiptNumber : 'Goods receipt'}
        description={detail.data ? `${detail.data.poNumber} · ${detail.data.supplierName}` : undefined}
        size="lg"
        footer={
          detail.data ? (
            <div className="flex w-full justify-between gap-2">
              <div>
                {detail.data.status === 'DRAFT' && canReceive ? (
                  <Button
                    size="sm"
                    loading={post.isPending}
                    onClick={() => post.mutate(detail.data!.id)}
                  >
                    Post receipt
                  </Button>
                ) : null}
              </div>
              <Button size="sm" variant="secondary" onClick={() => setDetailId(null)}>Close</Button>
            </div>
          ) : null
        }
      >
        {detail.isLoading ? (
          <p className="py-8 text-center text-sm text-ink-500">Loading receipt…</p>
        ) : detail.error ? (
          <Alert tone="danger">{(detail.error as Error).message}</Alert>
        ) : detail.data ? (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 text-xs text-ink-500">
              <StatusBadge status={detail.data.status} />
              <span>Warehouse: {detail.data.warehouseName}</span>
              <span>· Received by {detail.data.receivedByName}</span>
              <span>· {formatDate(detail.data.receivedAt)}</span>
            </div>
            {detail.data.status === 'DRAFT' ? (
              <Alert tone="info" title="Draft">
                Stock is not affected until this receipt is posted. Posting creates batch records and ledger entries atomically.
              </Alert>
            ) : null}
            <Table>
              <thead>
                <tr>
                  <Th>Item</Th>
                  <Th align="right">Quantity</Th>
                  <Th>UOM</Th>
                  <Th align="right">Unit cost</Th>
                  <Th>Batch</Th>
                  <Th>Batch status</Th>
                </tr>
              </thead>
              <tbody>
                {(detail.data.lines ?? []).map((line) => (
                  <Tr key={line.id}>
                    <Td>
                      <p className="font-medium text-ink-900">{line.itemName}</p>
                      <p className="font-mono text-[11px] text-ink-400">{line.sku}</p>
                    </Td>
                    <Td align="right">{formatNumber(line.quantity)}</Td>
                    <Td>{line.uom}</Td>
                    <Td align="right">{formatCurrency(line.unitCost)}</Td>
                    <Td className="font-mono text-xs">{line.batchNumber ?? '—'}</Td>
                    <Td>{line.batchStatus ? <StatusBadge status={line.batchStatus} /> : '—'}</Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}
