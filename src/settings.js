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

class SettingsManager {
  constructor() {
    this.currentPage = 'shortcuts';
    this.shortcuts = {};
    this.defaultShortcuts = window.SHORTCUT_DEFAULTS || {};
    this.polyphoneRules = [];
    this._polyEditingFrom = null; // 当前正在编辑的规则（用原「原文」定位）
    this._polyQueue = Promise.resolve(); // 多音字规则写操作串行化：快速连点删除/添加不会互相覆盖
    this.init();
  }

  async init() {
    this.bindNavigation();
    this.switchPage(this.currentPage);
    await this.loadAll();
    this.bindEvents();
    this.bindCachePage();
    this.bindWatermarkSetting();
    this.applyCleanEdition();
  }

  bindNavigation() {
    document.querySelectorAll('.nav-item').forEach(item => {
      item.addEventListener('click', () => {
        const page = item.dataset.page;
        this.switchPage(page);
      });
    });
  }

  switchPage(page) {
    this.currentPage = page;
    
    document.querySelectorAll('.nav-item').forEach(item => {
      item.classList.toggle('active', item.dataset.page === page);
    });
    
    document.querySelectorAll('.settings-page').forEach(p => {
      p.classList.toggle('active', p.id === `${page}-page`);
    });
    
    const titles = {
      shortcuts: '快捷键',
      layout: '布局',
      presets: '预设',
      polyphone: '多音字替换',
      export: '导出',
      voices: '语音模型',
      proxy: '网络代理',
      cache: '缓存管理'
    };
    document.getElementById('page-title').textContent = titles[page] || '';
    if (page === 'cache') this.loadCacheStats();
    if (page === 'presets') this.loadPresets();
    if (page === 'polyphone') this.loadPolyphoneRules();
    if (page === 'voices') this.loadVoices();
    if (page === 'export') this.loadExportSettings();
  }

  // ===== 语音模型（开放神州公测）=====
  // 开放神州相关外部链接（写死，避免用户看到空入口）
  static VOICE_MODEL_DOWNLOAD_URL = 'https://www.yfyw.top/opensource/shenzhou-voice-download.html';
  static VOICE_ISSUE_SURVEY_URL = 'https://wj.qq.com/s2/28457157/gn47/';

  async loadVoices() {
    const hint = document.getElementById('voiceListHint');
    const listEl = document.getElementById('voiceList');
    if (!listEl) return;
    try {
      const res = await window.electronAPI.openshenzhouListVoices();
      if (!res?.success) throw new Error(res?.error || '读取失败');
      const voices = Array.isArray(res.voices) ? res.voices : [];
      listEl.innerHTML = '';
      if (!voices.length) {
        if (hint) hint.textContent = '还没有导入语音模型。点击上方「导入语音模型」选择 .zip / .appx / .msix 文件即可。';
        return;
      }
      if (hint) hint.textContent = `已导入 ${voices.length} 个语音模型。`;
      for (const v of voices) {
        const row = document.createElement('div');
        row.style.cssText = 'display:flex;align-items:center;gap:10px;padding:10px 12px;border:1px solid var(--md-divider);border-radius:8px;margin-bottom:8px;';
        const info = document.createElement('div');
        info.style.cssText = 'flex:1;min-width:0;';
        const title = document.createElement('div');
        title.style.cssText = 'font-weight:600;';
        title.textContent = v.name || v.id;
        const sub = document.createElement('div');
        sub.style.cssText = 'font-size:12px;color:var(--md-on-surface-variant);margin-top:2px;';
        const langText = v.locale ? v.locale : '语言未知';
        sub.textContent = `${langText} · ${this.formatBytes(v.size) || '未知大小'}${v.ready ? '' : ' · ⚠ 文件不完整'}`;
        info.appendChild(title);
        info.appendChild(sub);
        const del = document.createElement('button');
        del.className = 'btn btn-outline';
        del.textContent = '删除';
        del.addEventListener('click', () => this.deleteVoice(v));
        row.appendChild(info);
        row.appendChild(del);
        listEl.appendChild(row);
      }
    } catch (e) {
      if (hint) hint.textContent = '读取语音模型失败：' + (e?.message || e);
      listEl.innerHTML = '';
    }
  }

  async importVoice() {
    try {
      const res = await window.electronAPI.openshenzhouImportVoice();
      if (res?.canceled) return;
      if (!res?.success) {
        alert('导入失败：\n' + (res?.error || '未知错误'));
        return;
      }
      const v = res.voice || {};
      alert(`导入成功：\n${v.name || ''}${v.locale ? '（' + v.locale + '）' : ''}`);
      await this.loadVoices();
    } catch (e) {
      alert('导入失败：\n' + (e?.message || String(e)));
    }
  }

  async deleteVoice(v) {
    if (!window.confirm(`确定删除语音模型「${v.name || v.id}」吗？\n删除后该音色将无法使用，需要重新导入。`)) return;
    try {
      const res = await window.electronAPI.openshenzhouDeleteVoice(v.id);
      if (!res?.success) { alert('删除失败：\n' + (res?.error || '未知错误')); return; }
      await this.loadVoices();
    } catch (e) {
      alert('删除失败：\n' + (e?.message || String(e)));
    }
  }

  // 外部链接入口：语音包下载页 / 语音问题调查问卷（URL 见上方静态字段）
  openVoiceLink(kind) {
    const url = kind === 'download' ? SettingsManager.VOICE_MODEL_DOWNLOAD_URL : SettingsManager.VOICE_ISSUE_SURVEY_URL;
    if (!url) {
      alert('链接尚未配置。\n\n开发者在拿到正式地址后，填入 src/settings.js 里的\nVOICE_MODEL_DOWNLOAD_URL / VOICE_ISSUE_SURVEY_URL 即可生效。');
      return;
    }
    window.electronAPI?.openExternal?.(url);
  }

  formatBytes(n) {
    if (!n || n <= 0) return '0 B';
    const units = ['B', 'KB', 'MB', 'GB'];
    let v = n, i = 0;
    while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
    return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  async loadCacheStats() {
    if (!window.electronAPI?.getCacheStats) return;
    try {
      const stats = await window.electronAPI.getCacheStats();
      const map = {
        cacheSizeLogs: stats.logs,
        cacheSizeTemp: stats.temp,
        cacheSizeProjectSounds: stats.projectSounds,
        cacheSizeImportedSounds: stats.importedSounds,
        cacheSizeEdgeTts: stats.edgeTtsCache
      };
      for (const [id, size] of Object.entries(map)) {
        const el = document.getElementById(id);
        if (el) el.textContent = this.formatBytes(size);
      }
    } catch (e) { console.error('读取缓存统计失败:', e); }
  }

  bindCachePage() {
    const bindClear = (id, category) => {
      document.getElementById(id)?.addEventListener('click', async () => {
        if (!window.electronAPI?.clearCache) return;
        console.log('[动作] 清除缓存:', category);
        const res = await window.electronAPI.clearCache(category);
        if (!res?.success) console.error('清除缓存失败:', res?.error);
        this.loadCacheStats();
      });
    };
    bindClear('btnClearLogs', 'logs');
    bindClear('btnClearTemp', 'temp');
    bindClear('btnClearProjectSounds', 'projectSounds');
    bindClear('btnClearEdgeTtsCache', 'edgeTtsCache');
    // 素材库清除需二次确认：未保存/未引用的导入音效只有这一份
    document.getElementById('btnClearImportedSounds')?.addEventListener('click', async () => {
      if (!window.electronAPI?.clearCache) return;
      const ok = window.confirm(
        '确定清除导入的音效素材库吗？\n\n已保存工程中的自定义音效都已打进工程包（.lstx），不受影响；\n仅当前尚未保存工程里的导入音效将丢失。');
      if (!ok) return;
      console.log('[动作] 清除音效素材库');
      const res = await window.electronAPI.clearCache('importedSounds');
      if (!res?.success) console.error('清除素材库失败:', res?.error);
      this.loadCacheStats();
    });
    document.getElementById('btnOpenLogsDir')?.addEventListener('click', () => {
      window.electronAPI?.openLogsDir?.();
    });
  }

  async loadAll() {
    this.loadLayout();
    await Promise.all([
      this.loadShortcuts(),
      this.loadProxy(),
      this.loadPresets()
    ]);
  }

  // ---- 预设：积木插入方式的全局缺省值（角色/音效随工程变化，不纳入）----
  async loadPresets() {
    if (!window.electronAPI?.getSettings) return;
    try {
      const settings = await window.electronAPI.getSettings();
      const p = settings?.blockPresets || {};
      // 旧版本的 ask 模式并入 follow；其余一律视为默认的「不弹窗用预设」
      const mode = p.insertMode === 'ask' ? 'follow' : p.insertMode;
      document.querySelectorAll('input[name="insertMode"]').forEach(r => {
        r.checked = r.value === (mode === 'follow' ? 'follow' : 'preset');
      });
      const setVal = (id, v) => {
        const el = document.getElementById(id);
        if (el) el.value = (v === null || v === undefined) ? '' : String(v);
      };
      setVal('presetSayRate', p.sayRate);
      setVal('presetPauseDuration', p.pauseDuration);
      setVal('presetRepeatCount', p.repeatCount);
      const titleEl = document.getElementById('presetSectionTitle');
      if (titleEl) titleEl.value = p.sectionTitle || '';
    } catch (e) { console.error('读取预设失败:', e); }
  }

  _collectPresets() {
    const numOrNull = (id) => {
      const raw = document.getElementById(id)?.value;
      if (raw === undefined || raw === null || String(raw).trim() === '') return null;
      const n = Number(raw);
      return Number.isFinite(n) ? n : null;
    };
    const inRange = (id, min, max) => {
      const n = numOrNull(id);
      return n !== null && n >= min && n <= max ? n : null;
    };
    return {
      insertMode: document.querySelector('input[name="insertMode"]:checked')?.value || 'follow',
      sayRate: inRange('presetSayRate', 0.5, 2),
      pauseDuration: inRange('presetPauseDuration', 1, 600),
      repeatCount: inRange('presetRepeatCount', 1, 20),
      sectionTitle: (document.getElementById('presetSectionTitle')?.value || '').trim().slice(0, 60) || null
    };
  }

  async savePresets() {
    if (!window.electronAPI?.saveSettings || !window.electronAPI?.getSettings) return;
    const current = await window.electronAPI.getSettings();
    console.log('[动作] 保存积木预设:', this._collectPresets());
    const res = await window.electronAPI.saveSettings({ ...current, blockPresets: this._collectPresets() });
    if (!res?.success) { alert('保存预设失败'); return; }
    await this.loadPresets(); // 回读主进程校验后的值（越界会被归一为「跟随默认」）
    this._flashPresetSaved('已保存');
  }

  async resetPresets() {
    if (!window.electronAPI?.saveSettings || !window.electronAPI?.getSettings) return;
    const ok = window.confirm('清除全部预设并恢复默认？\n\n插入方式将回到「不弹窗，直接用缺省预设」，各默认值回到程序默认（已有积木不受影响）。');
    if (!ok) return;
    const current = await window.electronAPI.getSettings();
    console.log('[动作] 清除积木预设（恢复默认）');
    const res = await window.electronAPI.saveSettings({
      ...current,
      blockPresets: { insertMode: 'preset', sayRate: null, pauseDuration: null, repeatCount: null, sectionTitle: null }
    });
    if (!res?.success) { alert('恢复默认失败'); return; }
    await this.loadPresets();
    this._flashPresetSaved('已恢复默认');
  }

  _flashPresetSaved(text) {
    const el = document.getElementById('presetSavedMsg');
    if (!el) return;
    el.textContent = text;
    clearTimeout(this._presetSavedTimer);
    this._presetSavedTimer = setTimeout(() => { el.textContent = ''; }, 3000);
  }

  async loadShortcuts() {
    if (!window.electronAPI?.getShortcuts) {
      this.shortcuts = { ...this.defaultShortcuts };
      this.renderShortcuts();
      return;
    }
    
    const saved = await window.electronAPI.getShortcuts();
    this.shortcuts = { ...this.defaultShortcuts, ...saved };
    this.renderShortcuts();
  }

  renderShortcuts() {
    document.querySelectorAll('.shortcut-input').forEach(input => {
      const action = input.dataset.action;
      if (action && this.shortcuts[action]) {
        input.value = this.shortcuts[action];
      }
      this.bindShortcutInput(input);
    });
  }

  bindShortcutInput(input) {
    if (input._shortcutBound) return;
    input._shortcutBound = true;

    input.addEventListener('focus', () => {
      input.value = '';
      input.placeholder = '按下快捷键...';
      input.classList.add('editing');
    });

    input.addEventListener('blur', () => {
      input.classList.remove('editing');
      const action = input.dataset.action;
      if (!input.value && action && this.shortcuts[action]) {
        input.value = this.shortcuts[action];
      }
      input.placeholder = '按下快捷键';
    });

    input.addEventListener('keydown', (e) => {
      e.preventDefault();
      e.stopPropagation();

      const modifiers = [];
      if (e.ctrlKey) modifiers.push('Ctrl');
      if (e.altKey) modifiers.push('Alt');
      if (e.shiftKey) modifiers.push('Shift');
      if (e.metaKey) modifiers.push('Meta');

      let key = e.key;
      if (key.length === 1) key = key.toUpperCase();
      else if (key === ' ') key = 'Space';
      else if (key.startsWith('Arrow')) key = key.slice(5);
      else if (key === 'Escape') {
        input.blur();
        return;
      }

      // 忽略单独的修饰键
      if (['Control', 'Alt', 'Shift', 'Meta'].includes(e.key)) {
        return;
      }

      const shortcut = modifiers.length > 0 ? `${modifiers.join('+')}+${key}` : key;
      input.value = shortcut;
      input.blur();

      const action = input.dataset.action;
      if (action) {
        this.shortcuts[action] = shortcut;
      }

      this.checkConflicts();
    });
  }

  checkConflicts() {
    const warning = document.getElementById('conflict-warning');
    const msg = document.getElementById('conflict-msg');
    const inputs = document.querySelectorAll('.shortcut-input');
    
    // 清除之前的冲突状态
    inputs.forEach(input => input.classList.remove('conflict'));
    
    // 检测冲突
    const shortcutMap = {};
    let hasConflict = false;

    inputs.forEach(input => {
      const shortcut = input.value;
      if (!shortcut) return;
      
      const action = input.dataset.action;
      if (shortcutMap[shortcut]) {
        hasConflict = true;
        input.classList.add('conflict');
        const prevInput = shortcutMap[shortcut].input;
        if (prevInput) prevInput.classList.add('conflict');
      } else {
        shortcutMap[shortcut] = { action, input };
      }
    });

    if (hasConflict) {
      warning.style.display = 'flex';
      msg.textContent = '检测到快捷键冲突，请修改后保存';
    } else {
      warning.style.display = 'none';
    }

    return !hasConflict;
  }

  async saveShortcuts() {
    if (!this.checkConflicts()) return;

    if (!window.electronAPI?.saveShortcuts) return;

    await window.electronAPI.saveShortcuts(this.shortcuts);
  }

  resetShortcuts() {
    this.shortcuts = { ...this.defaultShortcuts };
    this.renderShortcuts();
    const warning = document.getElementById('conflict-warning');
    warning.style.display = 'none';
  }

  async loadProxy() {
    if (!window.electronAPI?.getSettings) return;
    
    const settings = await window.electronAPI.getSettings();
    const proxyMode = document.getElementById('proxyMode');
    const proxyUrl = document.getElementById('proxyUrl');
    
    if (proxyMode) proxyMode.value = settings?.proxyMode || 'system';
    if (proxyUrl) proxyUrl.value = settings?.proxyUrl || '';
    this.toggleProxyUrl();
  }

  async saveProxy() {
    if (!window.electronAPI?.saveSettings) return;

    const current = await window.electronAPI.getSettings();
    const payload = {
      ...current,
      proxyMode: document.getElementById('proxyMode')?.value || 'system',
      proxyUrl: document.getElementById('proxyUrl')?.value.trim() || ''
    };
    
    await window.electronAPI.saveSettings(payload);
  }

  loadLayout() {
    const saved = localStorage.getItem('toolbarAlign') || 'center';
    document.querySelectorAll('input[name="toolbarAlign"]').forEach(r => {
      r.checked = r.value === saved;
    });
  }

  bindEvents() {
    document.getElementById('btnSaveShortcuts')?.addEventListener('click', () => this.saveShortcuts());
    document.getElementById('btnResetShortcuts')?.addEventListener('click', () => this.resetShortcuts());

    document.getElementById('btnSavePresets')?.addEventListener('click', () => this.savePresets());
    document.getElementById('btnResetPresets')?.addEventListener('click', () => this.resetPresets());

    document.getElementById('btnSaveProxy')?.addEventListener('click', () => this.saveProxy());
    document.getElementById('btnReloadProxy')?.addEventListener('click', () => this.loadProxy());

    // 语音模型（开放神州）：导入 / 打开目录 / 两个预留链接
    document.getElementById('btnImportVoice')?.addEventListener('click', () => this.importVoice());
    document.getElementById('btnOpenVoicesDir')?.addEventListener('click', async () => {
      const res = await window.electronAPI?.openshenzhouOpenVoicesDir?.();
      if (res && res.success === false) alert('打开模型目录失败：\n' + (res.error || '未知错误'));
    });
    document.getElementById('btnVoiceModelDownload')?.addEventListener('click', () => this.openVoiceLink('download'));
    document.getElementById('btnVoiceSurvey')?.addEventListener('click', () => this.openVoiceLink('survey'));

    // 多音字替换：添加 / 输入框回车
    document.getElementById('btnPolyAdd')?.addEventListener('click', () => this.addPolyphoneRule());
    ['polyFrom', 'polyTo'].forEach(id => {
      document.getElementById(id)?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); this.addPolyphoneRule(); }
      });
    });

    document.getElementById('proxyMode')?.addEventListener('change', () => this.toggleProxyUrl());

    document.querySelectorAll('input[name="toolbarAlign"]').forEach(r => {
      r.addEventListener('change', () => {
        if (r.checked) {
          localStorage.setItem('toolbarAlign', r.value);
          if (window.electronAPI?.setToolbarAlign) {
            window.electronAPI.setToolbarAlign(r.value);
          }
        }
      });
    });
  }

  toggleProxyUrl() {
    const mode = document.getElementById('proxyMode')?.value;
    const group = document.getElementById('proxyUrlGroup');
    if (group) group.style.display = mode === 'manual' ? '' : 'none';
  }

  // ===== 多音字替换：用户自定义「原文 → 朗读为」规则，添加/删除即时保存 =====
  async loadPolyphoneRules() {
    const api = window.electronAPI;
    if (!api?.getSettings) return;
    try {
      const settings = await api.getSettings();
      const normalize = window.PolyphoneRules?.normalizeRules;
      const raw = settings?.polyphoneRules;
      this.polyphoneRules = normalize ? normalize(raw) : (Array.isArray(raw) ? raw : []);
    } catch (e) {
      console.error('读取多音字替换规则失败:', e);
      this.polyphoneRules = [];
    }
    this._polyEditingFrom = null; // 重新载入时退出编辑态
    this.renderPolyphoneRules();
  }

  renderPolyphoneRules() {
    const list = document.getElementById('polyList');
    const empty = document.getElementById('polyEmpty');
    if (!list) return;
    list.innerHTML = '';
    const rules = Array.isArray(this.polyphoneRules) ? this.polyphoneRules : [];
    if (empty) empty.style.display = rules.length ? 'none' : '';
    rules.forEach((rule, index) => {
      const row = document.createElement('div');
      row.className = 'poly-row';
      row.dataset.index = String(index);

      const arrow = document.createElement('span');
      arrow.className = 'poly-arrow';
      arrow.textContent = '→';

      // 编辑态：原文 / 朗读为 都变成输入框，可保存或取消（回车保存、Esc 取消）
      if (this._polyEditingFrom === rule.from) {
        row.classList.add('poly-row-editing');
        const fromInput = document.createElement('input');
        fromInput.type = 'text';
        fromInput.className = 'poly-input poly-edit-from';
        fromInput.maxLength = window.PolyphoneRules?.MAX_FROM_LEN || 60;
        fromInput.value = rule.from;
        fromInput.placeholder = '原文';
        fromInput.autocomplete = 'off';
        fromInput.setAttribute('aria-label', '原文');

        const toInput = document.createElement('input');
        toInput.type = 'text';
        toInput.className = 'poly-input poly-edit-to';
        toInput.maxLength = window.PolyphoneRules?.MAX_TO_LEN || 120;
        toInput.value = rule.to;
        toInput.placeholder = '朗读为（留空 = 朗读时跳过）';
        toInput.autocomplete = 'off';
        toInput.setAttribute('aria-label', '朗读为');

        const saveBtn = document.createElement('button');
        saveBtn.className = 'btn btn-primary poly-item-save';
        saveBtn.textContent = '保存';
        saveBtn.addEventListener('click', () => this.saveEditPolyphoneRule(rule.from));

        const cancelBtn = document.createElement('button');
        cancelBtn.className = 'btn btn-outline poly-item-cancel';
        cancelBtn.textContent = '取消';
        cancelBtn.addEventListener('click', () => this.cancelEditPolyphoneRule());

        [fromInput, toInput].forEach(inp => inp.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') { e.preventDefault(); this.saveEditPolyphoneRule(rule.from); }
          else if (e.key === 'Escape') { e.preventDefault(); this.cancelEditPolyphoneRule(); }
        }));

        row.appendChild(fromInput);
        row.appendChild(arrow);
        row.appendChild(toInput);
        row.appendChild(saveBtn);
        row.appendChild(cancelBtn);
        list.appendChild(row);
        return;
      }

      const from = document.createElement('div');
      from.className = 'poly-item-from';
      from.textContent = rule.from;
      from.title = rule.from;

      const to = document.createElement('div');
      to.className = 'poly-item-to' + (rule.to ? '' : ' empty');
      to.textContent = rule.to || '（朗读时跳过）';
      to.title = rule.to || '';

      const edit = document.createElement('button');
      edit.className = 'btn btn-outline poly-item-edit';
      edit.textContent = '编辑';
      edit.addEventListener('click', () => this.startEditPolyphoneRule(rule.from));

      const del = document.createElement('button');
      del.className = 'btn btn-outline poly-item-del';
      del.textContent = '删除';
      del.addEventListener('click', () => this.deletePolyphoneRule(rule.from));

      row.appendChild(from);
      row.appendChild(arrow);
      row.appendChild(to);
      row.appendChild(edit);
      row.appendChild(del);
      list.appendChild(row);
    });
  }

  startEditPolyphoneRule(from) {
    if (!(this.polyphoneRules || []).some(r => r.from === from)) return;
    this._polyEditingFrom = from;
    this.renderPolyphoneRules();
    const input = document.querySelector('#polyList .poly-edit-from');
    if (input) {
      try { input.scrollIntoView({ block: 'nearest' }); } catch (e) { /* 忽略 */ }
      input.focus();
      try { input.setSelectionRange(input.value.length, input.value.length); } catch (e) { /* 忽略 */ }
    }
  }

  cancelEditPolyphoneRule() {
    if (this._polyEditingFrom === null) return;
    this._polyEditingFrom = null;
    this.renderPolyphoneRules();
    this._flashPolyMsg('已取消编辑', true);
  }

  saveEditPolyphoneRule(originalFrom) {
    return this._enqueuePoly(() => this._saveEditPolyphoneRuleNow(originalFrom));
  }

  async _saveEditPolyphoneRuleNow(originalFrom) {
    const fromEl = document.querySelector('#polyList .poly-edit-from');
    const toEl = document.querySelector('#polyList .poly-edit-to');
    if (!fromEl || !toEl) {
      this._polyEditingFrom = null;
      this.renderPolyphoneRules();
      return;
    }
    const from = (fromEl.value || '').trim();
    const to = (toEl.value || '').trim();
    const P = window.PolyphoneRules;
    if (!from) {
      this._flashPolyMsg('原文不能为空', false);
      fromEl.focus();
      return;
    }
    if (P?.MAX_FROM_LEN && from.length > P.MAX_FROM_LEN) {
      this._flashPolyMsg(`原文太长了（最多 ${P.MAX_FROM_LEN} 个字）`, false);
      fromEl.focus();
      return;
    }
    if (P?.MAX_TO_LEN && to.length > P.MAX_TO_LEN) {
      this._flashPolyMsg(`「朗读为」太长了（最多 ${P.MAX_TO_LEN} 个字）`, false);
      toEl.focus();
      return;
    }
    const rules = (this.polyphoneRules || []).map(r => ({ from: r.from, to: r.to }));
    const idx = rules.findIndex(r => r.from === originalFrom);
    if (idx < 0) {
      this._polyEditingFrom = null;
      this.renderPolyphoneRules();
      this._flashPolyMsg('这条规则已不存在', false);
      return;
    }
    if (rules[idx].from === from && rules[idx].to === to) {
      this._polyEditingFrom = null;
      this.renderPolyphoneRules();
      this._flashPolyMsg('未做修改');
      return;
    }
    // 改后的「原文」不能和别的规则重复（否则两条规则互相打架）
    if (rules.some((r, i) => i !== idx && r.from === from)) {
      this._flashPolyMsg(`已存在原文为「${from}」的规则，请直接编辑那一条`, false);
      fromEl.focus();
      return;
    }
    rules[idx] = { from, to };
    const next = P?.normalizeRules ? P.normalizeRules(rules) : rules;
    const ok = await this.savePolyphoneRules(next);
    if (!ok) {
      this._flashPolyMsg('保存失败，请重试', false);
      return;
    }
    this.polyphoneRules = next;
    this._polyEditingFrom = null;
    this.renderPolyphoneRules();
    console.log('[动作] 多音字替换规则已编辑:', JSON.stringify({ oldFrom: originalFrom, from, to }));
    this._flashPolyMsg(`已保存修改：「${from}」→「${to || '朗读时跳过'}」`);
  }

  _flashPolyMsg(text, ok = true) {
    const el = document.getElementById('polyMsg');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('ok', !!ok);
    el.classList.toggle('err', !ok);
    clearTimeout(this._polyMsgTimer);
    this._polyMsgTimer = setTimeout(() => { el.textContent = ''; }, 3500);
  }

  async savePolyphoneRules(rules) {
    const api = window.electronAPI;
    if (!api?.getSettings || !api?.saveSettings) return false;
    const current = (await api.getSettings().catch(() => null)) || {};
    const res = await api.saveSettings({ ...current, polyphoneRules: rules });
    return !!res?.success;
  }

  // 多音字规则的所有写操作排队执行，避免快速连点时的读-改-写竞态
  _enqueuePoly(task) {
    this._polyQueue = this._polyQueue.then(task, task);
    return this._polyQueue;
  }

  addPolyphoneRule() {
    return this._enqueuePoly(() => this._addPolyphoneRuleNow());
  }

  async _addPolyphoneRuleNow() {
    const fromEl = document.getElementById('polyFrom');
    const toEl = document.getElementById('polyTo');
    const from = (fromEl?.value || '').trim();
    const to = (toEl?.value || '').trim();
    const P = window.PolyphoneRules;
    if (!from) {
      this._flashPolyMsg('请先填写要替换的原文', false);
      fromEl?.focus();
      return;
    }
    if (P?.MAX_FROM_LEN && from.length > P.MAX_FROM_LEN) {
      this._flashPolyMsg(`原文太长了（最多 ${P.MAX_FROM_LEN} 个字）`, false);
      return;
    }
    if (P?.MAX_TO_LEN && to.length > P.MAX_TO_LEN) {
      this._flashPolyMsg(`「朗读为」太长了（最多 ${P.MAX_TO_LEN} 个字）`, false);
      return;
    }
    const rules = (this.polyphoneRules || []).map(r => ({ from: r.from, to: r.to }));
    const idx = rules.findIndex(r => r.from === from);
    if (idx >= 0) {
      if (rules[idx].to === to) {
        this._flashPolyMsg('已经有相同的规则了', false);
        return;
      }
      rules[idx] = { from, to };
    } else {
      if (P?.MAX_RULES && rules.length >= P.MAX_RULES) {
        this._flashPolyMsg(`规则数量已达上限（最多 ${P.MAX_RULES} 条）`, false);
        return;
      }
      rules.push({ from, to });
    }
    const next = P?.normalizeRules ? P.normalizeRules(rules) : rules;
    const ok = await this.savePolyphoneRules(next);
    if (!ok) {
      this._flashPolyMsg('保存失败，请重试', false);
      return;
    }
    this.polyphoneRules = next;
    this.renderPolyphoneRules();
    if (fromEl) fromEl.value = '';
    if (toEl) toEl.value = '';
    fromEl?.focus();
    console.log('[动作] 多音字替换规则已更新:', JSON.stringify({ from, to }));
    this._flashPolyMsg(idx >= 0 ? `已更新规则：「${from}」` : `已添加规则：「${from}」→「${to || '朗读时跳过'}」`);
  }

  deletePolyphoneRule(from) {
    return this._enqueuePoly(() => this._deletePolyphoneRuleNow(from));
  }

  async _deletePolyphoneRuleNow(from) {
    const rules = (this.polyphoneRules || []).map(r => ({ from: r.from, to: r.to }));
    const index = rules.findIndex(r => r.from === from);
    if (index < 0) return;
    const removed = rules.splice(index, 1)[0];
    const ok = await this.savePolyphoneRules(rules);
    if (!ok) {
      this._flashPolyMsg('删除失败，请重试', false);
      return;
    }
    this.polyphoneRules = rules;
    this.renderPolyphoneRules();
    console.log('[动作] 多音字替换规则已删除:', removed?.from || '');
    this._flashPolyMsg(`已删除规则：「${removed?.from || ''}」`);
  }

  // ===== 导出设置：水印开关（从导出对话框移到这里）=====
  async loadExportSettings() {
    const api = window.electronAPI;
    if (!api?.getSettings) return;
    const settings = await api.getSettings().catch(() => null);
    const cb = document.getElementById('watermarkEnabled');
    if (cb) cb.checked = settings?.watermarkEnabled !== false;
  }

  applyCleanEdition() {
    if (window.electronAPI?.buildFlags?.cleanEdition !== true) return;
    // 纯净版导出不带水印：隐藏开关，显示说明
    const group = document.getElementById('watermarkSettingGroup');
    if (group) group.style.display = 'none';
    const note = document.getElementById('cleanEditionNote');
    if (note) note.style.display = '';
  }

  async saveWatermarkEnabled(enabled) {
    const api = window.electronAPI;
    if (!api?.getSettings || !api?.saveSettings) return false;
    const current = (await api.getSettings().catch(() => null)) || {};
    const res = await api.saveSettings({ ...current, watermarkEnabled: !!enabled });
    return !!res?.success;
  }

  bindWatermarkSetting() {
    const cb = document.getElementById('watermarkEnabled');
    if (!cb) return;
    cb.addEventListener('change', async () => {
      if (cb.checked) {
        await this.saveWatermarkEnabled(true);
        return;
      }
      // 关闭水印前先「卖惨」，确认后才真正保存
      cb.checked = true;
      this.showWatermarkSobDialog();
    });
    const dialog = document.getElementById('watermarkSobDialog');
    const close = () => dialog?.classList.remove('active');
    document.getElementById('watermarkSobCloseTop')?.addEventListener('click', close);
    document.getElementById('watermarkSobCancel')?.addEventListener('click', close);
    document.getElementById('watermarkSobConfirm')?.addEventListener('click', async () => {
      const ok = await this.saveWatermarkEnabled(false);
      if (!ok) { close(); return; }
      cb.checked = false;
      close();
      const msg = document.getElementById('exportSavedMsg');
      if (msg) {
        msg.textContent = '已关闭导出水印';
        setTimeout(() => { msg.textContent = ''; }, 3000);
      }
    });
  }

  showWatermarkSobDialog() {
    document.getElementById('watermarkSobDialog')?.classList.add('active');
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.settingsManager = new SettingsManager();
});
