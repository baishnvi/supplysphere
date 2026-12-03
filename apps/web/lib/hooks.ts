'use client';

import { useMutation, useQuery, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { api, errorMessage } from './api';
import { useToast } from '@/components/toast';
import type { Bom, Plant, Supplier, User, Warehouse } from './types';

export type QueryKeyPart = string | number | boolean | null | undefined;

export function useList<T>(
  key: QueryKeyPart[],
  path: string,
  params?: Record<string, unknown>,
  enabled = true,
) {
  return useQuery({
    queryKey: ['list', ...key, params ?? {}],
    queryFn: () => api.getPage<T[]>(path, params),
    placeholderData: keepPreviousData,
    enabled,
  });
}

export function useDetail<T>(key: QueryKeyPart[], path: string | null, enabled = true) {
  return useQuery({
    queryKey: ['detail', ...key],
    queryFn: () => api.get<T>(path as string),
    enabled: enabled && Boolean(path),
  });
}

export function useReferenceData() {
  const warehouses = useQuery({
    queryKey: ['reference', 'warehouses'],
    queryFn: () => api.get<Warehouse[]>('/warehouses'),
    staleTime: 5 * 60_000,
  });
  const plants = useQuery({
    queryKey: ['reference', 'plants'],
    queryFn: () => api.get<Plant[]>('/warehouses/plants'),
    staleTime: 5 * 60_000,
  });
  const items = useQuery({
    queryKey: ['reference', 'items'],
    queryFn: () => api.get<import('./types').Item[]>('/items', { pageSize: 100 }),
    staleTime: 60_000,
  });
  const suppliers = useQuery({
    queryKey: ['reference', 'suppliers'],
    queryFn: () => api.get<Supplier[]>('/suppliers', { pageSize: 100 }),
    staleTime: 60_000,
  });
  return {
    warehouses: warehouses.data ?? [],
    plants: plants.data ?? [],
    items: items.data ?? [],
    suppliers: suppliers.data ?? [],
    loading: warehouses.isLoading || items.isLoading || suppliers.isLoading,
  };
}

export function useBoms(enabled = true) {
  return useQuery({
    queryKey: ['reference', 'boms'],
    queryFn: () => api.get<Bom[]>('/boms', { pageSize: 100 }),
    staleTime: 30_000,
    enabled,
  });
}

export function useUsers(enabled = true) {
  return useQuery({
    queryKey: ['reference', 'users'],
    queryFn: () => api.get<User[]>('/users', { pageSize: 100 }),
    staleTime: 60_000,
    enabled,
  });
}

export interface ActionOptions<TResult> {
  successMessage?: string | ((result: TResult) => string);
  invalidate?: string[][];
  onSuccess?: (result: TResult) => void;
}

/**
 * Wraps a write call with consistent toast + cache invalidation behaviour.
 * Errors are surfaced as toasts and re-thrown so forms can keep their state.
 */
export function useAction<TVariables, TResult>(
  request: (variables: TVariables) => Promise<TResult>,
  options: ActionOptions<TResult> = {},
) {
  const queryClient = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: request,
    onSuccess: (result) => {
      const message =
        typeof options.successMessage === 'function'
          ? options.successMessage(result)
          : options.successMessage ?? 'Saved';
      toast.success(message);
      for (const key of options.invalidate ?? []) {
        void queryClient.invalidateQueries({ queryKey: key });
      }
      options.onSuccess?.(result);
    },
    onError: (error) => {
      toast.error(errorMessage(error));
    },
  });
}

export function downloadCsv(path: string, filename: string): void {
  void (async () => {
    try {
      const text = await api.get<string>(path);
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch (error) {
      throw error;
    }
  })();
}
