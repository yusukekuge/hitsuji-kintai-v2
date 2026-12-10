// ===== 100匹目の羊 勤怠管理システム - GAS Backend =====
// 使い方:
// 1. Googleスプレッドシートを作成
// 2. メニュー「拡張機能」→「Apps Script」→ このコードを貼り付け
// 3. SS_ID にスプレッドシートIDを設定
// 4. initializeSpreadsheet() を手動実行してシートを初期化
// 5.「デプロイ」→「新しいデプロイ」→「ウェブアプリ」→ 実行ユーザー：自分、アクセス：全員
// 6. 生成されたURLをアプリの設定画面に入力

// ===== 設定 =====
const SS_ID = '1yLa_vbXhjDK2AkduL6gVzJQp3GlBQ7R_ENSpgLKkCbk'; // ← スプレッドシートIDを設定

// 1回の実行の中では同じスプレッドシートを使い回す（まとめて返す処理で何度も開かないように）
let spreadsheet_ = null;
function getSpreadsheet() {
  if (!spreadsheet_) spreadsheet_ = SpreadsheetApp.openById(SS_ID);
  return spreadsheet_;
}

function getSheet(name) {
  const ss = getSpreadsheet();
  let sheet = ss.getSheetByName(name);
  if (!sheet) {
    sheet = ss.insertSheet(name);
  }
  return sheet;
}

// ===== 初期化（最初に1回だけ手動実行） =====
function initializeSpreadsheet() {
  const ss = getSpreadsheet();

  // staff シート
  let sheet = getSheet('staff');
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['id', 'name', 'hourlyWage', 'probation', 'commuteDistance', 'hireDate', 'otherAllowance', 'taxCategory', 'dependents', 'active']);
  }

  // time_records シート
  sheet = getSheet('time_records');
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['id', 'staffId', 'date', 'type', 'time', 'modified']);
  }

  // shifts シート
  sheet = getSheet('shifts');
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['staffId', 'date', 'startTime', 'endTime']);
  }

  // settings シート
  sheet = getSheet('settings');
  if (sheet.getLastRow() === 0) {
    sheet.appendRow(['key', 'value']);
  }

  // wage_history / min_wage シート（時給履歴・最低賃金）
  getHeaderedSheet('wage_history', WAGE_HISTORY_HEADERS);
  getHeaderedSheet('min_wage', MIN_WAGE_HEADERS);

  // 給与確定・精算/調整額・打刻の修正履歴
  getHeaderedSheet('payroll_closed', PAYROLL_CLOSED_HEADERS);
  getHeaderedSheet('payroll_adjustments', ADJUSTMENT_HEADERS);
  getHeaderedSheet('record_changes', RECORD_CHANGE_HEADERS);
  getHeaderedSheet('shift_changes', SHIFT_CHANGE_HEADERS);
  getHeaderedSheet('day_notes', DAY_NOTE_HEADERS);
  getHeaderedSheet('day_note_changes', DAY_NOTE_CHANGE_HEADERS);

  Logger.log('初期化完了');
}

// ===== HTTP ハンドラ =====
function doGet(e) {
  const action = e && e.parameter && e.parameter.action;
  if (action === 'ping') {
    return jsonOk({ message: 'pong' });
  }
  return jsonOk({ message: '勤怠管理システム API is running', version: '3.7' });
}

function doPost(e) {
  try {
    const body = JSON.parse(e.postData.contents);
    const action = body.action;

    switch (action) {
      case 'ping':
        return jsonOk({ message: 'pong' });

      // === 画面ごとにまとめて返す（問い合わせを1回にする） ===
      case 'getShiftViewData':
        return jsonOk(getShiftViewData(body.year, body.month));
      case 'getClockData':
        return jsonOk(getClockData(body.date));

      // === スタッフ ===
      case 'getStaff':
        return jsonOk(getStaffData());
      case 'getAllStaff':
        return jsonOk(getAllStaffData());
      case 'saveStaff':
        return jsonOk(saveStaffData(body.staff));
      case 'deleteStaff':
        return jsonOk(deleteStaffData(body.staffId));

      // === 打刻記録 ===
      case 'getTimeRecords':
        return jsonOk(getTimeRecordsData(body.date));
      case 'getTimeRecordsByMonth':
        return jsonOk(getTimeRecordsByMonthData(body.year, body.month));
      case 'getTimeRecordsByRange':
        return jsonOk(getTimeRecordsByRangeData(body.startDate, body.endDate));
      case 'addTimeRecord':
        return jsonOk(addTimeRecordData(body.record, body.change));
      case 'updateTimeRecord':
        return jsonOk(updateTimeRecordData(body.record, body.change));
      case 'deleteTimeRecord':
        return jsonOk(deleteTimeRecordData(body.recordId, body.change));
      case 'getRecordChanges':
        return jsonOk(getRecordChangesData(body.startDate, body.endDate));

      // === シフト ===
      case 'getShifts':
        return jsonOk(getShiftsData(body.year, body.month));
      case 'saveShift':
        return jsonOk(saveShiftData(body.shift));
      case 'deleteShift':
        return jsonOk(deleteShiftData(body.staffId, body.date));
      case 'saveShiftsBulk':
        return jsonOk(saveShiftsBulkData(body.shifts));
      case 'saveShiftChanges':
        return jsonOk(saveShiftChangesData(body.month, body.changes));
      case 'getLastShiftSave':
        return jsonOk(getLastShiftSaveData(body.month));
      case 'undoLastShiftSave':
        return jsonOk(undoLastShiftSaveData(body.month, body.saveId));

      // === 日ごとのメモ（店の予定） ===
      case 'getDayNotes':
        return jsonOk(getDayNotesData(body.year, body.month));
      case 'saveDayNote':
        return jsonOk(saveDayNoteData(body.date, body.text, body.before));
      case 'getDayNoteHistory':
        return jsonOk(getDayNoteHistoryData(body.date));

      // === 時給履歴・最低賃金 ===
      case 'getWageHistory':
        return jsonOk(getWageHistoryData());
      case 'addWageHistory':
        return jsonOk(addWageHistoryData(body.entry));
      case 'deleteWageHistory':
        return jsonOk(deleteWageHistoryData(body.staffId, body.id));
      case 'getMinWages':
        return jsonOk(getMinWagesData());
      case 'addMinWage':
        return jsonOk(addMinWageData(body.entry));

      // === 給与確定・精算/調整額 ===
      case 'getPayrollClosed':
        return jsonOk(getPayrollClosedData());
      case 'closePayroll':
        return jsonOk(closePayrollData(body.entry));
      case 'cancelPayrollClose':
        return jsonOk(cancelPayrollCloseData(body.id, body.reason));
      case 'getAdjustments':
        return jsonOk(getAdjustmentsData());
      case 'addAdjustment':
        return jsonOk(addAdjustmentData(body.entry));
      case 'deleteAdjustment':
        return jsonOk(deleteAdjustmentData(body.id));

      default:
        return jsonError('Unknown action: ' + action);
    }
  } catch (err) {
    return jsonError(err.message || String(err));
  }
}

// ===== レスポンスヘルパー =====
function jsonOk(data) {
  return ContentService.createTextOutput(
    JSON.stringify({ success: true, data: data })
  ).setMimeType(ContentService.MimeType.JSON);
}

function jsonError(message) {
  return ContentService.createTextOutput(
    JSON.stringify({ success: false, error: message })
  ).setMimeType(ContentService.MimeType.JSON);
}

// ===== シートデータ変換ヘルパー =====
function formatCellValue(value) {
  // Googleスプレッドシートが日付文字列をDateオブジェクトに自動変換するため、
  // YYYY-MM-DD形式の文字列に戻す
  if (value instanceof Date) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return y + '-' + m + '-' + d;
  }
  return value;
}

function sheetToArray(sheet) {
  const data = sheet.getDataRange().getValues();
  if (data.length <= 1) return [];
  const headers = data[0];
  return data.slice(1).map(row => {
    const obj = {};
    headers.forEach((h, i) => { obj[h] = formatCellValue(row[i]); });
    return obj;
  });
}

function findRowIndex(sheet, colIndex, value) {
  const data = sheet.getDataRange().getValues();
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][colIndex]) === String(value)) return i + 1; // 1-indexed
  }
  return -1;
}

// ===== スタッフ操作 =====
function getStaffData() {
  const sheet = getSheet('staff');
  return sheetToArray(sheet).filter(s => String(s.active) !== '0' && String(s.active) !== 'false');
}

function getAllStaffData() {
  const sheet = getSheet('staff');
  return sheetToArray(sheet);
}

// staff.hourlyWage 列は後方互換のため残すが、給与計算には使わない（時給は wage_history）。
// 新規登録時だけ、その時給を wage_history の初期履歴として登録する。
function saveStaffData(staff) {
  return withLock(() => {
    ensureWageHistoryMigrated_();
    const sheet = getSheet('staff');
    const rowIdx = findRowIndex(sheet, 0, staff.id);
    const isNew = rowIdx < 0;

    let initialWage = 0;
    if (isNew) {
      initialWage = toYen(staff.hourlyWage);
      if (!(initialWage > 0) || Math.floor(initialWage) !== initialWage) {
        throw new Error('時給は1円以上の整数で入力してください');
      }
      // 入社日が未来ならその日、それ以外は今日の最低賃金と比較
      const hireDate = normalizeDateStr(staff.hireDate);
      const checkDate = hireDate && hireDate > todayStr() ? hireDate : todayStr();
      const minWage = minWageAt(readMinWagesSeeded_(), checkDate);
      if (minWage && initialWage < minWage) {
        throw new Error('最低賃金（' + checkDate + '時点 ' + minWage + '円）を下回るため登録できません');
      }
    }

    const row = [
      staff.id, staff.name, staff.hourlyWage || '',
      staff.probation ? '1' : '0', staff.commuteDistance || 0,
      staff.hireDate || '', staff.otherAllowance || 0,
      staff.taxCategory || 'kou', staff.dependents || 0,
      staff.active !== false ? '1' : '0'
    ];

    if (rowIdx > 0) {
      const range = sheet.getRange(rowIdx, 1, 1, row.length);
      range.setNumberFormat('@');
      range.setValues([row]);
    } else {
      const newRow = sheet.getLastRow() + 1;
      const range = sheet.getRange(newRow, 1, 1, row.length);
      range.setNumberFormat('@');
      range.setValues([row]);
    }

    if (isNew && !readWageHistory_().some(h => h.staffId === String(staff.id))) {
      appendTextRows(getHeaderedSheet('wage_history', WAGE_HISTORY_HEADERS), [[
        Utilities.getUuid(), String(staff.id), WAGE_BASE_DATE, String(initialWage), '登録時の時給', new Date().toISOString()
      ]]);
    }
    return 'ok';
  });
}

function deleteStaffData(staffId) {
  const sheet = getSheet('staff');
  const rowIdx = findRowIndex(sheet, 0, staffId);
  if (rowIdx > 0) {
    // active列(10列目)を0に設定
    sheet.getRange(rowIdx, 10).setValue('0');
  }
  return 'ok';
}

// ===== 打刻記録操作 =====
function getTimeRecordsData(date) {
  const sheet = getSheet('time_records');
  return sheetToArray(sheet).filter(r => r.date === date);
}

function getTimeRecordsByMonthData(year, month) {
  const prefix = year + '-' + String(Number(month) + 1).padStart(2, '0');
  const sheet = getSheet('time_records');
  return sheetToArray(sheet).filter(r => String(r.date).startsWith(prefix));
}

function getTimeRecordsByRangeData(startDate, endDate) {
  const sheet = getSheet('time_records');
  return sheetToArray(sheet).filter(r => r.date >= startDate && r.date <= endDate);
}

// 端末側で作ったIDのまま受け取る。同じIDがすでにあれば追加せず成功を返す（再送で二重登録しないため）
// change（{ reason }）付き＝勤務記録画面からの追加。record_changes に記録する
function addTimeRecordData(record, change) {
  if (!record || !record.id) throw new Error('打刻IDがありません');
  const reason = change ? requireReason_(change) : '';
  return withLock(() => {
    const sheet = getSheet('time_records');
    const lastRow = sheet.getLastRow();
    if (lastRow >= 2) {
      const ids = sheet.getRange(2, 1, lastRow - 1, 1).getValues();
      const id = String(record.id);
      for (let i = 0; i < ids.length; i++) {
        if (String(ids[i][0]) === id) return 'ok';
      }
    }
    const row = [
      record.id, record.staffId, record.date,
      record.type, record.time, record.modified ? '1' : '0'
    ];
    const range = sheet.getRange(lastRow + 1, 1, 1, row.length);
    range.setNumberFormat('@');
    range.setValues([row]);
    if (change) logRecordChange_('add', null, timeRecordFromRow_(row), reason);
    return 'ok';
  });
}

// 修正・削除は理由が必須。変更前・変更後を record_changes に残す
function updateTimeRecordData(record, change) {
  const reason = requireReason_(change);
  return withLock(() => {
    const sheet = getSheet('time_records');
    const rowIdx = findRowIndex(sheet, 0, record.id);
    if (rowIdx < 0) throw new Error('打刻が見つかりません（すでに削除された可能性があります）');
    const before = timeRecordFromRow_(sheet.getRange(rowIdx, 1, 1, 6).getValues()[0]);
    const row = [record.id, record.staffId, record.date, record.type, record.time, record.modified ? '1' : '0'];
    const range = sheet.getRange(rowIdx, 1, 1, row.length);
    range.setNumberFormat('@');
    range.setValues([row]);
    logRecordChange_('update', before, timeRecordFromRow_(row), reason);
    return 'ok';
  });
}

function deleteTimeRecordData(recordId, change) {
  const reason = requireReason_(change);
  return withLock(() => {
    const sheet = getSheet('time_records');
    const rowIdx = findRowIndex(sheet, 0, recordId);
    if (rowIdx < 0) throw new Error('打刻が見つかりません（すでに削除された可能性があります）');
    const before = timeRecordFromRow_(sheet.getRange(rowIdx, 1, 1, 6).getValues()[0]);
    sheet.deleteRow(rowIdx);
    logRecordChange_('delete', before, null, reason);
    return 'ok';
  });
}

// ===== シフト操作 =====
// シフトは「変更したセルだけ」を書き換える（saveShiftChanges）。月を丸ごと消して書き直すことはしない
const SHIFT_HEADERS = ['staffId', 'date', 'startTime', 'endTime'];
const SHIFT_CHANGE_HEADERS = ['id', 'changedAt', 'month', 'saveId', 'kind', 'staffId', 'date', 'before', 'after', 'undone'];

// 時刻セルが時刻型になっていても 'HH:mm' で読む
function normalizeShiftTime_(value) {
  if (value instanceof Date) return Utilities.formatDate(value, 'Asia/Tokyo', 'HH:mm');
  return String(value === null || value === undefined ? '' : value).trim();
}

// シフト1セルの値：{ startTime, endTime }。開始・終了とも空なら null（シフトなし）
function cleanShift_(s) {
  if (!s) return null;
  const startTime = String(s.startTime || '').trim().slice(0, 10);
  const endTime = String(s.endTime || '').trim().slice(0, 10);
  return startTime || endTime ? { startTime: startTime, endTime: endTime } : null;
}

function sameShift_(a, b) {
  a = cleanShift_(a);
  b = cleanShift_(b);
  if (!a || !b) return !a && !b;
  return a.startTime === b.startTime && a.endTime === b.endTime;
}

function readShiftRows_(sheet) {
  const data = sheet.getDataRange().getValues();
  const rows = [];
  for (let i = 1; i < data.length; i++) {
    rows.push({
      row: i + 1,
      staffId: String(data[i][0]),
      date: normalizeDateStr(data[i][1]),
      startTime: normalizeShiftTime_(data[i][2]),
      endTime: normalizeShiftTime_(data[i][3])
    });
  }
  return rows;
}

function getShiftsData(year, month) {
  const prefix = year + '-' + String(Number(month) + 1).padStart(2, '0');
  return readShiftRows_(getSheet('shifts'))
    .filter(s => s.date.indexOf(prefix) === 0)
    .map(s => ({ staffId: s.staffId, date: s.date, startTime: s.startTime, endTime: s.endTime }));
}

// 変更したセルだけを反映する（ロック内で呼ぶこと）
// changes: [{ staffId, date, before, after }]。before は画面が読み込んだときの値、after は新しい値（null＝削除）
// 今のシートの値が before と違うセルが1つでもあれば、何も書き換えずにエラー（古い画面からの上書きを防ぐ）
function applyShiftChanges_(month, changes, kind) {
  if (!/^\d{4}-\d{2}$/.test(String(month || ''))) throw new Error('月が正しくありません');
  if (!Array.isArray(changes) || changes.length === 0) return { saveId: '', count: 0 };
  const seen = {};
  let list = changes.map(c => {
    const staffId = String((c && c.staffId) || '');
    const date = normalizeDateStr(c && c.date);
    if (!staffId || !date || date.indexOf(month) !== 0) throw new Error('シフトの日付・スタッフが正しくありません');
    const key = staffId + '|' + date;
    if (seen[key]) throw new Error('同じセルが2回送られました');
    seen[key] = true;
    return { key: key, staffId: staffId, date: date, before: cleanShift_(c.before), after: cleanShift_(c.after) };
  });

  const sheet = getHeaderedSheet('shifts', SHIFT_HEADERS);
  const byKey = {};
  readShiftRows_(sheet).forEach(r => { (byKey[r.staffId + '|' + r.date] = byKey[r.staffId + '|' + r.date] || []).push(r); });
  // 画面と同じく、同じセルに行が複数あるときは最後の行を「今の値」とする
  const currentOf = key => { const rs = byKey[key]; return rs ? cleanShift_(rs[rs.length - 1]) : null; };

  // すでに新しい値になっているセル（途中で失敗した保存のやり直しなど）は書き換え不要
  const requested = list.length;
  list = list.filter(c => !sameShift_(currentOf(c.key), c.after));
  const conflicts = list.filter(c => !sameShift_(currentOf(c.key), c.before));
  if (conflicts.length > 0) {
    throw new Error('ほかの画面・端末で先に変更されたセルがあります（' + conflicts.length + '件：' +
      conflicts.slice(0, 3).map(c => c.date.slice(5)).join('、') + (conflicts.length > 3 ? ' など' : '') +
      '）。何も保存していません。画面を読み直してから、もう一度入力してください');
  }
  if (list.length === 0) return { saveId: '', count: requested };

  // 変更前の内容を先に shift_changes へ残す
  const saveId = Utilities.getUuid();
  const now = new Date().toISOString();
  appendTextRows(getHeaderedSheet('shift_changes', SHIFT_CHANGE_HEADERS), list.map(c => [
    Utilities.getUuid(), now, month, saveId, kind, c.staffId, c.date,
    c.before ? JSON.stringify(c.before) : '', c.after ? JSON.stringify(c.after) : '', ''
  ]));

  try {
    // 変更（行番号は削除より前に使う）
    list.filter(c => c.after && byKey[c.key]).forEach(c => {
      byKey[c.key].forEach(r => {
        sheet.getRange(r.row, 1, 1, 4).setNumberFormat('@').setValues([[c.staffId, c.date, c.after.startTime, c.after.endTime]]);
      });
    });
    // 削除（下の行から）
    const deleteRows = [];
    list.filter(c => !c.after && byKey[c.key]).forEach(c => byKey[c.key].forEach(r => deleteRows.push(r.row)));
    deleteRows.sort((a, b) => b - a).forEach(row => sheet.deleteRow(row));
    // 追加
    appendTextRows(sheet, list.filter(c => c.after && !byKey[c.key]).map(c => [c.staffId, c.date, c.after.startTime, c.after.endTime]));
  } catch (e) {
    // 途中で失敗した保存は「直前の保存」として取り消しの対象にしない（できる範囲で印をつける）
    try { markShiftSave_(saveId, 'kind', 'failed'); } catch (e2) { /* 印をつけられなくても元のエラーを返す */ }
    throw e;
  }

  return { saveId: saveId, count: requested, applied: list.length };
}

// shift_changes の、ある保存の行すべてに値を書く（kind / undone）
function markShiftSave_(saveId, column, value) {
  const sheet = getHeaderedSheet('shift_changes', SHIFT_CHANGE_HEADERS);
  const data = sheet.getDataRange().getValues();
  const idCol = SHIFT_CHANGE_HEADERS.indexOf('saveId');
  const col = SHIFT_CHANGE_HEADERS.indexOf(column) + 1;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][idCol]) === String(saveId)) sheet.getRange(i + 1, col).setNumberFormat('@').setValue(value);
  }
}

function saveShiftChangesData(month, changes) {
  return withLock(() => applyShiftChanges_(month, changes, 'save'));
}

// その月の「直前の保存」（取り消していない保存のうち一番新しいもの）
function findLastShiftSave_(month) {
  const groups = {};
  sheetToArray(getHeaderedSheet('shift_changes', SHIFT_CHANGE_HEADERS)).forEach(r => {
    if (normalizePayMonth(r.month) !== month || String(r.undone) === '1') return;
    if (r.kind !== 'save' && r.kind !== 'bulk') return;
    const g = groups[r.saveId] = groups[r.saveId] || { saveId: String(r.saveId), changedAt: String(r.changedAt), rows: [] };
    g.rows.push({ staffId: String(r.staffId), date: normalizeDateStr(r.date), before: parseJsonCell_(r.before), after: parseJsonCell_(r.after) });
  });
  return Object.keys(groups).map(k => groups[k]).reduce((a, g) => (!a || g.changedAt > a.changedAt ? g : a), null);
}

function getLastShiftSaveData(month) {
  const last = findLastShiftSave_(normalizePayMonth(month));
  return last ? { saveId: last.saveId, changedAt: last.changedAt, count: last.rows.length } : null;
}

// 直前の保存を取り消す：その保存の「変更後」が今も残っているセルを「変更前」に戻す
// （取り消し後に別の保存で変わったセルがあれば、何もせずにエラー）
function undoLastShiftSaveData(month, saveId) {
  const m = normalizePayMonth(month);
  return withLock(() => {
    const last = findLastShiftSave_(m);
    if (!last) throw new Error('取り消せる保存がありません');
    if (saveId && last.saveId !== String(saveId)) throw new Error('画面を開いたあとに別の保存がありました。画面を読み直してください');
    const result = applyShiftChanges_(m, last.rows.map(r => ({ staffId: r.staffId, date: r.date, before: r.after, after: r.before })), 'undo');
    markShiftSave_(last.saveId, 'undone', '1');
    // applied：実際に元に戻したセル数（0＝その保存はシートに反映されていなかった）
    return { count: result.applied || 0, undoneSaveId: last.saveId };
  });
}

function saveShiftData(shift) {
  const sheet = getSheet('shifts');
  const data = sheet.getDataRange().getValues();
  let rowIdx = -1;
  for (let i = 1; i < data.length; i++) {
    if (String(data[i][0]) === String(shift.staffId) && formatCellValue(data[i][1]) === String(shift.date)) {
      rowIdx = i + 1;
      break;
    }
  }
  const row = [shift.staffId, shift.date, shift.startTime || '', shift.endTime || ''];
  if (rowIdx > 0) {
    const range = sheet.getRange(rowIdx, 1, 1, row.length);
    range.setNumberFormat('@'); // テキスト形式に設定
    range.setValues([row]);
  } else {
    const newRow = sheet.getLastRow() + 1;
    const range = sheet.getRange(newRow, 1, 1, row.length);
    range.setNumberFormat('@'); // テキスト形式に設定
    range.setValues([row]);
  }
  return 'ok';
}

function deleteShiftData(staffId, date) {
  const sheet = getSheet('shifts');
  const data = sheet.getDataRange().getValues();
  for (let i = data.length - 1; i >= 1; i--) {
    if (String(data[i][0]) === String(staffId) && formatCellValue(data[i][1]) === String(date)) {
      sheet.deleteRow(i + 1);
      break;
    }
  }
  return 'ok';
}

// 旧画面（再読み込み前のタブ）からの保存：月を消して書き直すのをやめ、
// 送られたセルの追加・変更だけを反映する（削除はしない＝シフトが消えることはない）
function saveShiftsBulkData(shifts) {
  if (!shifts || shifts.length === 0) return 'ok';
  return withLock(() => {
    const month = normalizeDateStr(shifts[0].date).slice(0, 7);
    const current = {};
    readShiftRows_(getHeaderedSheet('shifts', SHIFT_HEADERS)).forEach(r => { current[r.staffId + '|' + r.date] = r; });
    const changes = shifts
      .filter(sh => normalizeDateStr(sh.date).indexOf(month) === 0)
      .map(sh => {
        const date = normalizeDateStr(sh.date);
        return { staffId: String(sh.staffId), date: date, before: cleanShift_(current[sh.staffId + '|' + date]), after: cleanShift_(sh) };
      })
      .filter(c => c.after && !sameShift_(c.before, c.after));
    applyShiftChanges_(month, changes, 'bulk');
    return 'ok';
  });
}

// ===== 時給履歴・最低賃金 =====
// シートには日付・数値をテキストで保存し、読み込み時に正規化する（'0' と 0 の型ズレ対策）
const WAGE_HISTORY_HEADERS = ['id', 'staffId', 'effectiveDate', 'hourlyWage', 'note', 'createdAt'];
const MIN_WAGE_HEADERS = ['id', 'effectiveDate', 'minWage', 'note', 'createdAt'];
const WAGE_BASE_DATE = '2000-01-01'; // 初期時給の適用開始日（入社日前の打刻もカバーするため固定の過去日）
// 移行処理専用：旧仕様の時給（試用期間は1,116円固定、未設定は1,150円）
const MIGRATION_PROBATION_WAGE = 1116;
const MIGRATION_FALLBACK_WAGE = 1150;
// 最低賃金の初期データ（兵庫県）
const DEFAULT_MIN_WAGES = [
  ['2025-10-04', 1116, '兵庫県最低賃金'],
  ['2026-10-01', 1172, '兵庫県最低賃金']
];

function withLock(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try {
    return fn();
  } finally {
    lock.releaseLock();
  }
}

function getHeaderedSheet(name, headers) {
  const sheet = getSheet(name);
  if (sheet.getLastRow() === 0) {
    sheet.getRange(1, 1, 1, headers.length).setValues([headers]);
  }
  return sheet;
}

function appendTextRows(sheet, rows) {
  if (rows.length === 0) return;
  const range = sheet.getRange(sheet.getLastRow() + 1, 1, rows.length, rows[0].length);
  range.setNumberFormat('@');
  range.setValues(rows);
}

function todayStr() {
  return Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
}

// '2026/10/1' や Date 型も 'YYYY-MM-DD' にそろえる。不正な値は ''
function normalizeDateStr(value) {
  const s = String(formatCellValue(value) || '').trim().replace(/\//g, '-');
  const m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return '';
  return m[1] + '-' + m[2].padStart(2, '0') + '-' + m[3].padStart(2, '0');
}

// '1,172' '1172円' なども数値にする。不正な値は NaN
function toYen(value) {
  if (value === null || value === undefined || value === '') return NaN;
  return Number(String(value).replace(/[,円\s]/g, ''));
}

function byEffectiveDate(a, b) {
  return a.effectiveDate < b.effectiveDate ? -1 : a.effectiveDate > b.effectiveDate ? 1 : 0;
}

function getSettingValue_(key) {
  const sheet = getHeaderedSheet('settings', ['key', 'value']);
  const rowIdx = findRowIndex(sheet, 0, key);
  return rowIdx > 0 ? sheet.getRange(rowIdx, 2).getValue() : '';
}

function readWageHistory_() {
  return sheetToArray(getHeaderedSheet('wage_history', WAGE_HISTORY_HEADERS)).map(r => ({
    id: String(r.id),
    staffId: String(r.staffId),
    effectiveDate: normalizeDateStr(r.effectiveDate),
    hourlyWage: toYen(r.hourlyWage),
    note: String(r.note || ''),
    createdAt: String(r.createdAt || '')
  })).filter(h => h.staffId && h.effectiveDate && h.hourlyWage > 0);
}

function readMinWages_() {
  return sheetToArray(getHeaderedSheet('min_wage', MIN_WAGE_HEADERS)).map(r => ({
    id: String(r.id),
    effectiveDate: normalizeDateStr(r.effectiveDate),
    minWage: toYen(r.minWage),
    note: String(r.note || ''),
    createdAt: String(r.createdAt || '')
  })).filter(m => m.effectiveDate && m.minWage > 0).sort(byEffectiveDate);
}

function minWageAt(minWages, date) {
  let value = 0;
  minWages.forEach(m => { if (m.effectiveDate <= date) value = m.minWage; });
  return value;
}

// --- 既存スタッフの移行（1回だけ。ロック内で呼ぶこと） ---
// wage_history に1件もないスタッフに、旧仕様と同じ時給を 2000-01-01 適用で登録する
function ensureWageHistoryMigrated_() {
  if (getSettingValue_('wage_history_migrated')) return;
  const wageSheet = getHeaderedSheet('wage_history', WAGE_HISTORY_HEADERS);
  const registered = {};
  sheetToArray(wageSheet).forEach(r => { registered[String(r.staffId)] = true; });
  const now = new Date().toISOString();
  const rows = [];
  sheetToArray(getSheet('staff')).forEach(s => {
    const staffId = String(s.id || '');
    if (!staffId || registered[staffId]) return;
    const probation = s.probation === true || s.probation === '1' || s.probation === 1;
    const wage = probation ? MIGRATION_PROBATION_WAGE : (Number(s.hourlyWage) || MIGRATION_FALLBACK_WAGE);
    rows.push([Utilities.getUuid(), staffId, WAGE_BASE_DATE, String(wage), '移行時の時給（旧仕様から自動登録）', now]);
    registered[staffId] = true;
  });
  appendTextRows(wageSheet, rows);
  appendTextRows(getHeaderedSheet('settings', ['key', 'value']), [['wage_history_migrated', now]]);
}

// --- 最低賃金の初期データ登録（1回だけ。ロック内で呼ぶこと） ---
function ensureMinWageSeeded_() {
  if (getSettingValue_('min_wage_seeded')) return;
  const sheet = getHeaderedSheet('min_wage', MIN_WAGE_HEADERS);
  if (sheet.getLastRow() <= 1) {
    const now = new Date().toISOString();
    appendTextRows(sheet, DEFAULT_MIN_WAGES.map(m => [Utilities.getUuid(), m[0], String(m[1]), m[2], now]));
  }
  appendTextRows(getHeaderedSheet('settings', ['key', 'value']), [['min_wage_seeded', new Date().toISOString()]]);
}

function readMinWagesSeeded_() {
  ensureMinWageSeeded_();
  return readMinWages_();
}

function getWageHistoryData() {
  if (!getSettingValue_('wage_history_migrated')) withLock(ensureWageHistoryMigrated_);
  return readWageHistory_().sort(byEffectiveDate);
}

function addWageHistoryData(entry) {
  return withLock(() => {
    ensureWageHistoryMigrated_();
    const staffId = String((entry && entry.staffId) || '');
    if (!staffId || findRowIndex(getSheet('staff'), 0, staffId) < 0) throw new Error('スタッフが見つかりません');
    const effectiveDate = normalizeDateStr(entry.effectiveDate);
    if (!effectiveDate) throw new Error('適用開始日が正しくありません');
    const wage = toYen(entry.hourlyWage);
    if (!(wage > 0) || Math.floor(wage) !== wage) throw new Error('時給は1円以上の整数で入力してください');

    const wageSheet = getHeaderedSheet('wage_history', WAGE_HISTORY_HEADERS);
    let history = readWageHistory_().filter(h => h.staffId === staffId).sort(byEffectiveDate);
    if (history.length === 0) {
      // 移行後に旧画面から登録されたスタッフなど：先に旧仕様の時給を初期履歴として残す（過去の計算を変えないため）
      const s = sheetToArray(getSheet('staff')).find(st => String(st.id) === staffId);
      const probation = s.probation === true || s.probation === '1' || s.probation === 1;
      const baseWage = probation ? MIGRATION_PROBATION_WAGE : (Number(s.hourlyWage) || MIGRATION_FALLBACK_WAGE);
      appendTextRows(wageSheet, [[Utilities.getUuid(), staffId, WAGE_BASE_DATE, String(baseWage), '移行時の時給（旧仕様から自動登録）', new Date().toISOString()]]);
      history = readWageHistory_().filter(h => h.staffId === staffId).sort(byEffectiveDate);
    }
    const latest = history[history.length - 1];
    if (latest && effectiveDate <= latest.effectiveDate) {
      throw new Error('適用開始日は最新の履歴（' + latest.effectiveDate + '）より後の日付にしてください');
    }
    const minWage = minWageAt(readMinWagesSeeded_(), effectiveDate);
    if (minWage && wage < minWage) {
      throw new Error('最低賃金（' + effectiveDate + '時点 ' + minWage + '円）を下回るため登録できません');
    }
    if (latest && wage === latest.hourlyWage) throw new Error('現在の時給と同じです');

    const row = [Utilities.getUuid(), staffId, effectiveDate, String(wage), String(entry.note || '').slice(0, 100), new Date().toISOString()];
    appendTextRows(wageSheet, [row]);
    return { id: row[0], staffId: row[1], effectiveDate: row[2], hourlyWage: wage, note: row[4], createdAt: row[5] };
  });
}

// 取り消せるのは各スタッフの「一番新しい履歴」だけ（初期の1件は取り消し不可）
function deleteWageHistoryData(staffId, id) {
  return withLock(() => {
    const history = readWageHistory_().filter(h => h.staffId === String(staffId)).sort(byEffectiveDate);
    if (history.length <= 1) throw new Error('初期の時給は取り消せません');
    const latest = history[history.length - 1];
    if (latest.id !== String(id)) throw new Error('取り消せるのは一番新しい履歴だけです');
    const sheet = getHeaderedSheet('wage_history', WAGE_HISTORY_HEADERS);
    const rowIdx = findRowIndex(sheet, 0, latest.id);
    if (rowIdx < 2) throw new Error('履歴が見つかりません');
    sheet.deleteRow(rowIdx);
    return 'ok';
  });
}

function getMinWagesData() {
  if (!getSettingValue_('min_wage_seeded')) withLock(ensureMinWageSeeded_);
  return readMinWages_();
}

function addMinWageData(entry) {
  return withLock(() => {
    const minWages = readMinWagesSeeded_();
    const effectiveDate = normalizeDateStr(entry && entry.effectiveDate);
    if (!effectiveDate) throw new Error('適用開始日が正しくありません');
    const minWage = toYen(entry.minWage);
    if (!(minWage > 0) || Math.floor(minWage) !== minWage) throw new Error('最低賃金は1円以上の整数で入力してください');
    if (minWages.some(m => m.effectiveDate === effectiveDate)) throw new Error('同じ適用開始日の最低賃金がすでに登録されています');
    const row = [Utilities.getUuid(), effectiveDate, String(minWage), String(entry.note || '').slice(0, 100), new Date().toISOString()];
    appendTextRows(getHeaderedSheet('min_wage', MIN_WAGE_HEADERS), [row]);
    return { id: row[0], effectiveDate: row[1], minWage: minWage, note: row[3], createdAt: row[4] };
  });
}

// ===== 給与確定・精算/調整額・打刻の修正履歴 =====
// payMonth は支払月 'YYYY-MM'（締め期間は前月21日〜当月20日）。値はすべてテキストで保存し、読み込み時に正規化する
const PAYROLL_CLOSED_HEADERS = ['id', 'payMonth', 'staffId', 'staffName', 'periodStart', 'periodEnd',
  'totalPay', 'incomeTax', 'netPay', 'tkcTotalPay', 'tkcIncomeTax', 'tkcNetPay', 'note', 'payslip',
  'closedAt', 'status', 'cancelledAt', 'cancelReason'];
const ADJUSTMENT_HEADERS = ['id', 'payMonth', 'staffId', 'name', 'amount', 'taxable', 'note', 'createdAt', 'status', 'deletedAt'];
const RECORD_CHANGE_HEADERS = ['id', 'changedAt', 'action', 'recordId', 'staffId', 'date', 'before', 'after', 'reason', 'closedPayMonth'];

function normalizePayMonth(value) {
  const m = String(formatCellValue(value) || '').trim().replace(/\//g, '-').match(/^(\d{4})-(\d{1,2})/);
  return m ? m[1] + '-' + m[2].padStart(2, '0') : '';
}

// 'YYYY-MM-DD' → その日を含む締め期間の支払月 'YYYY-MM'
function payMonthOfDate(dateStr) {
  const p = dateStr.split('-').map(Number);
  let y = p[0], m = p[1];
  if (p[2] > 20) { m++; if (m > 12) { m = 1; y++; } }
  return y + '-' + String(m).padStart(2, '0');
}

function parseJsonCell_(value) {
  if (!value) return null;
  try { return JSON.parse(String(value)); } catch (e) { return null; }
}

function isInteger_(n) {
  return typeof n === 'number' && isFinite(n) && Math.floor(n) === n;
}

function requireReason_(change) {
  const reason = String((change && change.reason) || '').trim();
  if (!reason) throw new Error('修正理由を入力してください');
  return reason.slice(0, 200);
}

function timeRecordFromRow_(row) {
  return {
    id: String(row[0]), staffId: String(row[1]), date: normalizeDateStr(row[2]),
    type: String(row[3]), time: String(row[4]), modified: String(row[5]) === '1'
  };
}

// --- 給与確定 ---
function readClosings_() {
  return sheetToArray(getHeaderedSheet('payroll_closed', PAYROLL_CLOSED_HEADERS)).map(r => ({
    id: String(r.id),
    payMonth: normalizePayMonth(r.payMonth),
    staffId: String(r.staffId),
    staffName: String(r.staffName || ''),
    periodStart: normalizeDateStr(r.periodStart),
    periodEnd: normalizeDateStr(r.periodEnd),
    totalPay: toYen(r.totalPay),
    incomeTax: toYen(r.incomeTax),
    netPay: toYen(r.netPay),
    tkcTotalPay: toYen(r.tkcTotalPay),
    tkcIncomeTax: toYen(r.tkcIncomeTax),
    tkcNetPay: toYen(r.tkcNetPay),
    note: String(r.note || ''),
    payslip: parseJsonCell_(r.payslip),
    closedAt: String(r.closedAt || ''),
    status: String(r.status) === 'cancelled' ? 'cancelled' : 'active',
    cancelledAt: String(r.cancelledAt || ''),
    cancelReason: String(r.cancelReason || '')
  })).filter(c => c.id && c.payMonth && c.staffId);
}

function findActiveClosing_(closings, payMonth, staffId) {
  return closings.find(c => c.status === 'active' && c.payMonth === payMonth && c.staffId === String(staffId)) || null;
}

function getPayrollClosedData() {
  return readClosings_();
}

// 確定：アプリの明細（payslip）を丸ごと保存し、TKCの実支払額を「実際の支払額」とする
function closePayrollData(entry) {
  return withLock(() => {
    const payMonth = normalizePayMonth(entry && entry.payMonth);
    const staffId = String((entry && entry.staffId) || '');
    if (!payMonth) throw new Error('支払月が正しくありません');
    if (!staffId || findRowIndex(getSheet('staff'), 0, staffId) < 0) throw new Error('スタッフが見つかりません');
    const payslip = entry.payslip;
    if (!payslip || typeof payslip !== 'object') throw new Error('明細がありません');
    ['tkcTotalPay', 'tkcIncomeTax', 'tkcNetPay'].forEach(k => {
      if (!isInteger_(entry[k])) throw new Error('TKCの金額は整数で入力してください');
    });
    if (findActiveClosing_(readClosings_(), payMonth, staffId)) throw new Error('この月はすでに確定済みです');
    const payslipJson = JSON.stringify(payslip);
    if (payslipJson.length > 45000) throw new Error('明細が大きすぎて保存できません');
    const row = [
      Utilities.getUuid(), payMonth, staffId, String(payslip.staffName || ''),
      normalizeDateStr(entry.periodStart), normalizeDateStr(entry.periodEnd),
      String(payslip.totalPay), String(payslip.incomeTax), String(payslip.netPay),
      String(entry.tkcTotalPay), String(entry.tkcIncomeTax), String(entry.tkcNetPay),
      String(entry.note || '').slice(0, 500), payslipJson,
      new Date().toISOString(), 'active', '', ''
    ];
    appendTextRows(getHeaderedSheet('payroll_closed', PAYROLL_CLOSED_HEADERS), [row]);
    return { id: row[0], closedAt: row[14] };
  });
}

// 確定の取り消し：そのスタッフの一番新しい確定月だけ。理由必須。行は残して status を cancelled にする
function cancelPayrollCloseData(id, reason) {
  const why = String(reason || '').trim();
  if (!why) throw new Error('取り消しの理由を入力してください');
  return withLock(() => {
    const closings = readClosings_();
    const target = closings.find(c => c.id === String(id));
    if (!target || target.status !== 'active') throw new Error('確定が見つかりません');
    const latest = closings
      .filter(c => c.status === 'active' && c.staffId === target.staffId)
      .reduce((a, c) => (c.payMonth > a.payMonth ? c : a), target);
    if (latest.id !== target.id) throw new Error('取り消せるのは一番新しい確定月（' + latest.payMonth + '）だけです');
    const sheet = getHeaderedSheet('payroll_closed', PAYROLL_CLOSED_HEADERS);
    const rowIdx = findRowIndex(sheet, 0, target.id);
    const col = name => PAYROLL_CLOSED_HEADERS.indexOf(name) + 1;
    const now = new Date().toISOString();
    sheet.getRange(rowIdx, col('status'), 1, 3).setNumberFormat('@').setValues([['cancelled', now, why.slice(0, 200)]]);
    return 'ok';
  });
}

// --- 精算・調整額 ---
function readAdjustments_() {
  return sheetToArray(getHeaderedSheet('payroll_adjustments', ADJUSTMENT_HEADERS)).map(r => ({
    id: String(r.id),
    payMonth: normalizePayMonth(r.payMonth),
    staffId: String(r.staffId),
    name: String(r.name || ''),
    amount: toYen(r.amount),
    taxable: String(r.taxable) === '1' || r.taxable === true,
    note: String(r.note || ''),
    createdAt: String(r.createdAt || ''),
    status: String(r.status) === 'deleted' ? 'deleted' : 'active',
    deletedAt: String(r.deletedAt || '')
  })).filter(a => a.id && a.payMonth && a.staffId && isFinite(a.amount));
}

function getAdjustmentsData() {
  return readAdjustments_().filter(a => a.status === 'active');
}

function addAdjustmentData(entry) {
  return withLock(() => {
    const payMonth = normalizePayMonth(entry && entry.payMonth);
    const staffId = String((entry && entry.staffId) || '');
    const name = String(entry.name || '').trim();
    const amount = toYen(entry.amount);
    if (!payMonth) throw new Error('支払月が正しくありません');
    if (!staffId || findRowIndex(getSheet('staff'), 0, staffId) < 0) throw new Error('スタッフが見つかりません');
    if (!name) throw new Error('名称を入力してください');
    if (!isInteger_(amount) || amount === 0) throw new Error('金額は0以外の整数で入力してください');
    if (findActiveClosing_(readClosings_(), payMonth, staffId)) throw new Error('確定済みの月には精算・調整額を追加できません');
    const row = [Utilities.getUuid(), payMonth, staffId, name.slice(0, 50), String(amount), entry.taxable ? '1' : '0',
      String(entry.note || '').slice(0, 200), new Date().toISOString(), 'active', ''];
    appendTextRows(getHeaderedSheet('payroll_adjustments', ADJUSTMENT_HEADERS), [row]);
    return { id: row[0], createdAt: row[7] };
  });
}

// 削除は行を消さずに status を deleted にする（確定済みの月は不可）
function deleteAdjustmentData(id) {
  return withLock(() => {
    const target = readAdjustments_().find(a => a.id === String(id));
    if (!target || target.status !== 'active') throw new Error('精算・調整額が見つかりません');
    if (findActiveClosing_(readClosings_(), target.payMonth, target.staffId)) throw new Error('確定済みの月の精算・調整額は変更できません');
    const sheet = getHeaderedSheet('payroll_adjustments', ADJUSTMENT_HEADERS);
    const rowIdx = findRowIndex(sheet, 0, target.id);
    sheet.getRange(rowIdx, ADJUSTMENT_HEADERS.indexOf('status') + 1, 1, 2).setNumberFormat('@').setValues([['deleted', new Date().toISOString()]]);
    return 'ok';
  });
}

// --- 打刻の修正履歴（ロック内で呼ぶこと） ---
function logRecordChange_(action, before, after, reason) {
  const ref = after || before;
  const date = normalizeDateStr(ref.date);
  const payMonth = date ? payMonthOfDate(date) : '';
  const closed = payMonth && findActiveClosing_(readClosings_(), payMonth, ref.staffId) ? payMonth : '';
  appendTextRows(getHeaderedSheet('record_changes', RECORD_CHANGE_HEADERS), [[
    Utilities.getUuid(), new Date().toISOString(), action, String(ref.id), String(ref.staffId), date,
    before ? JSON.stringify(before) : '', after ? JSON.stringify(after) : '', reason, closed
  ]]);
}

function getRecordChangesData(startDate, endDate) {
  return sheetToArray(getHeaderedSheet('record_changes', RECORD_CHANGE_HEADERS)).map(r => ({
    id: String(r.id),
    changedAt: String(r.changedAt || ''),
    action: String(r.action || ''),
    recordId: String(r.recordId || ''),
    staffId: String(r.staffId || ''),
    date: normalizeDateStr(r.date),
    before: parseJsonCell_(r.before),
    after: parseJsonCell_(r.after),
    reason: String(r.reason || ''),
    closedPayMonth: normalizePayMonth(r.closedPayMonth)
  })).filter(c => (!startDate || c.date >= startDate) && (!endDate || c.date <= endDate));
}

// ===== 自動バックアップ（週1回、時間主導型トリガーから実行） =====
// スプレッドシート全体をドライブの「勤怠バックアップ」フォルダにコピーし、
// 12週（84日）より古いバックアップはゴミ箱へ移す（ただし新しい12件は必ず残す）
const BACKUP_FOLDER_NAME = '勤怠バックアップ';
const BACKUP_FILE_PREFIX = '勤怠管理v2_バックアップ_';
const BACKUP_KEEP_COUNT = 12;
const BACKUP_KEEP_DAYS = 84;

function weeklyBackup() {
  const folders = DriveApp.getFoldersByName(BACKUP_FOLDER_NAME);
  const folder = folders.hasNext() ? folders.next() : DriveApp.createFolder(BACKUP_FOLDER_NAME);
  const name = BACKUP_FILE_PREFIX + Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyyMMdd');
  DriveApp.getFileById(SS_ID).makeCopy(name, folder);

  const backups = [];
  const files = folder.getFiles();
  while (files.hasNext()) {
    const f = files.next();
    if (f.getName().indexOf(BACKUP_FILE_PREFIX) === 0) backups.push(f);
  }
  backups.sort((a, b) => b.getDateCreated().getTime() - a.getDateCreated().getTime());
  const limit = Date.now() - BACKUP_KEEP_DAYS * 24 * 60 * 60 * 1000;
  let trashed = 0;
  backups.slice(BACKUP_KEEP_COUNT).forEach(f => {
    if (f.getDateCreated().getTime() < limit) {
      f.setTrashed(true);
      trashed++;
    }
  });
  Logger.log('バックアップ作成：' + name + '（ゴミ箱へ移動：' + trashed + '件）');
}

// ===== 日ごとのメモ（店の予定） =====
// day_notes シートに1日1件。保存はその日の行だけを書き換える（月全体を消して書き直さない）
const DAY_NOTE_HEADERS = ['id', 'date', 'text', 'createdAt', 'updatedAt'];
const DAY_NOTE_CHANGE_HEADERS = ['id', 'changedAt', 'date', 'action', 'before', 'after'];
const DAY_NOTE_MAX_LENGTH = 100;
const DAY_NOTE_HISTORY_LIMIT = 20;

// その日のメモの変更履歴（新しい順に最大20件）
function getDayNoteHistoryData(date) {
  const day = normalizeDateStr(date);
  if (!day) throw new Error('日付が正しくありません');
  const data = getHeaderedSheet('day_note_changes', DAY_NOTE_CHANGE_HEADERS).getDataRange().getValues();
  const list = [];
  for (let i = 1; i < data.length; i++) {
    if (normalizeDateStr(data[i][2]) !== day) continue;
    list.push({
      changedAt: String(data[i][1] || ''), date: day, action: String(data[i][3] || ''),
      before: normalizeNoteText_(data[i][4]), after: normalizeNoteText_(data[i][5])
    });
  }
  return list.sort((a, b) => (a.changedAt < b.changedAt ? 1 : -1)).slice(0, DAY_NOTE_HISTORY_LIMIT);
}

// 改行は \n にそろえる。長さは1文字ずつ（改行も1文字）で数える
function normalizeNoteText_(text) {
  return String(text === null || text === undefined ? '' : text).replace(/\r\n?/g, '\n').trim();
}

function readDayNotes_(sheet) {
  const data = sheet.getDataRange().getValues();
  const notes = [];
  for (let i = 1; i < data.length; i++) {
    const date = normalizeDateStr(data[i][1]);
    if (!date) continue;
    notes.push({
      row: i + 1, id: String(data[i][0]), date: date, text: normalizeNoteText_(data[i][2]),
      createdAt: String(data[i][3] || ''), updatedAt: String(data[i][4] || '')
    });
  }
  return notes;
}

function getDayNotesData(year, month) {
  const prefix = year + '-' + String(Number(month) + 1).padStart(2, '0');
  return readDayNotes_(getHeaderedSheet('day_notes', DAY_NOTE_HEADERS))
    .filter(n => n.date.indexOf(prefix) === 0 && n.text)
    .map(n => ({ id: n.id, date: n.date, text: n.text, createdAt: n.createdAt, updatedAt: n.updatedAt }));
}

// その日のメモを保存（空なら削除）。before は画面が読み込んだときの文面。
// 今のシートの文面が before と違えば、何もせずにエラー（ほかの端末の変更を上書きしない）
function saveDayNoteData(date, text, before) {
  const day = normalizeDateStr(date);
  if (!day) throw new Error('日付が正しくありません');
  const value = normalizeNoteText_(text);
  if (Array.from(value).length > DAY_NOTE_MAX_LENGTH) throw new Error('メモは' + DAY_NOTE_MAX_LENGTH + '文字までです');
  return withLock(() => {
    const sheet = getHeaderedSheet('day_notes', DAY_NOTE_HEADERS);
    const rows = readDayNotes_(sheet).filter(n => n.date === day);
    const current = rows.length ? rows[rows.length - 1].text : '';
    if (current !== normalizeNoteText_(before)) {
      throw new Error('ほかの画面・端末で先にこの日のメモが変更されています。何も保存していません。画面を読み直してください');
    }
    if (current === value) return { date: day, text: value };
    const now = new Date().toISOString();
    // 変更前・変更後を先に day_note_changes へ残す（間違えて消した・書き換えたときに戻せるように）
    appendTextRows(getHeaderedSheet('day_note_changes', DAY_NOTE_CHANGE_HEADERS), [[
      Utilities.getUuid(), now, day, !current ? 'add' : !value ? 'delete' : 'update', current, value
    ]]);
    if (!value) {
      rows.map(n => n.row).sort((a, b) => b - a).forEach(row => sheet.deleteRow(row));
      return { date: day, text: '' };
    }
    if (rows.length) {
      rows.forEach(n => {
        sheet.getRange(n.row, 3).setNumberFormat('@').setValue(value);
        sheet.getRange(n.row, 5).setNumberFormat('@').setValue(now);
      });
      return { date: day, text: value, updatedAt: now };
    }
    appendTextRows(sheet, [[Utilities.getUuid(), day, value, now, now]]);
    return { date: day, text: value, updatedAt: now };
  });
}

// ===== 画面ごとにまとめて返す（読み取りのみ） =====
// シフト表：スタッフ・その月のシフト・その月の店のメモを1回で返す。
// 中身は getStaff / getShifts / getDayNotes と同じ。メモだけ読めないときは notes: null（シフトは表示できるように）
function getShiftViewData(year, month) {
  let notes = null;
  try { notes = getDayNotesData(year, month); } catch (e) { notes = null; }
  return { staff: getStaffData(), shifts: getShiftsData(year, month), notes: notes };
}

// 打刻画面：スタッフ・今日の打刻・今日の店のメモを1回で返す。
// 中身は getStaff / getTimeRecords / getDayNotes と同じ。メモだけ読めないときは note: null
function getClockData(date) {
  const day = normalizeDateStr(date);
  if (!day) throw new Error('日付が正しくありません');
  let note = null;
  try {
    const parts = day.split('-');
    const list = getDayNotesData(Number(parts[0]), Number(parts[1]) - 1).filter(n => n.date === day);
    note = list.length ? list[list.length - 1].text : '';
  } catch (e) { note = null; }
  return { staff: getStaffData(), records: getTimeRecordsData(date), note: note };
}
