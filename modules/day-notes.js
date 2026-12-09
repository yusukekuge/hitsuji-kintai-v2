// ===== 日ごとのメモ（店の予定）：カレンダーの行と、入力・表示の小さな画面 =====
const DayNotes = (() => {
  const MAX_LENGTH = 100;

  const normalize = text => String(text || '').replace(/\r\n?/g, '\n').trim();
  // 改行も1文字として数える
  const length = text => Array.from(normalize(text)).length;
  const firstLine = text => normalize(text).split('\n')[0];

  // カレンダーの「店のメモ」1セルの中身（画面では先頭1行、印刷・PDFでは全文）
  function cellInnerHTML(text, editable) {
    if (!text) return editable ? '<span class="note-add">＋</span>' : '';
    return `<span class="note-first">${Utils.escapeHtml(firstLine(text))}</span><span class="note-full">${Utils.escapeHtml(text)}</span>`;
  }

  // カレンダーの「店のメモ」行（名前の列＋日付の列）
  // notes: Map（日付 → 文面）。null なら読み込めなかった旨を1行で出す
  function rowHTML(dateHeaders, notes, editable) {
    if (!notes) {
      return `
        <div class="shift-name-cell note-name-cell">店のメモ</div>
        <div class="shift-cell note-unavailable" style="grid-column: span ${dateHeaders.length};">メモを読み込めませんでした${editable ? '（GASの再デプロイ前の可能性があります）' : ''}</div>`;
    }
    return `
      <div class="shift-name-cell note-name-cell">店のメモ</div>
      ${dateHeaders.map(h => {
        const text = notes.get(h.dateStr) || '';
        return `
          <div class="shift-cell note-cell ${text ? 'has-note' : ''} ${h.dow === 0 ? 'sunday' : h.dow === 6 ? 'saturday' : ''}"
            data-note-date="${h.dateStr}" role="button" tabindex="0" title="${Utils.escapeHtml(text || (editable ? 'メモを追加' : ''))}">
            ${cellInnerHTML(text, editable)}
          </div>`;
      }).join('')}`;
  }

  // ---- 小さな画面（index.html の #note-modal） ----
  function openModal({ date, text, editable }) {
    const modal = document.getElementById('note-modal');
    document.getElementById('note-title').textContent = `${Utils.formatDateJP(date)}の店のメモ`;
    document.getElementById('note-privacy').style.display = editable ? 'block' : 'none';
    document.getElementById('note-view').style.display = editable ? 'none' : 'block';
    document.getElementById('note-view').textContent = text || 'メモはありません';
    document.getElementById('note-edit').style.display = editable ? 'block' : 'none';
    document.getElementById('note-delete').style.display = editable && text ? 'inline-block' : 'none';
    document.getElementById('note-save').style.display = editable ? 'inline-block' : 'none';
    document.getElementById('note-cancel').textContent = editable ? 'キャンセル' : '閉じる';
    document.getElementById('note-error').style.display = 'none';
    modal.classList.add('active');
    return modal;
  }

  let historyToken = 0;

  // 変更履歴の一覧（新しい順）。list が null なら読めなかった旨を出す
  function renderHistory(el, list, current, onRestore) {
    const actionLabels = { add: '追加', update: '変更', delete: '削除' };
    const show = t => (t ? Utils.escapeHtml(t).replace(/\n/g, '<br>') : '<span class="note-history-none">（メモなし）</span>');
    let body;
    if (list === null) body = '<div class="note-history-empty">履歴を読み込めませんでした（GASの再デプロイ前の可能性があります）</div>';
    else if (list.length === 0) body = '<div class="note-history-empty">変更履歴はまだありません</div>';
    else {
      body = list.map((h, i) => `
        <div class="note-history-item">
          <div class="note-history-head">${Utils.formatDateTime(h.changedAt)}　${actionLabels[h.action] || ''}</div>
          <div>変更前：${show(h.before)}</div>
          <div>変更後：${show(h.after)}</div>
          ${normalize(h.before) !== current ? `<button type="button" class="btn btn-sm btn-secondary note-restore" data-i="${i}">変更前の内容に戻す</button>` : ''}
        </div>`).join('');
    }
    el.innerHTML = `<div class="note-history-title">変更履歴</div>${body}`;
    el.querySelectorAll('.note-restore').forEach(btn => {
      btn.addEventListener('click', () => onRestore(list[Number(btn.dataset.i)], btn));
    });
  }

  // 入力・編集・削除（シフト作成・シフト表）。onSave(新しい文面) で保存し、失敗したら画面を開いたままエラーを出す
  function openEditor(date, text, onSave) {
    const modal = openModal({ date, text, editable: true });
    const input = document.getElementById('note-input');
    const count = document.getElementById('note-count');
    const error = document.getElementById('note-error');
    const saveBtn = document.getElementById('note-save');
    const deleteBtn = document.getElementById('note-delete');
    const cancelBtn = document.getElementById('note-cancel');
    input.value = text || '';
    const updateCount = () => {
      const n = length(input.value);
      count.textContent = `${n}/${MAX_LENGTH}文字`;
      count.classList.toggle('over', n > MAX_LENGTH);
    };
    updateCount();
    input.focus();

    const showError = msg => { error.textContent = msg; error.style.display = 'block'; };
    const allButtons = () => [saveBtn, deleteBtn, cancelBtn, ...document.querySelectorAll('#note-history .note-restore')];
    async function submit(newText, btn) {
      if (length(newText) > MAX_LENGTH) { showError(`メモは${MAX_LENGTH}文字までです（今 ${length(newText)}文字）`); return; }
      if (normalize(newText) === normalize(text)) { close(); return; }
      error.style.display = 'none';
      Utils.btnLoading(btn, true);
      const buttons = allButtons();
      buttons.forEach(b => { b.disabled = true; });
      try {
        await onSave(normalize(newText));
        close();
      } catch (e) {
        showError('保存できませんでした：' + e.message);
      } finally {
        Utils.btnLoading(btn, false);
        buttons.forEach(b => { b.disabled = false; });
      }
    }

    // 変更履歴：間違えて消した・書き換えたときに、変更前の内容に戻せる
    const historyEl = document.getElementById('note-history');
    const token = ++historyToken;
    historyEl.innerHTML = '<div class="note-history-title">変更履歴</div><div class="note-history-empty">読み込み中…</div>';
    Storage.getDayNoteHistory(date).then(list => {
      if (token !== historyToken) return; // 別の日の画面を開き直していたら捨てる
      renderHistory(historyEl, list, normalize(text), async (entry, btn) => {
        const ok = await Utils.showConfirm('メモを戻す',
          `${Utils.formatDateTime(entry.changedAt)}の変更の前の内容に戻します。\n\n${entry.before || '（メモなし）'}\n\nよろしいですか？`);
        if (ok) submit(entry.before, btn);
      });
    });
    const onInput = () => updateCount();
    const onSaveClick = () => submit(input.value, saveBtn);
    const onDeleteClick = async () => {
      const ok = await Utils.showConfirm('メモの削除', `${Utils.formatDateJP(date)}のメモを削除しますか？`);
      if (ok) submit('', deleteBtn);
    };
    function close() {
      modal.classList.remove('active');
      input.removeEventListener('input', onInput);
      saveBtn.removeEventListener('click', onSaveClick);
      deleteBtn.removeEventListener('click', onDeleteClick);
      cancelBtn.removeEventListener('click', close);
    }
    input.addEventListener('input', onInput);
    saveBtn.addEventListener('click', onSaveClick);
    deleteBtn.addEventListener('click', onDeleteClick);
    cancelBtn.addEventListener('click', close);
  }

  return { MAX_LENGTH, normalize, length, firstLine, cellInnerHTML, rowHTML, openEditor };
})();
