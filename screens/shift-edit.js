// ===== 画面6：シフト作成（管理者用・編集＋保存） =====
// 保存は「変更したセルだけ」を送る。読み込み・保存中は入力できない。古い読み込み結果は捨てる
const ShiftEditScreen = (() => {
  let currentYear, currentMonth;
  let loadSeq = 0;        // 読み込みの通し番号（あとから届いた古い結果を捨てるため）
  let state = 'loading';  // 'loading' | 'ready' | 'error' | 'saving'
  let loaded = null;      // 読み込んだ月：{ month, year, monthIdx, staff, base, wageTable, lastSave, saveAvailable }
  let lastError = '';     // 保存に失敗したときのメッセージ（入力は画面に残したまま表示する）
  const DELETE_CONFIRM_COUNT = 10;

  function init() {
    const now = new Date();
    currentYear = now.getFullYear();
    currentMonth = now.getMonth();
  }

  const cellKey = (staffId, date) => `${staffId}|${date}`;

  // シフト1セルの値：{ startTime, endTime }。開始・終了とも空なら null（シフトなし）
  function cleanShift(s) {
    if (!s) return null;
    const startTime = String(s.startTime || '').trim();
    const endTime = String(s.endTime || '').trim();
    return startTime || endTime ? { startTime, endTime } : null;
  }
  function sameShift(a, b) {
    a = cleanShift(a); b = cleanShift(b);
    if (!a || !b) return !a && !b;
    return a.startTime === b.startTime && a.endTime === b.endTime;
  }

  // 画面に表示しているセル（在籍スタッフ×その月の日付）の今の入力値：key → 値 or null
  function readGrid(container) {
    const grid = new Map();
    container.querySelectorAll('.shift-input').forEach(input => {
      const key = cellKey(input.dataset.staff, input.dataset.date);
      const cell = grid.get(key) || { staffId: input.dataset.staff, date: input.dataset.date, startTime: '', endTime: '' };
      if (input.dataset.field === 'start') cell.startTime = input.value.trim();
      if (input.dataset.field === 'end') cell.endTime = input.value.trim();
      grid.set(key, cell);
    });
    container.querySelectorAll('.shift-off-btn.active').forEach(btn => {
      grid.set(cellKey(btn.dataset.staff, btn.dataset.date), { staffId: btn.dataset.staff, date: btn.dataset.date, startTime: '休み', endTime: '' });
    });
    return grid;
  }

  // 読み込んだときの値（base）と比べて、変わったセルだけ：[{ staffId, date, before, after }]
  // 表示していないセル（退職者など）は比べない＝送らない
  function computeChanges(container, snapshot) {
    const changes = [];
    readGrid(container).forEach((cell, key) => {
      const before = snapshot.base.get(key) || null;
      const after = cleanShift(cell);
      if (!sameShift(before, after)) changes.push({ staffId: cell.staffId, date: cell.date, before, after });
    });
    return changes;
  }

  function hasUnsavedChanges() {
    const container = document.getElementById('screen-shift-edit');
    return state === 'ready' && !!loaded && computeChanges(container, loaded).length > 0;
  }

  function monthLabel(year, monthIdx) {
    return `${year}年${monthIdx + 1}月`;
  }

  function formatSavedAt(iso) {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()} ${Utils.formatTime(d)}`;
  }

  // 画面全体を止めて「保存中…」を出す
  function lockScreen(text) {
    const overlay = document.getElementById('loading-overlay');
    overlay.querySelector('.loading-text').textContent = text;
    overlay.classList.add('active');
  }
  function unlockScreen() {
    const overlay = document.getElementById('loading-overlay');
    overlay.classList.remove('active');
    overlay.querySelector('.loading-text').textContent = '読み込み中...';
  }

  async function render() {
    if (currentYear === undefined) init();
    const container = document.getElementById('screen-shift-edit');
    const seq = ++loadSeq;
    const year = currentYear, monthIdx = currentMonth;
    const month = Utils.payMonthKey(year, monthIdx);
    state = 'loading';
    loaded = null;
    renderFrame(container, year, monthIdx, '<div class="se-placeholder">読み込み中…</div>');

    try {
      const [staff, shifts, wageHistory, lastSave, notes] = await Promise.all([
        Storage.getStaff(),
        Storage.getShiftsForEdit(year, monthIdx),
        Storage.getWageHistory(),
        Storage.getLastShiftSave(month),
        Storage.getDayNotes(year, monthIdx)
      ]);
      // あとから届いた古い読み込み結果（別の月）は捨てる
      if (seq !== loadSeq) return;
      const base = new Map();
      shifts.filter(sh => sh.date.startsWith(month)).forEach(sh => base.set(cellKey(sh.staffId, sh.date), cleanShift(sh)));
      loaded = {
        month, year, monthIdx, staff, base,
        notes, // 日ごとのメモ（店の予定）：Map または null（読めない）
        wageTable: Calc.buildWageTable(staff, wageHistory),
        lastSave: lastSave && lastSave.available !== false ? lastSave : null,
        saveAvailable: !(lastSave && lastSave.available === false)
      };
      state = 'ready';
      renderGrid(container);
    } catch (e) {
      if (seq !== loadSeq) return;
      state = 'error';
      renderFrame(container, year, monthIdx, `
        <div class="alert-box alert-danger" style="color:var(--danger);display:block;">
          <strong>${monthLabel(year, monthIdx)}のシフトを読み込めませんでした。</strong>（${Utils.escapeHtml(e.message)}）<br>
          読み込めていない状態では編集・保存できません（空の表で保存してシフトが消えるのを防ぐため）。
          <div style="margin-top:8px;"><button class="btn btn-sm btn-primary" id="se-reload">もう一度読み込む</button></div>
        </div>`);
      document.getElementById('se-reload').addEventListener('click', () => render());
    }
  }

  // 月の切り替えと見出し（読み込み中・エラー時も同じ枠を出す）
  function renderFrame(container, year, monthIdx, bodyHTML, toolsHTML = '') {
    container.innerHTML = `
      <div class="card">
        <h3 class="card-title">シフト作成・編集</h3>
        <div class="flex-between mb-16" style="flex-wrap:wrap;gap:8px;">
          <div class="month-nav" style="margin-bottom:0;">
            <button class="btn btn-sm btn-secondary" id="se-prev">&lt;</button>
            <span class="month-label">${monthLabel(year, monthIdx)}</span>
            <button class="btn btn-sm btn-secondary" id="se-next">&gt;</button>
          </div>
          <div class="btn-group no-print" style="align-items:center;">
            ${toolsHTML || '<button class="btn btn-sm btn-primary" id="se-save" disabled>保存</button>'}
          </div>
        </div>
        <div id="se-status"></div>
        ${bodyHTML}
      </div>
    `;
    document.getElementById('se-prev').addEventListener('click', () => moveMonth(-1));
    document.getElementById('se-next').addEventListener('click', () => moveMonth(1));
  }

  async function moveMonth(delta) {
    if (state === 'saving') return;
    if (state === 'ready' && loaded) {
      const container = document.getElementById('screen-shift-edit');
      const n = computeChanges(container, loaded).length;
      if (n > 0) {
        const ok = await Utils.showConfirm('保存していない変更があります',
          `${monthLabel(loaded.year, loaded.monthIdx)}に保存していない変更が${n}件あります。保存せずに月を切り替えますか？（変更は破棄されます）`);
        if (!ok) return;
      }
    }
    currentMonth += delta;
    if (currentMonth < 0) { currentMonth = 11; currentYear--; }
    if (currentMonth > 11) { currentMonth = 0; currentYear++; }
    lastError = '';
    render();
  }

  function renderGrid(container) {
    const { year, monthIdx, staff, base, lastSave, saveAvailable, notes } = loaded;
    const daysInMonth = Utils.getDaysInMonth(year, monthIdx);
    const todayStr = Utils.today();
    const dateHeaders = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${year}-${String(monthIdx + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dow = Utils.getDayOfWeek(year, monthIdx, d);
      dateHeaders.push({ d, dateStr, dow, dayName: Utils.DAY_NAMES[dow] });
    }

    const tools = `
      <span id="se-dirty" class="se-dirty"></span>
      ${lastSave ? `<button class="btn btn-sm btn-secondary" id="se-undo">直前の保存を取り消す（${formatSavedAt(lastSave.changedAt)}・${lastSave.count}件）</button>` : ''}
      <button class="btn btn-sm btn-primary" id="se-save" ${saveAvailable ? '' : 'disabled'}>保存</button>
    `;

    renderFrame(container, year, monthIdx, `
      ${saveAvailable ? '' : '<div class="alert-box alert-warning">シフトの保存は、GASの再デプロイ後にできるようになります（表示はできます。消えないよう、今は保存を止めています）。</div>'}
      <div class="table-wrap">
        <div class="shift-calendar" style="grid-template-columns: 70px repeat(${daysInMonth}, minmax(38px, 1fr));">
          <div class="shift-header-cell">名前</div>
          ${dateHeaders.map(h => `
            <div class="shift-header-cell ${h.dow === 0 ? 'sunday' : h.dow === 6 ? 'saturday' : ''}" style="${h.dow === 0 ? 'color:var(--danger);' : h.dow === 6 ? 'color:var(--info);' : ''}">
              ${h.d}<br>${h.dayName}
            </div>
          `).join('')}

          ${DayNotes.rowHTML(dateHeaders, notes, true)}

          ${staff.map(s => `
            <div class="shift-name-cell">${Utils.escapeHtml(s.name)}</div>
            ${dateHeaders.map(h => {
              const sh = base.get(cellKey(String(s.id), h.dateStr));
              const isToday = h.dateStr === todayStr;
              const isOff = sh && sh.startTime === '休み';
              return `
                <div class="shift-cell ${isToday ? 'today' : ''} ${h.dow === 0 ? 'sunday' : h.dow === 6 ? 'saturday' : ''}">
                  <div class="shift-inputs${isOff ? ' hidden' : ''}" data-staff="${s.id}" data-date="${h.dateStr}">
                    <input type="text" class="shift-input" data-staff="${s.id}" data-date="${h.dateStr}" data-field="start"
                      value="${sh && !isOff ? Utils.escapeHtml(sh.startTime) : ''}" placeholder="--:--" maxlength="5">
                    <input type="text" class="shift-input" data-staff="${s.id}" data-date="${h.dateStr}" data-field="end"
                      value="${sh && !isOff ? Utils.escapeHtml(sh.endTime) : ''}" placeholder="--:--" maxlength="5">
                  </div>
                  <div class="shift-off-label${isOff ? '' : ' hidden'}" data-staff="${s.id}" data-date="${h.dateStr}">休み</div>
                  <button type="button" class="shift-off-btn${isOff ? ' active' : ''}" data-staff="${s.id}" data-date="${h.dateStr}">休</button>
                </div>
              `;
            }).join('')}
          `).join('')}

          ${staff.length === 0 ? '<div style="grid-column:1/-1;text-align:center;padding:20px;color:var(--text-light);">スタッフが登録されていません</div>' : ''}
        </div>
      </div>
    `, tools);

    if (staff.length > 0) {
      container.insertAdjacentHTML('beforeend', `
        <div class="card">
          <h3 class="card-title">月次集計（${monthLabel(year, monthIdx)}）</h3>
          <div class="table-wrap">
            <table>
              <thead>
                <tr><th>スタッフ</th><th>出勤日数</th><th>合計勤務時間</th><th>時給</th><th>給与見込み</th><th>扶養ステータス</th></tr>
              </thead>
              <tbody id="se-summary-body"></tbody>
            </table>
          </div>
        </div>
      `);
    }

    document.getElementById('se-save').addEventListener('click', () => save(container));
    document.getElementById('se-undo')?.addEventListener('click', () => undoLastSave(container));

    // 店のメモ：日付のセルを押すと、その日のメモだけをその場で保存（シフトの保存とは別）
    container.querySelectorAll('.note-cell').forEach(cell => {
      const open = () => editNote(container, cell.dataset.noteDate);
      cell.addEventListener('click', open);
      cell.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    });

    // 「休」ボタンのトグル処理
    container.querySelectorAll('.shift-off-btn').forEach(btn => {
      btn.addEventListener('click', function() {
        const inputsDiv = container.querySelector(`.shift-inputs[data-staff="${this.dataset.staff}"][data-date="${this.dataset.date}"]`);
        const label = container.querySelector(`.shift-off-label[data-staff="${this.dataset.staff}"][data-date="${this.dataset.date}"]`);
        const isActive = this.classList.toggle('active');
        if (isActive) {
          inputsDiv.classList.add('hidden');
          label.classList.remove('hidden');
          inputsDiv.querySelectorAll('.shift-input').forEach(i => { i.value = ''; });
        } else {
          inputsDiv.classList.remove('hidden');
          label.classList.add('hidden');
        }
        onEdit(container);
      });
    });
    container.querySelectorAll('.shift-input').forEach(input => {
      input.addEventListener('input', () => onEdit(container));
    });

    showStatus();
    onEdit(container);
  }

  function showStatus() {
    const el = document.getElementById('se-status');
    if (!el) return;
    el.innerHTML = lastError ? `
      <div class="alert-box alert-danger" style="color:var(--danger);display:block;">
        <strong>保存できませんでした。</strong>${Utils.escapeHtml(lastError)}<br>
        入力した内容は画面に残っています。
        <button class="btn btn-sm btn-secondary" id="se-reload-after-error" style="margin-left:8px;">読み直す（入力は破棄）</button>
      </div>` : '';
    document.getElementById('se-reload-after-error')?.addEventListener('click', () => { lastError = ''; render(); });
  }

  // 入力のたびに：未保存の件数と月次集計を更新
  function onEdit(container) {
    if (state !== 'ready' || !loaded) return;
    const n = computeChanges(container, loaded).length;
    const dirty = document.getElementById('se-dirty');
    if (dirty) dirty.textContent = n > 0 ? `未保存の変更：${n}件` : '';
    updateSummary(container);
  }

  function updateSummary(container) {
    const summaryBody = document.getElementById('se-summary-body');
    if (!summaryBody) return;
    const currentShifts = [...readGrid(container).values()].filter(sh => sh.startTime && sh.startTime !== '休み');
    const summary = Calc.calcShiftMonthlySummary(loaded.staff, currentShifts, loaded.wageTable);
    summaryBody.innerHTML = summary.map(s => `
      <tr>
        <td>${Utils.escapeHtml(s.name)}</td>
        <td class="num">${s.shiftDays}日</td>
        <td class="num">${Utils.minutesToHM(s.totalMinutes)}</td>
        <td class="num">${s.wageLabel}</td>
        <td class="num">${Utils.formatCurrency(s.estimatedPay)}</td>
        <td><span class="badge ${s.statusClass}">${s.statusLabel}</span></td>
      </tr>
    `).join('');
  }

  async function save(container) {
    if (state !== 'ready' || !loaded) return;
    // 押した瞬間に「保存する月」と「変更内容」を確定して控える（このあと画面が変わっても控えだけを送る）
    const snapshot = loaded;
    const changes = computeChanges(container, snapshot);
    if (changes.length === 0) { Utils.showToast('変更はありません'); return; }
    const deletes = changes.filter(c => !c.after).length;
    if (deletes >= DELETE_CONFIRM_COUNT) {
      const ok = await Utils.showConfirm('シフトの削除', `${monthLabel(snapshot.year, snapshot.monthIdx)}のシフトを${deletes}件削除します。よろしいですか？`);
      if (!ok || loaded !== snapshot) return;
    }

    state = 'saving';
    lockScreen('保存中…');
    let result = null;
    try {
      result = await Storage.saveShiftChanges(snapshot.month, changes);
    } catch (e) {
      // 失敗：入力内容は画面に残したまま、はっきりエラーを出す
      state = 'ready';
      unlockScreen();
      lastError = e.message;
      showStatus();
      Utils.showToast('シフトを保存できませんでした', 'error');
      return;
    }
    // 成功：その月をGASから読み直して表示
    unlockScreen();
    lastError = '';
    currentYear = snapshot.year;
    currentMonth = snapshot.monthIdx;
    await render();
    Utils.showToast(`保存しました（${result.count}件）`, 'success');
  }

  // 店のメモの入力・編集・削除。保存したらそのセルだけを書き換える（入力中のシフトは画面に残る）
  function editNote(container, date) {
    if (state !== 'ready' || !loaded || !loaded.notes) return;
    const snapshot = loaded;
    const before = snapshot.notes.get(date) || '';
    DayNotes.openEditor(date, before, async text => {
      try {
        await Storage.saveDayNote(date, text, before);
      } catch (e) {
        // ほかの端末で変わっていた場合などに備えて、メモの行だけ読み直しておく
        refreshNotes(container, snapshot);
        throw e;
      }
      if (text) snapshot.notes.set(date, text); else snapshot.notes.delete(date);
      if (loaded === snapshot) updateNoteCell(container, date, text);
      Utils.showToast(text ? 'メモを保存しました' : 'メモを削除しました', 'success');
    });
  }

  function updateNoteCell(container, date, text) {
    const cell = container.querySelector(`.note-cell[data-note-date="${date}"]`);
    if (!cell) return;
    cell.innerHTML = DayNotes.cellInnerHTML(text, true);
    cell.classList.toggle('has-note', !!text);
    cell.title = text || 'メモを追加';
  }

  async function refreshNotes(container, snapshot) {
    const notes = await Storage.getDayNotes(snapshot.year, snapshot.monthIdx);
    if (!notes || loaded !== snapshot) return;
    snapshot.notes = notes;
    container.querySelectorAll('.note-cell').forEach(cell => updateNoteCell(container, cell.dataset.noteDate, notes.get(cell.dataset.noteDate) || ''));
  }

  async function undoLastSave(container) {
    if (state !== 'ready' || !loaded || !loaded.lastSave) return;
    const snapshot = loaded;
    const pending = computeChanges(container, snapshot).length;
    const ok = await Utils.showConfirm('直前の保存を取り消す',
      `${monthLabel(snapshot.year, snapshot.monthIdx)}の直前の保存（${formatSavedAt(snapshot.lastSave.changedAt)}・${snapshot.lastSave.count}件）を取り消して、保存前の状態に戻します。` +
      (pending > 0 ? `\n画面上の保存していない変更（${pending}件）は破棄されます。` : '') + '\nよろしいですか？');
    if (!ok || loaded !== snapshot) return;
    state = 'saving';
    lockScreen('取り消し中…');
    let result = null;
    try {
      result = await Storage.undoLastShiftSave(snapshot.month, snapshot.lastSave.saveId);
    } catch (e) {
      state = 'ready';
      unlockScreen();
      lastError = '取り消しできませんでした：' + e.message;
      showStatus();
      Utils.showToast('取り消しできませんでした', 'error');
      return;
    }
    unlockScreen();
    lastError = '';
    await render();
    Utils.showToast(result.count > 0 ? `直前の保存を取り消しました（${result.count}件）`
      : '直前の保存はシートに反映されていなかったため、戻すものはありませんでした', 'success');
  }

  return { render, hasUnsavedChanges };
})();
