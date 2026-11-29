import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveReceiptHierarchyContacts } from './companyReceiptHelper';
import { buildReceiptEscPosBuffer } from './escposPrinter';
import { generateSalesOrderPDF, generateDebtPaymentReceiptPDF } from './pdfGenerator';
import type { Branch, Company, Settings, Store, SalesOrder } from '../types';

const companies: Company[] = [
  { id: 1, name: 'Alpha Global Retail Corp', status: 'Active', phone: '+255 22 999 0000' },
  { id: 2, name: 'Peter Grains Ltd', status: 'Active', phone: '+255 26 888 0000' },
  { id: 99, name: 'Singida Grain Millers Ltd', status: 'Active', isDemo: true, phone: '+255 26 250 1001' }
];

const branches: Branch[] = [
  { id: 10, companyId: 1, name: 'DSM HQ Main Branch', phone: '+255 22 211 0100' },
  { id: 20, companyId: 2, name: 'Dodoma Central Branch', phone: '+255 26 232 0200' }
];

const stores: Store[] = [
  { id: 100, branchId: 10, companyId: 1, name: 'DSM Store Alpha', location: 'Downtown', phone: '+255 22 1234' },
  { id: 200, branchId: 20, companyId: 2, name: 'Dodoma Depot', location: 'Market Rd', phone: '+255 26 4321' }
];

const settingsWithAlphaConfigured: Settings = {
  currency: 'USD',
  exchangeRate: 1,
  language: 'en',
  receiptConfigsByCompany: {
    '1': {
      companyId: 1,
      companyName: 'Alpha Global Retail Corp',
      address: 'Samora Ave, DSM',
      phone: '+255 22 999 0000',
      email: 'billing@alpha.co.tz',
      tinNumber: '100-200-300',
      logo: null,
      isConfigured: true
    }
  }
};

test('resolveReceiptHierarchyContacts returns Store, Branch, and Company phones for configured company', () => {
  const order: Partial<SalesOrder> = { id: 1, companyId: 1, storeId: 100 };
  const res = resolveReceiptHierarchyContacts({
    order,
    companyId: 1,
    companies,
    branches,
    stores,
    settings: settingsWithAlphaConfigured
  });

  assert.equal(res.storeName, 'DSM Store Alpha');
  assert.equal(res.storePhone, '+255 22 1234');
  assert.equal(res.branchName, 'DSM HQ Main Branch');
  assert.equal(res.branchPhone, '+255 22 211 0100');
  assert.equal(res.companyName, 'Alpha Global Retail Corp');
  assert.equal(res.companyPhone, '+255 22 999 0000');
  assert.equal(res.assistanceContacts.length, 3);
  assert.deepEqual(
    res.assistanceContacts.map(c => c.tier),
    ['store', 'branch', 'company']
  );
});

test('resolveReceiptHierarchyContacts enforces tenant isolation and omits unconfigured live company details', () => {
  // Order belongs to Peter Grains (company 2), which has NO receipt setup yet
  const order: Partial<SalesOrder> = { id: 2, companyId: 2, storeId: 200 };
  const res = resolveReceiptHierarchyContacts({
    order,
    companyId: 2,
    companies,
    branches,
    stores,
    settings: settingsWithAlphaConfigured
  });

  assert.equal(res.company.isConfigured, false);
  assert.equal(res.company.isDemo, false);
  assert.equal(res.companyName, '');
  assert.equal(res.companyPhone, '');
  assert.equal(res.storeName, 'Dodoma Depot');
  assert.equal(res.storePhone, '+255 26 4321');
  assert.equal(res.branchName, 'Dodoma Central Branch');
  assert.equal(res.branchPhone, '+255 26 232 0200');

  // Cross-company store ID must NOT leak onto Alpha receipt
  const crossTenantRes = resolveReceiptHierarchyContacts({
    order: { companyId: 1, storeId: 200 },
    companyId: 1,
    companies,
    branches,
    stores,
    settings: settingsWithAlphaConfigured
  });
  assert.equal(crossTenantRes.store, null);
  assert.equal(crossTenantRes.storePhone, '');
  assert.equal(crossTenantRes.branch, null);
  assert.equal(crossTenantRes.branchPhone, '');
  assert.equal(crossTenantRes.companyPhone, '+255 22 999 0000');
});

test('buildReceiptEscPosBuffer includes Store, Branch, and Company assistance phone numbers', () => {
  const bytes = buildReceiptEscPosBuffer(
    {
      soNumber: 'SO-1001',
      date: '2026-06-01',
      priceType: 'Retail',
      total: 100,
      paymentMethod: 'Cash',
      items: [{ name: 'Maize 50kg', qty: 4, price: 25 }]
    },
    {
      name: 'DSM Store Alpha',
      location: 'Downtown',
      phone: '+255 22 1234',
      branchName: 'DSM HQ Main Branch',
      branchPhone: '+255 22 211 0100',
      companyName: 'Alpha Global Retail Corp',
      companyPhone: '+255 22 999 0000'
    },
    { name: 'BestBuy Ltd' },
    '$',
    { paperWidth: '80mm', autoCut: false, openCashDrawer: false }
  );

  const ascii = Buffer.from(bytes).toString('latin1');
  assert.ok(ascii.includes('Tel: +255 22 999 0000'));
  assert.ok(ascii.includes('Store Tel: +255 22 1234'));
  assert.ok(ascii.includes('Branch Tel: +255 22 211 0100'));
  assert.ok(!ascii.includes('Company Tel: +255 22 999 0000'));
  assert.ok(ascii.includes('CUSTOMER ASSISTANCE / SUPPORT:'));
});

test('PDF generators succeed with Store and Branch contact details', () => {
  const doc1 = generateSalesOrderPDF({
    order: {
      id: 1,
      soNumber: 'SO-2026-100',
      customerId: 1,
      storeId: 100,
      date: '2026-06-01',
      priceType: 'Retail',
      status: 'Completed',
      items: [{ productId: 1, qty: 2, price: 50, cost: 40 }],
      total: 100,
      profit: 20
    },
    customer: { id: 1, name: 'BestBuy', type: 'Retail', phone: '+255 711 000 111', email: 'b@b.tz', creditLimit: 1000, balance: 0 },
    store: stores[0],
    branch: branches[0],
    stockItems: [],
    currentUser: null,
    currency: 'USD',
    exchangeRate: 1,
    language: 'en',
    companyDetails: {
      name: 'Alpha Global Retail Corp',
      branch: 'Samora Ave',
      phone: '+255 22 999 0000',
      email: 'billing@alpha.co.tz',
      tinNumber: '100-200-300',
      logo: null
    },
    save: false
  });
  assert.ok(doc1.output('arraybuffer').byteLength > 500);

  const doc2 = generateDebtPaymentReceiptPDF({
    receiptNumber: 'DRCP-2026-10',
    paymentDate: '2026-06-02',
    customerName: 'BestBuy',
    amountPaid: 50,
    previousBalance: 100,
    remainingBalance: 50,
    method: 'Cash',
    receivedBy: 'Alpha Manager',
    paidOrderNumbers: ['SO-2026-100'],
    storeName: stores[0].name,
    storePhone: stores[0].phone,
    branchName: branches[0].name,
    branchPhone: branches[0].phone,
    currency: 'USD',
    exchangeRate: 1,
    language: 'en',
    companyDetails: {
      name: 'Alpha Global Retail Corp',
      branch: 'Samora Ave',
      phone: '+255 22 999 0000',
      email: 'billing@alpha.co.tz',
      tinNumber: '100-200-300',
      logo: null
    },
    save: false
  });
  assert.ok(doc2.output('arraybuffer').byteLength > 500);
});
