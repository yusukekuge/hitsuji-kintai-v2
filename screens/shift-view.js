// ===== 画面2：シフト表（閲覧・印刷・PDF） =====
// 読み込みの流れ：
// - 一度読み込んだ月は端末に覚えておき（Storage.getShiftViewCached）、すぐ表示してから裏で最新を読み直す（そのあいだ「更新中…」）
// - 初めての月は表の上に「読み込み中…」を出す。失敗したら空の表ではなくエラーと「再読み込み」を出す
// - 月を続けて切り替えたときは、最後に選んだ月の結果だけを表示する（loadSeq で古い読み込み結果を捨てる）
// - 表示中の月の前後の月も裏で先に読み込んでおく
const ShiftViewScreen = (() => {
  let currentYear, currentMonth;
  let loadSeq = 0;      // 読み込みの番号。結果が届いたときに番号が変わっていたら（＝別の月を選んだ）捨てる
  let shown = null;     // 表に出している内容 { year, month, staff, shifts, notes }（notes は Map か null）
  let fetchTimer = null;
  const inflight = new Map(); // 'YYYY-MM' → 読み込み中の Promise（同じ月を同時に2回読まない）

  const FETCH_DELAY = 250;                 // 月を続けて切り替えたとき、途中の月を読みにいかないための待ち時間
  const PREFETCH_FRESH_MS = 10 * 60 * 1000; // 前後の月を覚えてから10分以内なら先読みしない

  const ymKey = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`;
  const ymLabel = (y, m) => `${y}年${m + 1}月`;
  const isShown = (y, m) => !!shown && shown.year === y && shown.month === m;

  function init() {
    const now = new Date();
    currentYear = now.getFullYear();
    currentMonth = now.getMonth();
  }

  function el(id) { return document.getElementById(id); }

  // 同じ月の読み込みは1つにまとめる（先読み中の月を開いたら、その読み込みの結果を待つ）
  function fetchMonth(y, m) {
    const key = ymKey(y, m);
    if (!inflight.has(key)) {
      inflight.set(key, Storage.fetchShiftView(y, m).finally(() => inflight.delete(key)));
    }
    return inflight.get(key);
  }

  async function render() {
    if (currentYear === undefined) init();
    const container = el('screen-shift-view');
    shown = null;
    container.innerHTML = `
      <div class="card">
        <h3 class="card-title" id="sv-title"></h3>
        <div class="flex-between mb-16" style="flex-wrap:wrap;gap:8px;">
          <div class="month-nav" style="margin-bottom:0;">
            <button class="btn btn-sm btn-secondary" id="sv-prev">&lt;</button>
            <span class="month-label" id="sv-label"></span>
            <button class="btn btn-sm btn-secondary" id="sv-next">&gt;</button>
          </div>
          <div class="btn-group no-print">
            <button class="btn btn-sm btn-secondary" id="sv-pdf">PDFエクスポート</button>
            <button class="btn btn-sm btn-secondary" id="sv-print">印刷</button>
          </div>
        </div>
        <div class="sv-status no-print" id="sv-status" aria-live="polite"></div>
        <div class="sv-table-wrap">
          <div class="table-wrap" id="sv-table-area"></div>
          <div class="sv-overlay no-print" id="sv-overlay" hidden>
            <div class="sv-spinner"></div><span id="sv-overlay-text">読み込み中…</span>
          </div>
        </div>
      </div>
    `;

    el('sv-prev').addEventListener('click', () => moveMonth(-1));
    el('sv-next').addEventListener('click', () => moveMonth(1));
    el('sv-print').addEventListener('click', () => {
      if (!shown) return;
      document.querySelectorAll('.screen').forEach(s => s.classList.remove('print-target'));
      container.classList.add('print-target');
      window.print();
      container.classList.remove('print-target');
    });
    el('sv-pdf').addEventListener('click', function() {
      if (shown) Utils.withLoading(this, exportPDF);
    });

    loadMonth({ immediate: true }); // 待たない：覚えている月はすぐ表示し、読み込みの状態は表の上に出す
  }

  function moveMonth(delta) {
    currentMonth += delta;
    if (currentMonth < 0) { currentMonth = 11; currentYear--; }
    if (currentMonth > 11) { currentMonth = 0; currentYear++; }
    loadMonth({ immediate: false });
  }

  function loadMonth({ immediate }) {
    const seq = ++loadSeq;
    const y = currentYear, m = currentMonth;
    const key = ymKey(y, m);
    clearTimeout(fetchTimer);
    el('sv-title').textContent = `${ymLabel(y, m)} シフト表`;
    el('sv-label').textContent = ymLabel(y, m);

    const cached = Storage.getShiftViewCached(y, m);
    if (cached) {
      paint(y, m, cached);
      setState('refreshing');
    } else {
      setState('loading');
    }

    const run = async () => {
      if (seq !== loadSeq) return;
      try {
        const data = await fetchMonth(y, m);
        if (seq !== loadSeq) return; // その間に別の月を選んだ：古い結果は捨てる
        if (!isShown(y, m) || !sameData(shown, data)) paint(y, m, data);
        setState('ready');
        prefetchAround(y, m);
      } catch (e) {
        if (seq !== loadSeq) return;
        console.warn('シフト表の読み込みに失敗しました:', e.message);
        if (isShown(y, m)) setState('stale');
        else showError(e);
      }
    };
    // 続けて押している途中の月は読みにいかない（読み込み中・先読み中の月はそのまま待つ）
    if (immediate || inflight.has(key)) run();
    else fetchTimer = setTimeout(run, FETCH_DELAY);
  }

  // 表示中の月の前後の月を裏で読み込んでおく（失敗しても何もしない）
  function prefetchAround(y, m) {
    [-1, 1].forEach(d => {
      let ny = y, nm = m + d;
      if (nm < 0) { nm = 11; ny--; }
      if (nm > 11) { nm = 0; ny++; }
      const c = Storage.getShiftViewCached(ny, nm);
      if (c && Date.now() - c.savedAt < PREFETCH_FRESH_MS) return;
      fetchMonth(ny, nm).catch(e => console.warn('シフト表の先読みに失敗しました:', e.message));
    });
  }

  function signature(d) {
    return JSON.stringify([
      d.staff.map(s => [String(s.id), s.name]),
      d.shifts.map(s => [String(s.staffId), s.date, s.startTime, s.endTime].join('|')).sort(),
      d.notes ? Array.from(d.notes.entries()).map(e => e.join('|')).sort() : null
    ]);
  }
  function sameData(a, b) { return signature(a) === signature(b); }

  // 'loading'：初めての月を読み込み中（表の上に「読み込み中…」）／'refreshing'：覚えていた内容を表示しながら最新を確認中
  // 'ready'：最新を表示中／'stale'：最新を読めず、覚えていた内容を表示中／'error'：表示できる内容がない
  function setState(state) {
    const overlay = el('sv-overlay');
    const status = el('sv-status');
    if (!overlay || !status) return;
    const y = currentYear, m = currentMonth;
    overlay.hidden = state !== 'loading';
    if (state === 'loading') el('sv-overlay-text').textContent = `${ymLabel(y, m)}を読み込み中…`;
    el('sv-table-area').classList.toggle('sv-dim', state === 'loading');
    // 表示中の月と選んだ月が違う間・エラーの間は、PDF・印刷を押せないようにする
    const canOutput = state !== 'loading' && state !== 'error' && isShown(y, m);
    el('sv-pdf').disabled = !canOutput;
    el('sv-print').disabled = !canOutput;
    if (state === 'refreshing') {
      status.innerHTML = '<span class="sv-updating">更新中…</span>';
    } else if (state === 'stale') {
      status.innerHTML = `<span class="sv-stale">最新の内容を読み込めませんでした（前回読み込んだ内容を表示しています）</span>
        <button class="btn btn-sm btn-secondary sv-reload">再読み込み</button>`;
      status.querySelector('.sv-reload').addEventListener('click', () => loadMonth({ immediate: true }));
    } else {
      status.innerHTML = '';
    }
  }

  function showError(e) {
    shown = null;
    const area = el('sv-table-area');
    area.dataset.ym = '';
    area.innerHTML = `
      <div class="sv-error" role="alert">
        <p class="sv-error-title">シフトを読み込めませんでした（通信エラー）</p>
        <p class="sv-error-detail">${Utils.escapeHtml(e && e.message ? e.message : '')}</p>
        <button class="btn btn-primary sv-reload">再読み込み</button>
      </div>`;
    area.querySelector('.sv-reload').addEventListener('click', () => loadMonth({ immediate: true }));
    setState('error');
  }

  function paint(y, m, data) {
    const { staff, shifts, notes } = data;
    shown = { year: y, month: m, staff, shifts, notes };
    const daysInMonth = Utils.getDaysInMonth(y, m);
    const todayStr = Utils.today();
    const dateHeaders = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${y}-${String(m + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dow = Utils.getDayOfWeek(y, m, d);
      dateHeaders.push({ d, dateStr, dow, dayName: Utils.DAY_NAMES[dow] });
    }
    const byStaff = new Map();
    shifts.forEach(sh => {
      const id = String(sh.staffId);
      if (!byStaff.has(id)) byStaff.set(id, {});
      byStaff.get(id)[sh.date] = sh;
    });

    const area = el('sv-table-area');
    area.dataset.ym = ymKey(y, m);
    area.innerHTML = `
      <div class="shift-calendar" style="grid-template-columns: 80px repeat(${daysInMonth}, 1fr);">
        <div class="shift-header-cell">名前</div>
        ${dateHeaders.map(h => `
          <div class="shift-header-cell ${h.dow === 0 ? 'sunday' : h.dow === 6 ? 'saturday' : ''}" style="${h.dow === 0 ? 'color:var(--danger);' : h.dow === 6 ? 'color:var(--info);' : ''}">
            ${h.d}<br>${h.dayName}
          </div>
        `).join('')}

        ${notes ? DayNotes.rowHTML(dateHeaders, notes, true) : ''}

        ${staff.map(s => {
          const staffShifts = byStaff.get(String(s.id)) || {};
          return `
            <div class="shift-name-cell">${Utils.escapeHtml(s.name)}</div>
            ${dateHeaders.map(h => {
              const sh = staffShifts[h.dateStr];
              const isToday = h.dateStr === todayStr;
              return `
                <div class="shift-cell ${isToday ? 'today' : ''} ${h.dow === 0 ? 'sunday' : h.dow === 6 ? 'saturday' : ''}">
                  ${sh && sh.startTime === '休み' ? `<div class="shift-off-display">休み</div>` : sh && sh.startTime ? `<div class="shift-time">${sh.startTime}<br>${sh.endTime || ''}</div>` : ''}
                </div>
              `;
            }).join('')}
          `;
        }).join('')}

        ${staff.length === 0 ? `<div style="grid-column:1/-1;text-align:center;padding:20px;color:var(--text-light);">スタッフが登録されていません</div>` : ''}
      </div>
    `;

    // 店のメモ：セルには先頭1行だけ。押すと全文が出て、誰でもその日のメモを入力・編集・削除できる
    area.querySelectorAll('.note-cell').forEach(cell => {
      const open = () => editNote(cell.dataset.noteDate);
      cell.addEventListener('click', open);
      cell.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    });
  }

  // その日のメモだけをその場で保存し、そのセルだけを書き換える
  function editNote(date) {
    if (!shown || !shown.notes) return;
    const { year, month } = shown;
    const before = shown.notes.get(date) || '';
    DayNotes.openEditor(date, before, async text => {
      try {
        await Storage.saveDayNote(date, text, before);
      } catch (e) {
        refreshNotes(year, month); // ほかの人が先に変えていた場合などに備えて、メモの行だけ読み直す
        throw e;
      }
      if (isShown(year, month) && shown.notes) {
        if (text) shown.notes.set(date, text); else shown.notes.delete(date);
        updateNoteCell(date, text);
        Storage.rememberShiftView(year, month, shown);
      }
      Utils.showToast(text ? 'メモを保存しました' : 'メモを削除しました', 'success');
    });
  }

  function updateNoteCell(date, text) {
    const cell = document.querySelector(`#sv-table-area .note-cell[data-note-date="${date}"]`);
    if (!cell) return;
    cell.innerHTML = DayNotes.cellInnerHTML(text, true);
    cell.classList.toggle('has-note', !!text);
    cell.title = text || 'メモを追加';
  }

  async function refreshNotes(year, month) {
    const fresh = await Storage.getDayNotes(year, month);
    if (!fresh || !isShown(year, month) || !shown.notes) return;
    shown.notes.clear();
    fresh.forEach((t, d) => shown.notes.set(d, t));
    document.querySelectorAll('#sv-table-area .note-cell').forEach(cell => updateNoteCell(cell.dataset.noteDate, shown.notes.get(cell.dataset.noteDate) || ''));
    Storage.rememberShiftView(year, month, shown);
  }

  async function exportPDF() {
    const tableArea = el('sv-table-area');
    const titleEl = el('sv-title');
    if (!tableArea || !shown) return;
    const { year, month } = shown;

    Utils.showToast('PDF生成中...', '');

    try {
      await Utils.loadPdfLibs(); // jsPDF・html2canvas は最初にPDFを作るときに読み込む

      // タイトル＋カレンダーをまとめてキャプチャするためのラッパーを作成
      const wrapper = document.createElement('div');
      wrapper.className = 'pdf-capture'; // 店のメモは全文を出す
      wrapper.style.cssText = 'position:absolute;left:0;top:0;background:#fff;padding:16px 12px;z-index:9999;';

      // タイトル要素を作成
      const titleDiv = document.createElement('div');
      titleDiv.textContent = titleEl ? titleEl.textContent : '';
      titleDiv.style.cssText = 'text-align:center;font-size:18px;font-weight:700;margin-bottom:12px;font-family:Noto Sans JP,sans-serif;';
      wrapper.appendChild(titleDiv);

      // テーブルエリアをクローンして追加
      const clone = tableArea.cloneNode(true);
      clone.classList.remove('sv-dim');
      clone.style.overflow = 'visible';
      clone.style.minWidth = '1100px';
      wrapper.appendChild(clone);

      document.body.appendChild(wrapper);

      // レイアウト安定待ち
      await new Promise(r => setTimeout(r, 150));

      let canvas;
      try {
        canvas = await html2canvas(wrapper, {
          scale: 2,
          useCORS: true,
          allowTaint: true,
          backgroundColor: '#ffffff',
          logging: false
        });
      } finally {
        document.body.removeChild(wrapper);
      }

      const { jsPDF } = window.jspdf;
      const doc = new jsPDF('l', 'mm', 'a4'); // A4横向き
      const pageW = 297, pageH = 210, margin = 8;
      const availW = pageW - margin * 2;
      const availH = pageH - margin * 2;

      // タイトル含むカレンダー全体を画像として描画
      const imgW = availW;
      const imgH = canvas.height * imgW / canvas.width;

      if (imgH <= availH) {
        doc.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', margin, margin, imgW, imgH);
      } else {
        const scale = availH / imgH;
        const scaledW = imgW * scale;
        doc.addImage(canvas.toDataURL('image/jpeg', 0.95), 'JPEG', margin + (availW - scaledW) / 2, margin, scaledW, availH);
      }

      const ym = `${year}年${String(month + 1).padStart(2, '0')}月`;
      doc.save(`シフト表_${ym}.pdf`);
      Utils.showToast('PDFを出力しました', 'success');
    } catch (e) {
      console.error('PDF生成エラー:', e);
      Utils.showToast('PDF生成に失敗しました: ' + e.message, 'error');
    }
  }

  return { render };
})();
