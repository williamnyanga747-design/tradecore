import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlignCenter,
  AlignLeft,
  AlignRight,
  Bold,
  Check,
  Download,
  Eraser,
  FileSpreadsheet,
  Lock,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  Save,
  Sigma,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  PersonalSpreadsheetCell,
  PersonalSpreadsheetSheet,
  PersonalWorkbook,
  User,
} from '../types';
import {
  buildSheetCsv,
  buildWorkbookExcelXml,
  colIndexToLetter,
  createDefaultPersonalWorkbook,
  createDefaultSheet,
  evaluateCell,
  EvaluatedCellResult,
  formatCoord,
  parseCellCoord,
  parseCsvIntoCells,
} from '../utils/personalSpreadsheetHelper';
import {
  getPersonalWorkbookApi,
  savePersonalWorkbookApi,
} from '../utils/chatAndSalesClient';
import { toast } from '../utils/toast';

interface PersonalWorkbookSectionProps {
  currentUser: User;
  translate: (text: string) => string;
}

const LOCAL_PREFIX = 'tradecore_personal_wb_v1_';

function readLocalWorkbook(userId: string | number): PersonalWorkbook | null {
  try {
    const raw = localStorage.getItem(`${LOCAL_PREFIX}${userId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && String(parsed.userId) === String(userId) && Array.isArray(parsed.sheets) && parsed.sheets.length > 0) {
      return parsed;
    }
  } catch {}
  return null;
}

function writeLocalWorkbook(wb: PersonalWorkbook) {
  try {
    localStorage.setItem(`${LOCAL_PREFIX}${wb.userId}`, JSON.stringify(wb));
  } catch {}
}

export const PersonalWorkbookSection: React.FC<PersonalWorkbookSectionProps> = ({
  currentUser,
  translate: t,
}) => {
  const uid = String(currentUser.id);
  const [workbook, setWorkbook] = useState<PersonalWorkbook>(() => {
    return readLocalWorkbook(uid) || createDefaultPersonalWorkbook(uid);
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'local'>('idle');
  const [selectedCoord, setSelectedCoord] = useState<string>('A1');
  const [editingCoord, setEditingCoord] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState<string>('');
  const [renamingSheetId, setRenamingSheetId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>('');
  const [isExpanded, setIsExpanded] = useState<boolean>(false);

  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const gridInputRef = useRef<HTMLInputElement | null>(null);

  // Load strictly this user's private workbook on mount / user switch
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    const localFallback = readLocalWorkbook(uid) || createDefaultPersonalWorkbook(uid);
    setWorkbook(localFallback);
    setSelectedCoord('A1');
    setEditingCoord(null);

    getPersonalWorkbookApi(uid).then((res) => {
      if (cancelled) return;
      if (res.ok && res.data?.workbook && String(res.data.workbook.userId) === uid) {
        const remote = res.data.workbook;
        const localUpdated = new Date(localFallback.updatedAt || 0).getTime();
        const remoteUpdated = new Date(remote.updatedAt || 0).getTime();
        // Prefer whichever copy has newer edits, or remote if local was just initialized blank
        const localHasCells = localFallback.sheets.some((s) => Object.keys(s.cells || {}).length > 0);
        if (remoteUpdated >= localUpdated || !localHasCells) {
          setWorkbook(remote);
          writeLocalWorkbook(remote);
        }
      }
      setLoading(false);
    });

    return () => {
      cancelled = true;
    };
  }, [uid]);

  useEffect(() => {
    if (editingCoord && gridInputRef.current) {
      gridInputRef.current.focus();
    }
  }, [editingCoord]);

  useEffect(() => {
    if (!isExpanded) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !editingCoord && !renamingSheetId) {
        setIsExpanded(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isExpanded, editingCoord, renamingSheetId]);

  const persistWorkbook = useCallback(
    (nextWb: PersonalWorkbook, immediate = false) => {
      const stamped: PersonalWorkbook = {
        ...nextWb,
        userId: uid,
        updatedAt: new Date().toISOString(),
      };
      setWorkbook(stamped);
      writeLocalWorkbook(stamped);
      setSaveState('saving');

      if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
      const runSave = async () => {
        const res = await savePersonalWorkbookApi(uid, stamped);
        if (res.ok) {
          setSaveState('saved');
          setTimeout(() => setSaveState((prev) => (prev === 'saved' ? 'idle' : prev)), 2500);
        } else {
          setSaveState('local');
        }
      };

      if (immediate) {
        void runSave();
      } else {
        saveTimerRef.current = setTimeout(() => {
          void runSave();
        }, 550);
      }
    },
    [uid]
  );

  const activeSheet: PersonalSpreadsheetSheet = useMemo(() => {
    return (
      workbook.sheets.find((s) => s.id === workbook.activeSheetId) ||
      workbook.sheets[0]
    );
  }, [workbook]);

  const evaluatedMap = useMemo(() => {
    const cache = new Map<string, EvaluatedCellResult>();
    for (let r = 0; r < activeSheet.rowCount; r++) {
      for (let c = 0; c < activeSheet.colCount; c++) {
        const coord = formatCoord(c, r);
        if (activeSheet.cells?.[coord]?.raw) {
          evaluateCell(coord, activeSheet, new Set(), cache);
        }
      }
    }
    return cache;
  }, [activeSheet]);

  const selectedCellObj: PersonalSpreadsheetCell | undefined = activeSheet.cells?.[selectedCoord];
  const selectedEvaluated = evaluatedMap.get(selectedCoord);

  const updateActiveSheet = (updater: (sheet: PersonalSpreadsheetSheet) => PersonalSpreadsheetSheet, immediate = false) => {
    const nextSheets = workbook.sheets.map((s) =>
      s.id === activeSheet.id ? updater(s) : s
    );
    persistWorkbook({ ...workbook, sheets: nextSheets }, immediate);
  };

  const commitCellValue = (coord: string, rawValue: string) => {
    const norm = coord.toUpperCase();
    updateActiveSheet((sheet) => {
      const prevCell = sheet.cells[norm] || { raw: '' };
      const nextCells = { ...sheet.cells };
      if (!rawValue && !prevCell.bold && !prevCell.align) {
        delete nextCells[norm];
      } else {
        nextCells[norm] = { ...prevCell, raw: rawValue };
      }
      return { ...sheet, cells: nextCells };
    });
  };

  const startEditing = (coord: string, initialText?: string) => {
    const existingRaw = activeSheet.cells?.[coord]?.raw ?? '';
    setSelectedCoord(coord);
    setEditingCoord(coord);
    setEditDraft(initialText !== undefined ? initialText : existingRaw);
  };

  const commitEditingAndMove = (dRow: number, dCol: number) => {
    if (editingCoord) {
      commitCellValue(editingCoord, editDraft);
      setEditingCoord(null);
    }
    const parsed = parseCellCoord(editingCoord || selectedCoord);
    if (parsed) {
      const nextRow = Math.min(activeSheet.rowCount - 1, Math.max(0, parsed.row + dRow));
      const nextCol = Math.min(activeSheet.colCount - 1, Math.max(0, parsed.col + dCol));
      setSelectedCoord(formatCoord(nextCol, nextRow));
    }
  };

  const moveSelection = (dRow: number, dCol: number) => {
    const parsed = parseCellCoord(selectedCoord);
    if (!parsed) return;
    const nextRow = Math.min(activeSheet.rowCount - 1, Math.max(0, parsed.row + dRow));
    const nextCol = Math.min(activeSheet.colCount - 1, Math.max(0, parsed.col + dCol));
    setSelectedCoord(formatCoord(nextCol, nextRow));
  };

  const handleToggleBold = () => {
    updateActiveSheet((sheet) => {
      const prev = sheet.cells[selectedCoord] || { raw: '' };
      return {
        ...sheet,
        cells: {
          ...sheet.cells,
          [selectedCoord]: { ...prev, bold: !prev.bold },
        },
      };
    });
  };

  const handleSetAlign = (align: 'left' | 'center' | 'right') => {
    updateActiveSheet((sheet) => {
      const prev = sheet.cells[selectedCoord] || { raw: '' };
      return {
        ...sheet,
        cells: {
          ...sheet.cells,
          [selectedCoord]: { ...prev, align },
        },
      };
    });
  };

  const handleAutoSum = () => {
    const parsed = parseCellCoord(selectedCoord);
    if (!parsed) return;
    const colLetter = colIndexToLetter(parsed.col);
    if (parsed.row > 0) {
      const endRow = parsed.row; // 1-indexed row above current
      const formula = `=SUM(${colLetter}1:${colLetter}${endRow})`;
      commitCellValue(selectedCoord, formula);
      setEditingCoord(null);
      return;
    }
    const formula = `=SUM(A1:${colLetter}1)`;
    commitCellValue(selectedCoord, formula);
    setEditingCoord(null);
  };

  const handleClearCell = () => {
    updateActiveSheet((sheet) => {
      const next = { ...sheet.cells };
      delete next[selectedCoord];
      return { ...sheet, cells: next };
    });
    if (editingCoord === selectedCoord) {
      setEditingCoord(null);
      setEditDraft('');
    }
  };

  const handleAddRow = () => {
    if (activeSheet.rowCount >= 200) {
      toast.info(t('Maximum 200 rows per sheet reached.'));
      return;
    }
    updateActiveSheet((sheet) => ({ ...sheet, rowCount: Math.min(200, sheet.rowCount + 5) }));
  };

  const handleAddColumn = () => {
    if (activeSheet.colCount >= 26) {
      toast.info(t('Maximum 26 columns (A–Z) per sheet reached.'));
      return;
    }
    updateActiveSheet((sheet) => ({ ...sheet, colCount: Math.min(26, sheet.colCount + 2) }));
  };

  const handleAddSheet = () => {
    if (workbook.sheets.length >= 20) {
      toast.info(t('Maximum 20 sheets per workbook reached.'));
      return;
    }
    const nextNum = workbook.sheets.length + 1;
    const newSheet = createDefaultSheet(`Sheet ${nextNum}`);
    persistWorkbook({
      ...workbook,
      activeSheetId: newSheet.id,
      sheets: [...workbook.sheets, newSheet],
    }, true);
    setSelectedCoord('A1');
    setEditingCoord(null);
  };

  const handleCommitRenameSheet = () => {
    if (!renamingSheetId) return;
    const cleanName = renameDraft.trim().slice(0, 40);
    if (cleanName) {
      const nextSheets = workbook.sheets.map((s) =>
        s.id === renamingSheetId ? { ...s, name: cleanName } : s
      );
      persistWorkbook({ ...workbook, sheets: nextSheets }, true);
    }
    setRenamingSheetId(null);
  };

  const handleDeleteSheet = (sheetId: string) => {
    if (workbook.sheets.length <= 1) {
      toast.info(t('Cannot delete the only sheet in your workbook.'));
      return;
    }
    const remaining = workbook.sheets.filter((s) => s.id !== sheetId);
    const nextActive = workbook.activeSheetId === sheetId ? remaining[0].id : workbook.activeSheetId;
    persistWorkbook({
      ...workbook,
      activeSheetId: nextActive,
      sheets: remaining,
    }, true);
    setSelectedCoord('A1');
    setEditingCoord(null);
  };

  const handleExportExcel = () => {
    const xml = buildWorkbookExcelXml(workbook);
    const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const slug = (currentUser.username || 'personal').replace(/[^a-z0-9_-]/gi, '_');
    a.download = `${slug}_personal_workbook_${new Date().toISOString().split('T')[0]}.xls`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success(t('Excel workbook exported (.xls)'));
  };

  const handleExportCsv = () => {
    const csv = buildSheetCsv(activeSheet);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const safeName = activeSheet.name.replace(/[^a-z0-9_-]/gi, '_').toLowerCase() || 'sheet';
    a.download = `${safeName}_${new Date().toISOString().split('T')[0]}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    toast.success(t('CSV exported'));
  };

  const handleImportCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.currentTarget.value = '';
    if (!file) return;
    if (file.size > 2 * 1024 * 1024) {
      toast.error(t('CSV file must be smaller than 2MB.'));
      return;
    }
    try {
      const text = await file.text();
      const imported = parseCsvIntoCells(text);
      const baseName = file.name.replace(/\.csv$/i, '').slice(0, 30) || `Imported ${workbook.sheets.length + 1}`;
      const newSheet: PersonalSpreadsheetSheet = {
        ...createDefaultSheet(baseName),
        rowCount: imported.rowCount,
        colCount: imported.colCount,
        cells: imported.cells,
      };
      persistWorkbook({
        ...workbook,
        activeSheetId: newSheet.id,
        sheets: [...workbook.sheets, newSheet],
      }, true);
      setSelectedCoord('A1');
      toast.success(t('Imported CSV into new worksheet tab.'));
    } catch {
      toast.error(t('Could not parse CSV file.'));
    }
  };

  const formulaBarValue = editingCoord === selectedCoord ? editDraft : (selectedCellObj?.raw ?? '');

  const workbookBody = (
    <div
      data-testid="personal-workbook-section"
      className={`border border-slate-200 rounded-xl bg-white overflow-hidden flex flex-col ${
        isExpanded ? 'h-full w-full shadow-2xl' : ''
      }`}
    >
      {/* Top Header */}
      <div className="px-4 py-3 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
            <FileSpreadsheet className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h4 className="font-bold text-slate-900 text-sm">{t('Personal Workbook (Excel)')}</h4>
              <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                <Lock className="w-3 h-3" />
                {t('Private to you only')}
              </span>
            </div>
            <p className="text-[11px] text-slate-500 truncate">
              {t('Keep personal records, budgets, notes, and formulas (=SUM, =AVERAGE, =MIN, =MAX, + - * /).')}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="text-[11px] text-slate-500 mr-1 tabular-nums">
            {loading
              ? t('Loading...')
              : saveState === 'saving'
              ? t('Saving...')
              : saveState === 'saved'
              ? t('Saved')
              : saveState === 'local'
              ? t('Saved on device')
              : ''}
          </span>

          <button
            type="button"
            onClick={() => persistWorkbook(workbook, true)}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Save className="w-3.5 h-3.5" />
            {t('Save')}
          </button>

          <button
            type="button"
            data-testid="pw-export-excel"
            onClick={handleExportExcel}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-emerald-200 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            {t('Export Excel')}
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {t('CSV')}
          </button>

          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            title={t('Import CSV as new sheet')}
          >
            <Upload className="w-3.5 h-3.5" />
            {t('Import')}
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,text/csv"
            className="hidden"
            onChange={handleImportCsvFile}
          />

          <button
            type="button"
            onClick={() => setIsExpanded((v) => !v)}
            className="p-1.5 rounded-lg border border-slate-200 bg-white hover:bg-slate-100 text-slate-600 transition-colors cursor-pointer"
            title={isExpanded ? t('Minimize workspace') : t('Expand workspace')}
          >
            {isExpanded ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Formatting & Formula Toolbar */}
      <div className="px-3 py-2 border-b border-slate-200 bg-white flex flex-wrap items-center gap-2">
        <div
          data-testid="pw-selected-coord"
          className="px-2.5 py-1 rounded border border-slate-300 bg-slate-50 text-xs font-mono font-bold text-slate-800 min-w-[52px] text-center tabular-nums"
        >
          {selectedCoord}
        </div>

        <div className="flex items-center flex-1 min-w-[200px] border border-slate-300 rounded-md overflow-hidden focus-within:ring-2 focus-within:ring-emerald-500/40 focus-within:border-emerald-600">
          <span className="px-2 py-1 bg-slate-100 border-r border-slate-200 text-xs font-mono italic font-bold text-slate-500 select-none">
            fx
          </span>
          <input
            data-testid="pw-formula-bar"
            type="text"
            value={formulaBarValue}
            onFocus={() => {
              if (editingCoord !== selectedCoord) {
                startEditing(selectedCoord);
              }
            }}
            onChange={(e) => {
              setEditingCoord(selectedCoord);
              setEditDraft(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                commitEditingAndMove(1, 0);
              } else if (e.key === 'Escape') {
                setEditingCoord(null);
              }
            }}
            onBlur={() => {
              if (editingCoord === selectedCoord) {
                commitCellValue(selectedCoord, editDraft);
                setEditingCoord(null);
              }
            }}
            placeholder={t('Type text, number, or formula like =SUM(B2:B10)')}
            className="w-full px-2.5 py-1 text-xs font-mono text-slate-900 outline-none bg-white"
          />
        </div>

        <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
          <button
            type="button"
            onClick={handleToggleBold}
            className={`p-1.5 rounded border text-xs transition cursor-pointer ${
              selectedCellObj?.bold
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
            title={t('Bold')}
          >
            <Bold className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleSetAlign('left')}
            className={`p-1.5 rounded border text-xs transition cursor-pointer ${
              selectedCellObj?.align === 'left'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
            title={t('Align Left')}
          >
            <AlignLeft className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleSetAlign('center')}
            className={`p-1.5 rounded border text-xs transition cursor-pointer ${
              selectedCellObj?.align === 'center'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
            title={t('Align Center')}
          >
            <AlignCenter className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={() => handleSetAlign('right')}
            className={`p-1.5 rounded border text-xs transition cursor-pointer ${
              selectedCellObj?.align === 'right'
                ? 'bg-slate-900 text-white border-slate-900'
                : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-100'
            }`}
            title={t('Align Right')}
          >
            <AlignRight className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            data-testid="pw-autosum"
            onClick={handleAutoSum}
            className="inline-flex items-center gap-1 px-2 py-1 rounded border border-slate-200 bg-white hover:bg-emerald-50 hover:border-emerald-300 text-slate-700 text-xs font-semibold transition cursor-pointer whitespace-nowrap"
            title={t('Insert AutoSum for cells above')}
          >
            <Sigma className="w-3.5 h-3.5 text-emerald-600" />
            Sum
          </button>
          <button
            type="button"
            onClick={handleClearCell}
            className="p-1.5 rounded border border-slate-200 bg-white hover:bg-rose-50 hover:text-rose-600 text-slate-600 transition cursor-pointer"
            title={t('Clear selected cell')}
          >
            <Eraser className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1 border-l border-slate-200 pl-2">
          <button
            type="button"
            onClick={handleAddRow}
            className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold whitespace-nowrap cursor-pointer"
          >
            +5 {t('Rows')}
          </button>
          <button
            type="button"
            onClick={handleAddColumn}
            className="px-2 py-1 rounded border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-[11px] font-semibold whitespace-nowrap cursor-pointer"
          >
            +2 {t('Cols')}
          </button>
        </div>
      </div>

      {/* Spreadsheet Grid */}
      <div
        className={`overflow-auto bg-slate-100/70 select-none ${
          isExpanded ? 'flex-1' : 'max-h-[380px]'
        }`}
        tabIndex={0}
        onKeyDown={(e) => {
          if (editingCoord) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            moveSelection(1, 0);
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            moveSelection(-1, 0);
          } else if (e.key === 'ArrowRight' || e.key === 'Tab') {
            e.preventDefault();
            moveSelection(0, 1);
          } else if (e.key === 'ArrowLeft') {
            e.preventDefault();
            moveSelection(0, -1);
          } else if (e.key === 'Enter' || e.key === 'F2') {
            e.preventDefault();
            startEditing(selectedCoord);
          } else if (e.key === 'Backspace' || e.key === 'Delete') {
            e.preventDefault();
            handleClearCell();
          } else if (
            e.key.length === 1 &&
            !e.ctrlKey &&
            !e.metaKey &&
            !e.altKey
          ) {
            e.preventDefault();
            startEditing(selectedCoord, e.key);
          }
        }}
      >
        <table className="border-collapse table-fixed bg-white text-xs">
          <thead>
            <tr>
              <th className="w-10 min-w-[40px] h-7 bg-slate-100 border border-slate-300 sticky top-0 left-0 z-20 text-[11px] font-semibold text-slate-500 text-center" />
              {Array.from({ length: activeSheet.colCount }).map((_, cIdx) => {
                const letter = colIndexToLetter(cIdx);
                const selectedCol = parseCellCoord(selectedCoord)?.col === cIdx;
                return (
                  <th
                    key={letter}
                    className={`w-28 min-w-[112px] h-7 border border-slate-300 sticky top-0 z-10 text-[11px] font-bold text-center select-none ${
                      selectedCol ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {letter}
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: activeSheet.rowCount }).map((_, rIdx) => {
              const selectedRow = parseCellCoord(selectedCoord)?.row === rIdx;
              return (
                <tr key={rIdx}>
                  <td
                    className={`h-8 border border-slate-300 sticky left-0 z-10 text-[11px] font-semibold text-center tabular-nums select-none ${
                      selectedRow ? 'bg-emerald-100 text-emerald-900' : 'bg-slate-100 text-slate-500'
                    }`}
                  >
                    {rIdx + 1}
                  </td>
                  {Array.from({ length: activeSheet.colCount }).map((__, cIdx) => {
                    const coord = formatCoord(cIdx, rIdx);
                    const isSelected = selectedCoord === coord;
                    const isEditing = editingCoord === coord;
                    const cell = activeSheet.cells?.[coord];
                    const ev = evaluatedMap.get(coord);
                    const isNumeric = ev?.numeric !== null && ev?.numeric !== undefined && !ev?.isError;
                    const alignClass =
                      cell?.align === 'center'
                        ? 'text-center'
                        : cell?.align === 'right'
                        ? 'text-right'
                        : cell?.align === 'left'
                        ? 'text-left'
                        : isNumeric
                        ? 'text-right'
                        : 'text-left';

                    return (
                      <td
                        key={coord}
                        data-testid={`pw-cell-${coord}`}
                        onClick={() => {
                          if (editingCoord && editingCoord !== coord) {
                            commitCellValue(editingCoord, editDraft);
                            setEditingCoord(null);
                          }
                          setSelectedCoord(coord);
                        }}
                        onDoubleClick={() => startEditing(coord)}
                        className={`h-8 px-1.5 border border-slate-200 relative cursor-cell overflow-hidden ${
                          isSelected ? 'outline outline-2 outline-emerald-600 -outline-offset-2 bg-emerald-50/30 z-[5]' : 'hover:bg-slate-50/70'
                        }`}
                      >
                        {isEditing ? (
                          <input
                            ref={gridInputRef}
                            data-testid={`pw-input-${coord}`}
                            type="text"
                            value={editDraft}
                            onChange={(e) => setEditDraft(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') {
                                e.preventDefault();
                                commitEditingAndMove(1, 0);
                              } else if (e.key === 'Tab') {
                                e.preventDefault();
                                commitEditingAndMove(0, e.shiftKey ? -1 : 1);
                              } else if (e.key === 'Escape') {
                                e.preventDefault();
                                setEditingCoord(null);
                              }
                            }}
                            onBlur={() => {
                              if (editingCoord === coord) {
                                commitCellValue(coord, editDraft);
                                setEditingCoord(null);
                              }
                            }}
                            className="w-full h-full bg-white text-xs text-slate-900 outline-none font-mono px-0.5"
                          />
                        ) : (
                          <div
                            className={`truncate text-xs leading-7 ${alignClass} ${
                              cell?.bold ? 'font-bold text-slate-900' : 'text-slate-800'
                            } ${isNumeric ? 'tabular-nums font-mono' : ''} ${
                              ev?.isError ? 'text-rose-600 font-semibold' : ''
                            }`}
                            title={cell?.raw || undefined}
                          >
                            {ev?.display ?? ''}
                          </div>
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* Bottom Sheet Tabs + Selected Preview Footer */}
      <div className="px-3 py-2 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 overflow-x-auto py-0.5">
          {workbook.sheets.map((sheet) => {
            const isActive = sheet.id === activeSheet.id;
            const isRenaming = renamingSheetId === sheet.id;
            return (
              <div
                key={sheet.id}
                className={`inline-flex items-center rounded-md border text-xs transition ${
                  isActive
                    ? 'bg-white border-emerald-500 text-emerald-800 font-bold shadow-2xs'
                    : 'bg-slate-100 border-slate-200 text-slate-600 hover:bg-white'
                }`}
              >
                {isRenaming ? (
                  <div className="flex items-center px-1.5 py-0.5 gap-1">
                    <input
                      type="text"
                      value={renameDraft}
                      autoFocus
                      onChange={(e) => setRenameDraft(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter') handleCommitRenameSheet();
                        if (e.key === 'Escape') setRenamingSheetId(null);
                      }}
                      onBlur={handleCommitRenameSheet}
                      className="w-24 text-xs px-1 py-0.5 border border-emerald-400 rounded outline-none bg-white text-slate-900"
                    />
                    <button
                      type="button"
                      onClick={handleCommitRenameSheet}
                      className="text-emerald-600 hover:text-emerald-800"
                    >
                      <Check className="w-3 h-3" />
                    </button>
                  </div>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        persistWorkbook({ ...workbook, activeSheetId: sheet.id });
                        setSelectedCoord('A1');
                        setEditingCoord(null);
                      }}
                      onDoubleClick={() => {
                        setRenamingSheetId(sheet.id);
                        setRenameDraft(sheet.name);
                      }}
                      className="px-2.5 py-1 whitespace-nowrap cursor-pointer"
                    >
                      {sheet.name}
                    </button>
                    {isActive && (
                      <button
                        type="button"
                        onClick={() => {
                          setRenamingSheetId(sheet.id);
                          setRenameDraft(sheet.name);
                        }}
                        className="pr-1.5 text-slate-400 hover:text-slate-700 cursor-pointer"
                        title={t('Rename sheet')}
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    )}
                    {workbook.sheets.length > 1 && (
                      <button
                        type="button"
                        onClick={() => handleDeleteSheet(sheet.id)}
                        className="pr-2 text-slate-400 hover:text-rose-600 cursor-pointer"
                        title={t('Delete sheet')}
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    )}
                  </>
                )}
              </div>
            );
          })}

          <button
            type="button"
            data-testid="pw-add-sheet"
            onClick={handleAddSheet}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md border border-dashed border-slate-300 text-slate-600 hover:bg-white hover:text-slate-900 text-xs font-semibold whitespace-nowrap cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" />
            {t('New Sheet')}
          </button>
        </div>

        <div className="text-[11px] text-slate-500 tabular-nums">
          {selectedEvaluated?.isFormula && !selectedEvaluated.isError
            ? `Result: ${selectedEvaluated.display}`
            : `${activeSheet.rowCount} × ${activeSheet.colCount}`}
        </div>
      </div>
    </div>
  );

  if (isExpanded) {
    return (
      <div className="fixed inset-0 z-[95] bg-slate-900/70 backdrop-blur-xs p-3 sm:p-6 flex items-center justify-center animate-fade-in-slide-up">
        <div className="w-full h-full max-w-7xl">{workbookBody}</div>
      </div>
    );
  }

  return workbookBody;
};

export default PersonalWorkbookSection;
