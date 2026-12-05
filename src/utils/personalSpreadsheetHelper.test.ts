import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildSheetCsv,
  buildWorkbookExcelXml,
  colIndexToLetter,
  createDefaultPersonalWorkbook,
  createDefaultSheet,
  evaluateCell,
  parseCsvIntoCells,
} from './personalSpreadsheetHelper';

test('colIndexToLetter handles single and multi-letter columns', () => {
  assert.equal(colIndexToLetter(0), 'A');
  assert.equal(colIndexToLetter(25), 'Z');
  assert.equal(colIndexToLetter(26), 'AA');
});

test('evaluateCell computes SUM, AVERAGE, MIN, MAX, COUNT and nested arithmetic accurately', () => {
  const sheet = createDefaultSheet('Budget', 's1');
  sheet.cells = {
    A1: { raw: 'Item', bold: true },
    B1: { raw: 'Amount', bold: true },
    A2: { raw: 'Rent' },
    B2: { raw: '500' },
    A3: { raw: 'Food' },
    B3: { raw: '250' },
    A4: { raw: 'Power' },
    B4: { raw: '50' },
    B5: { raw: '=SUM(B2:B4)' },
    B6: { raw: '=AVERAGE(B2:B4)' },
    B7: { raw: '=MIN(B2:B4)' },
    B8: { raw: '=MAX(B2:B4)' },
    B9: { raw: '=COUNT(B2:B4)' },
    B10: { raw: '=(B5-B4)*2' },
  };

  assert.equal(evaluateCell('B5', sheet).numeric, 800);
  assert.equal(Math.round((evaluateCell('B6', sheet).numeric || 0) * 100) / 100, 266.67);
  assert.equal(evaluateCell('B7', sheet).numeric, 50);
  assert.equal(evaluateCell('B8', sheet).numeric, 500);
  assert.equal(evaluateCell('B9', sheet).numeric, 3);
  assert.equal(evaluateCell('B10', sheet).numeric, 1500);
});

test('evaluateCell detects circular references and division by zero cleanly', () => {
  const sheet = createDefaultSheet('Cycles', 's2');
  sheet.cells = {
    A1: { raw: '=B1+1' },
    B1: { raw: '=A1+1' },
    C1: { raw: '10' },
    C2: { raw: '0' },
    C3: { raw: '=C1/C2' },
  };

  assert.equal(evaluateCell('A1', sheet).display, '#CYCLE!');
  assert.equal(evaluateCell('A1', sheet).isError, true);
  assert.equal(evaluateCell('C3', sheet).display, '#DIV/0!');
  assert.equal(evaluateCell('C3', sheet).isError, true);
});

test('buildWorkbookExcelXml exports multi-sheet XML and buildSheetCsv / parseCsvIntoCells roundtrip', () => {
  const wb = createDefaultPersonalWorkbook('user_42');
  wb.sheets[0].cells = {
    A1: { raw: 'Task & Notes', bold: true },
    B1: { raw: 'Cost', bold: true },
    A2: { raw: 'Fuel' },
    B2: { raw: '120' },
    B3: { raw: '=SUM(B2:B2)' },
  };
  const s2 = createDefaultSheet('Savings', 's2');
  s2.cells = { A1: { raw: 'Goal' }, B1: { raw: '5000' } };
  wb.sheets.push(s2);

  const xml = buildWorkbookExcelXml(wb);
  assert.match(xml, /Worksheet ss:Name="Personal Sheet"/);
  assert.match(xml, /Worksheet ss:Name="Savings"/);
  assert.match(xml, /Task &amp; Notes/);
  assert.match(xml, /ss:Formula="=SUM\(B2:B2\)"/);

  const csv = buildSheetCsv(wb.sheets[0]);
  const parsed = parseCsvIntoCells(csv);
  assert.equal(parsed.cells['A1']?.raw, 'Task & Notes');
  assert.equal(parsed.cells['B3']?.raw, '120');
});
