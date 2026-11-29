import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { StockItem } from '../types';
import {
  getProductRegisteredStoreIds,
  isProductRegisteredInStore,
  filterProductsForStoreScope,
  isProductLowStockInStore,
  isProductLowStockForScope,
  getLowStockProductsForScope,
  getScopedStockQty,
  registerStoreOnProduct,
  buildStoreScopedProductFields
} from './storeProductHelper';

const makeProduct = (overrides: Partial<StockItem>): StockItem => ({
  id: 1,
  companyId: 1,
  name: 'Test Product',
  code: 'TP-001',
  category: 'General',
  stock: {},
  purchasePrice: 100,
  retailPrice: 150,
  wholesalePrice: 130,
  lowStockQty: 5,
  ...overrides
});

describe('storeProductHelper - Store-independent products within the same company', () => {
  it('shows a product registered only in Store A strictly in Store A, and hides it from Store B', () => {
    const storeAOnly = makeProduct({
      id: 10,
      storeId: 1,
      registeredStoreIds: [1],
      stock: { 1: 25 }
    });
    const storeBOnly = makeProduct({
      id: 11,
      storeId: 2,
      registeredStoreIds: [2],
      stock: { 2: 3 }
    });

    assert.equal(isProductRegisteredInStore(storeAOnly, 1), true);
    assert.equal(isProductRegisteredInStore(storeAOnly, 2), false);

    const storeAList = filterProductsForStoreScope([storeAOnly, storeBOnly], { currentStoreId: 1 });
    assert.deepEqual(storeAList.map(p => p.id), [10]);

    const storeBList = filterProductsForStoreScope([storeAOnly, storeBOnly], { currentStoreId: 2 });
    assert.deepEqual(storeBList.map(p => p.id), [11]);
  });

  it('never marks an unregistered Store A product as Low Stock inside Store B', () => {
    const storeAHealthy = makeProduct({
      id: 20,
      storeId: 1,
      registeredStoreIds: [1],
      stock: { 1: 100 },
      lowStockQty: 5
    });
    const storeALow = makeProduct({
      id: 21,
      storeId: 1,
      registeredStoreIds: [1],
      stock: { 1: 2 },
      lowStockQty: 5
    });

    // Store B should NOT see storeAHealthy or storeALow as low stock!
    assert.equal(isProductLowStockInStore(storeAHealthy, 2), false);
    assert.equal(isProductLowStockInStore(storeALow, 2), false);
    assert.deepEqual(getLowStockProductsForScope([storeAHealthy, storeALow], { currentStoreId: 2 }), []);

    // Store A sees only storeALow as low stock
    assert.equal(isProductLowStockInStore(storeAHealthy, 1), false);
    assert.equal(isProductLowStockInStore(storeALow, 1), true);
    assert.deepEqual(getLowStockProductsForScope([storeAHealthy, storeALow], { currentStoreId: 1 }).map(p => p.id), [21]);
  });

  it('in All Stores view, checks Low Stock only for stores where the product IS registered', () => {
    const storeAHealthyOnly = makeProduct({
      id: 30,
      storeId: 1,
      registeredStoreIds: [1],
      stock: { 1: 80 },
      lowStockQty: 5
    });

    // Even when Company has Store 1 & Store 2, storeAHealthyOnly is NOT low stock because Store 2 doesn't carry it
    assert.equal(
      isProductLowStockForScope(storeAHealthyOnly, { currentStoreId: null, activeStoreIds: [1, 2] }),
      false
    );
    assert.deepEqual(
      getLowStockProductsForScope([storeAHealthyOnly], { currentStoreId: null, activeStoreIds: [1, 2] }),
      []
    );
    assert.equal(
      getScopedStockQty(storeAHealthyOnly, { currentStoreId: null, activeStoreIds: [1, 2] }),
      80
    );
  });

  it('preserves backward compatibility for legacy products using stock keys without registeredStoreIds', () => {
    const legacyMultiStore = makeProduct({
      id: 40,
      stock: { 1: 8, 2: 50 }
    });
    const legacySingleStore = makeProduct({
      id: 41,
      stock: { 1: 12 }
    });

    assert.deepEqual(getProductRegisteredStoreIds(legacyMultiStore), [1, 2]);
    assert.equal(isProductRegisteredInStore(legacyMultiStore, 2), true);
    assert.equal(isProductRegisteredInStore(legacySingleStore, 2), false);
    assert.equal(isProductLowStockInStore(legacySingleStore, 2), false);
  });

  it('registers destination store when accepting a stock transfer from Store A to Store B', () => {
    const storeAOnly = makeProduct({
      id: 50,
      storeId: 1,
      registeredStoreIds: [1],
      stock: { 1: 40 }
    });

    assert.equal(isProductRegisteredInStore(storeAOnly, 2), false);

    const afterTransfer = registerStoreOnProduct(storeAOnly, 2);
    assert.equal(isProductRegisteredInStore(afterTransfer, 1), true);
    assert.equal(isProductRegisteredInStore(afterTransfer, 2), true);
    assert.equal(afterTransfer.stock[2], 0);
  });

  it('builds store-scoped fields on product creation without zero-filling unregistered stores', () => {
    const created = buildStoreScopedProductFields([1]);
    assert.equal(created.storeId, 1);
    assert.deepEqual(created.registeredStoreIds, [1]);
    assert.deepEqual(created.stock, { 1: 0 });
    assert.equal(Object.prototype.hasOwnProperty.call(created.stock, '2'), false);
  });

  it('respects subUnitConversion when evaluating low stock inside a registered store', () => {
    const subUnitItem = makeProduct({
      id: 60,
      storeId: 1,
      registeredStoreIds: [1],
      useSubUnitPricing: true,
      subUnitConversion: 10,
      lowStockQty: 5,
      stock: { 1: 60 } // 60 / 10 = 6 main units (> 5 -> NOT low stock)
    });
    assert.equal(isProductLowStockInStore(subUnitItem, 1), false);
    assert.equal(isProductLowStockInStore({ ...subUnitItem, stock: { 1: 40 } }, 1), true); // 4 <= 5
  });
});
