// ===== データ保存モジュール（GAS連携 + localStorageフォールバック） =====
const Storage = (() => {
  const DEFAULT_GAS_URL = 'https://script.google.com/macros/s/AKfycbzO2IC99lGUsAIot97WYVXUpyY7fcL5dSiS_zf4OzKWzFRmWeHt1agu5bBtRsUhqqhz_w/exec';
  let gasUrl = localStorage.getItem('gas_url') || DEFAULT_GAS_URL;
  let useGas = false;

  // --- メモリキャッシュ ---
  let _staffCache = null;
  let _staffCacheTime = 0;
  const STAFF_CACHE_TTL = 60000; // 60秒

  function init() {
    gasUrl = localStorage.getItem('gas_url') || DEFAULT_GAS_URL;
    useGas = gasUrl.length > 0;
    _staffCache = null; // キャッシュクリア
  }

  function setGasUrl(url) {
    gasUrl = url;
    localStorage.setItem('gas_url', url);
    useGas = url.length > 0;
  }
  function getGasUrl() { return gasUrl; }
  function isGasMode() { return useGas; }
  function clearStaffCache() { _staffCache = null; }

  // --- GAS通信（15秒タイムアウト付き） ---
  // 通信エラー・タイムアウト・JSONとして読めない応答・success:true 以外の応答は、すべて例外にする
  async function gasRequest(action, data = {}) {
    const payload = { action, ...data };
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 15000);
    try {
      let json;
      try {
        const res = await fetch(gasUrl, {
          method: 'POST',
          headers: { 'Content-Type': 'text/plain;charset=utf-8' },
          body: JSON.stringify(payload),
          signal: controller.signal
        });
        json = await res.json();
      } catch (e) {
        if (controller.signal.aborted) throw new Error('GASとの通信がタイムアウトしました（15秒）');
        throw new Error(e instanceof SyntaxError ? 'GASの応答を読み取れませんでした' : `GASと通信できませんでした（${e.message}）`);
      }
      if (!json || json.success !== true) {
        const err = new Error((json && json.error) || 'GASの応答が不正です');
        err.fromGas = true; // GAS側でのエラー（通信エラーと区別する）
        throw err;
      }
      return json.data !== undefined ? json.data : json;
    } finally {
      clearTimeout(timeoutId);
    }
  }

  // --- ローカルストレージ操作 ---
  function localGet(key) {
    try { return JSON.parse(localStorage.getItem(key)) || []; }
    catch { return []; }
  }
  function localSet(key, data) {
    localStorage.setItem(key, JSON.stringify(data));
  }
  function localGetObj(key) {
    try { return JSON.parse(localStorage.getItem(key)) || {}; }
    catch { return {}; }
  }

  // ===== スタッフ =====
  // GASから返る文字列 '0'/'1' をJS型に正規化
  function normalizeStaff(staffList) {
    return staffList.map(s => ({
      ...s,
      probation: s.probation === true || s.probation === '1' || s.probation === 1,
      active: s.active !== false && String(s.active) !== '0' && String(s.active) !== 'false',
      hourlyWage: Number(s.hourlyWage) || 0, // 後方互換用の列。給与計算の時給は wage_history から取る
      commuteDistance: Number(s.commuteDistance) || 0,
      otherAllowance: Number(s.otherAllowance) || 0,
      dependents: Number(s.dependents) || 0
    }));
  }

  async function getStaff() {
    // キャッシュが有効ならそれを返す
    if (_staffCache && (Date.now() - _staffCacheTime < STAFF_CACHE_TTL)) {
      return _staffCache.filter(s => s.active !== false);
    }
    if (useGas) {
      try {
        const result = normalizeStaff(await gasRequest('getStaff'));
        _staffCache = result;
        _staffCacheTime = Date.now();
        try { localSet('gas_staff_cache', result); } catch { /* 保存できなくても続行 */ }
        return result;
      }
      catch (e) {
        console.warn('GAS getStaff failed:', e.message);
        // 通信できないときは前回GASから取得したスタッフ一覧で打刻できるようにする（打刻は未送信キューへ）
        const cached = localGet('gas_staff_cache');
        if (cached.length > 0) return cached.filter(s => s.active !== false);
      }
    }
    const local = localGet('staff').filter(s => s.active !== false);
    _staffCache = local;
    _staffCacheTime = Date.now();
    return local;
  }

  async function getAllStaff() {
    if (useGas) {
      try { return normalizeStaff(await gasRequest('getAllStaff')); }
      catch (e) { console.warn('GAS getAllStaff failed:', e.message); }
    }
    return localGet('staff');
  }

  async function saveStaff(staff) {
    _staffCache = null; // キャッシュ無効化
    if (useGas) {
      try { await gasRequest('saveStaff', { staff }); return; }
      catch (e) {
        if (e.fromGas) throw e; // 最低賃金チェック等でGASが拒否した場合はローカルに保存しない
        console.warn('GAS saveStaff failed:', e.message);
      }
    }
    const all = localGet('staff');
    const idx = all.findIndex(s => s.id === staff.id);
    if (idx >= 0) all[idx] = staff;
    else all.push(staff);
    localSet('staff', all);
  }

  async function deleteStaff(staffId) {
    _staffCache = null; // キャッシュ無効化
    if (useGas) {
      try { await gasRequest('deleteStaff', { staffId }); return; }
      catch (e) { console.warn('GAS deleteStaff failed:', e.message); }
    }
    const all = localGet('staff');
    const idx = all.findIndex(s => s.id === staffId);
    if (idx >= 0) {
      all[idx].active = false;
      localSet('staff', all);
    }
  }

  // ===== 打刻記録 =====
  async function getTimeRecords(date) {
    if (useGas) {
      try { return await gasRequest('getTimeRecords', { date }); }
      catch (e) { console.warn('GAS getTimeRecords failed:', e.message); }
    }
    return localGet('time_records').filter(r => r.date === date);
  }

  // 打刻画面用：GASから読めたかどうか（loaded）も返す。読めなければ端末内の記録で代用
  async function getTimeRecordsChecked(date) {
    if (useGas) {
      try { return { records: await gasRequest('getTimeRecords', { date }), loaded: true }; }
      catch (e) {
        console.warn('GAS getTimeRecords failed:', e.message);
        return { records: localGet('time_records').filter(r => r.date === date), loaded: false };
      }
    }
    return { records: localGet('time_records').filter(r => r.date === date), loaded: true };
  }

  async function getTimeRecordsByMonth(year, month) {
    if (useGas) {
      try { return await gasRequest('getTimeRecordsByMonth', { year, month }); }
      catch (e) { console.warn('GAS getTimeRecordsByMonth failed:', e.message); }
    }
    const prefix = `${year}-${String(month + 1).padStart(2, '0')}`;
    return localGet('time_records').filter(r => r.date.startsWith(prefix));
  }

  async function getTimeRecordsByRange(startDate, endDate) {
    if (useGas) {
      try { return await gasRequest('getTimeRecordsByRange', { startDate, endDate }); }
      catch (e) { console.warn('GAS getTimeRecordsByRange failed:', e.message); }
    }
    return localGet('time_records').filter(r => r.date >= startDate && r.date <= endDate);
  }

  // 打刻の追加・修正・削除は、GASモードで失敗したら例外にする（端末内に黙って保存しない）
  // change（{ reason }）を渡すと、GAS側で変更前・変更後を record_changes に記録する（修正・削除は必須）
  async function addTimeRecord(record, change) {
    if (useGas) {
      await gasRequest('addTimeRecord', change ? { record, change } : { record });
      return;
    }
    const all = localGet('time_records');
    all.push(record);
    localSet('time_records', all);
    if (change) logLocalChange('add', null, record, change);
  }

  async function updateTimeRecord(record, change) {
    if (useGas) {
      await gasRequest('updateTimeRecord', { record, change });
      return;
    }
    const all = localGet('time_records');
    const idx = all.findIndex(r => r.id === record.id);
    if (idx >= 0) {
      logLocalChange('update', all[idx], record, change);
      all[idx] = record;
      localSet('time_records', all);
    }
  }

  async function deleteTimeRecord(recordId, change) {
    if (useGas) {
      await gasRequest('deleteTimeRecord', { recordId, change });
      return;
    }
    let all = localGet('time_records');
    const before = all.find(r => r.id === recordId);
    if (before) logLocalChange('delete', before, null, change);
    all = all.filter(r => r.id !== recordId);
    localSet('time_records', all);
  }

  function logLocalChange(action, before, after, change) {
    const ref = after || before;
    const list = localGet('record_changes');
    list.push({ id: Utils.generateId(), changedAt: Utils.now(), action, recordId: ref.id, staffId: ref.staffId, date: ref.date,
      before, after, reason: (change && change.reason) || '', closedPayMonth: '' });
    localSet('record_changes', list);
  }

  // 取得できない場合（GAS再デプロイ前など）は null
  async function getRecordChanges(startDate, endDate) {
    if (useGas) {
      try { return await gasRequest('getRecordChanges', { startDate, endDate }); }
      catch (e) { console.warn('GAS getRecordChanges failed:', e.message); return null; }
    }
    return localGet('record_changes').filter(c => (!startDate || c.date >= startDate) && (!endDate || c.date <= endDate));
  }

  // ===== 給与確定・精算/調整額 =====
  const numOr = (v, d = 0) => { const n = toYen(v); return isFinite(n) ? n : d; };

  function normalizeClosings(list) {
    return (list || []).map(c => {
      let payslip = c.payslip;
      if (typeof payslip === 'string') { try { payslip = JSON.parse(payslip); } catch { payslip = null; } }
      return {
        id: String(c.id || ''),
        payMonth: String(c.payMonth || '').slice(0, 7),
        staffId: String(c.staffId || ''),
        staffName: String(c.staffName || ''),
        periodStart: normalizeDateStr(c.periodStart),
        periodEnd: normalizeDateStr(c.periodEnd),
        totalPay: numOr(c.totalPay), incomeTax: numOr(c.incomeTax), netPay: numOr(c.netPay),
        tkcTotalPay: numOr(c.tkcTotalPay), tkcIncomeTax: numOr(c.tkcIncomeTax), tkcNetPay: numOr(c.tkcNetPay),
        note: String(c.note || ''),
        payslip,
        closedAt: String(c.closedAt || ''),
        status: c.status === 'cancelled' ? 'cancelled' : 'active',
        cancelledAt: String(c.cancelledAt || ''),
        cancelReason: String(c.cancelReason || '')
      };
    }).filter(c => c.id && c.payMonth && c.staffId && c.payslip);
  }

  function normalizeAdjustments(list) {
    return (list || []).map(a => ({
      id: String(a.id || ''),
      payMonth: String(a.payMonth || '').slice(0, 7),
      staffId: String(a.staffId || ''),
      name: String(a.name || ''),
      amount: numOr(a.amount, NaN),
      taxable: a.taxable === true || String(a.taxable) === '1',
      note: String(a.note || ''),
      createdAt: String(a.createdAt || '')
    })).filter(a => a.id && a.payMonth && a.staffId && isFinite(a.amount) && a.status !== 'deleted');
  }

  // 取得できない場合（GAS再デプロイ前など）は null → 確定・精算の機能を使えない状態で表示する
  async function getPayrollClosed() {
    if (useGas) {
      try { return normalizeClosings(await gasRequest('getPayrollClosed')); }
      catch (e) { console.warn('GAS getPayrollClosed failed:', e.message); return null; }
    }
    return normalizeClosings(localGet('payroll_closed'));
  }

  async function getAdjustments() {
    if (useGas) {
      try { return normalizeAdjustments(await gasRequest('getAdjustments')); }
      catch (e) { console.warn('GAS getAdjustments failed:', e.message); return null; }
    }
    return normalizeAdjustments(localGet('payroll_adjustments').filter(a => a.status !== 'deleted'));
  }

  // 書き込みは localStorage にフォールバックしない
  async function closePayroll(entry) {
    if (useGas) {
      try { return await gasRequest('closePayroll', { entry }); }
      catch (e) { throw toWriteError(e); }
    }
    const all = localGet('payroll_closed');
    const saved = { ...entry, id: Utils.generateId(), closedAt: Utils.now(), status: 'active',
      staffName: entry.payslip.staffName, totalPay: entry.payslip.totalPay, incomeTax: entry.payslip.incomeTax, netPay: entry.payslip.netPay };
    all.push(saved);
    localSet('payroll_closed', all);
    return saved;
  }

  async function cancelPayrollClose(id, reason) {
    if (useGas) {
      try { return await gasRequest('cancelPayrollClose', { id, reason }); }
      catch (e) { throw toWriteError(e); }
    }
    localSet('payroll_closed', localGet('payroll_closed').map(c => c.id === id ? { ...c, status: 'cancelled', cancelledAt: Utils.now(), cancelReason: reason } : c));
  }

  async function addAdjustment(entry) {
    if (useGas) {
      try { return await gasRequest('addAdjustment', { entry }); }
      catch (e) { throw toWriteError(e); }
    }
    const all = localGet('payroll_adjustments');
    const saved = { ...entry, id: Utils.generateId(), createdAt: Utils.now(), status: 'active' };
    all.push(saved);
    localSet('payroll_adjustments', all);
    return saved;
  }

  async function deleteAdjustment(id) {
    if (useGas) {
      try { return await gasRequest('deleteAdjustment', { id }); }
      catch (e) { throw toWriteError(e); }
    }
    localSet('payroll_adjustments', localGet('payroll_adjustments').map(a => a.id === id ? { ...a, status: 'deleted', deletedAt: Utils.now() } : a));
  }

  // ===== 打刻の未送信キュー =====
  // 打刻はまず端末内のキュー（localStorage）に保存してからGASへ送り、
  // GASへの保存を確認できたものだけキューから消す。失敗したものは自動で再送する
  // （30秒ごと・アプリを開いたとき・通信が戻ったとき。タイマー等は app.js）
  const PENDING_KEY = 'pending_time_records';
  const FLUSH_LOCK_KEY = 'pending_time_records_lock';
  const tabId = Utils.generateId();
  const pendingListeners = [];
  let flushPromise = null;
  let sending = false;

  // [{ record, queuedAt, attempts, lastError }]
  function getPendingTimeRecords() { return localGet(PENDING_KEY); }
  function savePending(list) { localSet(PENDING_KEY, list); }
  function isSendingPending() { return sending; }
  function onPendingChange(fn) { pendingListeners.push(fn); }
  function notifyPending() {
    pendingListeners.forEach(fn => { try { fn(); } catch (e) { console.error(e); } });
  }

  // 同じ端末の別タブと同時に再送しないための簡易ロック（60秒で失効）
  function acquireFlushLock() {
    try {
      const lock = JSON.parse(localStorage.getItem(FLUSH_LOCK_KEY) || 'null');
      if (lock && lock.owner !== tabId && lock.until > Date.now()) return false;
      localStorage.setItem(FLUSH_LOCK_KEY, JSON.stringify({ owner: tabId, until: Date.now() + 60000 }));
    } catch { /* localStorage が使えない場合はロックなしで送る */ }
    return true;
  }
  function releaseFlushLock() {
    try {
      const lock = JSON.parse(localStorage.getItem(FLUSH_LOCK_KEY) || 'null');
      if (lock && lock.owner === tabId) localStorage.removeItem(FLUSH_LOCK_KEY);
    } catch { /* noop */ }
  }

  // 1件送信。GASへの保存を確認できなければ例外
  async function sendPendingRecord(item) {
    // 再送時は先に存在を確認する：前回の送信が実は届いていた場合に二重登録しない
    // （GASの再デプロイ前＝同一IDチェックがないGASでも二重にならないように）
    if (item.attempts > 0) {
      const saved = await gasRequest('getTimeRecords', { date: item.record.date });
      if (Array.isArray(saved) && saved.some(r => String(r.id) === String(item.record.id))) return;
    }
    await gasRequest('addTimeRecord', { record: item.record });
  }

  function flushPendingTimeRecords() {
    if (flushPromise) return flushPromise;
    flushPromise = (async () => {
      if (!useGas) {
        // ローカルモード：端末内の打刻記録へ移す
        const pending = getPendingTimeRecords();
        if (pending.length === 0) return;
        const all = localGet('time_records');
        pending.forEach(i => { if (!all.some(r => r.id === i.record.id)) all.push(i.record); });
        localSet('time_records', all);
        savePending([]);
        return;
      }
      if (getPendingTimeRecords().length === 0 || !acquireFlushLock()) return;
      sending = true;
      notifyPending();
      const tried = new Set();
      try {
        // 送信中に追加された打刻も拾うため、毎回キューを読み直す
        for (;;) {
          const item = getPendingTimeRecords().find(i => !tried.has(i.record.id));
          if (!item) break;
          tried.add(item.record.id);
          acquireFlushLock(); // ロック延長
          try {
            await sendPendingRecord(item);
            savePending(getPendingTimeRecords().filter(i => i.record.id !== item.record.id));
          } catch (e) {
            console.warn('打刻の送信に失敗しました:', e.message);
            savePending(getPendingTimeRecords().map(i => i.record.id === item.record.id
              ? { ...i, attempts: i.attempts + 1, lastError: e.message, lastTriedAt: Utils.now() } : i));
            if (!e.fromGas) break; // 通信エラーなら残りも失敗するので次回の再送に回す
          }
          notifyPending();
        }
      } finally {
        sending = false;
        releaseFlushLock();
        notifyPending();
      }
    })().finally(() => { flushPromise = null; });
    return flushPromise;
  }

  // 打刻を記録する。GASへの保存を確認できたら true、未送信としてキューに残ったら false
  async function addTimeRecordQueued(record) {
    try {
      const list = getPendingTimeRecords();
      list.push({ record, queuedAt: Utils.now(), attempts: 0, lastError: '' });
      savePending(list);
    } catch (e) {
      // 端末に保存できない場合（プライベートモード等）は直接送る
      console.warn('未送信キューに保存できません:', e.message);
      await addTimeRecord(record);
      return true;
    }
    notifyPending();
    await flushPendingTimeRecords();
    return !getPendingTimeRecords().some(i => i.record.id === record.id);
  }

  // ===== シフト =====
  // GASモードで読めなければ例外（端末内の空のデータで「シフトが空の表」を出さない）
  async function getShifts(year, month) {
    if (useGas) return await gasRequest('getShifts', { year, month });
    const prefix = `${year}-${String(month + 1).padStart(2, '0')}`;
    return localGet('shifts').filter(s => s.date.startsWith(prefix));
  }

  // ===== 画面ごとにまとめて読む（GASへの問い合わせを1回にする） =====
  const isUnknownAction = e => e && e.fromGas && /Unknown action/.test(e.message);

  function rememberStaff(list) {
    _staffCache = list;
    _staffCacheTime = Date.now();
    try { localSet('gas_staff_cache', list); } catch { /* 保存できなくても続行 */ }
  }

  function notesToMap(list) {
    return new Map((list || [])
      .map(n => [normalizeDateStr(n.date), String(n.text || '').replace(/\r\n?/g, '\n').trim()])
      .filter(([d, t]) => d && t));
  }

  // シフト表用：{ staff, shifts, notes }（notes は Map。メモだけ読めないときは null）
  // GASから読めなければ例外（端末内の空のデータで代わりに表示しない）
  async function fetchShiftView(year, month) {
    let data;
    if (useGas) {
      try {
        const raw = await gasRequest('getShiftViewData', { year, month });
        const staff = normalizeStaff(raw.staff || []);
        rememberStaff(staff);
        data = { staff: staff.filter(s => s.active !== false), shifts: normalizeShiftList(raw.shifts), notes: raw.notes ? notesToMap(raw.notes) : null };
      } catch (e) {
        if (!isUnknownAction(e)) throw e;
        // GASの再デプロイ前：今までどおり別々に読む（ただしシフトとスタッフは読めなければ例外）
        const [rawStaff, shifts, notes] = await Promise.all([gasRequest('getStaff'), gasRequest('getShifts', { year, month }), getDayNotes(year, month)]);
        const staff = normalizeStaff(rawStaff);
        rememberStaff(staff);
        data = { staff: staff.filter(s => s.active !== false), shifts: normalizeShiftList(shifts), notes };
      }
    } else {
      const prefix = `${year}-${String(month + 1).padStart(2, '0')}`;
      data = {
        staff: localGet('staff').filter(s => s.active !== false),
        shifts: normalizeShiftList(localGet('shifts').filter(s => String(s.date).startsWith(prefix))),
        notes: notesToMap(localGet('day_notes').filter(n => String(n.date).startsWith(prefix)))
      };
    }
    writeShiftViewCache(year, month, data);
    return data;
  }

  // 一度読み込んだ月を端末に覚えておく（次に開いたときにすぐ表示し、裏で最新を読み直す）
  const SHIFT_VIEW_CACHE_KEY = 'shift_view_cache';
  const SHIFT_VIEW_CACHE_MAX = 12; // 覚えておく月数
  const ymKeyOf = (year, month) => `${year}-${String(month + 1).padStart(2, '0')}`;

  function readShiftViewCacheAll() {
    try { return JSON.parse(localStorage.getItem(SHIFT_VIEW_CACHE_KEY)) || {}; } catch { return {}; }
  }

  // { staff, shifts, notes(Map|null), savedAt } か null
  function getShiftViewCached(year, month) {
    const entry = readShiftViewCacheAll()[ymKeyOf(year, month)];
    if (!entry || !Array.isArray(entry.staff) || !Array.isArray(entry.shifts)) return null;
    return { staff: entry.staff, shifts: entry.shifts, notes: entry.notes ? new Map(entry.notes) : null, savedAt: entry.savedAt || 0 };
  }

  function writeShiftViewCache(year, month, data) {
    try {
      const all = readShiftViewCacheAll();
      // スタッフは表に出す名前だけを覚える（時給などは端末に残さない）
      all[ymKeyOf(year, month)] = { staff: data.staff.map(st => ({ id: st.id, name: st.name })), shifts: data.shifts, notes: data.notes ? Array.from(data.notes.entries()) : null, savedAt: Date.now() };
      const keys = Object.keys(all).sort((a, b) => (all[b].savedAt || 0) - (all[a].savedAt || 0));
      keys.slice(SHIFT_VIEW_CACHE_MAX).forEach(k => { delete all[k]; });
      localStorage.setItem(SHIFT_VIEW_CACHE_KEY, JSON.stringify(all));
    } catch { /* 端末に保存できなくても表示は続ける */ }
  }

  // シフト・メモを保存したら、その月の覚えている内容を捨てる（次は必ず読み直す）
  function invalidateShiftViewCache(monthKey) {
    try {
      const all = readShiftViewCacheAll();
      if (!all[monthKey]) return;
      delete all[monthKey];
      localStorage.setItem(SHIFT_VIEW_CACHE_KEY, JSON.stringify(all));
    } catch { /* noop */ }
  }

  // 打刻画面用：{ staff, records, note, loaded }
  // 今日の打刻を読めなかったときは loaded:false（打刻の状態で絞り込まない）。スタッフは前回GASから読んだ一覧で代用する。
  // スタッフを一度も読めていない（端末に何もない）ときは例外（空の画面を出さない）
  async function getClockData(date) {
    if (useGas) {
      try {
        const raw = await gasRequest('getClockData', { date });
        const staff = normalizeStaff(raw.staff || []);
        rememberStaff(staff);
        return { staff: staff.filter(s => s.active !== false), records: raw.records || [], note: raw.note || '', loaded: true };
      } catch (e) {
        if (isUnknownAction(e)) {
          // GASの再デプロイ前：今までどおり別々に読む
          const [y, m] = date.split('-').map(Number);
          const [staff, today, notes] = await Promise.all([getStaff(), getTimeRecordsChecked(date), getDayNotes(y, m - 1)]);
          if (staff.length === 0 && !today.loaded) throw new Error('スタッフを読み込めませんでした');
          return { staff, records: today.records, note: notes ? notes.get(date) || '' : '', loaded: today.loaded };
        }
        console.warn('GAS getClockData failed:', e.message);
        const cached = localGet('gas_staff_cache').filter(s => s.active !== false);
        if (cached.length === 0) throw e;
        return { staff: cached, records: [], note: '', loaded: false };
      }
    }
    const [y, m] = date.split('-').map(Number);
    const notes = await getDayNotes(y, m - 1);
    return { staff: await getStaff(), records: localGet('time_records').filter(r => r.date === date), note: notes ? notes.get(date) || '' : '', loaded: true };
  }

  async function saveShift(shift) {
    if (useGas) {
      try { await gasRequest('saveShift', { shift }); return; }
      catch (e) { console.warn('GAS saveShift failed:', e.message); }
    }
    const all = localGet('shifts');
    const idx = all.findIndex(s => s.staffId === shift.staffId && s.date === shift.date);
    if (idx >= 0) all[idx] = shift;
    else all.push(shift);
    localSet('shifts', all);
  }

  async function deleteShift(staffId, date) {
    if (useGas) {
      try { await gasRequest('deleteShift', { staffId, date }); return; }
      catch (e) { console.warn('GAS deleteShift failed:', e.message); }
    }
    let all = localGet('shifts');
    all = all.filter(s => !(s.staffId === staffId && s.date === date));
    localSet('shifts', all);
  }

  // 旧方式（月を丸ごと送る）。シフト作成画面は使わない。GASモードで失敗したら例外（端末内に黙って保存しない）
  async function saveShiftsBulk(shifts) {
    if (useGas) {
      await gasRequest('saveShiftsBulk', { shifts });
      return;
    }
    if (shifts.length === 0) return;
    const prefix = shifts[0].date.substring(0, 7);
    let all = localGet('shifts').filter(s => !s.date.startsWith(prefix));
    all = all.concat(shifts);
    localSet('shifts', all);
  }

  // ===== 日ごとのメモ（店の予定）=====
  // 読み込み：Map（'YYYY-MM-DD' → 文面）。読めないとき（GAS再デプロイ前・通信エラー）は null
  async function getDayNotes(year, month) {
    if (useGas) {
      try { return notesToMap(await gasRequest('getDayNotes', { year, month })); }
      catch (e) { console.warn('GAS getDayNotes failed:', e.message); return null; }
    }
    const prefix = `${year}-${String(month + 1).padStart(2, '0')}`;
    return notesToMap(localGet('day_notes').filter(n => String(n.date).startsWith(prefix)));
  }

  // その日のメモだけを保存（空なら削除）。before：読み込んだときの文面（ほかの端末の変更を上書きしないため）
  async function saveDayNote(date, text, before) {
    invalidateShiftViewCache(String(date).slice(0, 7));
    if (useGas) {
      try { return await gasRequest('saveDayNote', { date, text, before }); }
      catch (e) { throw toWriteError(e); }
    }
    const all = localGet('day_notes').filter(n => n.date !== date);
    if (text) all.push({ id: Utils.generateId(), date, text, createdAt: Utils.now(), updatedAt: Utils.now() });
    localSet('day_notes', all);
    return { date, text };
  }

  // その日のメモの変更履歴（新しい順）。読めないとき（GAS再デプロイ前・通信エラー）は null
  async function getDayNoteHistory(date) {
    if (useGas) {
      try { return await gasRequest('getDayNoteHistory', { date }); }
      catch (e) { console.warn('GAS getDayNoteHistory failed:', e.message); return null; }
    }
    return [];
  }

  // ===== シフト作成画面用：読み込み・差分保存・取り消し =====
  function normalizeShiftList(list) {
    return (list || []).map(s => ({
      staffId: String(s.staffId || ''),
      date: normalizeDateStr(s.date),
      startTime: String(s.startTime || '').trim(),
      endTime: String(s.endTime || '').trim()
    })).filter(s => s.staffId && s.date);
  }

  // 編集用の読み込み：GASから読めなければ例外（端末内の古い・空のデータで編集させない）
  async function getShiftsForEdit(year, month) {
    if (useGas) return normalizeShiftList(await gasRequest('getShifts', { year, month }));
    const prefix = `${year}-${String(month + 1).padStart(2, '0')}`;
    return normalizeShiftList(localGet('shifts').filter(s => String(s.date).startsWith(prefix)));
  }

  // 変更したセルだけを保存：changes = [{ staffId, date, before, after }]（before/after は {startTime,endTime} か null）
  async function saveShiftChanges(month, changes) {
    invalidateShiftViewCache(month);
    if (useGas) {
      try { return await gasRequest('saveShiftChanges', { month, changes }); }
      catch (e) { throw toWriteError(e); }
    }
    let all = localGet('shifts');
    changes.forEach(c => {
      all = all.filter(s => !(String(s.staffId) === c.staffId && s.date === c.date));
      if (c.after) all.push({ staffId: c.staffId, date: c.date, ...c.after });
    });
    localSet('shifts', all);
    const saveId = Utils.generateId();
    localSet('shift_changes', localGet('shift_changes').concat(changes.map(c => ({ ...c, month, saveId, changedAt: Utils.now(), kind: 'save' }))));
    return { saveId, count: changes.length };
  }

  // その月の直前の保存 { saveId, changedAt, count }。なし・読めないときは null
  // GASが差分保存に未対応（再デプロイ前）なら { available: false }
  async function getLastShiftSave(month) {
    if (useGas) {
      try { return await gasRequest('getLastShiftSave', { month }); }
      catch (e) {
        console.warn('GAS getLastShiftSave failed:', e.message);
        return /Unknown action/.test(e.message) ? { available: false } : null;
      }
    }
    const list = localGet('shift_changes').filter(c => c.month === month && c.kind === 'save' && !c.undone);
    if (list.length === 0) return null;
    const last = list.reduce((a, c) => (c.changedAt > a.changedAt ? c : a));
    return { saveId: last.saveId, changedAt: last.changedAt, count: list.filter(c => c.saveId === last.saveId).length };
  }

  async function undoLastShiftSave(month, saveId) {
    invalidateShiftViewCache(month);
    if (useGas) {
      try { return await gasRequest('undoLastShiftSave', { month, saveId }); }
      catch (e) { throw toWriteError(e); }
    }
    const log = localGet('shift_changes');
    const rows = log.filter(c => c.saveId === saveId);
    const res = await saveShiftChanges(month, rows.map(c => ({ staffId: c.staffId, date: c.date, before: c.after, after: c.before })));
    localSet('shift_changes', localGet('shift_changes').map(c => (
      c.saveId === saveId ? { ...c, undone: true } : c.saveId === res.saveId ? { ...c, kind: 'undo' } : c)));
    return { count: rows.length };
  }

  // ===== 時給履歴・最低賃金 =====
  // シート上はテキストのため、日付は 'YYYY-MM-DD'、金額は数値に正規化する
  function normalizeDateStr(value) {
    const m = String(value || '').trim().replace(/\//g, '-').match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
  }
  function toYen(value) {
    if (value === null || value === undefined || value === '') return NaN;
    return Number(String(value).replace(/[,円\s]/g, ''));
  }
  const byEffectiveDate = (a, b) => a.effectiveDate.localeCompare(b.effectiveDate);

  function normalizeWageHistory(list) {
    return (list || []).map(h => ({
      id: String(h.id || ''),
      staffId: String(h.staffId || ''),
      effectiveDate: normalizeDateStr(h.effectiveDate),
      hourlyWage: toYen(h.hourlyWage),
      note: String(h.note || ''),
      createdAt: String(h.createdAt || '')
    })).filter(h => h.staffId && h.effectiveDate && h.hourlyWage > 0).sort(byEffectiveDate);
  }

  function normalizeMinWages(list) {
    return (list || []).map(m => ({
      id: String(m.id || ''),
      effectiveDate: normalizeDateStr(m.effectiveDate),
      minWage: toYen(m.minWage),
      note: String(m.note || '')
    })).filter(m => m.effectiveDate && m.minWage > 0).sort(byEffectiveDate);
  }

  // GASが時給履歴に未対応（再デプロイ前）のときのエラーを分かりやすくする
  function toWriteError(e) {
    if (/Unknown action/.test(e.message)) return new Error('GASの再デプロイが必要です（この機能に未対応のGASです）');
    return e;
  }

  // 取得できない場合は null（呼び出し側で旧仕様の時給にフォールバックする）
  async function getWageHistory() {
    if (useGas) {
      try { return normalizeWageHistory(await gasRequest('getWageHistory')); }
      catch (e) { console.warn('GAS getWageHistory failed:', e.message); return null; }
    }
    return normalizeWageHistory(localGet('wage_history'));
  }

  // 書き込みは localStorage にフォールバックしない（端末ごとに時給がずれるのを防ぐ）
  // baseEntry: ローカルモードで初回追加時に保存する初期時給（GASモードではGAS側で移行済み）
  async function addWageHistory(entry, baseEntry) {
    if (useGas) {
      try { return await gasRequest('addWageHistory', { entry }); }
      catch (e) { throw toWriteError(e); }
    }
    const all = localGet('wage_history');
    if (baseEntry && !all.some(h => String(h.staffId) === String(entry.staffId))) {
      all.push({ ...baseEntry, id: Utils.generateId(), createdAt: Utils.now() });
    }
    const saved = { ...entry, id: Utils.generateId(), createdAt: Utils.now() };
    all.push(saved);
    localSet('wage_history', all);
    return saved;
  }

  async function deleteWageHistory(staffId, id) {
    if (useGas) {
      try { await gasRequest('deleteWageHistory', { staffId, id }); return; }
      catch (e) { throw toWriteError(e); }
    }
    localSet('wage_history', localGet('wage_history').filter(h => h.id !== id));
  }

  // 取得できない場合は null（呼び出し側で初期データにフォールバックする）
  async function getMinWages() {
    if (useGas) {
      try { return normalizeMinWages(await gasRequest('getMinWages')); }
      catch (e) { console.warn('GAS getMinWages failed:', e.message); return null; }
    }
    const local = localGet('min_wage');
    return local.length > 0 ? normalizeMinWages(local) : null;
  }

  async function addMinWage(entry) {
    if (useGas) {
      try { return await gasRequest('addMinWage', { entry }); }
      catch (e) { throw toWriteError(e); }
    }
    const all = localGet('min_wage');
    if (all.length === 0) Calc.DEFAULT_MIN_WAGES.forEach(m => all.push({ ...m, id: Utils.generateId() }));
    const saved = { ...entry, id: Utils.generateId() };
    all.push(saved);
    localSet('min_wage', all);
    return saved;
  }

  // ===== 設定 =====
  function getSetting(key, defaultVal = '') {
    const settings = localGetObj('app_settings');
    return settings[key] !== undefined ? settings[key] : defaultVal;
  }

  function setSetting(key, value) {
    const settings = localGetObj('app_settings');
    settings[key] = value;
    localSet('app_settings', settings);
  }

  // PIN（デフォルト: 0511）
  const DEFAULT_PIN = '0511';
  function getPin() { return getSetting('admin_pin', DEFAULT_PIN); }
  function setPin(pin) { setSetting('admin_pin', pin); }
  function verifyPin(pin) {
    const stored = getPin();
    return pin === stored;
  }

  // データエクスポート
  function exportAllData() {
    return {
      staff: localGet('staff'),
      time_records: localGet('time_records'),
      shifts: localGet('shifts'),
      app_settings: localGetObj('app_settings')
    };
  }

  // データインポート
  function importAllData(data) {
    if (data.staff) localSet('staff', data.staff);
    if (data.time_records) localSet('time_records', data.time_records);
    if (data.shifts) localSet('shifts', data.shifts);
    if (data.app_settings) localSet('app_settings', data.app_settings);
  }

  // データ初期化
  function resetAllData() {
    localStorage.removeItem('staff');
    localStorage.removeItem('time_records');
    localStorage.removeItem('shifts');
    _staffCache = null;
  }

  init();

  return {
    init, setGasUrl, getGasUrl, isGasMode, clearStaffCache,
    getStaff, getAllStaff, saveStaff, deleteStaff,
    getTimeRecords, getTimeRecordsChecked, getTimeRecordsByMonth, getTimeRecordsByRange,
    addTimeRecord, updateTimeRecord, deleteTimeRecord, getRecordChanges,
    getPayrollClosed, closePayroll, cancelPayrollClose, getAdjustments, addAdjustment, deleteAdjustment,
    addTimeRecordQueued, flushPendingTimeRecords, getPendingTimeRecords, isSendingPending, onPendingChange, PENDING_KEY,
    getShifts, saveShift, deleteShift, saveShiftsBulk,
    fetchShiftView, getShiftViewCached, invalidateShiftViewCache, getClockData, rememberShiftView: writeShiftViewCache,
    getShiftsForEdit, saveShiftChanges, getLastShiftSave, undoLastShiftSave,
    getDayNotes, saveDayNote, getDayNoteHistory,
    getWageHistory, addWageHistory, deleteWageHistory, getMinWages, addMinWage,
    getSetting, setSetting, getPin, setPin, verifyPin,
    exportAllData, importAllData, resetAllData,
    gasRequest
  };
})();
