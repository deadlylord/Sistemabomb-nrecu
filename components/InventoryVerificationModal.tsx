import { getInventoryCategorySummary } from '../services/inventoryCategories';

import React, { useState, useMemo, useEffect } from 'react';
import { Product, Category, Seller, StockTake, Store } from '../types';
import { CheckIcon, CrossIcon, EyeIcon } from './Icons';
import DetailedInventoryVerificationModal from './DetailedInventoryVerificationModal';
import VerificationCountTable from './VerificationCountTable';

interface InventoryVerificationModalProps {
  inventory: Product[];
  categories: Category[];
  sellers: Seller[];
  isOpen: boolean;
  isAdmin: boolean;
  isLoadingInventory?: boolean;
  inventoryError?: string | null;
  isVendedor?: boolean;
  currentStore?: Store;
  onClose: () => void;
  warehouseContent?: React.ReactNode;
  storeClosedMessage?: string;
  onSaveStockTake: (stockTakeData: Omit<StockTake, 'id' | 'createdAt' | 'storeId'>, applyNow: boolean) => Promise<void>;
  onSaveDetailedDraft: (categoryId: string, counts: Record<string, number>, systemSnapshot: Record<string, number>) => Promise<void>;
  onApplyDetailedVerification: (categoryId: string, counts: Record<string, number>, systemSnapshot?: Record<string, number>) => Promise<void>;
  onUpdateStoreSettings: (updatedStore: Store) => Promise<void>;
}

export const InventoryVerificationModal: React.FC<InventoryVerificationModalProps> = ({
  inventory,
  categories,
  sellers,
  isOpen,
  isAdmin,
  isLoadingInventory = false,
  inventoryError = null,
  isVendedor = false,
  currentStore,
  onClose,
  warehouseContent,
  storeClosedMessage,
  onSaveStockTake,
  onSaveDetailedDraft,
  onApplyDetailedVerification,
  onUpdateStoreSettings,
}) => {
  const [warehouseOpened, setWarehouseOpened] = useState(false);
  const [showWarehouse, setShowWarehouse] = useState(false);
  const warehouseActive = !!warehouseContent && showWarehouse;
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [detailedCounts, setDetailedCounts] = useState<Record<string, Record<string, string>>>({});
  const [detailedSnapshots, setDetailedSnapshots] = useState<Record<string, Record<string, number>>>({});
  const [selectedSeller, setSelectedSeller] = useState('');
  const [cashBase, setCashBase] = useState('');
  const [activeCategoryForDetails, setActiveCategoryForDetails] = useState<Category | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  
  // Local reactive state for the toggle to ensure immediate UI feedback
  const [localHideDetailed, setLocalHideDetailed] = useState(true);

  useEffect(() => {
    if (currentStore) {
        // Use local date for comparison to ensure it matches the user's day
        const now = new Date();
        const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
        const isEnabledToday = currentStore.detailedVerificationEnabledDate === today;
        
        // If it's enabled today, we follow hideDetailedVerificationForSellers (which would be false if admin enabled it)
        // If it's NOT enabled today, we force hide it (true)
        if (isEnabledToday) {
            setLocalHideDetailed(!!currentStore.hideDetailedVerificationForSellers);
        } else {
            setLocalHideDetailed(true);
        }
    }
  }, [currentStore?.hideDetailedVerificationForSellers, currentStore?.detailedVerificationEnabledDate]);

  useEffect(() => {
    if (!isOpen) {
        setCounts({});
        setDetailedCounts({});
        setDetailedSnapshots({});
        setSelectedSeller('');
        setCashBase('');
        setIsSaving(false);
        setSaveSuccess(false);
    }
  }, [isOpen, currentStore?.id]);

  useEffect(() => {
    setCounts({}); setDetailedCounts({}); setDetailedSnapshots({}); setActiveCategoryForDetails(null);
  }, [currentStore?.id]);

  const storeInventory = useMemo(() => inventory.filter(product =>
    !product.isDisabled && (!currentStore || product.storeId === currentStore.id)
  ), [inventory, currentStore?.id]);
  const categoryTotals = useMemo(() =>
    getInventoryCategorySummary(storeInventory, categories).filter(category => category.totalStock !== 0), [storeInventory, categories]);

  if (!isOpen) return null;

  const handleCountChange = (categoryId: string, value: string) => {
    setCounts(prev => ({ ...prev, [categoryId]: value }));
  };

  const openDetailedVerification = (category: Category) => {
    setActiveCategoryForDetails(category);
  };

  const handleToggleMagnifyingGlasses = async (e: React.ChangeEvent<HTMLInputElement>) => {
      if (!currentStore || !isAdmin) return;
      const newValue = e.target.checked; // true = Hide, false = Show
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      
      // Update local state immediately for UI responsiveness
      setLocalHideDetailed(newValue);
      
      const updatedStore: Store = { 
          ...currentStore, 
          hideDetailedVerificationForSellers: newValue,
          // When showing (newValue = false), we MUST set the date to today to activate it.
          // When hiding (newValue = true), we can keep the date or clear it, but hideDetailedVerificationForSellers=true will take precedence.
          detailedVerificationEnabledDate: newValue ? (currentStore.detailedVerificationEnabledDate || today) : today
      };
      
      try {
          await onUpdateStoreSettings(updatedStore);
          if (!newValue) {
              alert("✅ Verificación detallada activada para hoy.");
          } else {
              alert("🚫 Verificación detallada desactivada.");
          }
      } catch (error) {
          console.error("Failed to update store settings:", error);
          // Rollback local state on error
          setLocalHideDetailed(!newValue);
          alert("Error al actualizar la configuración de la tienda.");
      }
  };

  const handleApplyDetailedCountsFromModal = (catId: string, productCounts: Record<string, string>, productSnapshots?: Record<string, number>) => {
    setDetailedCounts(prev => ({ ...prev, [catId]: productCounts }));
    setDetailedSnapshots(prev => {
      const existing = prev[catId] || {};
      const next: Record<string, number> = { ...existing };
      Object.keys(productCounts).forEach(pid => {
        if (productSnapshots && Object.prototype.hasOwnProperty.call(productSnapshots, pid) && Number.isFinite(productSnapshots[pid])) {
          next[pid] = productSnapshots[pid];
        } else if (!Object.prototype.hasOwnProperty.call(next, pid)) {
          const prod = storeInventory.find(p => p.id === pid);
          if (prod) next[pid] = prod.stock;
        }
      });
      return { ...prev, [catId]: next };
    });
    const sum = Object.values(productCounts).reduce((acc, val) => acc + (parseInt(val, 10) || 0), 0);
    setCounts(prev => ({ ...prev, [catId]: sum.toString() }));
  };

  const handleSubmit = async () => {
    if (storeClosedMessage || isLoadingInventory || inventoryError || categoryTotals.length === 0) return;
    if (!selectedSeller) {
      alert("Por favor, selecciona el vendedor que realiza la verificación.");
      return;
    }

    setIsSaving(true);
    try {
      const countedCategories = categoryTotals.filter(cat => counts[cat.id] !== undefined && counts[cat.id] !== '');
      if (countedCategories.length === 0) {
        alert('Ingresa el conteo físico de al menos una categoría.');
        return;
      }
      if (countedCategories.some(cat => !Number.isInteger(Number(counts[cat.id])) || Number(counts[cat.id]) < 0)) {
        alert('Los conteos deben ser números enteros mayores o iguales a cero.');
        return;
      }
      const verificationData = countedCategories.map(cat => {
        const physicalCountStr = counts[cat.id];
        const physicalCount = physicalCountStr !== undefined && physicalCountStr !== '' ? parseInt(physicalCountStr, 10) : 0;
        return {
          categoryId: cat.id,
          categoryName: cat.name,
          systemStock: cat.totalStock,
          physicalCount: isNaN(physicalCount) ? 0 : physicalCount,
          difference: (isNaN(physicalCount) ? 0 : physicalCount) - cat.totalStock,
        };
      });

      const flattenedProductCounts: Record<string, number> = {};
      const systemSnapshot: Record<string, number> = {};
      Object.entries(detailedCounts).forEach(([catId, catCounts]) => {
        const catSnapshot = detailedSnapshots[catId];
        Object.entries(catCounts).forEach(([pid, val]) => {
          const raw = String(val).trim();
          if (raw === '') return;
          const num = Number(raw);
          if (!Number.isSafeInteger(num) || num < 0) {
            throw new Error('Las cantidades del conteo físico deben ser números enteros mayores o iguales a cero.');
          }
          flattenedProductCounts[pid] = num;
          if (catSnapshot && Object.prototype.hasOwnProperty.call(catSnapshot, pid) && Number.isFinite(catSnapshot[pid])) {
            systemSnapshot[pid] = catSnapshot[pid];
          } else {
            const product = storeInventory.find(p => p.id === pid);
            if (product) systemSnapshot[pid] = product.stock;
          }
        });
      });
      
      await onSaveStockTake({
          seller: selectedSeller,
          cashBase: cashBase ? parseFloat(cashBase) : undefined,
          verification: verificationData,
          productCounts: flattenedProductCounts,
          systemSnapshot,
          isApplied: isAdmin 
      }, isAdmin);

      setSaveSuccess(true);
      setTimeout(() => {
        onClose();
      }, 2000);
    } catch (error) {
      console.error("Error saving stock take:", error);
      alert(error instanceof Error ? error.message : "Error al guardar la verificación.");
    } finally {
      setIsSaving(false);
    }
  };

  const isDetailedVerificationVisible = !isVendedor || !localHideDetailed;

  const handleSaveDraftWithSnapshot = async (catId: string, productCounts: Record<string, number>, modalSnapshot?: Record<string, number>) => {
      // Tomamos una "foto" del stock del sistema actual y preservamos la foto capturada al contar cada referencia
      const systemSnapshot: Record<string, number> = {};
      storeInventory
        .filter(p => p.categoryId === catId && !p.isDisabled)
        .forEach(p => {
            systemSnapshot[p.id] = p.stock;
        });
      if (modalSnapshot) {
        Object.keys(productCounts).forEach(pid => {
          if (Object.prototype.hasOwnProperty.call(modalSnapshot, pid) && Number.isFinite(modalSnapshot[pid])) {
            systemSnapshot[pid] = modalSnapshot[pid];
          }
        });
      }
      
      await onSaveDetailedDraft(catId, productCounts, systemSnapshot);
  };

  return (
    <>
      <div className="fixed inset-0 bg-black/60 z-[200] flex items-center justify-center p-0 sm:p-4 animate-fade-in">
        <div className="bg-white dark:bg-secondary rounded-none sm:rounded-2xl shadow-xl p-4 sm:p-6 w-full max-w-2xl h-full sm:h-[90vh] flex flex-col" onClick={e => e.stopPropagation()}>
          <div className="flex justify-between items-start border-b-2 border-accent/30 pb-4 mb-4">
              <div>
                <h2 className="text-xl sm:text-2xl font-black text-accent tracking-tighter uppercase">{warehouseActive ? 'Inventario de bodega' : 'Inventario y Apertura'}</h2>
                <p className="text-[10px] font-bold text-gray-400 uppercase tracking-widest">{warehouseActive ? currentStore?.name : 'Revisión de stock antes de iniciar jornada'}</p>
              </div>
              <div className="flex items-center gap-2">
                <button onClick={onClose} className="p-2 hover:bg-slate-200 dark:hover:bg-slate-800 rounded-full transition-colors"><CrossIcon className="w-6 h-6"/></button>
              </div>
          </div>
          
          {warehouseContent && (
            <div className="flex gap-2 mb-4">
              <button type="button" disabled={isSaving} aria-pressed={!warehouseActive} onClick={() => setShowWarehouse(false)}
                className={`rounded-lg px-3 py-2 font-semibold ${warehouseActive ? 'bg-accent/10 text-accent' : 'bg-accent text-white'}`}>Tienda</button>
              <button type="button" disabled={isSaving} aria-pressed={warehouseActive} onClick={() => { setWarehouseOpened(true); setShowWarehouse(true); }}
                className={`rounded-lg px-3 py-2 font-semibold ${warehouseActive ? 'bg-accent text-white' : 'bg-accent/10 text-accent'}`}>Bodega</button>
            </div>
          )}
          {warehouseOpened && warehouseContent && (
            <div hidden={!warehouseActive} className={warehouseActive ? 'flex flex-col min-h-0 grow' : undefined}>
              {warehouseContent}
            </div>
          )}
          {!warehouseActive && storeClosedMessage && (
            <p role="status" className="rounded-lg bg-amber-100 p-3 text-sm text-amber-900">{storeClosedMessage}</p>
          )}
          <div hidden={warehouseActive || !!storeClosedMessage} className={warehouseActive || storeClosedMessage ? undefined : 'flex flex-col min-h-0 grow'}>
          <div className="mb-4 space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                      <label className="block text-[10px] font-black text-gray-500 dark:text-text-dark uppercase tracking-widest mb-2">Vendedor Responsable</label>
                      <div className="flex flex-wrap gap-2">
                      {sellers.filter(seller => !seller.isDisabled).map(seller => (
                          <button key={seller.id} onClick={() => setSelectedSeller(seller.name)} className={`px-4 py-2 rounded-xl font-black transition-all text-xs uppercase tracking-tighter ${selectedSeller === seller.name ? 'bg-accent text-white shadow-lg shadow-accent/30 scale-105' : 'bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 text-gray-500'}`}>{seller.name}</button>
                      ))}
                    </div>
                  </div>
                   <div>
                      <label htmlFor="cashBase" className="block text-[10px] font-black text-gray-500 dark:text-text-dark uppercase tracking-widest mb-1">Base de Efectivo en Caja</label>
                       <input type="number" id="cashBase" value={cashBase} onChange={e => setCashBase(e.target.value)} className="w-full bg-gray-100 dark:bg-gray-800 border-2 border-transparent focus:border-accent rounded-xl p-3 outline-none font-black text-lg transition-all" placeholder="Ej: 100.000" min="0" />
                   </div>
              </div>

              {isAdmin && (
                  <div className="flex items-center justify-between p-3 bg-accent/5 rounded-xl border border-accent/20">
                      <div className="flex items-center gap-2">
                          <EyeIcon className="w-5 h-5 text-accent" />
                          <span className="text-[11px] font-black text-gray-700 dark:text-gray-200 uppercase tracking-tight">Ocultar lupas detalladas a vendedores</span>
                      </div>
                      <label className="relative inline-flex items-center cursor-pointer">
                        <input 
                            type="checkbox" 
                            className="sr-only peer" 
                            checked={localHideDetailed}
                            onChange={handleToggleMagnifyingGlasses}
                        />
                        <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer dark:bg-gray-700 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all dark:border-gray-600 peer-checked:bg-accent"></div>
                      </label>
                  </div>
              )}
          </div>

          <div className="flex-grow overflow-y-auto pr-2 scrollbar-hide">
            <VerificationCountTable
              rows={categoryTotals}
              counts={counts}
              showSystem={isAdmin}
              status={isLoadingInventory ? 'Cargando inventario de la sede…' : inventoryError || (categoryTotals.length === 0 ? 'No hay categorías con existencias distintas de cero en esta sede para verificar.' : null)}
              onCountChange={handleCountChange}
              onOpenDetails={isDetailedVerificationVisible ? id => {
                const category = categoryTotals.find(row => row.id === id);
                if (category) openDetailedVerification(category);
              } : undefined}
            />
          </div>
          <div className="mt-6 flex flex-col sm:flex-row justify-end gap-3 border-t-2 border-accent/30 pt-4">
              <button onClick={onClose} disabled={isSaving} className="px-6 py-3 bg-slate-100 dark:bg-slate-800 rounded-xl hover:bg-slate-200 transition-colors flex items-center justify-center font-black text-xs uppercase tracking-widest text-gray-500 disabled:opacity-50">Cerrar</button>
              <button onClick={handleSubmit} disabled={isSaving || saveSuccess || isLoadingInventory || !!inventoryError || categoryTotals.length === 0} className={`px-10 py-4 ${saveSuccess ? 'bg-green-500' : (isAdmin ? 'bg-green-600 hover:bg-green-700' : 'bg-accent hover:bg-accent-hover')} text-white font-black rounded-2xl shadow-xl transition-all flex items-center justify-center space-x-2 active:scale-95 uppercase tracking-widest text-sm disabled:opacity-70`}>
                  {isSaving ? (
                    <div className="w-6 h-6 border-4 border-white border-t-transparent rounded-full animate-spin"></div>
                  ) : saveSuccess ? (
                    <CheckIcon className="w-6 h-6" />
                  ) : (
                    <CheckIcon className="w-6 h-6" />
                  )}
                  <span>{saveSuccess ? '¡Guardado con éxito!' : isSaving ? 'Guardando...' : (isAdmin ? 'Guardar y Aplicar Stock' : 'Enviar para Revisión')}</span>
              </button>
          </div>
          </div>
        </div>
      </div>
      {!warehouseActive && !storeClosedMessage && activeCategoryForDetails && (
        <DetailedInventoryVerificationModal 
          isOpen={!!activeCategoryForDetails}
          onClose={() => setActiveCategoryForDetails(null)}
          category={activeCategoryForDetails}
          products={storeInventory.filter(p => p.categoryId === activeCategoryForDetails.id && !p.isDisabled)}
          initialCounts={detailedCounts[activeCategoryForDetails.id] || {}}
          initialSnapshot={detailedSnapshots[activeCategoryForDetails.id]}
          onApplyCounts={(productCounts, productSnapshots) => handleApplyDetailedCountsFromModal(activeCategoryForDetails.id, productCounts, productSnapshots)}
          isAdmin={isAdmin}
          onSaveDraft={(counts, modalSnapshot) => handleSaveDraftWithSnapshot(activeCategoryForDetails.id, counts, modalSnapshot)}
          onApplyAdjustments={(counts, systemSnapshot) => onApplyDetailedVerification(activeCategoryForDetails.id, counts, systemSnapshot)}
          key={`${currentStore?.companyId}:${currentStore?.id}:${activeCategoryForDetails.id}`}
          companyId={currentStore?.companyId}
          storeId={currentStore?.id || storeInventory[0]?.storeId || ''}
        />
      )}
    </>
  );
};
