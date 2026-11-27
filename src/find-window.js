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
      say: $('findInSay')?.checked !== false,
      section: $('findInSection')?.checked !== false
    };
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
    setStatus(res.replaced ? `已替换 ${res.replaced} 处` : '未找到匹配项');
  }

  async function findAll() {
    const keyword = ($('findKeyword')?.value || '').trim();
    if (!keyword) { setStatus('请先输入查找内容'); return; }
    const res = await send('findAll', { keyword, opts: opts() });
    if (res.ok === false) return;
    if (!res.total) { setStatus('未找到匹配项'); return; }
    setStatus(`找到 ${res.total} 个匹配项，分布在 ${res.blocks} 个积木中（已高亮）`);
  }

  function switchTab(tab) {
    state.tab = tab === 'replace' ? 'replace' : 'find';
    document.body.classList.toggle('replace-mode', state.tab === 'replace');
    $('tabFind')?.classList.toggle('active', state.tab === 'find');
    $('tabReplace')?.classList.toggle('active', state.tab === 'replace');
  }

  function bind() {
    $('tabFind')?.addEventListener('click', () => switchTab('find'));
    $('tabReplace')?.addEventListener('click', () => switchTab('replace'));

    $('findKeyword')?.addEventListener('input', scheduleSearch);
    ['findCaseSensitive', 'findInSay', 'findInSection'].forEach((id) => {
      $(id)?.addEventListener('change', scheduleSearch);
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

  // 主窗口内容变化（编辑/撤销/替换）时，实时更新匹配数
  api.onFindState?.((data) => {
    if (Date.now() - lastActionAt < 800) return; // 刚点过按钮，保留按钮操作的结果文案
    const total = Number(data?.total) || 0;
    if (total) setStatus(`找到 ${total} 个匹配项${data?.index ? `（第 ${data.index} 处）` : ''}`);
    else setStatus(document.getElementById('findKeyword')?.value.trim() ? '未找到匹配项' : '输入查找内容后开始查找');
  });

  bind();
  switchTab('find');
  setTimeout(() => $('findKeyword')?.focus(), 50);
})();
