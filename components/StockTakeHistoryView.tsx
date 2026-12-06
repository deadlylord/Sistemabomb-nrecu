import { useViewFilter } from '../services/viewFilters';
import { isTenantAdministrator } from '../services/tenantIdentity';
import { useAsyncScope } from '../services/useAsyncScope';
import { callWarehouse } from '../services/warehouse';

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { StockTake, Seller, Role, Category } from '../types';
import { formatCOP } from '../constants';
import { TrashIcon, PlusCircleIcon, CheckIcon } from './Icons';

export interface WarehouseCountRecord {
  id: string;
  companyId?: string;
  storeId?: string;
  createdAt: string;
  actorId?: string;
  actorName: string;
  verification: {
    categoryId: string;
    categoryName?: string;
    systemStock: number;
    physicalCount: number;
    difference: number;
    revision?: number;
  }[];
  isApplied?: boolean;
}

interface StockTakeHistoryViewProps {
  stockTakes: StockTake[];
  sellers: Seller[];
  categories?: Category[];
  companyId?: string;
  storeId?: string;
  warehouseCountsAvailable?: boolean;
  onLoadWarehouseCounts?: (cursor?: string) => Promise<{ rows: WarehouseCountRecord[]; cursor?: string | null }>;
  onDeleteStockTake: (stockTakeId: string) => void;
  onAddNoteToStockTake: (stockTakeId: string, note: string) => void;
  onApplyStockTake: (stockTake: StockTake) => void;
  currentUser: Seller;
  roles: Role[];
}

type OriginFilter = 'all' | 'store' | 'warehouse';

type UnifiedAuditEntry =
  | {
      key: string;
      origin: 'store';
      createdAt: string;
      actorName: string;
      hasDiscrepancy: boolean;
      totalDifference: number;
      isApplied: boolean;
      record: StockTake;
    }
  | {
      key: string;
      origin: 'warehouse';
      createdAt: string;
      actorName: string;
      hasDiscrepancy: boolean;
      totalDifference: number;
      isApplied: boolean;
      record: WarehouseCountRecord;
    };

const hasVerificationDiscrepancy = (verification: { difference: number }[]) =>
  verification.some(v => v.difference !== 0);

const netVerificationDifference = (verification: { difference: number }[]) =>
  verification.reduce((sum, v) => sum + v.difference, 0);

const StockTakeHistoryView: React.FC<StockTakeHistoryViewProps> = ({
  stockTakes,
  sellers,
  categories = [],
  companyId = '',
  storeId = '',
  warehouseCountsAvailable = false,
  onLoadWarehouseCounts,
  onDeleteStockTake,
  onAddNoteToStockTake,
  onApplyStockTake,
  currentUser,
  roles,
}) => {
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [sellerFilter, setSellerFilter] = useViewFilter('StockTakeHistoryView:sellerFilter', '');
  const [startDate, setStartDate] = useViewFilter('StockTakeHistoryView:startDate', '');
  const [endDate, setEndDate] = useViewFilter('StockTakeHistoryView:endDate', '');
  const [originFilter, setOriginFilter] = useViewFilter<OriginFilter>('StockTakeHistoryView:originFilter', 'all');
  const [newNote, setNewNote] = useState('');

  const [warehouseCounts, setWarehouseCounts] = useState<WarehouseCountRecord[]>([]);
  const [warehouseCursor, setWarehouseCursor] = useState<string | null>(null);
  const [warehouseLoading, setWarehouseLoading] = useState(false);
  const [warehouseError, setWarehouseError] = useState('');

  const userRole = useMemo(
    () => roles.find(r => r.id === currentUser.roleId),
    [roles, currentUser.roleId],
  );
  const isAdmin = useMemo(() => isTenantAdministrator(userRole), [userRole]);
  const canLoadWarehouse = warehouseCountsAvailable && isAdmin && (Boolean(onLoadWarehouseCounts) || (Boolean(companyId) && Boolean(storeId)));

  const scopeKey = `${companyId}:${storeId}`;
  const beginWarehouseRequest = useAsyncScope(scopeKey);

  const categoryMap = useMemo(
    () => new Map(categories.map(c => [c.id, c.name])),
    [categories],
  );

  const loadWarehouseCounts = useCallback(async (append = false, nextCursor?: string | null) => {
    if (!canLoadWarehouse) return;
    const isCurrent = beginWarehouseRequest();
    setWarehouseLoading(true);
    setWarehouseError('');
    try {
      const result = onLoadWarehouseCounts
        ? await onLoadWarehouseCounts(append ? nextCursor || undefined : undefined)
        : await callWarehouse(companyId, storeId, {
            action: 'counts',
            ...(append && nextCursor ? { cursor: nextCursor } : {}),
          });
      if (!isCurrent()) return;
      const incoming = Array.isArray(result?.rows) ? (result.rows as WarehouseCountRecord[]) : [];
      setWarehouseCounts(prev => {
        if (!append) return incoming;
        const seen = new Set(prev.map(r => r.id));
        return [...prev, ...incoming.filter(r => !seen.has(r.id))];
      });
      setWarehouseCursor(result?.cursor || null);
    } catch (error) {
      if (!isCurrent()) return;
      setWarehouseError(error instanceof Error ? error.message : 'No se pudo cargar el historial de conteos de bodega.');
    } finally {
      if (isCurrent()) setWarehouseLoading(false);
    }
  }, [canLoadWarehouse, companyId, storeId, onLoadWarehouseCounts]);

  useEffect(() => {
    setWarehouseCounts([]);
    setWarehouseCursor(null);
    setWarehouseError('');
    if (canLoadWarehouse) {
      void loadWarehouseCounts(false);
    }
  }, [canLoadWarehouse, scopeKey, loadWarehouseCounts]);

  const latestStoreEntry = useMemo(() => {
    const sorted = [...stockTakes].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const latest = sorted[0];
    if (!latest) return null;
    return {
      createdAt: latest.createdAt,
      actorName: latest.seller,
      hasDiscrepancy: hasVerificationDiscrepancy(latest.verification),
      totalDifference: netVerificationDifference(latest.verification),
      isApplied: Boolean(latest.isApplied),
    };
  }, [stockTakes]);

  const latestWarehouseEntry = useMemo(() => {
    const sorted = [...warehouseCounts].sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
    const latest = sorted[0];
    if (!latest) return null;
    return {
      createdAt: latest.createdAt,
      actorName: latest.actorName,
      hasDiscrepancy: hasVerificationDiscrepancy(latest.verification),
      totalDifference: netVerificationDifference(latest.verification),
      isApplied: Boolean(latest.isApplied),
    };
  }, [warehouseCounts]);

  const responsibleNames = useMemo(() => {
    const names = new Set<string>();
    for (const s of sellers) if (s.name) names.add(s.name);
    for (const st of stockTakes) if (st.seller) names.add(st.seller);
    for (const wc of warehouseCounts) if (wc.actorName) names.add(wc.actorName);
    return [...names].sort((a, b) => a.localeCompare(b));
  }, [sellers, stockTakes, warehouseCounts]);

  const filteredEntries = useMemo<UnifiedAuditEntry[]>(() => {
    const start = startDate ? new Date(`${startDate}T00:00:00`) : null;
    const end = endDate ? new Date(`${endDate}T23:59:59.999`) : null;

    const storeEntries: UnifiedAuditEntry[] = originFilter === 'warehouse'
      ? []
      : stockTakes.map(st => ({
          key: `store:${st.id}`,
          origin: 'store',
          createdAt: st.createdAt,
          actorName: st.seller,
          hasDiscrepancy: hasVerificationDiscrepancy(st.verification),
          totalDifference: netVerificationDifference(st.verification),
          isApplied: Boolean(st.isApplied),
          record: st,
        }));

    const warehouseEntries: UnifiedAuditEntry[] = originFilter === 'store'
      ? []
      : warehouseCounts.map(wc => ({
          key: `warehouse:${wc.id}`,
          origin: 'warehouse',
          createdAt: wc.createdAt,
          actorName: wc.actorName,
          hasDiscrepancy: hasVerificationDiscrepancy(wc.verification),
          totalDifference: netVerificationDifference(wc.verification),
          isApplied: Boolean(wc.isApplied),
          record: wc,
        }));

    return [...storeEntries, ...warehouseEntries]
      .filter(entry => {
        const entryDate = new Date(entry.createdAt);
        const matchesSeller = sellerFilter ? entry.actorName === sellerFilter : true;
        const matchesStart = start ? entryDate >= start : true;
        const matchesEnd = end ? entryDate <= end : true;
        return matchesSeller && matchesStart && matchesEnd;
      })
      .sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
  }, [stockTakes, warehouseCounts, originFilter, sellerFilter, startDate, endDate]);

  const handleAddNote = (stockTakeId: string) => {
    if (newNote.trim()) {
      onAddNoteToStockTake(stockTakeId, newNote.trim());
      setNewNote('');
    }
  };

  return (
    <div className="max-w-4xl mx-auto">
      <div className="bg-white dark:bg-secondary p-6 rounded-xl shadow-lg">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-6 border-b-2 border-accent/30 pb-2">
          <h2 className="text-2xl font-bold text-accent">Auditorías / Conteos</h2>
          {canLoadWarehouse && (
            <button
              type="button"
              onClick={() => void loadWarehouseCounts(false)}
              disabled={warehouseLoading}
              className="px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-200 dark:hover:bg-slate-700 disabled:opacity-50 transition-colors"
            >
              {warehouseLoading ? 'Actualizando bodega...' : 'Actualizar bodega'}
            </button>
          )}
        </div>

        {/* Estado rápido de último conteo: Tienda vs Bodega */}
        <div className={`grid grid-cols-1 ${canLoadWarehouse ? 'md:grid-cols-2' : ''} gap-3 mb-5`}>
          <div className="rounded-lg border border-blue-200/80 dark:border-blue-800/50 bg-blue-50/60 dark:bg-blue-950/20 p-3.5">
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="text-[11px] font-black uppercase tracking-wider text-blue-700 dark:text-blue-300">
                Último Conteo · Tienda
              </span>
              {latestStoreEntry ? (
                <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full ${latestStoreEntry.hasDiscrepancy ? 'bg-red-500/20 text-red-600 dark:text-red-300' : 'bg-green-500/20 text-green-700 dark:text-green-300'}`}>
                  {latestStoreEntry.hasDiscrepancy ? 'CON DIFERENCIAS' : 'CUADRE OK'}
                </span>
              ) : (
                <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                  SIN REGISTROS
                </span>
              )}
            </div>
            {latestStoreEntry ? (
              <p className="text-xs text-slate-600 dark:text-slate-300">
                {new Date(latestStoreEntry.createdAt).toLocaleString()} · {latestStoreEntry.actorName} ·{' '}
                <strong>{latestStoreEntry.isApplied ? 'Aplicado' : 'Pendiente'}</strong>
              </p>
            ) : (
              <p className="text-xs text-slate-500 dark:text-slate-400">Aún no hay conteos de tienda registrados.</p>
            )}
          </div>

          {canLoadWarehouse && (
            <div className="rounded-lg border border-purple-200/80 dark:border-purple-800/50 bg-purple-50/60 dark:bg-purple-950/20 p-3.5">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[11px] font-black uppercase tracking-wider text-purple-700 dark:text-purple-300">
                  Último Conteo · Bodega
                </span>
                {warehouseLoading && !latestWarehouseEntry ? (
                  <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                    CARGANDO...
                  </span>
                ) : latestWarehouseEntry ? (
                  <span className={`px-2 py-0.5 text-[10px] font-bold rounded-full ${latestWarehouseEntry.hasDiscrepancy ? 'bg-red-500/20 text-red-600 dark:text-red-300' : 'bg-green-500/20 text-green-700 dark:text-green-300'}`}>
                    {latestWarehouseEntry.hasDiscrepancy ? 'CON DIFERENCIAS' : 'CUADRE OK'}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 text-[10px] font-bold rounded-full bg-slate-200 dark:bg-slate-700 text-slate-600 dark:text-slate-300">
                    SIN REGISTROS
                  </span>
                )}
              </div>
              {latestWarehouseEntry ? (
                <p className="text-xs text-slate-600 dark:text-slate-300">
                  {new Date(latestWarehouseEntry.createdAt).toLocaleString()} · {latestWarehouseEntry.actorName} ·{' '}
                  <strong>{latestWarehouseEntry.isApplied ? 'Ajuste aplicado' : 'Solo conteo'}</strong>
                </p>
              ) : (
                <p className="text-xs text-slate-500 dark:text-slate-400">
                  {warehouseError ? 'No se pudo consultar bodega.' : 'Aún no hay conteos de bodega guardados.'}
                </p>
              )}
            </div>
          )}
        </div>

        {warehouseError && (
          <p role="alert" className="mb-4 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-300">
            {warehouseError}
          </p>
        )}

        <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-4">
          <select
            aria-label="Filtrar por origen"
            value={originFilter}
            onChange={e => setOriginFilter(e.target.value as OriginFilter)}
            className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-md p-2"
          >
            <option value="all">Tienda y Bodega</option>
            <option value="store">Solo Tienda</option>
            <option value="warehouse">Solo Bodega</option>
          </select>
          <select
            aria-label="Filtrar por responsable"
            value={sellerFilter}
            onChange={e => setSellerFilter(e.target.value)}
            className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-md p-2"
          >
            <option value="">Todos los Responsables</option>
            {responsibleNames.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
          <input type="date" value={startDate} onChange={e => setStartDate(e.target.value)} className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-md p-2"/>
          <input type="date" value={endDate} onChange={e => setEndDate(e.target.value)} className="w-full bg-gray-100 dark:bg-gray-800 border border-gray-300 dark:border-gray-700 rounded-md p-2"/>
        </div>

        {filteredEntries.length === 0 ? (
          <p className="text-center text-gray-500 dark:text-text-dark py-8">
            {warehouseLoading ? 'Cargando conteos...' : 'No hay verificaciones de inventario registradas con los filtros aplicados.'}
          </p>
        ) : (
          <div className="space-y-4">
            {filteredEntries.map(entry => {
              const isExpanded = expandedId === entry.key;

              return (
                <div key={entry.key} className="bg-gray-100 dark:bg-gray-800 rounded-lg p-4 transition-all duration-300">
                  <div className="flex flex-col sm:flex-row justify-between sm:items-center cursor-pointer" onClick={() => setExpandedId(isExpanded ? null : entry.key)}>
                    <div className="flex-1 mb-2 sm:mb-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className={`px-2 py-1 text-xs font-black rounded-full ${entry.origin === 'warehouse' ? 'bg-purple-500/20 text-purple-700 dark:text-purple-300' : 'bg-blue-500/20 text-blue-700 dark:text-blue-300'}`}>
                          {entry.origin === 'warehouse' ? 'BODEGA' : 'TIENDA'}
                        </span>
                        <span className={`px-2 py-1 text-xs font-bold rounded-full ${entry.hasDiscrepancy ? 'bg-red-500/20 text-red-500 dark:text-red-300' : 'bg-green-500/20 text-green-600 dark:text-green-300'}`}>
                          {entry.hasDiscrepancy ? 'CON DIFERENCIAS' : 'CUADRE OK'}
                        </span>
                        {entry.isApplied ? (
                          <span className="px-2 py-1 text-xs font-bold rounded-full bg-green-600 text-white flex items-center gap-1">
                            <CheckIcon className="w-3 h-3"/> {entry.origin === 'warehouse' ? 'AJUSTE APLICADO' : 'APLICADO'}
                          </span>
                        ) : (
                          <span className="px-2 py-1 text-xs font-bold rounded-full bg-yellow-500/20 text-yellow-600 dark:text-yellow-400">
                            {entry.origin === 'warehouse' ? 'SOLO CONTEO' : 'PENDIENTE'}
                          </span>
                        )}
                        <h3 className="font-bold text-lg text-gray-900 dark:text-white">
                          {entry.origin === 'warehouse' ? 'Responsable' : 'Vendedor'}: {entry.actorName}
                        </h3>
                      </div>
                      <p className="text-xs text-gray-500 dark:text-text-dark mt-1">
                        Fecha: {new Date(entry.createdAt).toLocaleString()}
                        {entry.origin === 'store' && entry.record.cashBase !== undefined && entry.record.cashBase > 0 && (
                          <span className="ml-4">
                            Base de Caja: <span className="font-bold text-accent">{formatCOP(entry.record.cashBase)}</span>
                          </span>
                        )}
                      </p>
                    </div>
                    <div className="flex-1 text-left sm:text-right">
                      <p className="text-lg font-bold text-gray-900 dark:text-white">
                        Diferencia Total:
                        <span className={entry.totalDifference > 0 ? 'text-green-500' : entry.totalDifference < 0 ? 'text-red-500' : ''}>
                          {entry.totalDifference > 0 ? ` +${entry.totalDifference}` : ` ${entry.totalDifference}`}
                        </span>
                      </p>
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="mt-4 pt-4 border-t border-gray-300 dark:border-gray-700">
                      <div className="overflow-x-auto mb-4">
                        <table className="w-full text-left">
                          <thead className="bg-gray-200 dark:bg-gray-700">
                            <tr>
                              <th className="p-2 text-sm font-semibold">Categoría</th>
                              <th className="p-2 text-sm font-semibold text-center">Stock Sistema</th>
                              <th className="p-2 text-sm font-semibold text-center">Conteo Físico</th>
                              <th className="p-2 text-sm font-semibold text-center">Diferencia</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-gray-200 dark:divide-gray-600">
                            {entry.record.verification.map(v => {
                              const label = 'categoryName' in v && v.categoryName
                                ? v.categoryName
                                : categoryMap.get(v.categoryId) || v.categoryId;
                              return (
                                <tr key={v.categoryId}>
                                  <td className="p-2 font-semibold">{label}</td>
                                  <td className="p-2 text-center">{v.systemStock}</td>
                                  <td className="p-2 text-center">{v.physicalCount}</td>
                                  <td className={`p-2 text-center font-bold ${v.difference > 0 ? 'text-green-500' : v.difference < 0 ? 'text-red-500' : ''}`}>
                                    {v.difference > 0 ? `+${v.difference}` : v.difference}
                                  </td>
                                </tr>
                              );
                            })}
                          </tbody>
                        </table>
                      </div>

                      {entry.origin === 'store' ? (
                        <>
                          <div className="mt-4">
                            <h4 className="font-bold text-accent mb-2">Notas</h4>
                            <div className="space-y-2 mb-3 max-h-40 overflow-y-auto pr-2">
                              {(entry.record.notes && entry.record.notes.length > 0) ? (
                                [...entry.record.notes].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()).map((note, index) => (
                                  <div key={index} className="bg-gray-200 dark:bg-gray-700 p-2 rounded-md text-sm">
                                    <p className="text-gray-800 dark:text-text-light whitespace-pre-wrap">{note.content}</p>
                                    <p className="text-xs text-gray-500 dark:text-text-dark mt-1">
                                      - {note.author} el {new Date(note.date).toLocaleString()}
                                    </p>
                                  </div>
                                ))
                              ) : (
                                <p className="text-sm text-gray-500 dark:text-text-dark">No hay notas para este conteo.</p>
                              )}
                            </div>
                            <div className="flex gap-2">
                              <textarea
                                value={newNote}
                                onChange={(e) => setNewNote(e.target.value)}
                                placeholder="Añadir una nota..."
                                rows={2}
                                className="w-full bg-white dark:bg-gray-900 p-2 rounded-md border border-gray-300 dark:border-gray-600 text-sm"
                              />
                              <button
                                onClick={() => handleAddNote(entry.record.id)}
                                disabled={!newNote.trim()}
                                className="bg-accent text-white font-bold py-2 px-4 rounded-lg flex items-center justify-center space-x-2 transition-colors duration-300 hover:bg-accent-hover disabled:bg-gray-500"
                              >
                                <PlusCircleIcon />
                              </button>
                            </div>
                          </div>

                          <div className="mt-6 flex flex-wrap justify-end gap-3">
                            {isAdmin && !entry.record.isApplied && entry.record.productCounts && (
                              <button
                                onClick={() => onApplyStockTake(entry.record)}
                                className="flex items-center space-x-2 px-6 py-2 bg-green-600 text-white rounded-md font-bold hover:bg-green-700 transition-colors shadow-md active:scale-95"
                              >
                                <CheckIcon className="w-5 h-5"/>
                                <span>Aplicar este conteo al Inventario</span>
                              </button>
                            )}
                            {isAdmin && (
                              <button
                                onClick={() => onDeleteStockTake(entry.record.id)}
                                className="flex items-center space-x-2 px-4 py-2 bg-red-500/10 text-red-500 rounded-md font-medium hover:bg-red-500/20 transition-colors"
                              >
                                <TrashIcon />
                                <span>Eliminar Conteo</span>
                              </button>
                            )}
                          </div>
                        </>
                      ) : (
                        <p className="text-xs text-slate-500 dark:text-slate-400">
                          Auditoría inmutable de bodega registrada en servidor. Para aplicar un nuevo ajuste o revisar detalles por prenda, usa el Centro de Bodega.
                        </p>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {canLoadWarehouse && warehouseCursor && originFilter !== 'store' && (
          <div className="mt-5 flex justify-center">
            <button
              type="button"
              disabled={warehouseLoading}
              onClick={() => void loadWarehouseCounts(true, warehouseCursor)}
              className="px-4 py-2 rounded-xl bg-accent/10 text-accent font-bold text-sm hover:bg-accent/20 disabled:opacity-50 transition-colors"
            >
              {warehouseLoading ? 'Cargando...' : 'Cargar más conteos de bodega'}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};

export default StockTakeHistoryView;
