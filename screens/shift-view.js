// ===== 画面2：シフト表（閲覧・印刷・PDF） =====
const ShiftViewScreen = (() => {
  let currentYear, currentMonth;
  let viewNotes = null; // 表示中の月の店のメモ（Map）。月を切り替えたら別の Map になる
  let viewYM = null;    // viewNotes の年月 { year, month }（month は 0〜11）

  function init() {
    const now = new Date();
    currentYear = now.getFullYear();
    currentMonth = now.getMonth();
  }

  async function render() {
    if (currentYear === undefined) init();
    const container = document.getElementById('screen-shift-view');
    const ym = { year: currentYear, month: currentMonth };
    const [staff, shifts, notes] = await Promise.all([
      Storage.getStaff(),
      Storage.getShifts(ym.year, ym.month),
      Storage.getDayNotes(ym.year, ym.month)
    ]);
    viewNotes = notes;
    viewYM = ym;
    const daysInMonth = Utils.getDaysInMonth(currentYear, currentMonth);
    const todayStr = Utils.today();
    const titleText = `${currentYear}年${currentMonth + 1}月 シフト表`;

    const dateHeaders = [];
    for (let d = 1; d <= daysInMonth; d++) {
      const dateStr = `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
      const dow = Utils.getDayOfWeek(currentYear, currentMonth, d);
      dateHeaders.push({ d, dateStr, dow, dayName: Utils.DAY_NAMES[dow] });
    }

    container.innerHTML = `
      <div class="card">
        <h3 class="card-title" id="sv-title">${titleText}</h3>
        <div class="flex-between mb-16" style="flex-wrap:wrap;gap:8px;">
          <div class="month-nav" style="margin-bottom:0;">
            <button class="btn btn-sm btn-secondary" id="sv-prev">&lt;</button>
            <span class="month-label">${currentYear}年${currentMonth + 1}月</span>
            <button class="btn btn-sm btn-secondary" id="sv-next">&gt;</button>
          </div>
          <div class="btn-group no-print">
            <button class="btn btn-sm btn-secondary" id="sv-pdf">PDFエクスポート</button>
            <button class="btn btn-sm btn-secondary" id="sv-print">印刷</button>
          </div>
        </div>

        <div class="table-wrap" id="sv-table-area">
          <div class="shift-calendar" style="grid-template-columns: 80px repeat(${daysInMonth}, 1fr);">
            <div class="shift-header-cell">名前</div>
            ${dateHeaders.map(h => `
              <div class="shift-header-cell ${h.dow === 0 ? 'sunday' : h.dow === 6 ? 'saturday' : ''}" style="${h.dow === 0 ? 'color:var(--danger);' : h.dow === 6 ? 'color:var(--info);' : ''}">
                ${h.d}<br>${h.dayName}
              </div>
            `).join('')}

            ${notes ? DayNotes.rowHTML(dateHeaders, notes, true) : ''}

            ${staff.map(s => {
              const staffShifts = {};
              shifts.filter(sh => sh.staffId === s.id).forEach(sh => { staffShifts[sh.date] = sh; });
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
        </div>
      </div>
    `;

    document.getElementById('sv-prev').addEventListener('click', () => {
      currentMonth--;
      if (currentMonth < 0) { currentMonth = 11; currentYear--; }
      render();
    });
    document.getElementById('sv-next').addEventListener('click', () => {
      currentMonth++;
      if (currentMonth > 11) { currentMonth = 0; currentYear++; }
      render();
    });

    document.getElementById('sv-print').addEventListener('click', () => {
      document.querySelectorAll('.screen').forEach(s => s.classList.remove('print-target'));
      container.classList.add('print-target');
      window.print();
      container.classList.remove('print-target');
    });

    document.getElementById('sv-pdf').addEventListener('click', exportPDF);

    // 店のメモ：セルには先頭1行だけ。押すと全文が出て、誰でもその日のメモを入力・編集・削除できる
    container.querySelectorAll('.note-cell').forEach(cell => {
      const open = () => editNote(container, notes, cell.dataset.noteDate);
      cell.addEventListener('click', open);
      cell.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    });
  }

  // その日のメモだけをその場で保存し、そのセルだけを書き換える
  function editNote(container, notes, date) {
    const before = notes.get(date) || '';
    DayNotes.openEditor(date, before, async text => {
      try {
        await Storage.saveDayNote(date, text, before);
      } catch (e) {
        refreshNotes(container, notes); // ほかの人が先に変えていた場合などに備えて、メモの行だけ読み直す
        throw e;
      }
      if (text) notes.set(date, text); else notes.delete(date);
      if (viewNotes === notes) updateNoteCell(container, date, text);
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

  async function refreshNotes(container, notes) {
    const { year, month } = viewYM;
    const fresh = await Storage.getDayNotes(year, month);
    if (!fresh || viewNotes !== notes) return;
    notes.clear();
    fresh.forEach((t, d) => notes.set(d, t));
    container.querySelectorAll('.note-cell').forEach(cell => updateNoteCell(container, cell.dataset.noteDate, notes.get(cell.dataset.noteDate) || ''));
  }

  async function exportPDF() {
    const tableArea = document.getElementById('sv-table-area');
    const titleEl = document.getElementById('sv-title');
    if (!tableArea) return;

    Utils.showToast('PDF生成中...', '');

    try {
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
      clone.style.overflow = 'visible';
      clone.style.minWidth = '1100px';
      wrapper.appendChild(clone);

      document.body.appendChild(wrapper);

      // レイアウト安定待ち
      await new Promise(r => setTimeout(r, 150));

      const canvas = await html2canvas(wrapper, {
        scale: 2,
        useCORS: true,
        allowTaint: true,
        backgroundColor: '#ffffff',
        logging: false
      });

      document.body.removeChild(wrapper);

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

      const ym = `${currentYear}年${String(currentMonth + 1).padStart(2, '0')}月`;
      doc.save(`シフト表_${ym}.pdf`);
      Utils.showToast('PDFを出力しました', 'success');
    } catch (e) {
      console.error('PDF生成エラー:', e);
      Utils.showToast('PDF生成に失敗しました: ' + e.message, 'error');
    }
  }

  return { render };
})();
