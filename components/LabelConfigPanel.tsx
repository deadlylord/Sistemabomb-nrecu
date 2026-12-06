
import React, { useState, useEffect } from 'react';
import { LabelConfig, Store } from '../types';
import { CheckIcon } from './Icons';
import { encodePrice } from '../constants';
import { TagIcon } from 'lucide-react';
import { buildLabelPrintDocument, renderBarcodesInDocument, type PrintableLabelItem } from '../services/safeHtml';

interface LabelConfigPanelProps {
  store: Store;
  onSave: (config: LabelConfig) => void | Promise<void>;
}

export const LabelConfigPanel: React.FC<LabelConfigPanelProps> = ({ store, onSave }) => {
  const DEFAULT_CONFIG: LabelConfig = {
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

  const [config, setConfig] = useState<LabelConfig>({ ...DEFAULT_CONFIG, ...store.labelConfig });
  const [localValues, setLocalValues] = useState<Record<string, string>>({});

  useEffect(() => {
    const initialLocal: Record<string, string> = {};
    Object.entries(config).forEach(([key, value]) => {
      if (typeof value === 'number') {
        initialLocal[key] = value.toString();
      }
    });
    setLocalValues(initialLocal);
  }, []);

  const handleChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    
    if (type === 'checkbox') {
      const checked = (e.target as HTMLInputElement).checked;
      setConfig(prev => ({ ...prev, [name]: checked }));
      return;
    }

    if (name === 'orientation') {
      setConfig(prev => ({ ...prev, [name]: value as 'portrait' | 'landscape' }));
      return;
    }

    // For numeric inputs, update local string state first
    setLocalValues(prev => ({ ...prev, [name]: value }));

    // Only update main config if it's a valid number
    const numValue = parseFloat(value);
    if (!isNaN(numValue)) {
      setConfig(prev => ({ ...prev, [name]: numValue }));
    }
  };

  const [showSuccess, setShowSuccess] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const persistConfig = async (next: LabelConfig) => {
    if (isSaving) return;
    setIsSaving(true); setSaveError(''); setShowSuccess(false);
    try { await onSave(next); setShowSuccess(true); }
    catch (error) { setSaveError(error instanceof Error ? error.message : 'No se pudo guardar la configuración.'); }
    finally { setIsSaving(false); }
  };
  const handleReset = async () => {
    if (window.confirm('¿Estás seguro de que deseas restablecer la configuración a los valores predeterminados?')) {
      setConfig(DEFAULT_CONFIG); setLocalValues({}); await persistConfig(DEFAULT_CONFIG);
    }
  };
  const handleSave = () => persistConfig(config);

  const handleTestPrint = async () => {
    const rows = Math.max(1, Math.floor(config.rows || 1));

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

    const page: PrintableLabelItem[] = Array.from({ length: config.columns * rows }).map((_, i) => {
      const colIndex = i % config.columns;
      return {
        storeName: store.receiptName || store.name || 'Boutique',
        productName: `PRUEBA ${i + 1}`,
        barcodeValue: `SKU-TEST-${i + 1}`,
        sku: `SKU-TEST-${i + 1}`,
        priceText: '$ 99.999',
        isFirstCol: config.columns > 1 && colIndex === 0,
        isLastCol: config.columns > 1 && colIndex === config.columns - 1,
      };
    });

    const html = buildLabelPrintDocument({
      config,
      pages: [page],
      nowrapProductName: true,
      applyCenterOffset: true,
    });
    frameDoc.open();
    frameDoc.write(html);
    frameDoc.close();
    frameDoc.title = '';

    await renderBarcodesInDocument(frameDoc);
    setTimeout(() => {
      printFrame.contentWindow?.focus();
      printFrame.contentWindow?.print();
    }, 150);
  };

  return (
    <div className="space-y-6 relative">
      {saveError && <p role="alert" className="text-red-600">{saveError}</p>}
      {showSuccess && (
        <div className="absolute -top-12 right-0 bg-green-600 text-white px-4 py-2 rounded-lg shadow-lg animate-fade-in flex items-center gap-2 z-50">
          <CheckIcon className="w-4 h-4" />
          <span className="text-xs font-bold uppercase tracking-widest">Configuración Guardada</span>
        </div>
      )}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-4 bg-gray-50 dark:bg-gray-800/50 p-4 rounded-xl border border-gray-200 dark:border-gray-700">
          <h3 className="font-bold text-gray-700 dark:text-text-light border-b border-gray-200 dark:border-gray-700 pb-2">Dimensiones y Diseño</h3>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Ancho (mm)</label>
              <input 
                type="number" 
                name="width" 
                value={localValues.width ?? config.width} 
                onChange={handleChange}
                className="w-full bg-white dark:bg-gray-700 p-2 rounded-lg border outline-none font-bold text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Alto (mm)</label>
              <input 
                type="number" 
                name="height" 
                value={localValues.height ?? config.height} 
                onChange={handleChange}
                className="w-full bg-white dark:bg-gray-700 p-2 rounded-lg border outline-none font-bold text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Columnas</label>
              <input 
                type="number" 
                name="columns" 
                value={localValues.columns ?? config.columns} 
                onChange={handleChange}
                className="w-full bg-white dark:bg-gray-700 p-2 rounded-lg border outline-none font-bold text-sm"
                min="1"
                max="4"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Filas por hoja</label>
              <input
                type="number"
                name="rows"
                value={localValues.rows ?? (config.rows || 1)}
                onChange={handleChange}
                className="w-full bg-white dark:bg-gray-700 p-2 rounded-lg border outline-none font-bold text-sm"
                min="1"
                max="20"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Espacio horizontal (mm)</label>
              <input 
                type="number" 
                name="columnGap" 
                step="0.1"
                value={localValues.columnGap ?? config.columnGap} 
                onChange={handleChange}
                className="w-full bg-white dark:bg-gray-700 p-2 rounded-lg border outline-none font-bold text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Espacio vertical (mm)</label>
              <input
                type="number"
                name="rowGap"
                step="0.1"
                value={localValues.rowGap ?? (config.rowGap || 0)}
                onChange={handleChange}
                className="w-full bg-white dark:bg-gray-700 p-2 rounded-lg border outline-none font-bold text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Margen Izquierdo (mm)</label>
              <input 
                type="number" 
                name="horizontalOffset" 
                step="0.1"
                value={localValues.horizontalOffset ?? (config.horizontalOffset || 0)} 
                onChange={handleChange}
                className="w-full bg-white dark:bg-gray-700 p-2 rounded-lg border outline-none font-bold text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Ajuste Centro (mm)</label>
              <input 
                type="number" 
                name="centerOffset" 
                step="0.1"
                value={localValues.centerOffset ?? (config.centerOffset || 0)} 
                onChange={handleChange}
                className="w-full bg-white dark:bg-gray-700 p-2 rounded-lg border outline-none font-bold text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Margen Superior (mm)</label>
              <input
                type="number"
                name="verticalOffset"
                step="0.1"
                value={localValues.verticalOffset ?? (config.verticalOffset || 0)}
                onChange={handleChange}
                className="w-full bg-white dark:bg-gray-700 p-2 rounded-lg border outline-none font-bold text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Orientación</label>
              <select 
                name="orientation" 
                value={config.orientation} 
                onChange={handleChange}
                className="w-full bg-white dark:bg-gray-700 p-2 rounded-lg border outline-none font-bold text-sm"
              >
                <option value="portrait">Vertical (Portrait)</option>
                <option value="landscape">Horizontal (Landscape)</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Tamaño Fuente</label>
              <input 
                type="number" 
                name="fontSize" 
                value={localValues.fontSize ?? config.fontSize} 
                onChange={handleChange}
                className="w-full bg-white dark:bg-gray-700 p-2 rounded-lg border outline-none font-bold text-sm"
              />
            </div>
          </div>

          <h3 className="font-bold text-gray-700 dark:text-text-light border-t border-gray-200 dark:border-gray-700 pt-4 pb-2 flex justify-between items-center">
            <span>Código de Barras</span>
            <span className="text-[10px] text-accent font-black uppercase tracking-widest">Sugerido: 1.2 - 1.5</span>
          </h3>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Ancho Barras</label>
              <input 
                type="number" 
                name="barcodeWidth" 
                step="0.1"
                value={localValues.barcodeWidth ?? config.barcodeWidth} 
                onChange={handleChange}
                className="w-full bg-white dark:bg-gray-700 p-2 rounded-lg border outline-none font-bold text-sm"
              />
            </div>
            <div>
              <label className="block text-xs font-bold text-gray-400 uppercase mb-1">Alto Barras</label>
              <input 
                type="number" 
                name="barcodeHeight" 
                value={localValues.barcodeHeight ?? config.barcodeHeight} 
                onChange={handleChange}
                className="w-full bg-white dark:bg-gray-700 p-2 rounded-lg border outline-none font-bold text-sm"
              />
            </div>
          </div>

          <h3 className="font-bold text-gray-700 dark:text-text-light border-t border-gray-200 dark:border-gray-700 pt-4 pb-2">Información Visible</h3>
          <div className="grid grid-cols-2 gap-2">
            <label className="flex items-center space-x-2 cursor-pointer p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors">
              <input type="checkbox" name="showPrice" checked={config.showPrice} onChange={handleChange} className="h-4 w-4 rounded border-gray-300 text-accent focus:ring-accent" />
              <span className="text-sm">Precio</span>
            </label>
            <label className="flex items-center space-x-2 cursor-pointer p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors">
              <input type="checkbox" name="showName" checked={config.showName} onChange={handleChange} className="h-4 w-4 rounded border-gray-300 text-accent focus:ring-accent" />
              <span className="text-sm">Nombre</span>
            </label>
            <label className="flex items-center space-x-2 cursor-pointer p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors">
              <input type="checkbox" name="showSku" checked={config.showSku} onChange={handleChange} className="h-4 w-4 rounded border-gray-300 text-accent focus:ring-accent" />
              <span className="text-sm">SKU</span>
            </label>
            <label className="flex items-center space-x-2 cursor-pointer p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg transition-colors">
              <input type="checkbox" name="showSupplier" checked={config.showSupplier} onChange={handleChange} className="h-4 w-4 rounded border-gray-300 text-accent focus:ring-accent" />
              <span className="text-sm">Proveedor</span>
            </label>
          </div>
        </div>

        <div className="space-y-4">
          <h3 className="font-bold text-gray-700 dark:text-text-light flex justify-between items-center">
            <span>Vista Previa del Diseño</span>
            <span className="text-[10px] uppercase bg-gray-200 dark:bg-gray-700 px-2 py-1 rounded">
              {config.columns}×{config.rows || 1} etiquetas por hoja
            </span>
          </h3>
          <div className="flex justify-center bg-gray-200 dark:bg-gray-900 p-4 rounded-xl border-2 border-dashed border-gray-300 dark:border-gray-700 overflow-auto min-h-[400px] items-start">
            <div 
              className="grid p-2 bg-white/50 dark:bg-white/10 rounded shadow-inner"
              style={{ 
                gridTemplateColumns: `repeat(${config.columns}, ${config.width}mm)`,
                gridTemplateRows: `repeat(${config.rows || 1}, ${config.height}mm)`,
                columnGap: `${config.columnGap}mm`,
                rowGap: `${config.rowGap || 0}mm`,
                paddingLeft: `${Math.max(0, config.horizontalOffset || 0)}mm`,
                paddingTop: `${Math.max(0, config.verticalOffset || 0)}mm`,
                width: 'max-content'
              }}
            >
              {[...Array(config.columns * (config.rows || 1))].map((_, i) => {
                const colIndex = i % config.columns;
                const isLeftColumn = colIndex === 0;
                const isRightColumn = colIndex === config.columns - 1 && config.columns > 1;
                const centerOffset = config.centerOffset || 0;

                return (
                  <div 
                    key={i}
                    className="relative overflow-hidden"
                    style={{
                      width: `${config.width}mm`,
                      height: `${config.height}mm`,
                      backgroundColor: 'white',
                      boxSizing: 'border-box',
                      boxShadow: '0 2px 5px rgba(0,0,0,0.1)',
                      color: 'black',
                      fontFamily: 'monospace',
                      border: '1px solid #ddd'
                    }}
                  >
                    <div 
                      className="flex flex-col justify-center items-center text-center p-[2mm] box-border"
                      style={{
                        width: config.orientation === 'landscape' ? `${config.height}mm` : '100%',
                        height: config.orientation === 'landscape' ? `${config.width}mm` : '100%',
                        position: config.orientation === 'landscape' ? 'absolute' : 'relative',
                        top: config.orientation === 'landscape' ? '50%' : 'auto',
                        left: config.orientation === 'landscape' ? '50%' : 'auto',
                        transform: config.orientation === 'landscape' ? 'translate(-50%, -50%) rotate(-90deg)' : 'none',
                        transformOrigin: 'center',
                        paddingLeft: isLeftColumn ? `${2 + centerOffset}mm` : '2mm',
                        paddingRight: isRightColumn ? `${2 + centerOffset}mm` : '2mm'
                      }}
                    >
                    <div style={{ fontSize: `${config.fontSize * 0.7}pt`, fontWeight: 'bold', textTransform: 'uppercase', marginBottom: '0.5mm', opacity: 0.8 }}>{store.receiptName || store.name}</div>
                    {config.showName && <div style={{ fontSize: `${config.fontSize * 0.9}pt`, fontWeight: 'bold', textTransform: 'uppercase', marginBottom: '0.5mm', whiteSpace: 'nowrap', overflow: 'hidden', width: '100%' }}>PRODUCTO ${i + 1}</div>}
                    
                    <div style={{ width: '100%', height: `${config.barcodeHeight * 0.25}mm`, display: 'flex', alignItems: 'stretch', justifyContent: 'center', margin: '0.5mm 0' }}>
                      {[...Array(20)].map((_, idx) => (
                        <div key={idx} style={{ width: `${Math.random() * 3 + 1}px`, backgroundColor: idx % 2 === 0 ? 'black' : 'transparent', marginRight: '1px' }} />
                      ))}
                    </div>

                    {config.showSku && <div style={{ fontSize: `${config.fontSize * 0.8}pt`, fontWeight: 'bold' }}>SKU-TEST-${i + 1}</div>}
                    <div style={{ fontSize: `${config.fontSize * 0.7}pt`, fontWeight: 'bold', borderTop: '0.2mm solid #000', paddingTop: '0.5mm', marginTop: '0.5mm' }}>
                      180326-ABCDE
                    </div>
                    {config.showPrice && <div style={{ fontSize: `${config.fontSize * 1.1}pt`, fontWeight: 'black', marginTop: '0.5mm' }}>$ 99.999</div>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
          <div className="flex gap-3">
            <button 
              onClick={handleTestPrint}
              className="flex-1 py-3 text-xs font-black uppercase text-accent border-2 border-accent rounded-xl hover:bg-accent hover:text-white transition-all flex items-center justify-center gap-2"
            >
              <TagIcon className="w-4 h-4" />
              Impresión de Prueba
            </button>
          </div>
          <p className="text-[10px] text-gray-500 text-center italic">La vista previa representa una hoja/avance real de {config.columns * (config.rows || 1)} etiqueta(s), incluidos sus espacios.</p>
        </div>
      </div>

      <div className="flex justify-between gap-3">
        <button 
          disabled={isSaving} onClick={handleReset}
          className="bg-gray-200 dark:bg-gray-700 text-gray-700 dark:text-gray-200 font-black uppercase tracking-widest py-4 px-10 rounded-2xl flex items-center justify-center space-x-2 transition-all duration-300 hover:scale-105 shadow-lg"
        >
          <span>Restablecer</span>
        </button>
        <button 
          disabled={isSaving} onClick={handleSave}
          className="bg-accent text-white font-black uppercase tracking-widest py-4 px-10 rounded-2xl flex items-center justify-center space-x-2 transition-all duration-300 hover:scale-105 shadow-lg shadow-accent/20"
        >
          <CheckIcon className="w-5 h-5" />
          <span>Guardar Configuración</span>
        </button>
      </div>
    </div>
  );
};
