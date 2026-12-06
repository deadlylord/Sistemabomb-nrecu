
import React, { useState, useEffect } from 'react';
import { Product, Store, LabelConfig } from '../types';
import { CrossIcon, PackageIcon, TagIcon, CheckIcon } from './Icons';
import { formatCOP, encodePrice } from '../constants';
import { buildLabelPrintDocument, renderBarcodesInDocument, type PrintableLabelItem } from '../services/safeHtml';

interface LabelPrintModalProps {
  isOpen: boolean;
  onClose: () => void;
  selectedProducts: Product[];
  store: Store;
  initialQuantities?: Record<string, number>;
}

interface PrintItem {
  product: Product;
  quantity: number;
}

export const LabelPrintModal: React.FC<LabelPrintModalProps> = ({ isOpen, onClose, selectedProducts, store, initialQuantities }) => {
  const [printItems, setPrintItems] = useState<PrintItem[]>([]);
  const [isPrinting, setIsPrinting] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setPrintItems(selectedProducts.map(p => ({ 
        product: p, 
        quantity: initialQuantities?.[p.id] ?? (p.stock > 0 ? p.stock : 1) 
      })));
    }
  }, [isOpen, selectedProducts, initialQuantities]);

  if (!isOpen) return null;

  const config: LabelConfig = store.labelConfig || {
    width: 57,
    height: 48,
    columns: 1,
    columnGap: 0,
    rows: 1,
    rowGap: 0,
    orientation: 'portrait',
    fontSize: 8,
    showPrice: true,
    showName: true,
    showSku: true,
    showSupplier: false,
    barcodeWidth: 1.5,
    barcodeHeight: 25,
    horizontalOffset: 0,
    verticalOffset: 0,
    centerOffset: 0,
  };

  const resolvedConfig: LabelConfig = {
    ...config,
    rows: Math.max(1, Math.floor(config.rows || 1)),
    rowGap: config.rowGap || 0,
    verticalOffset: config.verticalOffset || 0,
  };

  const handleQuantityChange = (productId: string, qty: number) => {
    setPrintItems(prev => prev.map(item => 
      item.product.id === productId ? { ...item, quantity: Math.max(0, qty) } : item
    ));
  };

  const handlePrint = async () => {
    // Flatten items into a single list of labels to print
    const allLabels: Product[] = [];
    printItems.forEach(item => {
      for (let i = 0; i < item.quantity; i++) {
        allLabels.push(item.product);
      }
    });

    if (allLabels.length === 0) {
      alert('Selecciona al menos una etiqueta para imprimir.');
      return;
    }

    const rows = resolvedConfig.rows || 1;
    const labelsPerPage = resolvedConfig.columns * rows;

    // Create a hidden iframe for printing to avoid "about:blank" title issues
    let printFrame = document.getElementById('label-print-frame') as HTMLIFrameElement;
    if (!printFrame) {
      printFrame = document.createElement('iframe');
      printFrame.id = 'label-print-frame';
      printFrame.style.position = 'fixed';
      printFrame.style.right = '0';
      printFrame.style.bottom = '0';
      printFrame.style.width = '0';
      printFrame.style.height = '0';
      printFrame.style.border = '0';
      document.body.appendChild(printFrame);
    }

    const frameDoc = printFrame.contentWindow?.document;
    if (!frameDoc) return;

    const pages: (PrintableLabelItem | null)[][] = [];
    for (let i = 0; i < allLabels.length; i += labelsPerPage) {
      const page: (PrintableLabelItem | null)[] = [];
      for (let j = 0; j < labelsPerPage; j++) {
        const product = allLabels[i + j] as Product & { lastPurchaseDate?: string };
        if (product) {
          const purchaseDate = product.lastPurchaseDate ? new Date(product.lastPurchaseDate) : new Date();
          const labelDate = purchaseDate.toISOString().split('T')[0].replace(/-/g, '').slice(2);
          const encoded = encodePrice(product.price);
          const cipherCode = `${labelDate}-${encoded}`;
          const barcodeValue = product.sku || product.id.slice(0, 8);
          // Remove the last word of the product name (usually the brand)
          const nameParts = product.name.trim().split(/\s+/);
          const displayName = nameParts.length > 1 ? nameParts.slice(0, -1).join(' ') : product.name;

          page.push({
            storeName: store.receiptName || store.name || 'Boutique',
            productName: resolvedConfig.showName ? displayName : undefined,
            barcodeValue,
            sku: resolvedConfig.showSku ? product.sku : undefined,
            cipherCode,
            priceText: resolvedConfig.showPrice ? `$ ${product.price.toLocaleString()}` : undefined,
            supplier: resolvedConfig.showSupplier && product.supplier ? product.supplier : undefined,
          });
        } else {
          page.push(null);
        }
      }
      pages.push(page);
    }

    if (isPrinting) return;
    setIsPrinting(true);
    try {
      const html = buildLabelPrintDocument({ config: resolvedConfig, pages });
      frameDoc.open();
      frameDoc.write(html);
      frameDoc.close();
      frameDoc.title = '';

      await renderBarcodesInDocument(frameDoc);
      setTimeout(() => {
        printFrame.contentWindow?.focus();
        printFrame.contentWindow?.print();
      }, 150);
      onClose();
    } catch (error) {
      console.error('Error rendering label barcodes:', error);
      alert('No se pudieron generar los códigos de barras para imprimir. Intenta nuevamente.');
    } finally {
      setIsPrinting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center p-4 bg-black/60 backdrop-blur-sm animate-fade-in">
      <div className="bg-white dark:bg-secondary w-full max-w-2xl rounded-3xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]">
        <div className="p-6 border-b border-gray-100 dark:border-gray-800 flex justify-between items-center bg-accent text-white">
          <div className="flex items-center gap-3">
            <TagIcon className="w-6 h-6" />
            <h2 className="text-xl font-black uppercase tracking-widest">Imprimir Etiquetas</h2>
          </div>
          <button onClick={onClose} className="p-2 hover:bg-white/20 rounded-full transition-colors">
            <CrossIcon className="w-6 h-6" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="bg-blue-50 dark:bg-blue-900/20 p-4 rounded-2xl border border-blue-100 dark:border-blue-800">
              <p className="text-xs text-blue-700 dark:text-blue-300 font-bold uppercase tracking-wider mb-1">Configuración actual</p>
              <p className="text-sm font-medium">
                {resolvedConfig.width}×{resolvedConfig.height} mm, {resolvedConfig.columns}×{resolvedConfig.rows || 1} por hoja, espacios {resolvedConfig.columnGap}/{resolvedConfig.rowGap || 0} mm.
              </p>
            </div>
            <div className="bg-emerald-50 dark:bg-emerald-900/20 p-4 rounded-2xl border border-emerald-100 dark:border-emerald-800">
              <p className="text-xs text-emerald-700 dark:text-emerald-300 font-bold uppercase tracking-wider mb-1">Resumen de Impresión</p>
              <p className="text-sm font-medium">
                <span className="text-lg font-black text-emerald-600 dark:text-emerald-400">{printItems.reduce((sum, i) => sum + i.quantity, 0)}</span> etiquetas totales de <span className="text-lg font-black text-emerald-600 dark:text-emerald-400">{printItems.filter(i => i.quantity > 0).length}</span> productos.
              </p>
            </div>
          </div>

          <div className="flex justify-between items-center bg-gray-50 dark:bg-gray-800/50 p-4 rounded-2xl border border-gray-100 dark:border-gray-700">
            <p className="text-[10px] font-black text-gray-400 uppercase tracking-widest">Productos Seleccionados</p>
            <div className="flex gap-2">
              <button 
                onClick={() => setPrintItems(prev => prev.map(item => ({ ...item, quantity: 1 })))}
                className="px-2 py-1 text-[8px] font-black uppercase bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-md hover:bg-gray-100 transition-all"
              >
                Todos (1)
              </button>
              <button 
                onClick={() => setPrintItems(prev => prev.map(item => ({ ...item, quantity: item.product.stock > 0 ? item.product.stock : 1 })))}
                className="px-2 py-1 text-[8px] font-black uppercase bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-md hover:bg-gray-100 transition-all"
              >
                Según Stock
              </button>
            </div>
          </div>
          <div className="space-y-3">
            {printItems.map(item => (
              <div key={item.product.id} className="flex items-center gap-4 p-4 bg-gray-50 dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700">
                <div className="w-12 h-12 rounded-xl bg-white dark:bg-gray-700 flex items-center justify-center overflow-hidden border border-gray-200 dark:border-gray-600 flex-shrink-0">
                  {item.product.imageUrl ? (
                    <img src={item.product.imageUrl} alt="" className="w-full h-full object-cover" />
                  ) : (
                    <PackageIcon className="w-6 h-6 text-gray-300" />
                  )}
                </div>
                <div className="flex-1 min-w-0">
                  <p className="font-bold text-sm truncate uppercase">{item.product.name}</p>
                  <p className="text-[10px] text-gray-500 font-bold">SKU: {item.product.sku}</p>
                </div>
                <div className="flex items-center gap-2">
                  <button 
                    onClick={() => handleQuantityChange(item.product.id, item.quantity - 1)}
                    className="w-8 h-8 flex items-center justify-center rounded-lg bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-gray-500 hover:bg-gray-100 transition-colors"
                  >
                    -
                  </button>
                  <input 
                    type="number" 
                    value={item.quantity}
                    onChange={(e) => handleQuantityChange(item.product.id, parseInt(e.target.value) || 0)}
                    className="w-12 text-center bg-transparent font-black text-sm outline-none"
                  />
                  <button 
                    onClick={() => handleQuantityChange(item.product.id, item.quantity + 1)}
                    className="w-8 h-8 flex items-center justify-center rounded-lg bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 text-gray-500 hover:bg-gray-100 transition-colors"
                  >
                    +
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>

        <div className="p-6 bg-gray-50 dark:bg-gray-800/50 border-t border-gray-100 dark:border-gray-800 flex gap-3">
          <button 
            onClick={onClose}
            className="flex-1 py-4 text-xs font-black uppercase text-gray-400 bg-white dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-2xl hover:bg-gray-100 transition-all"
          >
            Cancelar
          </button>
          <button 
            onClick={handlePrint}
            disabled={isPrinting || printItems.reduce((sum, i) => sum + i.quantity, 0) === 0}
            className="flex-2 py-4 text-xs font-black uppercase text-white bg-accent rounded-2xl shadow-lg shadow-accent/20 hover:scale-105 transition-all disabled:opacity-50 disabled:hover:scale-100"
          >
            {isPrinting ? 'Preparando impresión...' : `Imprimir ${printItems.reduce((sum, i) => sum + i.quantity, 0)} Etiquetas`}
          </button>
        </div>
      </div>
    </div>
  );
};
