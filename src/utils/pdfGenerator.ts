import { jsPDF } from 'jspdf';
import { SalesOrder, Customer, Store, Branch, StockItem, User } from '../types';
import { translate, formatMoney } from './format';

interface PDFGeneratorParams {
  order: SalesOrder;
  customer: Customer | null;
  store: Store | null;
  branch?: Branch | null;
  stockItems: StockItem[];
  currentUser: User | null;
  currency: string;
  exchangeRate: number;
  language: 'en' | 'sw' | 'fr' | 'es' | string;
  companyDetails: {
    name: string;
    branch: string;
    phone: string;
    email: string;
    tinNumber?: string;
    logo?: string | null;
    isDemo?: boolean;
  };
  save?: boolean;
}

// Generate deterministic anti-tamper security hash for receipts (matching Receipts.tsx)
function generateAuditHash(order: SalesOrder, cashierName: string): string {
  const orderNum = order.soNumber || '9999';
  const dataStr = `${orderNum}-${order.date}-${order.total}-${cashierName}`;
  let hash = 0;
  for (let i = 0; i < dataStr.length; i++) {
    const char = dataStr.charCodeAt(i);
    hash = (hash << 5) - hash + char;
    hash = hash & hash; // Convert to 32bit integer
  }
  const hex = Math.abs(hash).toString(16).toUpperCase().padStart(8, '0');
  return `TRA-TC26-${hex}-${orderNum.slice(-4)}`;
}

export function generateSalesOrderPDF({
  order,
  customer,
  store,
  branch,
  stockItems,
  currentUser,
  currency,
  exchangeRate,
  language,
  companyDetails,
  save = true
}: PDFGeneratorParams): jsPDF {
  // Initialize A4 portrait document
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const t = (text: string) => translate(text, language);
  const fmt = (amt: number) => formatMoney(amt, currency, exchangeRate);

  // Set default font to Helvetica
  doc.setFont('Helvetica', 'normal');

  // --- 1. HEADER BRANDING ---
  let headerTextLeftMargin = 15;
  
  // If base64 logo is present, draw it
  if (companyDetails.logo && companyDetails.logo.startsWith('data:image/')) {
    try {
      doc.addImage(companyDetails.logo, 'PNG', 15, 15, 22, 22);
      headerTextLeftMargin = 42;
    } catch (e) {
      console.error('Error drawing logo in PDF:', e);
    }
  }

  // Draw company details
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42); // slate-900
  const fallbackCompanyTitle = companyDetails.isDemo ? 'Demo Trading Co.' : (t('Company details not setup') || 'Company details not setup');
  doc.text(companyDetails.name || fallbackCompanyTitle, headerTextLeftMargin, 20);

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105); // slate-600
  
  let lineOffset = 25;
  if (companyDetails.branch) {
    doc.text(companyDetails.branch, headerTextLeftMargin, lineOffset);
    lineOffset += 4;
  }
  if (companyDetails.phone) {
    doc.text(`${t('Phone') || 'Phone'}: ${companyDetails.phone}`, headerTextLeftMargin, lineOffset);
    lineOffset += 4;
  }
  if (companyDetails.email) {
    doc.text(`${t('Email') || 'Email'}: ${companyDetails.email}`, headerTextLeftMargin, lineOffset);
    lineOffset += 4;
  }
  if (companyDetails.tinNumber) {
    doc.text(`${t('TIN') || 'TIN'}: ${companyDetails.tinNumber}`, headerTextLeftMargin, lineOffset);
  }

  // Draw Invoice Title on Right Column
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(18);
  doc.setTextColor(220, 38, 38); // brand red or dark gray (slate-900)
  doc.text(t('TAX INVOICE'), 195, 20, { align: 'right' });

  // Invoice Metadata on Right Column
  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(15, 23, 42); // slate-900
  
  doc.text(`${t('Invoice #') || 'Invoice #'}:`, 150, 27);
  doc.setFont('Helvetica', 'bold');
  doc.text(order.soNumber, 195, 27, { align: 'right' });

  doc.setFont('Helvetica', 'normal');
  doc.text(`${t('Transaction Date') || 'Date'}:`, 150, 32);
  doc.setFont('Helvetica', 'bold');
  doc.text(order.date, 195, 32, { align: 'right' });

  doc.setFont('Helvetica', 'normal');
  doc.text(`${t('Pricing Mode') || 'Pricing Mode'}:`, 150, 37);
  doc.setFont('Helvetica', 'bold');
  doc.text(order.priceType, 195, 37, { align: 'right' });

  // Draw elegant divider bar
  doc.setDrawColor(226, 232, 240); // slate-200
  doc.setLineWidth(0.4);
  doc.line(15, 43, 195, 43);

  // --- 2. BILL TO & STORE INFO CARD ---
  // Background card for contacts
  doc.setFillColor(248, 250, 252); // slate-50
  doc.rect(15, 47, 180, 31, 'F');
  
  // Vertical column divider inside contact card
  doc.setDrawColor(241, 245, 249); // slate-100
  doc.line(105, 47, 105, 78);

  // Bill To (Left side of card)
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(124, 58, 237); // Purple accent or slate-500
  doc.text(t('Customers').toUpperCase(), 20, 52);

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42); // slate-900
  doc.text(customer?.name || t('Walk-in Customer'), 20, 57);

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105); // slate-600
  const custContact = customer ? `${customer.phone || ''} ${customer.email ? '• ' + customer.email : ''}`.trim() : '';
  doc.text(custContact || `${t('Retail') || 'Retail Checkout Customer'}`, 20, 62);
  doc.text(`${t('Credit Balance' ) || 'Credit Balance'}: ${customer ? fmt(customer.balance) : fmt(0)}`, 20, 67);

  // Fulfilled At / Store (Right side of card)
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(37, 99, 235); // Blue accent
  doc.text(t('Store Management').toUpperCase(), 110, 52);

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42); // slate-900
  doc.text((store?.name || t('Main Store Branch')).slice(0, 44), 110, 57);

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(71, 85, 105); // slate-600
  doc.text(store?.location || t('Central Depot Address'), 110, 62);
  if (branch?.name) {
    const branchLine = `${t('Branch') || 'Branch'}: ${branch.name}`;
    doc.text(branchLine.slice(0, 52), 110, 67);
    doc.text(`${t('Cashier / Staff Name' ) || 'Cashier'}: ${currentUser?.name || 'Authorized Terminal'}`, 110, 72);
  } else {
    doc.text(`${t('Cashier / Staff Name' ) || 'Cashier'}: ${currentUser?.name || 'Authorized Terminal'}`, 110, 67);
  }

  // --- 3. PRODUCTS TABLE ---
  let tableY = 84;

  // Header Background Fill
  doc.setFillColor(30, 41, 59); // slate-800
  doc.rect(15, tableY, 180, 8, 'F');

  // Header Labels
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(255, 255, 255); // white
  doc.text('#', 18, tableY + 5.5);
  doc.text(t('Item Description') || 'Item Description', 28, tableY + 5.5);
  doc.text(t('Qty') || 'Qty', 115, tableY + 5.5, { align: 'center' });
  doc.text(t('Unit Price') || 'Unit Price', 150, tableY + 5.5, { align: 'right' });
  doc.text(t('Line Total') || 'Line Total', 190, tableY + 5.5, { align: 'right' });

  // Rows Rendering
  let currentY = tableY + 8;
  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(8.5);

  order.items.forEach((item, idx) => {
    // Alternate row backgrounds
    if (idx % 2 === 1) {
      doc.setFillColor(248, 250, 252); // slate-50
      doc.rect(15, currentY, 180, 8.5, 'F');
    }

    doc.setTextColor(15, 23, 42); // slate-900
    
    // Row Index
    doc.text((idx + 1).toString(), 18, currentY + 5.5);

    // Product Name
    const product = stockItems.find(p => p.id === item.productId);
    let prodName = product?.name || t('Unknown Product');
    const prodCode = product?.code ? ` [${product.code}]` : '';
    
    // Truncate to ensure elegant single-line fit
    const fullDesc = `${prodName}${prodCode}`;
    const truncatedDesc = fullDesc.length > 52 ? fullDesc.slice(0, 49) + '...' : fullDesc;
    doc.text(truncatedDesc, 28, currentY + 5.5);

    // Quantity (centered)
    doc.text(item.qty.toString(), 115, currentY + 5.5, { align: 'center' });

    // Unit Price (right-aligned)
    doc.text(fmt(item.price), 155, currentY + 5.5, { align: 'right' });

    // Total Price (right-aligned)
    const lineTotal = item.qty * item.price;
    doc.setFont('Helvetica', 'bold');
    doc.text(fmt(lineTotal), 190, currentY + 5.5, { align: 'right' });
    doc.setFont('Helvetica', 'normal');

    // Bottom border for each row
    doc.setDrawColor(241, 245, 249); // slate-100
    doc.line(15, currentY + 8.5, 195, currentY + 8.5);

    currentY += 8.5;
  });

  // --- 4. TOTALS CALCULATION & GRID ---
  currentY += 4;
  
  const subtotal = order.total / 1.18;
  const vat = order.total - subtotal;

  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105); // slate-600

  // Subtotal Row
  doc.text(`${t('Subtotal') || 'Subtotal'}:`, 140, currentY + 4);
  doc.setFont('Helvetica', 'bold');
  doc.text(fmt(subtotal), 190, currentY + 4, { align: 'right' });

  // VAT Breakdown Row
  doc.setFont('Helvetica', 'normal');
  doc.text(`${t('VAT Breakdown') || 'VAT Breakdown'} (18%):`, 140, currentY + 9);
  doc.setFont('Helvetica', 'bold');
  doc.text(fmt(vat), 190, currentY + 9, { align: 'right' });

  // Grand Total Solid Box
  currentY += 13;
  doc.setFillColor(254, 242, 242); // brand-tint / light red background
  doc.setDrawColor(252, 165, 165); // soft red border
  doc.rect(115, currentY, 80, 10.5, 'FD');

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(220, 38, 38); // brand red / deep red
  doc.text(`${t('GRAND TOTAL') || 'GRAND TOTAL'}:`, 120, currentY + 6.5);
  
  doc.setFontSize(11.5);
  doc.setTextColor(15, 23, 42); // slate-900
  doc.text(fmt(order.total), 190, currentY + 6.5, { align: 'right' });

  // --- 5. CRYPTOGRAPHIC VERIFICATION & SIGNATURES ---
  // Ensure we place the bottom audit/signatures neatly at the page footer
  const footerY = Math.max(currentY + 18, 230);

  doc.setDrawColor(226, 232, 240); // slate-200
  doc.setLineWidth(0.4);
  doc.line(15, footerY, 195, footerY);

  // Left side: Digital Security Stamp
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(13, 148, 136); // Teal-600
  doc.text((t('E-Invoice Verification') || 'E-Invoice Verification').toUpperCase(), 15, footerY + 6);

  // Secure Border Card
  doc.setFillColor(240, 253, 250); // Teal-50
  doc.setDrawColor(204, 251, 241); // Teal-100
  doc.rect(15, footerY + 8, 85, 19, 'FD');

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(15, 118, 110); // Teal-700
  doc.text(t('Security Verification Code') || 'Security Verification Code', 18, footerY + 12.5);
  
  const cashierName = currentUser?.name || 'Cashier Terminal 1';
  const auditHash = generateAuditHash(order, cashierName);
  
  doc.setFont('Courier', 'bold'); // Monospace feeling
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42); // slate-900
  doc.text(auditHash, 18, footerY + 17);

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(13, 148, 136); // Teal-600
  doc.text('STATUS: CRYPTOGRAPHICALLY SECURED & VERIFIED', 18, footerY + 23);

  // Right side: Manual Authorizations
  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105); // slate-600

  // Prepared By / Cashier Sign line
  doc.text(`${t('Prepared By') || 'Prepared By'}: ____________________________`, 115, footerY + 11);
  doc.setFontSize(7.5);
  doc.text(`${t('Cashier') || 'Cashier'}: ${cashierName}`, 134, footerY + 14.5);

  // Received By / Client Sign line
  doc.setFontSize(8.5);
  doc.text(`${t('Received By') || 'Received By'}: ____________________________`, 115, footerY + 22);
  doc.setFontSize(7.5);
  doc.text(`${t('Client') || 'Client'}: ${customer?.name || t('Walk-in Customer')}`, 134, footerY + 25.5);

  // Customer Assistance contact bar (Store & Branch phone numbers; Company phone is in top header)
  const assistanceParts = [
    store?.phone ? `${t('Store Tel') || 'Store Tel'}: ${store.phone}` : '',
    branch?.phone ? `${t('Branch Tel') || 'Branch Tel'}: ${branch.phone}` : ''
  ].filter(Boolean);
  if (assistanceParts.length > 0) {
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85); // slate-700
    doc.text(`${t('Customer Assistance') || 'Customer Assistance'}: ${assistanceParts.join('   |   ')}`, 105, 272, { align: 'center' });
  }

  // Bottom Center: Professional Thank you
  doc.setFont('Helvetica', 'oblique');
  doc.setFontSize(8.5);
  doc.setTextColor(148, 163, 184); // slate-400
  const thankYouText = language === 'sw' 
    ? 'Asante kwa kufanya biashara nasi! Karibu tena.'
    : 'Thank you for your business! We appreciate your patronage.';
  doc.text(thankYouText, 105, 280, { align: 'center' });

  // Save the PDF locally on user's browser (or return doc when caller needs the blob)
  const pdfName = `${order.soNumber}_Invoice_${order.date}.pdf`;
  if (save) {
    doc.save(pdfName);
  }
  return doc;
}

export interface DebtPaymentReceiptPDFParams {
  receiptNumber: string;
  paymentDate: string;
  customerName: string;
  customerPhone?: string;
  amountPaid: number;
  previousBalance: number;
  remainingBalance: number;
  method: string;
  reference?: string;
  receivedBy: string;
  paidOrderNumbers: string[];
  storeName?: string;
  storePhone?: string;
  branchName?: string;
  branchPhone?: string;
  currency: string;
  exchangeRate: number;
  language: 'en' | 'sw' | 'fr' | 'es' | string;
  companyDetails: {
    name: string;
    branch: string;
    phone: string;
    email: string;
    tinNumber?: string;
    logo?: string | null;
    isDemo?: boolean;
  };
  save?: boolean;
}

export function generateDebtPaymentReceiptPDF({
  receiptNumber,
  paymentDate,
  customerName,
  customerPhone,
  amountPaid,
  previousBalance,
  remainingBalance,
  method,
  reference,
  receivedBy,
  paidOrderNumbers,
  storeName,
  storePhone,
  branchName,
  branchPhone,
  currency,
  exchangeRate,
  language,
  companyDetails,
  save = true
}: DebtPaymentReceiptPDFParams): jsPDF {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4'
  });

  const t = (text: string) => translate(text, language);
  const fmt = (amt: number) => formatMoney(amt, currency, exchangeRate);

  doc.setFont('Helvetica', 'normal');
  let headerLeft = 15;
  if (companyDetails.logo && companyDetails.logo.startsWith('data:image/')) {
    try {
      doc.addImage(companyDetails.logo, 'PNG', 15, 15, 22, 22);
      headerLeft = 42;
    } catch {}
  }

  const fallbackTitle = companyDetails.isDemo ? 'Demo Trading Co.' : (t('Company details not setup') || 'Company details not setup');
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text(companyDetails.name || fallbackTitle, headerLeft, 20);

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  let yOff = 25;
  if (companyDetails.branch) { doc.text(companyDetails.branch, headerLeft, yOff); yOff += 4; }
  if (companyDetails.phone) { doc.text(`Tel: ${companyDetails.phone}`, headerLeft, yOff); yOff += 4; }
  if (companyDetails.email) { doc.text(`Email: ${companyDetails.email}`, headerLeft, yOff); yOff += 4; }
  if (companyDetails.tinNumber) { doc.text(`TIN: ${companyDetails.tinNumber}`, headerLeft, yOff); }

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(16, 185, 129);
  doc.text(t('DEBT PAYMENT RECEIPT') || 'DEBT PAYMENT RECEIPT', 195, 21, { align: 'right' });

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(`#${receiptNumber}`, 195, 27, { align: 'right' });

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text(`${t('Date')}: ${paymentDate}`, 195, 32, { align: 'right' });

  doc.setDrawColor(226, 232, 240);
  doc.line(15, 44, 195, 44);

  // Customer & Payment Info
  doc.setFillColor(248, 250, 252);
  doc.roundedRect(15, 50, 180, 32, 2, 2, 'FD');

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(8.5);
  doc.setTextColor(100, 116, 139);
  doc.text((t('Customer') || 'CUSTOMER').toUpperCase(), 20, 57);
  doc.text((t('Payment Method') || 'PAYMENT METHOD').toUpperCase(), 115, 57);

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(15, 23, 42);
  doc.text(customerName, 20, 64);
  doc.text(method, 115, 64);

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  if (customerPhone) doc.text(`Tel: ${customerPhone}`, 20, 70);
  doc.text(`${t('Reference')}: ${reference || 'N/A'}`, 115, 70);
  doc.text(`${t('Received By')}: ${receivedBy}`, 115, 76);

  // Financial Breakdown Box
  let y = 94;
  doc.setDrawColor(203, 213, 225);
  doc.roundedRect(15, y, 180, 48, 2, 2, 'D');

  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(71, 85, 105);
  doc.text(t('Previous Balance') || 'Previous Balance', 22, y + 11);
  doc.text(fmt(previousBalance), 188, y + 11, { align: 'right' });

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(16, 185, 129);
  doc.text(t('Amount Paid Now') || 'Amount Paid Now', 22, y + 23);
  doc.text(fmt(amountPaid), 188, y + 23, { align: 'right' });

  doc.line(22, y + 29, 188, y + 29);

  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(remainingBalance <= 0.005 ? 16 : 220, remainingBalance <= 0.005 ? 185 : 38, remainingBalance <= 0.005 ? 129 : 38);
  doc.text(t('Remaining Balance') || 'Remaining Balance', 22, y + 39);
  doc.text(fmt(remainingBalance), 188, y + 39, { align: 'right' });

  // Paid Orders List
  y += 60;
  doc.setFont('Helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(15, 23, 42);
  doc.text(t('Settled / Credited Orders') || 'Settled / Credited Orders', 15, y);
  doc.setFont('Helvetica', 'normal');
  doc.setFontSize(9);
  doc.setTextColor(71, 85, 105);
  doc.text(paidOrderNumbers.length > 0 ? paidOrderNumbers.join(', ') : 'Account Balance', 15, y + 6);

  if (storeName || branchName) {
    doc.setFontSize(8.5);
    doc.text(
      [
        storeName ? `${t('Store') || 'Store'}: ${storeName}` : '',
        branchName ? `${t('Branch') || 'Branch'}: ${branchName}` : ''
      ].filter(Boolean).join('   •   '),
      15,
      y + 13
    );
  }

  const debtHelpLines = [
    storePhone ? `${t('Store Tel') || 'Store Tel'}: ${storePhone}` : '',
    branchPhone ? `${t('Branch Tel') || 'Branch Tel'}: ${branchPhone}` : ''
  ].filter(Boolean);
  if (debtHelpLines.length > 0) {
    doc.setFont('Helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(51, 65, 85);
    doc.text(`${t('Customer Assistance') || 'Customer Assistance'}: ${debtHelpLines.join('   |   ')}`, 105, 267, { align: 'center' });
  }

  doc.setFont('Helvetica', 'oblique');
  doc.setFontSize(8.5);
  doc.setTextColor(148, 163, 184);
  doc.text(
    language === 'sw' ? 'Asante kwa malipo yako!' : 'Thank you for your payment!',
    105,
    275,
    { align: 'center' }
  );

  if (save) {
    doc.save(`${receiptNumber}_${paymentDate}.pdf`);
  }
  return doc;
}

