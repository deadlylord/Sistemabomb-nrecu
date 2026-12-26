
import React, { useEffect, useRef, useState } from 'react';
import { DEFAULT_COMPANY_ID, Product, type Store } from '../types';
import ProductCard from './ProductCard';
import type { OpenWarehouseMovement } from '../services/warehouse';

const MOBILE_BATCH_SIZE = 24;

interface ProductGridProps {
  products: Product[];
  progressive?: boolean;
  warehouseView?: boolean;
  warehouseStore?: Store;
  onMoveWarehouse?: OpenWarehouseMovement;
  preOrderSelection?: boolean;
  performanceTrends?: Record<string, 'up' | 'down' | 'stable'>;
  onAddToCart: (product: Product) => void;
  onEditImage: (product: Product) => void;
  onEditProduct: (product: Product) => void;
  onShowPerformance: (product: Product) => void;
  isAdmin: boolean;
  justAddedProductId: string | null;
  verifiedProducts: Set<string>;
  onToggleProductVerification: (productId: string) => void;
  recentSalesMap?: Record<string, number>;
  trendingProductIds?: Set<string>;
}

const ProductGrid: React.FC<ProductGridProps> = ({ 
  products,
  progressive = false,
  warehouseView,
  warehouseStore,
  onMoveWarehouse,
  preOrderSelection = false,
  performanceTrends, 
  onAddToCart, 
  onEditImage, 
  onEditProduct, 
  onShowPerformance, 
  isAdmin, 
  justAddedProductId, 
  verifiedProducts, 
  onToggleProductVerification,
  recentSalesMap,
  trendingProductIds
}) => {
  const [visibleCount, setVisibleCount] = useState(MOBILE_BATCH_SIZE);
  const gridRef = useRef<HTMLDivElement>(null);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const focusNextCardRef = useRef<number | null>(null);
  const hasMore = progressive && products.length > visibleCount;
  const visibleProducts = progressive ? products.slice(0, visibleCount) : products;

  useEffect(() => {
    const button = moreButtonRef.current;
    if (!hasMore || !button || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some(entry => entry.isIntersecting) || button === document.activeElement) return;
      observer.disconnect();
      setVisibleCount(count => count + MOBILE_BATCH_SIZE);
    }, { rootMargin: '0px 0px 160px 0px' });
    observer.observe(button);
    return () => observer.disconnect();
  }, [hasMore, visibleCount]);

  useEffect(() => {
    if (focusNextCardRef.current === null) return;
    const nextCard = gridRef.current?.children[focusNextCardRef.current] as HTMLElement | undefined;
    focusNextCardRef.current = null;
    nextCard?.focus();
  }, [visibleCount]);

  return (
    <>
      <div ref={gridRef} className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5 2xl:grid-cols-6 gap-3">
        {visibleProducts.map(product => (
          <ProductCard 
              key={product.id} 
              product={product}
              warehouseView={warehouseView}
              onMoveWarehouse={warehouseStore && product.storeId === warehouseStore.id
                  && (product.companyId || DEFAULT_COMPANY_ID) === (warehouseStore.companyId || DEFAULT_COMPANY_ID)
                  ? onMoveWarehouse : undefined}
              preOrderSelection={preOrderSelection}
              performanceTrend={performanceTrends?.[product.id]}
              onAddToCart={onAddToCart} 
              onEditImage={onEditImage} 
              onEditProduct={onEditProduct}
              onShowPerformance={onShowPerformance}
              isAdmin={isAdmin}
              justAddedProductId={justAddedProductId}
              isVerified={verifiedProducts.has(product.id)}
              onToggleVerification={onToggleProductVerification}
              isTrending={trendingProductIds?.has(product.id)}
              needsRecompra={(recentSalesMap?.[product.id] || 0) > 0 && product.stock <= 2}
              recentSalesQty={recentSalesMap?.[product.id]}
          />
        ))}
      </div>
      {hasMore && (
        <button
          ref={moreButtonRef}
          type="button"
          onClick={event => {
            if (event.detail === 0) focusNextCardRef.current = visibleCount;
            setVisibleCount(count => count + MOBILE_BATCH_SIZE);
          }}
          className="mt-3 min-h-10 w-full rounded-lg border border-slate-300 dark:border-slate-700 px-3 text-sm font-semibold text-accent"
        >
          Mostrar más productos
        </button>
      )}
    </>
  );
};

export default ProductGrid;
