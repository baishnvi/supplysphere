'use client';

import { useMemo, useState } from 'react';
import { useList } from '@/lib/hooks';
import { formatDateTime, titleCase } from '@/lib/format';
import type { PaginationMeta } from '@/lib/types';
import {
  Badge,
  Button,
  Card,
  Modal,
  PageHeader,
  Pagination,
  QueryState,
  SearchInput,
  Table,
  Td,
  Th,
  Tr,
} from '@/components/ui';

interface AuditRecord {
  id: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  actor_id: string | null;
  actor_name: string | null;
  request_id: string | null;
  ip_address: string | null;
  before_data: unknown;
  after_data: unknown;
  created_at: string;
}

function actionTone(action: string): 'success' | 'danger' | 'warning' | 'info' {
  if (/DELETE|CANCEL|REJECT|FAILED/.test(action)) return 'danger';
  if (/HOLD|ADJUST|OVERRIDE/.test(action)) return 'warning';
  if (/CREATE|APPROVE|RELEASE|COMPLETE|POST|RECEIVE|SHIP/.test(action)) return 'success';
  return 'info';
}

export default function AuditPage() {
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<AuditRecord | null>(null);
  const list = useList<AuditRecord>(['admin-audit'], '/dashboard/audit', { page, pageSize: 25 });

  const rows = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return list.data?.data ?? [];
    return (list.data?.data ?? []).filter(
      (row) =>
        row.action.toLowerCase().includes(query) ||
        row.entity_type.toLowerCase().includes(query) ||
        (row.entity_id ?? '').toLowerCase().includes(query) ||
        (row.actor_name ?? '').toLowerCase().includes(query) ||
        (row.request_id ?? '').toLowerCase().includes(query),
    );
  }, [list.data?.data, search]);

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Governance"
        title="Audit trail"
        description="Append-only record of every state change with actor, request ID and before/after payloads. Records are written inside the same transaction as the change they describe."
      />

      <Card>
        <div className="flex flex-wrap items-center gap-3 border-b border-ink-100 px-4 py-3">
          <div className="w-full max-w-sm">
            <SearchInput value={search} onChange={setSearch} placeholder="Filter this page by action, entity, actor or request ID" />
          </div>
          <p className="ml-auto text-xs text-ink-500">Newest first · immutable</p>
        </div>

        <QueryState isLoading={list.isLoading} error={list.error} isEmpty={rows.length === 0} onRetry={() => void list.refetch()}>
          <Table>
            <thead>
              <tr>
                <Th>When</Th>
                <Th>Action</Th>
                <Th>Entity</Th>
                <Th>Actor</Th>
                <Th>Request ID</Th>
                <Th>IP</Th>
                <Th />
              </tr>
            </thead>
            <tbody>
              {rows.map((record) => (
                <Tr key={record.id}>
                  <Td className="whitespace-nowrap text-xs">{formatDateTime(record.created_at)}</Td>
                  <Td><Badge tone={actionTone(record.action)}>{titleCase(record.action)}</Badge></Td>
                  <Td>
                    <p className="text-xs font-medium text-ink-800">{titleCase(record.entity_type)}</p>
                    <p className="font-mono text-[10px] text-ink-400">{record.entity_id ?? '—'}</p>
                  </Td>
                  <Td className="text-xs">{record.actor_name ?? 'System'}</Td>
                  <Td className="font-mono text-[10px] text-ink-500">{record.request_id ?? '—'}</Td>
                  <Td className="font-mono text-[10px] text-ink-500">{record.ip_address ?? '—'}</Td>
                  <Td align="right">
                    <Button size="sm" variant="ghost" onClick={() => setSelected(record)}>Detail</Button>
                  </Td>
                </Tr>
              ))}
            </tbody>
          </Table>
          <Pagination meta={list.data?.meta as PaginationMeta | undefined} onPage={setPage} />
        </QueryState>
      </Card>

      <Modal
        open={Boolean(selected)}
        onClose={() => setSelected(null)}
        title={selected ? titleCase(selected.action) : 'Audit record'}
        description={selected ? `${titleCase(selected.entity_type)} · ${selected.entity_id ?? 'no entity id'}` : undefined}
        size="lg"
        footer={<Button size="sm" variant="secondary" onClick={() => setSelected(null)}>Close</Button>}
      >
        {selected ? (
          <div className="space-y-4">
            <dl className="grid gap-3 sm:grid-cols-2">
              <Detail label="Recorded at" value={formatDateTime(selected.created_at)} />
              <Detail label="Actor" value={selected.actor_name ?? 'System'} />
              <Detail label="Request ID" value={selected.request_id ?? '—'} mono />
              <Detail label="IP address" value={selected.ip_address ?? '—'} mono />
            </dl>
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-500">Before</p>
              <pre className="max-h-48 overflow-auto rounded-lg bg-ink-950 p-3 text-[11px] leading-relaxed text-ink-100">
                {JSON.stringify(selected.before_data ?? null, null, 2)}
              </pre>
            </div>
            <div>
              <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-ink-500">After</p>
              <pre className="max-h-64 overflow-auto rounded-lg bg-ink-950 p-3 text-[11px] leading-relaxed text-ink-100">
                {JSON.stringify(selected.after_data ?? null, null, 2)}
              </pre>
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}

function Detail({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return (
    <div className="rounded-lg border border-ink-100 px-3 py-2">
      <dt className="text-[10px] font-medium uppercase tracking-wide text-ink-400">{label}</dt>
      <dd className={`mt-0.5 text-sm text-ink-800 ${mono ? 'font-mono text-xs' : ''}`}>{value}</dd>
    </div>
  );
}
