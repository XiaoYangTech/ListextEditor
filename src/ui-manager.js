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

class UIManager {
  constructor(app) {
    this.app = app;
    this.shortcuts = {};
    this.initElements();
    this.initModeSwitcher();
    this.initToolbar();

    try {
      if (localStorage.getItem('toolbarAlign') === 'left') document.body.classList.add('toolbar-left');
    } catch (e) {}

    this.initDialogs();
    this.initSplitDivider();
    this.loadShortcuts().then(() => this.initKeyboardShortcuts());

    if (window.electronAPI?.onCheckUpdate) {
      window.electronAPI.onCheckUpdate(() => this.checkForUpdates(true));
    }

    if (window.electronAPI?.onToolbarAlignChanged) {
      window.electronAPI.onToolbarAlignChanged((align) => {
        document.body.classList.toggle('toolbar-left', align === 'left');
      });
    }

    setTimeout(() => this.checkForUpdates(), 3000);
  }

  async loadShortcuts() {
    const defaults = window.SHORTCUT_DEFAULTS || {};
    try {
      if (window.electronAPI?.getShortcuts) {
        const saved = await window.electronAPI.getShortcuts();
        this.shortcuts = { ...defaults, ...saved };
      } else {
        this.shortcuts = defaults;
      }
    } catch (_) {
      this.shortcuts = defaults;
    }
  }

  parseShortcut(shortcut) {
    const parts = shortcut.split('+');
    return {
      ctrl: parts.includes('Ctrl'),
      alt: parts.includes('Alt'),
      shift: parts.includes('Shift'),
      meta: parts.includes('Meta'),
      key: parts[parts.length - 1].toLowerCase()
    };
  }

  normalizeKeyName(key) {
    if (key === ' ') return 'space';
    if (key.startsWith('Arrow')) return key.slice(5).toLowerCase();
    return key.toLowerCase();
  }

  matchShortcut(e, shortcut) {
    const s = this.parseShortcut(shortcut);
    const modPressed = e.ctrlKey || e.metaKey;
    const ctrlOk = s.ctrl ? modPressed : !e.ctrlKey;
    const metaOk = s.meta ? e.metaKey : (s.ctrl ? true : !e.metaKey);
    return ctrlOk && metaOk &&
           (e.altKey === s.alt) &&
           (e.shiftKey === s.shift) &&
           (this.normalizeKeyName(e.key) === s.key);
  }

  initElements() {
    this.blockMode = document.getElementById('blockMode');
    this.codeMode = document.getElementById('codeMode');
    this.blockContainer = document.getElementById('blockContainer');
    this.statusText = document.getElementById('statusText');
    this.currentFileEl = document.getElementById('currentFile');
    this.viewModeSwitch = document.querySelector('.view-mode-switch');

    this.sectionJumpSelect = document.getElementById('sectionJumpSelect');

    this.unsavedDialog = document.getElementById('unsavedDialog');
    this.unsavedDialogBody = document.getElementById('unsavedDialogBody');
    this.unsavedSaveBtn = document.getElementById('unsavedSave');
    this.unsavedDiscardBtn = document.getElementById('unsavedDiscard');
    this.unsavedCancelBtn = document.getElementById('unsavedCancel');

    this.infoDialog = document.getElementById('infoDialog');
    this.infoDialogTitle = document.getElementById('infoDialogTitle');
    this.infoDialogBody = document.getElementById('infoDialogBody');

    this.settingsDialog = document.getElementById('settingsDialog');
    this.proxyModeSelect = document.getElementById('proxyModeSelect');
    this.proxyUrlInput = document.getElementById('proxyUrlInput');
    this.settingsSaveBtn = document.getElementById('settingsSave');
    this.settingsCancelBtn = document.getElementById('settingsCancel');
    this.settingsCloseTopBtn = document.getElementById('settingsCloseTop');

    this.updateDialog = document.getElementById('updateDialog');
    this.updateAppName = document.getElementById('updateAppName');
    this.updateVersionOld = document.getElementById('updateVersionOld');
    this.updateVersionNew = document.getElementById('updateVersionNew');
    this.updateReleaseDate = document.getElementById('updateReleaseDate');
    this.updateChangelog = document.getElementById('updateChangelog');
    this.updateDownloadBtn = document.getElementById('updateDownloadBtn');
    this.updateLaterBtn = document.getElementById('updateLaterBtn');
  }

  initModeSwitcher() {
    document.querySelectorAll('.mode-tab').forEach(tab => {
      tab.addEventListener('click', () => this.app.switchMode(tab.dataset.mode));
    });
  }

  updateModeUI(mode) {
    const isHome = this.app.tabManager?.getActiveTab()?.isHome;
    if (isHome) return;
    document.querySelectorAll('.mode-tab').forEach(t => t.classList.toggle('active', t.dataset.mode === mode));
    const splitContainer = document.getElementById('splitContainer');
    const blockModeEl = this.blockMode;
    const codeModeEl = this.codeMode;

    splitContainer.classList.toggle('split', mode === 'split');

    blockModeEl.classList.toggle('split-pane', mode === 'split');
    codeModeEl.classList.toggle('split-pane', mode === 'split');

    blockModeEl.classList.toggle('active', mode === 'block' || mode === 'split');
    codeModeEl.classList.toggle('active', mode === 'code' || mode === 'split');

    const blockOnly = document.getElementById('blockOnlyItems');
    if (blockOnly) blockOnly.style.display = (mode === 'block' || mode === 'split') ? '' : 'none';

    const divider = document.getElementById('splitDivider');
    if (divider) divider.style.display = mode === 'split' ? '' : 'none';
  }

  initSplitDivider() {
    const divider = document.getElementById('splitDivider');
    if (!divider) return;
    let startX = 0, startLeftW = 0;

    divider.addEventListener('mousedown', (e) => {
      startX = e.clientX;
      const codePane = document.getElementById('codeMode');
      startLeftW = codePane ? codePane.getBoundingClientRect().width : 0;
      divider.classList.add('dragging');
      document.body.style.cursor = 'col-resize';
      document.body.style.userSelect = 'none';

      const onMove = (ev) => {
        const dx = startX - ev.clientX;
        const parent = divider.parentElement;
        const totalW = parent ? parent.getBoundingClientRect().width : window.innerWidth;
        const newLeftW = Math.max(280, Math.min(totalW - 280, startLeftW + dx));
        const pct = (newLeftW / totalW) * 100;
        const codePane = document.getElementById('codeMode');
        const blockPane = document.getElementById('blockMode');
        if (codePane) codePane.style.flex = `0 0 ${pct}%`;
        if (blockPane) blockPane.style.flex = '1 1 0';
      };

      const onUp = () => {
        divider.classList.remove('dragging');
        document.body.style.cursor = '';
        document.body.style.userSelect = '';
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
      };

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });
  }

  initToolbar() {
    document.querySelectorAll('.add-block-btn[data-type]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        // 从工具条拖拽松手时浏览器会补发 click，不拦截会重复插入一个空积木
        const until = this.app?.renderer?._suppressToolbarClickUntil;
        if (until && Date.now() < until) {
          e.preventDefault();
          e.stopPropagation();
          return;
        }
        this.handleAddBlock(btn.dataset.type, e.shiftKey, e.altKey);
      });
    });

    document.getElementById('btnRoleManager')?.addEventListener('click', () => this.openRoleManager());
    document.getElementById('btnAudioMixer')?.addEventListener('click', () => this.openAudioMixer());
    document.getElementById('btnBlockSearch')?.addEventListener('click', () => this.openFindReplaceDialog('find'));
    document.getElementById('wordCountInfo')?.addEventListener('click', () => this.openWordCountDialog());

    this.sectionJumpSelect?.addEventListener('change', () => {
      const blockId = this.sectionJumpSelect.value;
      if (!blockId) return;
      this.app.renderer.scrollToBlockId(blockId);
    });


  }

  // ================= 查找和替换（WPS 风格） =================
  _frdBind() {
    if (this._frdBound) return;
    this._frdBound = true;
    const $ = (id) => document.getElementById(id);
    this._frd = { matches: [], index: -1, keyword: '', tab: 'find' };
    const rerun = () => this._frdRefresh();
    $('findKeyword')?.addEventListener('input', rerun);
    $('findCaseSensitive')?.addEventListener('change', rerun);
    $('findInSay')?.addEventListener('change', rerun);
    $('findInSection')?.addEventListener('change', rerun);
    $('findKeyword')?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this._frdNext(1); }
    });
    $('findTabFind')?.addEventListener('click', () => this._frdSetTab('find'));
    $('findTabReplace')?.addEventListener('click', () => this._frdSetTab('replace'));
    $('findDialogClose')?.addEventListener('click', () => this._frdClose());
    $('findDialogCloseTop')?.addEventListener('click', () => this._frdClose());
    $('findPrevBtn')?.addEventListener('click', () => this._frdNext(-1));
    $('findNextBtn')?.addEventListener('click', () => this._frdNext(1));
    $('findReplaceBtn')?.addEventListener('click', () => this._frdReplaceOne());
    $('findReplaceAllBtn')?.addEventListener('click', () => this._frdReplaceAll());
    $('findAllBtn')?.addEventListener('click', () => this._frdFindAll());
  }

  openFindReplaceDialog(tab = 'find') {
    this._frdBind();
    const dialog = document.getElementById('findReplaceDialog');
    if (!dialog) return;
    const input = document.getElementById('findKeyword');
    this._frdSetTab(tab);
    dialog.classList.add('active');
    this._frdRefresh();
    setTimeout(() => { try { input?.focus(); input?.select(); } catch { /* 忽略 */ } }, 30);
  }

  _frdClose() {
    document.getElementById('findReplaceDialog')?.classList.remove('active');
  }

  _frdSetTab(tab) {
    if (!this._frd) this._frd = { matches: [], index: -1, keyword: '', tab: 'find' };
    this._frd.tab = tab === 'replace' ? 'replace' : 'find';
    document.getElementById('findTabFind')?.classList.toggle('active', this._frd.tab === 'find');
    document.getElementById('findTabReplace')?.classList.toggle('active', this._frd.tab === 'replace');
    const replaceGroup = document.getElementById('findReplaceGroup');
    if (replaceGroup) replaceGroup.style.display = this._frd.tab === 'replace' ? '' : 'none';
    const show = this._frd.tab === 'replace' ? '' : 'none';
    const btnReplace = document.getElementById('findReplaceBtn');
    const btnAll = document.getElementById('findReplaceAllBtn');
    if (btnReplace) btnReplace.style.display = show;
    if (btnAll) btnAll.style.display = show;
  }

  _frdOpts() {
    return {
      caseSensitive: !!document.getElementById('findCaseSensitive')?.checked,
      say: document.getElementById('findInSay')?.checked !== false,
      section: document.getElementById('findInSection')?.checked !== false
    };
  }

  _frdSetStatus(text) {
    const el = document.getElementById('findStatusText');
    if (el) el.textContent = text;
  }

  // 重新收集匹配并提示匹配总数
  _frdRefresh() {
    const renderer = this.app?.renderer;
    const keyword = (document.getElementById('findKeyword')?.value || '').trim();
    if (!this._frd) this._frd = { matches: [], index: -1, keyword: '', tab: 'find' };
    const state = this._frd;
    if (!renderer || !keyword) {
      state.matches = []; state.index = -1; state.keyword = '';
      this._frdSetStatus(keyword ? '未找到匹配项' : '输入查找内容后开始查找');
      return;
    }
    state.matches = renderer.findMatches(keyword, this._frdOpts());
    state.keyword = keyword;
    if (state.index < 0 || state.index >= state.matches.length) state.index = state.matches.length ? 0 : -1;
    this._frdSetStatus(state.matches.length
      ? `找到 ${state.matches.length} 个匹配项${state.index >= 0 ? `（当前第 ${state.index + 1} 处）` : ''}`
      : '未找到匹配项');
  }

  _frdNext(dir) {
    const renderer = this.app?.renderer;
    const keyword = (document.getElementById('findKeyword')?.value || '').trim();
    if (!renderer || !keyword) { this._frdSetStatus('请先输入查找内容'); return; }
    if (!this._frd) this._frd = { matches: [], index: -1, keyword: '', tab: 'find' };
    const state = this._frd;
    if (!state.matches.length || state.keyword !== keyword) {
      state.matches = renderer.findMatches(keyword, this._frdOpts());
      state.keyword = keyword;
      state.index = -1;
    }
    if (!state.matches.length) { this._frdSetStatus('未找到匹配项'); return; }
    state.index = (state.index + dir + state.matches.length) % state.matches.length;
    renderer.focusSearchMatch(state.matches[state.index]);
    this._frdSetStatus(`找到 ${state.matches.length} 个匹配项（第 ${state.index + 1} 处）`);
    this.app.updateStatus(`已定位: ${keyword}（第 ${state.index + 1}/${state.matches.length} 处）`);
  }

  _frdReplaceOne() {
    const renderer = this.app?.renderer;
    const keyword = (document.getElementById('findKeyword')?.value || '').trim();
    const replacement = document.getElementById('findReplacement')?.value ?? '';
    if (!renderer || !keyword) { this._frdSetStatus('请先输入查找内容'); return; }
    if (!this._frd) this._frd = { matches: [], index: -1, keyword: '', tab: 'find' };
    const state = this._frd;
    if (state.keyword !== keyword) {
      state.matches = renderer.findMatches(keyword, this._frdOpts());
      state.keyword = keyword;
      state.index = -1;
    }
    if (!state.matches.length) { this._frdSetStatus('未找到匹配项'); return; }
    if (state.index < 0 || state.index >= state.matches.length) state.index = 0;
    const replacedAt = state.index;
    const ok = renderer.replaceSearchMatch(state.matches[replacedAt], replacement);
    if (!ok) { this._frdRefresh(); return; }
    state.matches = renderer.findMatches(keyword, this._frdOpts());
    state.index = state.matches.length ? Math.min(replacedAt, state.matches.length - 1) : -1;
    this._frdSetStatus(state.matches.length
      ? `已替换 1 处，剩余 ${state.matches.length} 个匹配项`
      : '已替换 1 处，没有更多匹配项');
    if (state.index >= 0) renderer.focusSearchMatch(state.matches[state.index]);
  }

  _frdReplaceAll() {
    const renderer = this.app?.renderer;
    const keyword = (document.getElementById('findKeyword')?.value || '').trim();
    const replacement = document.getElementById('findReplacement')?.value ?? '';
    if (!renderer || !keyword) { this._frdSetStatus('请先输入查找内容'); return; }
    const count = renderer.replaceAllSearch(keyword, replacement, this._frdOpts());
    const matches = renderer.findMatches(keyword, this._frdOpts());
    if (this._frd) { this._frd.matches = matches; this._frd.keyword = keyword; this._frd.index = matches.length ? 0 : -1; }
    this._frdSetStatus(count ? `已替换 ${count} 处` : '未找到匹配项');
    if (count) this.app.updateStatus(`查找替换完成：共替换 ${count} 处`);
  }

  _frdFindAll() {
    const renderer = this.app?.renderer;
    const keyword = (document.getElementById('findKeyword')?.value || '').trim();
    if (!renderer || !keyword) { this._frdSetStatus('请先输入查找内容'); return; }
    const matches = renderer.findMatches(keyword, this._frdOpts());
    if (!this._frd) this._frd = { matches: [], index: -1, keyword: '', tab: 'find' };
    this._frd.matches = matches;
    this._frd.keyword = keyword;
    this._frd.index = matches.length ? 0 : -1;
    if (!matches.length) { this._frdSetStatus('未找到匹配项'); return; }
    renderer.highlightSearchMatches(matches);
    renderer.focusSearchMatch(matches[0]);
    const blocks = new Set(matches.map(m => m.block)).size;
    this._frdSetStatus(`找到 ${matches.length} 个匹配项，分布在 ${blocks} 个积木中（已高亮）`);
  }

  // ================= 字数统计 =================
  updateWordCount() {
    // 连续输入时防抖，避免每敲一个字就解析一遍整个工程
    clearTimeout(this._wcTimer);
    this._wcTimer = setTimeout(() => this._updateWordCountNow(), 250);
  }

  _updateWordCountNow() {
    const el = document.getElementById('wordCountInfo');
    if (!el) return;
    try {
      const stats = this.app?.renderer?.getDocumentStats?.() || null;
      this._docStats = stats;
      el.textContent = stats ? `字数 ${stats.wordCount} · ${stats.blocksTotal} 块` : '字数 0';
    } catch (e) {
      el.textContent = '字数 -';
    }
  }

  openWordCountDialog() {
    const dialog = document.getElementById('wordCountDialog');
    const renderer = this.app?.renderer;
    if (!dialog || !renderer) return;
    const stats = renderer.getDocumentStats();
    this._docStats = stats;
    const summary = document.getElementById('wordCountSummary');
    if (summary) summary.textContent = `字数 ${stats.wordCount} · 字符 ${stats.charsNoSpace}`;
    const table = document.getElementById('wordCountTable');
    if (table) {
      const rows = [
        ['朗读块', `${stats.blocks.say} 个`],
        ['分节块', `${stats.blocks.section} 个`],
        ['重复块', `${stats.blocks.repeat} 个`],
        ['停顿块', `${stats.blocks.pause} 个`],
        ['音效块', `${stats.blocks.fx} 个`],
        ['分割线', `${stats.blocks.divider} 个`],
        ['积木总数', `${stats.blocksTotal} 个`],
        ['字数', `${stats.wordCount}`],
        ['中文字符', `${stats.chinese}`],
        ['英文单词', `${stats.englishWords}`],
        ['数字', `${stats.numbers}`],
        ['标点符号', `${stats.punctuation}`],
        ['字符数（不计空格）', `${stats.charsNoSpace}`],
        ['字符数（计空格）', `${stats.chars}`],
        ['角色数量', `${stats.roles}`]
      ];
      table.innerHTML = rows.map(([k, v], i) =>
        `<div class="wc-label">${this.escapeHtml(k)}</div><div class="wc-value${i === 7 ? ' wc-strong' : ''}">${this.escapeHtml(v)}</div>`).join('');
    }
    const close = () => dialog.classList.remove('active');
    document.getElementById('wordCountClose')?.addEventListener('click', close, { once: true });
    document.getElementById('wordCountCloseTop')?.addEventListener('click', close, { once: true });
    dialog.classList.add('active');
  }

  refreshSectionJump() {
    if (!this.sectionJumpSelect || !this.app.renderer) return;
    const sections = this.app.renderer.getSections();
    // 有分节时直接列分节（不加"请选择分节"这类无用选项）；无分节时保留占位文字避免下拉框空白
    this.sectionJumpSelect.innerHTML = sections.length
      ? sections.map((s, i) => `<option value="${this.escapeHtml(s.id)}">${i + 1}. ${this.escapeHtml(s.title)}</option>`).join('')
      : '<option value="" disabled selected>跳转到分节...</option>';
  }

  // 读取「设置 → 预设」里的积木插入方式与缺省值（每次现读，设置窗口改完立即生效）
  async _getBlockPresets() {
    const fallback = { insertMode: 'preset', sayRate: null, pauseDuration: null, repeatCount: null, sectionTitle: null };
    try {
      const settings = await window.electronAPI?.getSettings?.();
      const p = settings?.blockPresets || {};
      const num = (v, min, max) => {
        const n = Number(v);
        return Number.isFinite(n) && n >= min && n <= max ? n : null;
      };
      // 旧版本的 ask 模式语义并入 follow
      const mode = p.insertMode === 'ask' ? 'follow' : p.insertMode;
      return {
        insertMode: mode === 'follow' ? 'follow' : 'preset',
        sayRate: num(p.sayRate, 0.5, 2),
        pauseDuration: num(p.pauseDuration, 1, 600),
        repeatCount: Number.isInteger(Number(p.repeatCount)) ? num(p.repeatCount, 1, 20) : null,
        sectionTitle: typeof p.sectionTitle === 'string' && p.sectionTitle.trim() ? p.sectionTitle.trim() : null
      };
    } catch (e) {
      return fallback;
    }
  }

  // 分节默认标题：预设里没填时自动生成一个不重复的随机短标题，用户无需手写
  // （不用「第 N 部分」这类编号：插入/删除/移动分节后容易撞号，随机短码永远唯一）
  _nextSectionTitle() {
    const pool = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉易混的 I/O/0/1
    const make = () => `分节-${Array.from({ length: 4 }, () => pool[Math.floor(Math.random() * pool.length)]).join('')}`;
    try {
      const content = this.app?.getContent?.() || '';
      for (let i = 0; i < 20; i++) {
        const title = make();
        if (!content.includes(`title="${title}"`)) return title;
      }
    } catch { /* 读取正文失败时仍给出随机标题 */ }
    return make();
  }

  async handleAddBlock(type, insertBefore = false, forceDialog = false) {
    if (this.app.currentMode === 'code') {
      await this.handleAddToCode(type, forceDialog);
      return;
    }
    if (!this.app.renderer) return;

    const presets = await this._getBlockPresets();
    // preset（默认）：不弹窗，直接用预设值 / 程序默认；follow：弹属性窗口，勾选「记住本属性」后不再弹窗
    const silent = presets.insertMode !== 'follow' && !forceDialog;
    const opts = { insertBefore };
    const commit = () => {
      this.app.fileManager.markUnsaved();
      this.refreshSectionJump();
    };
    const addSay = (roleId, rate) => { this.app.renderer.addBlock('say', { ...opts, roleId, rate }); commit(); };
    const addPause = (duration) => { this.app.renderer.addBlock('pause', { ...opts, duration }); commit(); };
    const addSection = (title) => { this.app.renderer.addBlock('section', { ...opts, title }); commit(); };

    if (type === 'pause') {
      if (silent) { addPause(presets.pauseDuration || LISTEXT_CONSTANTS.DEFAULT_PAUSE_DURATION); return; }
      const rememberedPause = this._getSessionDefaults('pause');
      if (rememberedPause && !forceDialog) {
        // 有会话记忆：不再弹窗，直接按记忆属性添加（Alt+点击可强制弹窗重设）
        addPause(rememberedPause.duration);
        return;
      }
      this.showSilenceDialog(addPause);
      return;
    }
    if (type === 'fx') {
      // 音效随工程变化、且必须有具体音效，不纳入预设：没有会话记忆时始终弹音效选择
      const rememberedFx = this._getSessionDefaults('fx');
      if (rememberedFx && !forceDialog) {
        (async () => {
          // 记忆的音效已被删除则清记忆并回退弹窗
          const tabFx = window.app?.tabManager?.getActiveTab()?.effects || [];
          let ok = tabFx.some(e => e.id === rememberedFx.effectId);
          if (!ok && window.electronAPI?.listBuiltinSounds) {
            try { ok = (await window.electronAPI.listBuiltinSounds() || []).some(b => b.id === rememberedFx.effectId); } catch {}
          }
          if (ok) {
            this.app.renderer.addBlock('fx', { ...opts, effectId: rememberedFx.effectId, duration: rememberedFx.duration, fade: rememberedFx.fade });
            commit();
          } else {
            this._setSessionDefaults('fx', null);
            this.handleAddBlock('fx', insertBefore, true);
          }
        })();
        return;
      }
      this.showEffectDialog((effectId, duration, fade) => {
        if (!effectId) {
          this.app.updateStatus('请先选择音效');
          return;
        }
        this.app.renderer.addBlock('fx', { ...opts, effectId, duration, fade });
        commit();
      });
      return;
    }
    if (type === 'say') {
      if (silent) {
        // 角色不纳入预设：不弹窗时用当前工程的第一个角色（与弹窗默认选中项一致）
        const rolesNow = window.app?.tabManager?.getActiveTab()?.roles || [];
        addSay(rolesNow[0]?.id || '', presets.sayRate || 1.0);
        return;
      }
      const rememberedSay = this._getSessionDefaults('say');
      if (rememberedSay && !forceDialog) {
        const rolesNow = window.app?.tabManager?.getActiveTab()?.roles || [];
        let roleId = rememberedSay.roleId || '';
        // 记忆的角色被删时回落到第一个角色（有角色的话）
        if (roleId && !rolesNow.some(r => r.id === roleId)) roleId = rolesNow[0]?.id || '';
        addSay(roleId, rememberedSay.rate || 1.0);
        return;
      }
      this.showSayAddDialog(addSay);
      return;
    }
    if (type === 'repeat') {
      this.app.renderer.addBlock('repeat', { ...opts, repeatCount: presets.repeatCount || LISTEXT_CONSTANTS.DEFAULT_REPEAT_COUNT });
    } else if (type === 'section') {
      if (silent) { addSection(presets.sectionTitle || this._nextSectionTitle()); return; }
      this.showSectionAddDialog(addSection);
      return;
    } else {
      const block = this.app.renderer.addBlock(type, opts);
      block?.querySelector?.('textarea')?.focus();
    }

    commit();
  }

  async handleAddToCode(type, forceDialog = false) {
    const editor = this.app.codeEditor;
    if (!editor) return;

    const presets = await this._getBlockPresets();
    // preset（默认）：不弹窗，直接用预设值 / 程序默认；follow：弹属性窗口，勾选「记住本属性」后不再弹窗
    const silent = presets.insertMode !== 'follow' && !forceDialog;

    if (type === 'pause') {
      if (silent) {
        editor.insertCodeAtCursor(`<pause dur="${presets.pauseDuration || LISTEXT_CONSTANTS.DEFAULT_PAUSE_DURATION}">`);
        return;
      }
      const rememberedPause = this._getSessionDefaults('pause');
      if (rememberedPause && !forceDialog) {
        editor.insertCodeAtCursor(`<pause dur="${rememberedPause.duration}">`);
        return;
      }
      this.showSilenceDialog((duration) => {
        editor.insertCodeAtCursor(`<pause dur="${duration}">`);
      });
    } else if (type === 'fx') {
      // 音效不纳入预设：代码模式也始终弹音效选择
      this.showEffectDialog((effectId, duration, fade) => {
        if (!effectId) {
          this.app.updateStatus('请先选择音效');
          return;
        }
        let attrs = `id="${effectId}"`;
        if (duration) attrs += ` dur="${duration}"`;
        if (fade) attrs += ` fade="${fade}"`;
        editor.insertCodeAtCursor(`<fx ${attrs}>`);
      });
    } else if (type === 'say') {
      const insertSay = (roleId, rate) => {
        let attrs = roleId ? ` role="${roleId}"` : '';
        if (rate && rate !== 1.0) attrs += ` rate="${rate}"`;
        editor.insertCodeAtCursor(`<say${attrs}></say>`, -6);
      };
      if (silent) {
        const rolesNow = window.app?.tabManager?.getActiveTab()?.roles || [];
        insertSay(rolesNow[0]?.id || '', presets.sayRate || 1.0);
        return;
      }
      const rememberedSay = this._getSessionDefaults('say');
      if (rememberedSay && !forceDialog) {
        const rolesNow = window.app?.tabManager?.getActiveTab()?.roles || [];
        let roleId = rememberedSay.roleId || '';
        if (roleId && !rolesNow.some(r => r.id === roleId)) roleId = ''; // 角色被删回落
        insertSay(roleId, rememberedSay.rate || 1.0);
        return;
      }
      this.showSayAddDialog(insertSay);
    } else if (type === 'repeat') {
      const count = presets.repeatCount || LISTEXT_CONSTANTS.DEFAULT_REPEAT_COUNT;
      editor.insertCodeAtCursor(`<repeat count="${count}">\n  \n</repeat>`, -4);
    } else if (type === 'section') {
      if (silent) {
        editor.insertCodeAtCursor(`<section title="${presets.sectionTitle || this._nextSectionTitle()}">`);
        return;
      }
      this.showSectionAddDialog((title) => {
        editor.insertCodeAtCursor(`<section title="${title}">`);
      });
    } else if (type === 'divider') {
      editor.insertCodeAtCursor('<divider>');
    }
  }

  // 添加分节时的标题询问框（不提供记住属性勾选）
  showSectionAddDialog(callback) {
    this.app.renderer.openEditDialog('添加分节', `
      <div class="form-group"><label>分节标题</label><input id="addSectionTitle" type="text" value="分节标题" /></div>
    `, () => {
      const title = (document.getElementById('addSectionTitle').value || '').trim() || '分节标题';
      callback(title);
    });
    setTimeout(() => document.getElementById('addSectionTitle')?.select(), 50);
  }

  initDialogs() {
    this.initSilenceDialog();
    this.initEffectDialog();
    this.initUnsavedDialog();
    this.initInfoDialog();
    this.initRoleManagerDialog();
    this.initSettingsDialog();
    this.initAboutDialog();
    this.initUpdateDialog();
  }

  initSilenceDialog() {
    const silenceDialog = document.getElementById('silenceDialog');
    const sDuration = document.getElementById('silenceDuration');
    const sConfirm = document.getElementById('silenceConfirm');

    silenceDialog?.querySelector('.dialog-close')?.addEventListener('click', () => silenceDialog.classList.remove('active'));
    silenceDialog?.querySelector('.btn-cancel')?.addEventListener('click', () => silenceDialog.classList.remove('active'));

    if (sConfirm) {
      const newConfirm = sConfirm.cloneNode(true);
      sConfirm.parentNode.replaceChild(newConfirm, sConfirm);
      newConfirm.addEventListener('click', () => {
        const duration = parseInt(sDuration?.value, 10) || LISTEXT_CONSTANTS.DEFAULT_PAUSE_DURATION;
        const rememberEl = document.getElementById('silenceRemember');
        if (rememberEl?.checked) this._setSessionDefaults('pause', { duration });
        else this._setSessionDefaults('pause', null);
        if (this.silenceCallback) this.silenceCallback(duration);
        silenceDialog.classList.remove('active');
      });
    }
  }

  showSilenceDialog(callback) {
    this.silenceCallback = callback;
    const remembered = this._getSessionDefaults('pause');
    document.getElementById('silenceDuration').value = remembered?.duration || LISTEXT_CONSTANTS.DEFAULT_PAUSE_DURATION;
    const rememberEl = document.getElementById('silenceRemember');
    if (rememberEl) rememberEl.checked = !!remembered;
    document.getElementById('silenceDialog')?.classList.add('active');
  }

  // 会话级积木属性记忆（关闭窗口即失效，不落盘）
  _getSessionDefaults(type) {
    return this._sessionBlockDefaults?.[type] || null;
  }

  _setSessionDefaults(type, attrs) {
    if (!this._sessionBlockDefaults) this._sessionBlockDefaults = {};
    this._sessionBlockDefaults[type] = attrs;
  }

  // 添加朗读块时的属性选择对话框（与停顿/音效一致的体验）
  showSayAddDialog(callback) {
    const roles = window.app?.tabManager?.getActiveTab()?.roles || [];
    const remembered = this._getSessionDefaults('say');
    let defRole = remembered?.roleId || '';
    // 记忆的角色被删 → 清掉该记忆；无记忆时默认选中第一个角色（有角色的话）
    if (defRole && !roles.some(r => r.id === defRole)) {
      defRole = '';
      this._setSessionDefaults('say', { ...(remembered || {}), roleId: '' });
    }
    if (!defRole && !remembered && roles.length) defRole = roles[0].id;
    const defRate = remembered?.rate || 1.0;
    this.app.renderer.openEditDialog('添加朗读块', `
      <div class="form-group"><label>角色（可选）</label><select id="addSayRole"><option value="">不使用角色（默认中文，其他语言可能不准确）</option>${roles.map(r => `<option value="${this.escapeHtml(r.id)}" ${r.id === defRole ? 'selected' : ''}>${this.escapeHtml(r.name)} (${this.escapeHtml(r.id)})</option>`).join('')}</select></div>
      <div class="form-group"><label>语速（0.5 - 2.0）</label><input id="addSayRate" type="number" min="0.5" max="2" step="0.1" value="${defRate}" /></div>
      <div class="form-group" style="display:flex;align-items:center;gap:8px;"><input id="addSayRemember" type="checkbox" style="width:auto;" ${remembered ? 'checked' : ''} /><label for="addSayRemember" style="margin:0;">当前项目记住本属性（勾选后添加不再询问，Alt+点击添加可重新设置）</label></div>
      <div class="form-group" style="text-align:right;margin-top:-6px;"><a href="#" id="addSayGotoRoles" style="font-size:12px;color:#1976d2;text-decoration:none;">没有想要的角色？去角色管理器添加 →</a></div>
    `, () => {
      const roleId = document.getElementById('addSayRole').value || '';
      let rate = parseFloat(document.getElementById('addSayRate').value);
      if (isNaN(rate)) rate = 1.0;
      rate = Math.min(2.0, Math.max(0.5, rate)); // clamp 到合法区间
      if (document.getElementById('addSayRemember').checked) {
        this._setSessionDefaults('say', { roleId, rate });
      } else {
        this._setSessionDefaults('say', null);
      }
      callback(roleId, rate);
    });
    // 快速跳转角色管理器：关掉本框，打开角色管理器
    document.getElementById('addSayGotoRoles')?.addEventListener('click', (e) => {
      e.preventDefault();
      document.getElementById('blockEditDialog')?.classList.remove('active');
      this.openRoleManager();
    });
  }

  initEffectDialog() {
    const dialog = document.getElementById('effectDialog');
    if (!dialog) return;

    this._effectTab = 'builtin';
    this._selectedEffectId = null;
    this._previewingPath = null;
    this._effectBuiltinSounds = [];
    this._effectCustomEffects = [];
    this._effectProjectBuiltin = [];
    this._effectCallback = null;
    this._previewAudio = null;

    dialog.querySelector('.dialog-close')?.addEventListener('click', () => { this._stopPreview(); dialog.classList.remove('active'); });
    document.getElementById('effectDialogCancel')?.addEventListener('click', () => { this._stopPreview(); dialog.classList.remove('active'); });
    document.getElementById('effectDialogConfirm')?.addEventListener('click', () => {
      if (!this._selectedEffectId) { this.app.updateStatus('请先选择音效'); return; }
      const dur = parseInt(document.getElementById('effectDialogDuration')?.value, 10) || null;
      const fade = parseInt(document.getElementById('effectDialogFade')?.value, 10) || null;
      const rememberEl = document.getElementById('effectRemember');
      if (rememberEl?.checked) this._setSessionDefaults('fx', { effectId: this._selectedEffectId, duration: dur, fade });
      else this._setSessionDefaults('fx', null);

      if (this._effectTab === 'builtin') {
        const builtin = this._effectBuiltinSounds.find(b => b.id === this._selectedEffectId);
        if (builtin && !(this._effectProjectBuiltin || []).find(e => e.id === this._selectedEffectId)) {
          this._effectProjectBuiltin = [...(this._effectProjectBuiltin || []), {
            id: builtin.id,
            source: 'builtin',
            filename: builtin.filename,
            group: builtin.group
          }];
          this._commitEffects();
        }
      }

      if (this._effectCallback) this._effectCallback(this._selectedEffectId, dur, fade);
      this._stopPreview();
      dialog.classList.remove('active');
    });

    document.getElementById('btnImportLocalFx')?.addEventListener('click', () => this._importLocalEffect());

    document.getElementById('effectGroupFilter')?.addEventListener('change', () => this._renderEffectList());

    document.getElementById('effectTabBuiltin')?.addEventListener('click', () => {
      this._effectTab = 'builtin';
      document.getElementById('effectTabBuiltin').classList.add('active');
      document.getElementById('effectTabCustom').classList.remove('active');
      document.getElementById('effectGroupFilter').style.display = '';
      document.getElementById('effectCustomActions').style.display = 'none';
      this._renderEffectList();
    });

    document.getElementById('effectTabCustom')?.addEventListener('click', () => {
      this._effectTab = 'custom';
      document.getElementById('effectTabCustom').classList.add('active');
      document.getElementById('effectTabBuiltin').classList.remove('active');
      document.getElementById('effectGroupFilter').style.display = 'none';
      document.getElementById('effectCustomActions').style.display = 'flex';
      this._renderEffectList();
    });
  }

  async showEffectDialog(callback, preselectedId = null) {
    this._effectCallback = callback;
    // 会话记忆的音效属性预填（音效已不存在则只清记忆、不预选）
    const remembered = this._getSessionDefaults('fx');
    this._selectedEffectId = preselectedId || remembered?.effectId || null;
    this._previewingPath = null;
    this._stopPreview();
    if (remembered) {
      const durEl = document.getElementById('effectDialogDuration');
      const fadeEl = document.getElementById('effectDialogFade');
      const rememberEl = document.getElementById('effectRemember');
      if (durEl) durEl.value = remembered.duration ?? '';
      if (fadeEl) fadeEl.value = remembered.fade ?? '';
      if (rememberEl) rememberEl.checked = true;
    } else {
      const durEl = document.getElementById('effectDialogDuration');
      const fadeEl = document.getElementById('effectDialogFade');
      const rememberEl = document.getElementById('effectRemember');
      if (durEl) durEl.value = '';
      if (fadeEl) fadeEl.value = '';
      if (rememberEl) rememberEl.checked = false;
    }

    if (window.electronAPI?.listBuiltinSounds) {
      try { this._effectBuiltinSounds = await window.electronAPI.listBuiltinSounds() || []; } catch { this._effectBuiltinSounds = []; }
    }

    this._effectCustomEffects = [];
    this._effectProjectBuiltin = [];
    if (window.electronAPI?.getProjectData) {
      try {
        const data = await window.electronAPI.getProjectData();
        this._effectProjectBuiltin = (data?.effects || []).filter(e => e.source === 'builtin');
        this._effectCustomEffects = (data?.effects || []).filter(e => e.source !== 'builtin');
      } catch { this._effectCustomEffects = []; this._effectProjectBuiltin = []; }
    }

    const groups = [...new Set(this._effectBuiltinSounds.map(s => s.group).filter(Boolean))];
    const filter = document.getElementById('effectGroupFilter');
    filter.innerHTML = '<option value="">全部分类</option>' + groups.map(g => `<option value="${this.escapeHtml(g)}">${this.escapeHtml(g)}</option>`).join('');
    filter.value = '';

    this._effectTab = 'builtin';
    document.getElementById('effectTabBuiltin').classList.add('active');
    document.getElementById('effectTabCustom').classList.remove('active');
    document.getElementById('effectGroupFilter').style.display = '';
    document.getElementById('effectCustomActions').style.display = 'none';
    document.getElementById('effectDialogDuration').value = '';
    document.getElementById('effectDialogFade').value = '';

    this._renderEffectList();
    document.getElementById('effectDialog').classList.add('active');
  }

  _commitEffects() {
    // 提交全量音效列表，保留项目中已有的内置音效条目
    if (window.electronAPI?.setProjectEffects) {
      window.electronAPI.setProjectEffects([...(this._effectProjectBuiltin || []), ...this._effectCustomEffects]);
    }
  }

  escapeHtml(s) { return window.escapeHtml(s); }

  _renderEffectList() {
    const el = document.getElementById('effectList');
    if (!el) return;
    const effects = this._effectTab === 'builtin' ? this._effectBuiltinSounds : this._effectCustomEffects;
    const isBuiltin = this._effectTab === 'builtin';

    if (!effects || !effects.length) {
      el.innerHTML = `<div class="effect-empty">${isBuiltin ? '暂无系统音效' : '暂无自定义音效，点击下方按钮导入'}</div>`;
      return;
    }

    const groups = {};
    for (const e of effects) {
      const g = e.group || '未分组';
      if (!groups[g]) groups[g] = [];
      groups[g].push(e);
    }

    const activeFilter = isBuiltin ? document.getElementById('effectGroupFilter')?.value : '';

    let html = '';
    for (const [group, items] of Object.entries(groups)) {
      if (activeFilter && group !== activeFilter) continue;
      html += `<div class="effect-group-card"><div class="effect-group-header">${this.escapeHtml(group)} (${items.length})</div>`;
      for (const item of items) {
        const id = item.id;
        const meta = item.filename ? ` · ${this.escapeHtml(item.filename)}` : '';
        const selected = this._selectedEffectId === id ? ' selected' : '';
        const filePath = item.path || '';
        const isPlaying = this._previewingPath === filePath;
        html += `<div class="effect-item${selected}" data-effect-id="${this.escapeHtml(id)}">
          ${filePath ? `<button class="effect-item-preview${isPlaying ? ' playing' : ''}" data-play-path="${this.escapeHtml(filePath)}" title="${isPlaying ? '停止' : '试听'}"><span class="material-icons" style="font-size:16px">${isPlaying ? 'stop' : 'play_arrow'}</span></button>` : '<span class="material-icons" style="font-size:16px;margin-left:6px">music_note</span>'}
          <div class="effect-item-info"><div class="effect-item-name">${this.escapeHtml(id)}</div><div class="effect-item-meta">${this.escapeHtml(group)}${meta}</div></div>
          ${!isBuiltin ? `<button class="effect-item-remove" data-remove="${this.escapeHtml(id)}" title="删除"><span class="material-icons" style="font-size:16px">remove_circle</span></button>` : ''}
        </div>`;
      }
      html += '</div>';
    }
    el.innerHTML = html;

    el.querySelectorAll('.effect-item').forEach(item => {
      item.addEventListener('click', (e) => {
        if (e.target.closest('[data-remove]') || e.target.closest('[data-play-path]')) return;
        this._selectedEffectId = item.dataset.effectId;
        this._renderEffectList();
      });
    });

    el.querySelectorAll('[data-play-path]').forEach(btn => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        this._previewSound(btn.dataset.playPath);
      });
    });

    el.querySelectorAll('[data-remove]').forEach(btn => {
      btn.addEventListener('click', async (e) => {
        e.stopPropagation();
        const id = btn.dataset.remove;
        this._effectCustomEffects = this._effectCustomEffects.filter(e => e.id !== id);
        this._commitEffects();
        if (this._selectedEffectId === id) this._selectedEffectId = null;
        this._renderEffectList();
      });
    });
  }

  _previewSound(filePath) {
    if (!filePath) return;
    if (this._previewingPath === filePath) { this._stopPreview(); return; }
    this.app.ttsRenderer?.stopPlay();
    this._stopPreview();
    try {
      const url = filePath.replace(/\\/g, '/');
      const proto = url.startsWith('/') ? 'file://' + encodeURI(url) : 'file:///' + encodeURI(url);
      this._previewAudio = new Audio(proto);
      this._previewAudio.addEventListener('ended', () => this._stopPreview());
      this._previewAudio.play();
      this._previewingPath = filePath;
      this._renderEffectList();
    } catch (e) { console.error('音效预览失败:', e); }
  }

  _stopPreview() {
    if (this._previewAudio) { this._previewAudio.pause(); this._previewAudio = null; }
    if (this._previewingPath) { this._previewingPath = null; this._renderEffectList(); }
  }

  async _importLocalEffect() {
    if (!window.electronAPI?.selectAudioFile || !window.electronAPI?.importAudioFile) return;
    const filePath = await window.electronAPI.selectAudioFile();
    if (!filePath) return;
    // 复制到应用受控目录，源文件被删除/移动不影响工程
    const res = await window.electronAPI.importAudioFile(filePath);
    if (!res?.success) {
      this.showInfoDialog?.('错误', '导入音效失败: ' + (res?.error || '未知错误'));
      return;
    }
    const finalPath = res.path;
    const parts = finalPath.replace(/\\/g, '/').split('/');
    const filename = parts[parts.length - 1];
    const name = filePath.replace(/\\/g, '/').split('/').pop().replace(/\.[^.]+$/, '');
    if (this._effectCustomEffects.some(e => e.id === name)) { this.showInfoDialog?.('提示', '音效ID已存在'); return; }
    this._effectCustomEffects.push({ id: name, source: 'imported', filename, group: '用户音效', path: finalPath });
    this._commitEffects();
    this._renderEffectList();
    this.app.updateStatus('已导入本地音效');
    console.log('[动作] 导入音效:', filename);
  }

  initUnsavedDialog() {
    if (!this.unsavedDialog) return;
    this.unsavedDialog.querySelector('.dialog-close')?.addEventListener('click', () => this.resolveUnsavedDialog('cancel'));
    this.unsavedCancelBtn?.addEventListener('click', () => this.resolveUnsavedDialog('cancel'));
    this.unsavedDiscardBtn?.addEventListener('click', () => this.resolveUnsavedDialog('discard'));
    this.unsavedSaveBtn?.addEventListener('click', () => this.resolveUnsavedDialog('save'));
  }

  initInfoDialog() {
    const close = () => this.infoDialog?.classList.remove('active');
    this.infoDialog?.querySelector('.dialog-close')?.addEventListener('click', close);
    this.infoDialog?.querySelector('#infoDialogConfirm')?.addEventListener('click', close);
  }

  showInfoDialog(title, message) {
    if (!this.infoDialog) return;
    // 错误弹窗统一落日志，避免"用户看到了但日志里没有"
    if (title === '错误') console.error('[错误弹窗]', message);
    this.infoDialogTitle.textContent = title || '提示';
    this.infoDialogBody.textContent = message || '';
    this.infoDialog.classList.add('active');
  }

  showUnsavedDialog(title) {
    if (!this.unsavedDialog) return Promise.resolve('cancel');
    this.unsavedDialogBody.textContent = `"${title}" 有未保存的更改`;
    this.unsavedDialog.classList.add('active');
    return new Promise(resolve => { this.unsavedDialogResolver = resolve; });
  }

  resolveUnsavedDialog(action) {
    if (!this.unsavedDialog) return;
    this.unsavedDialog.classList.remove('active');
    if (this.unsavedDialogResolver) {
      const resolver = this.unsavedDialogResolver;
      this.unsavedDialogResolver = null;
      resolver(action);
    }
  }

  initRoleManagerDialog() {
    const dialog = document.getElementById('roleManagerDialog');
    if (!dialog) return;
    dialog.querySelector('.dialog-close')?.addEventListener('click', () => dialog.classList.remove('active'));
  }
  // 混音小工具：给音频文件加背景音乐
  openAudioMixer() {
    if (!window._audioMixer) window._audioMixer = new AudioMixer();
    window._audioMixer.open();
  }

  // 一键全损音质小工具：把已有音频过一遍炸麦劣化
  openLossyTool() {
    if (!window._lossyTool) window._lossyTool = new LossyAudioTool();
    window._lossyTool.open();
  }

  async openRoleManager() {
    const dialog = document.getElementById('roleManagerDialog');
    if (!dialog) return;
    dialog.classList.add('active');
    if (!window._roleManagerPage) window._roleManagerPage = new RoleManagerPage();
    else {
      window._roleManagerPage.bind();
      await window._roleManagerPage.renderRoles();
      await window._roleManagerPage.clearForm();
    }
    setTimeout(() => {
      document.getElementById('roleId')?.focus();
    }, 100);
  }

  initSettingsDialog() {
    this.settingsCloseTopBtn?.addEventListener('click', () => this.settingsDialog.classList.remove('active'));
    this.settingsCancelBtn?.addEventListener('click', () => this.settingsDialog.classList.remove('active'));
    this.settingsSaveBtn?.addEventListener('click', async () => {
      if (!window.electronAPI) return;
      const proxyMode = this.proxyModeSelect?.value || 'system';
      const proxyUrl = this.proxyUrlInput?.value.trim() || '';
      const current = await window.electronAPI.getSettings();
      const result = await window.electronAPI.saveSettings({ ...current, proxyMode, proxyUrl });
      if (result?.success) {
        this.app.updateStatus('设置已保存');
        this.settingsDialog.classList.remove('active');
      } else {
        this.showInfoDialog?.('错误', '设置保存失败');
      }
    });
  }

  initAboutDialog() {
    const dialog = document.getElementById('aboutDialog');
    dialog?.querySelector('.about-close')?.addEventListener('click', () => dialog.classList.remove('active'));
    dialog?.querySelector('.about-close-btn')?.addEventListener('click', () => dialog.classList.remove('active'));
  }

  initUpdateDialog() {
    if (!this.updateDialog) return;
    this.updateLaterBtn?.addEventListener('click', () => this.updateDialog.classList.remove('active'));
    this.updateDownloadBtn?.addEventListener('click', () => {
      const url = this._updateDownloadUrl;
      if (url && window.electronAPI?.openExternal) {
        window.electronAPI.openExternal(url);
      }
      this.updateDialog.classList.remove('active');
    });
  }

  showUpdateDialog(updateInfo, appInfo) {
    if (!this.updateDialog) return;
    const { latest_version, latest_download_url, latest_release_date, latest_changelog } = updateInfo;
    this._updateDownloadUrl = latest_download_url;

    if (this.updateAppName) this.updateAppName.textContent = appInfo?.name || '亿方听力大师';
    if (this.updateVersionOld) this.updateVersionOld.textContent = `v${appInfo?.version || ''}`;
    if (this.updateVersionNew) this.updateVersionNew.textContent = latest_version || '';
    if (this.updateReleaseDate) this.updateReleaseDate.textContent = latest_release_date ? `发布日期: ${latest_release_date}` : '';
    if (this.updateChangelog) this.updateChangelog.textContent = latest_changelog || '暂无更新说明';
    // 统信 UOS/深度（deepin）用户建议走系统自带应用商店更新
    const storeHint = document.getElementById('updateStoreHint');
    if (storeHint) {
      const distro = appInfo?.distro || '';
      storeHint.style.display = (appInfo?.platform === 'linux' && /uos|deepin/.test(distro)) ? '' : 'none';
    }
    this.updateDialog.classList.add('active');
  }

  isNewerVersion(latest, current) {
    const a = (latest || '').replace(/^v/i, '').split('.').map(Number);
    const b = (current || '').replace(/^v/i, '').split('.').map(Number);
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      if ((a[i] || 0) > (b[i] || 0)) return true;
      if ((a[i] || 0) < (b[i] || 0)) return false;
    }
    return false;
  }

  async checkForUpdates(manual = false) {
    // 纯净版：永不检查更新、永不提示更新
    if (window.electronAPI?.buildFlags?.cleanEdition) {
      if (manual) this.showInfoDialog('检查更新', '当前版本为纯净版，不提供在线更新');
      return;
    }
    if (!window.electronAPI?.checkUpdate || !window.electronAPI?.getAppInfo) return;
    if (manual) console.log('[动作] 手动检查更新');
    try {
      const [updateInfo, appInfo] = await Promise.all([
        window.electronAPI.checkUpdate(),
        window.electronAPI.getAppInfo()
      ]);
      const current = appInfo?.version ? `v${appInfo.version}` : '';
      if (!updateInfo || !updateInfo.latest_version) {
        if (manual) this.showInfoDialog('检查更新', `当前已是最新版本${current ? `（${current}）` : ''}`);
        return;
      }
      if (this.isNewerVersion(updateInfo.latest_version, appInfo?.version)) {
        this.showUpdateDialog(updateInfo, appInfo);
      } else if (manual) {
        this.showInfoDialog('检查更新', `当前已是最新版本${current ? `（${current}）` : ''}`);
      }
    } catch (e) {
      console.error('检查更新失败:', e);
      if (manual) this.showInfoDialog('检查更新', '检查更新失败，请检查网络连接后重试');
    }
  }

  showAboutDialog() {
    const dialog = document.getElementById('aboutDialog');
    if (!dialog) return;

    const verEl = document.getElementById('aboutVersion');
    const platEl = document.getElementById('aboutPlatform');
    if (window.electronAPI?.getAppInfo) {
      window.electronAPI.getAppInfo().then(info => {
        if (verEl && info?.version) verEl.textContent = `v${info.version}`;
        if (platEl && info?.platform) {
          const osMap = { win32: 'Windows', darwin: 'macOS', linux: 'Linux' };
          const archMap = { x64: 'x64', arm64: 'ARM64', loong64: 'LoongArch64' };
          const osName = osMap[info.platform] || info.platform;
          const archName = archMap[info.arch] || info.arch;
          platEl.textContent = `${osName} · ${archName}`;
        }
      }).catch(() => {});
    }

    dialog.classList.add('active');
  }

  async showSettingsDialog() {
    if (window.electronAPI?.openSettingsWindow) {
      await window.electronAPI.openSettingsWindow();
      return;
    }

    if (!this.settingsDialog || !window.electronAPI) return;
    const settings = await window.electronAPI.getSettings();
    this.proxyModeSelect.value = settings?.proxyMode || 'system';
    this.proxyUrlInput.value = settings?.proxyUrl || '';
    this.settingsDialog.classList.add('active');
  }

  initKeyboardShortcuts() {
    document.addEventListener('keydown', (e) => {
      const isMod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      const inBlockMode = this.app.currentMode === 'block' && this.app.renderer;
      const textActive = this.app.isTextInputActive();
      const codeEditorActive = document.activeElement === this.app.codeEditor?.editor;
      const isHome = this.app.tabManager?.getActiveTab()?.isHome === true;

      // 查找 / 替换（WPS 风格）：Ctrl+F 查找、Ctrl+H 替换
      if (isMod && !e.altKey && !e.shiftKey && (key === 'f' || key === 'h')) {
        if (!isHome) {
          e.preventDefault();
          this.openFindReplaceDialog(key === 'h' ? 'replace' : 'find');
          return;
        }
      }

      if (this.matchShortcut(e, this.shortcuts.save)) {
        e.preventDefault();
        if (!isHome) this.app.fileManager.saveFile();
        return;
      }

      if (this.matchShortcut(e, this.shortcuts.toggleMode)) {
        e.preventDefault();
        this.app.switchMode(this.app.currentMode === 'block' ? 'code' : 'block');
        return;
      }

      if (isHome) return;

      if (this.matchShortcut(e, this.shortcuts.openEffects)) {
        e.preventDefault();
        this.showEffectDialog(() => {});
        return;
      }

      if (e.key === 'Escape') {
        this.app.ttsRenderer.stopPlay();
        document.querySelectorAll('.dialog.active').forEach(d => {
          // 导出进度弹窗只能通过“取消导出”按钮取消，防止 ESC 误触隐藏进度后导出仍在后台跑
          if (d.id === 'exportProgressDialog') return;
          d.classList.remove('active');
        });
        return;
      }

      if (codeEditorActive) {
        if (this.matchShortcut(e, this.shortcuts.insertSay)) {
          e.preventDefault();
          this.app.codeEditor.insertTagTemplate('say');
          return;
        }
        if (this.matchShortcut(e, this.shortcuts.insertPause)) {
          e.preventDefault();
          this.app.codeEditor.insertTagTemplate('pause');
          return;
        }
        if (this.matchShortcut(e, this.shortcuts.insertRepeat)) {
          e.preventDefault();
          this.app.codeEditor.insertTagTemplate('repeat');
          return;
        }
        if (this.matchShortcut(e, this.shortcuts.insertSection)) {
          e.preventDefault();
          this.app.codeEditor.insertTagTemplate('section');
          return;
        }
        if (this.matchShortcut(e, this.shortcuts.insertFx)) {
          e.preventDefault();
          this.app.codeEditor.insertTagTemplate('fx');
          return;
        }
        if (this.matchShortcut(e, this.shortcuts.insertDivider)) {
          e.preventDefault();
          this.app.codeEditor.insertTagTemplate('divider');
          return;
        }
        return;
      }

      // 新建标签页（全局：代码模式 + 积木模式均可用）
      if (this.matchShortcut(e, this.shortcuts.addBlock)) {
        e.preventDefault();
        this.app.tabManager?.createNewTab();
        return;
      }

      if (!inBlockMode) return;

      if (textActive) return;

      if (this.matchShortcut(e, this.shortcuts.previewPlay)) {
        e.preventDefault();
        this.app.ttsRenderer.previewPlay();
        return;
      }

      if (this.matchShortcut(e, this.shortcuts.undo)) {
        e.preventDefault();
        if (this.app.renderer.undo()) {
          this.app.fileManager.markUnsaved();
          this.refreshSectionJump();
        }
        return;
      }

      if (this.matchShortcut(e, this.shortcuts.redo)) {
        e.preventDefault();
        if (this.app.renderer.redo()) {
          this.app.fileManager.markUnsaved();
          this.refreshSectionJump();
        }
        return;
      }

      if (this.matchShortcut(e, this.shortcuts.cut)) {
        e.preventDefault();
        this.app.renderer.cutSelectedBlocks();
        return;
      }

      if (this.matchShortcut(e, this.shortcuts.copy)) {
        e.preventDefault();
        this.app.renderer.copySelectedBlocks();
        return;
      }

      if (this.matchShortcut(e, this.shortcuts.paste)) {
        e.preventDefault();
        this.app.renderer.pasteClipboard();
        return;
      }

      if (this.matchShortcut(e, this.shortcuts.selectAll)) {
        e.preventDefault();
        this.app.renderer.selectAllBlocks();
        return;
      }

      if (this.matchShortcut(e, this.shortcuts.insertSay)) {
        e.preventDefault();
        this.handleAddBlock('say', e.shiftKey, e.altKey);
        return;
      }
      if (this.matchShortcut(e, this.shortcuts.insertPause)) {
        e.preventDefault();
        this.handleAddBlock('pause', e.shiftKey, e.altKey);
        return;
      }
      if (this.matchShortcut(e, this.shortcuts.insertRepeat)) {
        e.preventDefault();
        this.handleAddBlock('repeat', e.shiftKey, e.altKey);
        return;
      }
      if (this.matchShortcut(e, this.shortcuts.insertSection)) {
        e.preventDefault();
        this.handleAddBlock('section', e.shiftKey, e.altKey);
        return;
      }
      if (this.matchShortcut(e, this.shortcuts.insertFx)) {
        e.preventDefault();
        this.handleAddBlock('fx', e.shiftKey, e.altKey);
        return;
      }
      if (this.matchShortcut(e, this.shortcuts.insertDivider)) {
        e.preventDefault();
        this.handleAddBlock('divider', e.shiftKey, e.altKey);
        return;
      }

      if (e.key === 'ArrowDown' && !isMod) { e.preventDefault(); this.app.renderer.selectNextBlock(); return; }
      if (e.key === 'ArrowUp' && !isMod) { e.preventDefault(); this.app.renderer.selectPrevBlock(); return; }

      if (isMod && e.key === 'ArrowDown') { e.preventDefault(); this.app.renderer.moveSelectedBlock(1); return; }
      if (isMod && e.key === 'ArrowUp') { e.preventDefault(); this.app.renderer.moveSelectedBlock(-1); return; }

      if (e.key === 'Enter') { e.preventDefault(); this.app.renderer.focusSelectedBlockEditor(); return; }
      if (e.key === ' ') { e.preventDefault(); this.app.ttsRenderer.previewPlay(); return; }

      if (e.key === 'Backspace' && this.app.renderer.selectedBlocks?.size > 0) {
        e.preventDefault();
        this.app.renderer.deleteSelectedBlocks();
        return;
      }

      if (this.matchShortcut(e, this.shortcuts.deleteBlock) && this.app.renderer.selectedBlocks?.size > 0) {
        e.preventDefault();
        this.app.renderer.deleteSelectedBlocks();
      }
    });
  }
}
