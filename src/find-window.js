/*
 * 亿方听力大师 (ListextEditor)
 * Copyright (C) 2026 The InspireWorks Development Team
 *
 * This program is free software: you can redistribute it and/or modify
 * it under the terms of the GNU General Public License as published by
 * the Free Software Foundation, either version 3 of the License, or
 * (at your option) any later version.
 *
 * This program is distributed in the hope that it will be useful,
 * but WITHOUT ANY WARRANTY; without even the implied warranty of
 * MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
 * GNU General Public License for more details.
 *
 * You should have received a copy of the GNU General Public License
 * along with this program.  If not, see <https://www.gnu.org/licenses/>.
 */

// 独立「查找和替换」窗口：只做输入与状态显示，真正的查找/替换/高亮在主窗口渲染层执行
(function () {
  const api = window.electronAPI;
  const $ = (id) => document.getElementById(id);
  const state = { tab: 'find', searching: false };
  let searchTimer = null;
  let lastActionAt = 0;

  function setStatus(text) {
    const el = $('findStatus');
    if (el) el.textContent = text;
  }

  function opts() {
    return {
      caseSensitive: !!$('findCaseSensitive')?.checked,
      distinguishWidth: !!$('findDistinguishWidth')?.checked,
      highlight: $('findHighlight')?.checked !== false,
      say: $('findInSay')?.checked !== false,
      section: $('findInSection')?.checked !== false
    };
  }

  // ===== 结果列表（类似 WPS 的查找结果，点一下直接跳过去）=====
  let resultItems = [];
  let currentIndex = -1;

  function renderResults(items, current) {
    if (Array.isArray(items)) resultItems = items;
    if (typeof current === 'number' && current > 0) currentIndex = current - 1;
    const box = $('findResults');
    if (!box) return;
    if (!resultItems.length) {
      box.innerHTML = '';
      return;
    }
    box.innerHTML = resultItems.map((item) => {
      const cls = item.index === currentIndex ? ' current' : '';
      return `<div class="find-result-item${cls}" data-index="${item.index}"><span class="fr-label">${item.label || ''}</span><span class="fr-text">${escapeHtml(item.snippet || '')}</span></div>`;
    }).join('');
    const cur = box.querySelector('.find-result-item.current');
    if (cur) cur.scrollIntoView({ block: 'nearest' });
  }

  function escapeHtml(text) {
    return String(text ?? '').replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
  }

  async function focusResult(index) {
    lastActionAt = Date.now();
    const keyword = ($('findKeyword')?.value || '').trim();
    const res = await send('focus', { index, keyword, opts: opts() });
    if (res.ok === false) return;
    if (!res.total) return;
    currentIndex = index;
    renderResults(null, res.index);
    setStatus(`第 ${res.index} / ${res.total} 处`);
  }

  async function send(cmd, payload = {}) {
    try {
      const res = await api.findCommand(cmd, payload);
      if (!res || res.ok === false) {
        setStatus((res && res.error) || '操作失败');
        return {};
      }
      return res;
    } catch (e) {
      setStatus('操作失败：' + (e.message || e));
      return {};
    }
  }

  async function runSearch() {
    const keyword = ($('findKeyword')?.value || '').trim();
    if (!keyword) {
      await send('clear');
      setStatus('输入查找内容后开始查找');
      return;
    }
    const res = await send('search', { keyword, opts: opts() });
    if (res.ok === false) return;
    currentIndex = -1;
    renderResults(res.items || [], 0);
    setStatus(res.total ? `找到 ${res.total} 个匹配项` : '未找到匹配项');
  }

  function scheduleSearch() {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(runSearch, 120);
  }

  async function gotoStep(dir) {
    const keyword = ($('findKeyword')?.value || '').trim();
    if (!keyword) { setStatus('请先输入查找内容'); return; }
    const res = await send(dir > 0 ? 'next' : 'prev', { keyword, opts: opts() });
    if (res.ok === false) return;
    if (!res.total) { setStatus('未找到匹配项'); return; }
    renderResults(null, res.index);
    setStatus(`第 ${res.index} / ${res.total} 处`);
  }

  async function replaceOne() {
    lastActionAt = Date.now();
    const keyword = ($('findKeyword')?.value || '').trim();
    if (!keyword) { setStatus('请先输入查找内容'); return; }
    const res = await send('replace', {
      keyword,
      replacement: $('findReplacement')?.value ?? '',
      opts: opts()
    });
    if (res.ok === false) return;
    if (!res.replaced) { setStatus(res.total ? '未替换（当前位置已变化，请重试）' : '未找到匹配项'); return; }
    currentIndex = res.index ? res.index - 1 : -1;
    renderResults(null, res.index || 0);
    setStatus(res.total ? `已替换 1 处，剩余 ${res.total} 个匹配项` : '已替换 1 处，没有更多匹配项');
  }

  async function replaceAll() {
    lastActionAt = Date.now();
    const keyword = ($('findKeyword')?.value || '').trim();
    if (!keyword) { setStatus('请先输入查找内容'); return; }
    const res = await send('replaceAll', {
      keyword,
      replacement: $('findReplacement')?.value ?? '',
      opts: opts()
    });
    if (res.ok === false) return;
    resultItems = []; currentIndex = -1;
    renderResults([], 0);
    setStatus(res.replaced ? `已替换 ${res.replaced} 处` : '未找到匹配项');
  }

  async function findAll() {
    const keyword = ($('findKeyword')?.value || '').trim();
    if (!keyword) { setStatus('请先输入查找内容'); return; }
    const res = await send('findAll', { keyword, opts: opts() });
    if (res.ok === false) return;
    if (!res.total) { setStatus('未找到匹配项'); return; }
    currentIndex = 0;
    renderResults(null, 1);
    setStatus(`找到 ${res.total} 个匹配项，分布在 ${res.blocks} 个积木中（已高亮）`);
  }

  function switchTab(tab) {
    state.tab = tab === 'replace' ? 'replace' : 'find';
    const isReplace = state.tab === 'replace';
    document.body.classList.toggle('replace-mode', isReplace);
    $('tabFind')?.classList.toggle('active', !isReplace);
    $('tabReplace')?.classList.toggle('active', isReplace);
    // 「查找」页签下只留查找相关控件，替换输入框与按钮都隐藏
    // CSS 里默认是 display:none，这里要显式改 block 才能显示
    const group = $('findReplaceGroup');
    if (group) group.style.display = isReplace ? 'block' : 'none';
    for (const id of ['btnFindReplace', 'btnFindReplaceAll']) {
      const btn = $(id);
      if (btn) btn.style.display = isReplace ? '' : 'none';
    }
  }

  function bind() {
    $('tabFind')?.addEventListener('click', () => switchTab('find'));
    $('tabReplace')?.addEventListener('click', () => switchTab('replace'));

    $('findKeyword')?.addEventListener('input', scheduleSearch);
    ['findCaseSensitive', 'findDistinguishWidth', 'findInSay', 'findInSection', 'findHighlight'].forEach((id) => {
      $(id)?.addEventListener('change', scheduleSearch);
    });
    $('findResults')?.addEventListener('click', (e) => {
      const item = e.target.closest('.find-result-item');
      if (!item) return;
      const index = Number(item.dataset.index);
      if (Number.isFinite(index)) focusResult(index);
    });
    $('findKeyword')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); gotoStep(1); }
    });
    $('findReplacement')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); state.tab === 'replace' ? replaceOne() : gotoStep(1); }
    });

    $('btnFindPrev')?.addEventListener('click', () => gotoStep(-1));
    $('btnFindNext')?.addEventListener('click', () => gotoStep(1));
    $('btnFindReplace')?.addEventListener('click', replaceOne);
    $('btnFindReplaceAll')?.addEventListener('click', replaceAll);
    $('btnFindAll')?.addEventListener('click', findAll);
    $('btnFindClose')?.addEventListener('click', () => window.close());

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { e.preventDefault(); window.close(); }
    });
  }

  // 切换工程标签页：清空输入、结果列表和高亮（与 WPS 一致）
  function resetFindWindow() {
    const kw = $('findKeyword');
    const rp = $('findReplacement');
    if (kw) kw.value = '';
    if (rp) rp.value = '';
    resultItems = [];
    currentIndex = -1;
    renderResults([], 0);
    setStatus('输入查找内容后开始查找');
    try { kw?.focus(); } catch (e) { /* 忽略 */ }
  }

  api.onFindReset?.(resetFindWindow);

  // 主窗口内容变化（编辑/撤销/替换）时，实时更新匹配数
  api.onFindState?.((data) => {
    if (Date.now() - lastActionAt < 800) return; // 刚点过按钮，保留按钮操作的结果文案
    const total = Number(data?.total) || 0;
    currentIndex = data?.index ? data.index - 1 : -1;
    if (Array.isArray(data?.items)) renderResults(data.items, 0);
    if (total) setStatus(`找到 ${total} 个匹配项${data?.index ? `（第 ${data.index} 处）` : ''}`);
    else { resultItems = []; renderResults([], 0); setStatus(document.getElementById('findKeyword')?.value.trim() ? '未找到匹配项' : '输入查找内容后开始查找'); }
  });

  bind();
  switchTab('find');
  setTimeout(() => $('findKeyword')?.focus(), 50);
  // 测试/调试用的就绪标记
  window.__findwinReady = true;
})();
