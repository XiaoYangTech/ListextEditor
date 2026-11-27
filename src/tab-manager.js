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

class TabManager {
  constructor(editor) {
    this.editor = editor;
    this.tabs = [];
    this.activeTabId = null;
    this.homeTabId = null;

    this.container = document.getElementById('fileTabBar');
    this.newTabBtn = document.getElementById('btnNewTab');
    this.contextMenu = document.getElementById('tabContextMenu');
    this.homePage = document.getElementById('homePage');
    this.editorPanel = document.getElementById('editorPanel');
    this.blockMode = document.getElementById('blockMode');
    this.codeMode = document.getElementById('codeMode');
    this.toolbar = document.getElementById('sharedToolbar');

    this.init();
  }

  init() {
    this.createHomeTab();

    if (this.newTabBtn) {
      this.newTabBtn.addEventListener('click', () => {
        this.createNewTab('', '', null, true);
      });
    }

    if (this.container) {
      this.container.addEventListener('wheel', (e) => {
        if (e.deltaY !== 0) {
          e.preventDefault();
          this.container.scrollLeft += e.deltaY;
        }
      });
    }

    if (this.contextMenu) {
      document.addEventListener('click', () => this.hideContextMenu());
      window.addEventListener('blur', () => this.hideContextMenu());
      document.addEventListener('contextmenu', (e) => {
        if (!e.target.closest('.tab-item')) {
          this.hideContextMenu();
        }
      });
    }

    this.initHomePage();
  }

  createHomeTab() {
    const tab = { id: '__home__', title: '首页', isHome: true };
    this.tabs.push(tab);
    this.homeTabId = tab.id;
    this.activateTab(tab.id);
  }

  initHomePage() {
    const newBtn = document.getElementById('homeNewProject');
    if (newBtn) {
      newBtn.addEventListener('click', () => {
        this.createNewTab('', '', null, true);
      });
    }

    document.querySelectorAll('.home-nav-item').forEach(item => {
      item.addEventListener('click', () => {
        document.querySelectorAll('.home-nav-item').forEach(n => n.classList.remove('active'));
        item.classList.add('active');
        const section = item.dataset.section;
        document.getElementById('homeDashboard').style.display = section === 'dashboard' ? '' : 'none';
        document.getElementById('homeAnnouncements').style.display = section === 'announcements' ? 'flex' : 'none';
        document.getElementById('homeTemplates').style.display = section === 'templates' ? 'flex' : 'none';
        if (section === 'announcements') this.loadAnnouncements();
        if (section === 'templates') this.loadRoutines();
      });
    });

    this.renderRecentProjects();
    // 纯净版：不拉取轮播/公告/例程（这些是作者运营内容）
    if (!window.electronAPI?.buildFlags?.cleanEdition) {
      this.loadBanners();
      this.loadAnnouncements();
      this.loadRoutines();
    }
  }

  async loadBanners() {
    if (window.electronAPI?.buildFlags?.cleanEdition) return;
    if (!window.electronAPI?.fetchBanners) return;
    try {
      const list = await window.electronAPI.fetchBanners();
      if (list && list.length) {
        this._banners = list.sort((a, b) => (a.order || 0) - (b.order || 0));
        this._bannerIndex = 0;
        this._renderBanner();
        this._startBannerTimer();
      }
    } catch { /* offline or API error — keep placeholder */ }
  }

  _renderBanner() {
    const bgEl = document.getElementById('homeBannerBg');
    const placeholder = document.getElementById('homeBannerPlaceholder');
    const nav = document.getElementById('homeBannerNav');
    const dots = document.getElementById('homeBannerDots');

    if (!this._banners || !this._banners.length) return;
    const b = this._banners[this._bannerIndex];

    // Show image, hide placeholder
    bgEl.style.backgroundImage = `url(${b.image_url})`;
    if (placeholder) placeholder.style.display = 'none';
    if (nav) nav.style.display = 'flex';
    // Dots
    if (dots && this._banners.length > 1) {
      dots.innerHTML = this._banners.map((_, i) =>
        `<button class="banner-dot${i === this._bannerIndex ? ' active' : ''}" data-index="${i}"></button>`
      ).join('');
      dots.querySelectorAll('.banner-dot').forEach(d => {
        d.addEventListener('click', (e) => {
          e.stopPropagation();
          this._bannerIndex = parseInt(d.dataset.index, 10);
          this._renderBanner();
          this._startBannerTimer();
        });
      });
    } else if (dots) {
      dots.innerHTML = '';
    }

    // Banner click → open link
    const banner = document.getElementById('homeBanner');
    const handler = () => {
      const currentBanner = this._banners?.[this._bannerIndex];
      if (currentBanner?.link_url) {
        window.electronAPI?.openExternal?.(currentBanner.link_url);
      }
    };
    banner.onclick = handler;

    // Arrows
    document.getElementById('bannerArrowLeft').onclick = (e) => {
      e.stopPropagation();
      if (!this._banners) return;
      this._bannerIndex = (this._bannerIndex - 1 + this._banners.length) % this._banners.length;
      this._renderBanner();
      this._startBannerTimer();
    };
    document.getElementById('bannerArrowRight').onclick = (e) => {
      e.stopPropagation();
      if (!this._banners) return;
      this._bannerIndex = (this._bannerIndex + 1) % this._banners.length;
      this._renderBanner();
      this._startBannerTimer();
    };
  }

  _startBannerTimer() {
    clearTimeout(this._bannerTimer);
    if (!this._banners || this._banners.length <= 1) return;
    this._bannerTimer = setTimeout(() => {
      this._bannerIndex = (this._bannerIndex + 1) % this._banners.length;
      this._renderBanner();
      this._startBannerTimer();
    }, 5000);
  }

  async loadAnnouncements() {
    const listEl = document.getElementById('homeAnnounceList');
    const detailEl = document.getElementById('homeAnnounceDetail');
    if (!listEl) return;
    if (!window.electronAPI?.fetchAnnouncements) {
      listEl.innerHTML = '<div class="home-empty-hint">功能即将上线</div>';
      return;
    }
    try {
      const list = await window.electronAPI.fetchAnnouncements();
      if (!list || !list.length) {
        listEl.innerHTML = '<div class="home-empty-hint">暂无公告</div>';
        if (detailEl) detailEl.innerHTML = '<div class="home-empty-hint">选择左侧公告查看详情</div>';
        return;
      }
      this._announcements = list;
      listEl.innerHTML = list.map((a, i) => {
        const date = a.created_at ? a.created_at.split(' ')[0] : '';
        return `<div class="split-item${i === 0 ? ' active' : ''}" data-index="${i}">
          <div class="split-item-title">${a.title}</div>
          <div class="split-item-time">${date}</div>
        </div>`;
      }).join('');

      listEl.querySelectorAll('.split-item').forEach(item => {
        item.addEventListener('click', () => {
          listEl.querySelectorAll('.split-item').forEach(s => s.classList.remove('active'));
          item.classList.add('active');
          this._showAnnounceDetail(parseInt(item.dataset.index, 10));
        });
      });

      this._showAnnounceDetail(0);
    } catch {
      listEl.innerHTML = '<div class="home-empty-hint">加载失败，请检查网络</div>';
    }
  }

  _showAnnounceDetail(index) {
    const el = document.getElementById('homeAnnounceDetail');
    if (!el || !this._announcements) return;
    const a = this._announcements[index];
    if (!a) return;

    if (a.kind === 'url' && a.content) {
      const old = el.querySelector('webview');
      if (old) { old.remove(); }
      if (this._announceObserver) { this._announceObserver.disconnect(); this._announceObserver = null; }
      el.innerHTML = '';
      el.style.overflow = 'hidden';
      el.style.padding = '0';
      const wv = document.createElement('webview');
      wv.src = a.content;
      wv.style.cssText = 'width:100%;height:100%;border:none;overflow:hidden';
      wv.setAttribute('allowpopups', '');
      wv.setAttribute('scrolling', 'no');
      el.appendChild(wv);
    } else {
      if (this._announceObserver) { this._announceObserver.disconnect(); this._announceObserver = null; }
      el.style.overflow = '';
      el.style.padding = '';
      el.innerHTML = `<div style="font-size:14px;font-weight:600;margin-bottom:12px">${this.escapeHtml(a.title)}</div>
        <p style="white-space:pre-wrap;color:#555">${this.escapeHtml(a.content || '')}</p>`;
    }
  }

  async loadRoutines() {
    const listEl = document.getElementById('homeTemplateList');
    const detailEl = document.getElementById('homeTemplateDetail');
    if (!listEl) return;
    if (!window.electronAPI?.fetchRoutines) {
      listEl.innerHTML = '<div class="home-empty-hint">功能即将上线</div>';
      return;
    }
    try {
      const list = await window.electronAPI.fetchRoutines();
      if (!list || !list.length) {
        listEl.innerHTML = '<div class="home-empty-hint">暂无例程模板</div>';
        if (detailEl) detailEl.innerHTML = '<div class="home-empty-hint">选择左侧例程查看详情</div>';
        return;
      }
      this._routines = list;
      listEl.innerHTML = list.map((r, i) => {
        const date = r.published_at || '';
        return `<div class="split-item${i === 0 ? ' active' : ''}" data-index="${i}">
          <div class="split-item-title">${r.title}</div>
          <div class="split-item-time">${date}</div>
        </div>`;
      }).join('');

      listEl.querySelectorAll('.split-item').forEach(item => {
        item.addEventListener('click', () => {
          listEl.querySelectorAll('.split-item').forEach(s => s.classList.remove('active'));
          item.classList.add('active');
          this._showRoutineDetail(parseInt(item.dataset.index, 10));
        });
      });

      this._showRoutineDetail(0);
    } catch {
      listEl.innerHTML = '<div class="home-empty-hint">加载失败，请检查网络</div>';
    }
  }

  _showRoutineDetail(index) {
    const el = document.getElementById('homeTemplateDetail');
    if (!el || !this._routines) return;
    const r = this._routines[index];
    if (!r) return;

    const downloadBtn = r.download_url
      ? `<a class="home-action-btn primary" style="display:inline-flex;margin-top:12px" href="#" onclick="window.electronAPI?.openExternal?.('${r.download_url.replace(/'/g, '\\\'')}');return false"><span class="material-icons" style="font-size:16px">download</span>下载</a>`
      : '';
    el.innerHTML = `<div style="font-size:14px;font-weight:600;margin-bottom:12px">${this.escapeHtml(r.title)}</div>
      <p style="white-space:pre-wrap;color:#555">${this.escapeHtml(r.content || '').replace(/\n/g, '<br>')}</p>
      ${downloadBtn}`;
  }

  // 路径规范化 key：统一分隔符、去尾斜杠、NFC，win32/darwin 忽略大小写
  // （macOS 对话框可能给 NFC/NFD 不同形式，肉眼一样字节不同，精确匹配去重拦不住）
  pathKey(p) {
    if (!p) return '';
    let k = String(p).replace(/\\/g, '/').normalize('NFC').replace(/\/+$/, '');
    const platform = window.electronAPI?.platform;
    if (platform === 'win32' || platform === 'darwin') k = k.toLowerCase();
    return k;
  }

  recordRecentProject(filePath, title) {
    if (!filePath) return;
    try {
      const key = this.pathKey(filePath);
      let list = JSON.parse(localStorage.getItem('recentProjects') || '[]');
      list = list.filter(p => this.pathKey(p.path) !== key);
      list.unshift({ path: filePath, title: title || filePath.split(/[/\\]/).pop(), time: Date.now() });
      if (list.length > 20) list = list.slice(0, 20);
      localStorage.setItem('recentProjects', JSON.stringify(list));
      this.renderRecentProjects();
    } catch (e) { console.error('记录最近工程失败:', e); }
  }

  renderRecentProjects() {
    const el = document.getElementById('homeRecentList');
    if (!el) return;
    try {
      let list = JSON.parse(localStorage.getItem('recentProjects') || '[]');
      // 渲染时按 key 再压一遍重复，清掉旧版本写入的存量重复项
      const seen = new Set();
      const deduped = [];
      for (const p of list) {
        const k = this.pathKey(p.path);
        if (seen.has(k)) continue;
        seen.add(k);
        deduped.push(p);
      }
      if (deduped.length !== list.length) {
        list = deduped;
        localStorage.setItem('recentProjects', JSON.stringify(list));
      }
      if (!list.length) {
        el.innerHTML = '<div class="home-empty-hint">暂无最近工程，点击「新建工程」开始创作</div>';
        return;
      }
      el.innerHTML = list.map(p => {
        const timeAgo = this.timeAgo(p.time);
        return `<div class="home-card" data-path="${this.escapeHtml(p.path)}">
          <button class="home-card-delete" data-path="${this.escapeHtml(p.path)}" title="从列表中移除"><span class="material-icons">close</span></button>
          <div class="home-card-body">
            <div class="home-card-title">${this.escapeHtml(p.title || '未命名')}</div>
            <div class="home-card-meta">${this.escapeHtml(p.path)} · ${timeAgo}</div>
          </div>
        </div>`;
      }).join('');

      // Click card body to open project
      el.querySelectorAll('.home-card-body').forEach(body => {
        body.addEventListener('click', (e) => {
          const path = e.target.closest('.home-card')?.dataset?.path;
          if (!path) return;
          this.openRecentProject(path);
        });
      });

      // Click delete button
      el.querySelectorAll('.home-card-delete').forEach(btn => {
        btn.addEventListener('click', async (e) => {
          e.stopPropagation();
          const path = btn.dataset.path;
          this.removeRecentProject(path);
        });
      });
    } catch (e) { console.error('渲染最近工程失败:', e); }
  }

  openRecentProject(filePath) {
    // If already open, switch to its tab（按规范化 key 匹配，容忍路径形式差异）
    const key = this.pathKey(filePath);
    const existing = this.tabs.find(t => t.filePath && this.pathKey(t.filePath) === key);
    if (existing) {
      this.activateTab(existing.id);
      return;
    }
    if (window.app?.fileManager) {
      window.app.fileManager.openProjectByPath(filePath);
    }
  }

  removeRecentProject(filePath) {
    const delCard = document.querySelector(`.home-card[data-path="${CSS.escape(filePath)}"]`);
    const delBtn = delCard?.querySelector('.home-card-delete');
    const msg = `要同时删除工程文件吗？\n\n「仅移除记录」：从列表中移除，保留文件\n「移除并删除」：从列表移除并永久删除文件\n\n${filePath}`;

    const overlay = document.createElement('div');
    overlay.className = 'dialog-overlay confirm-dialog';
    overlay.innerHTML = `<div class="dialog-card" style="max-width:420px;">
      <div class="dialog-title">移除最近工程</div>
      <div class="dialog-body" style="white-space:pre-wrap;font-size:13px;color:#555;">${this.escapeHtml(msg)}</div>
      <div class="dialog-footer" style="display:flex;gap:8px;flex-wrap:wrap;">
        <button class="btn btn-ghost" data-action="cancel">取消</button>
        <button class="btn btn-outline" data-action="record-only">仅移除记录</button>
        <button class="btn btn-danger" data-action="delete-file">移除并删除文件</button>
      </div>
    </div>`;

    const cleanup = () => { if (overlay.parentNode) overlay.remove(); };

    overlay.addEventListener('click', async (e) => {
      const action = e.target.closest('[data-action]')?.dataset?.action;
      if (!action || action === 'cancel') { cleanup(); return; }

      try {
        const key = this.pathKey(filePath);
        let list = JSON.parse(localStorage.getItem('recentProjects') || '[]');
        list = list.filter(p => this.pathKey(p.path) !== key);
        localStorage.setItem('recentProjects', JSON.stringify(list));
      } catch (e) { console.error('读取最近工程失败:', e); }

      if (action === 'delete-file') {
        if (window.electronAPI?.deleteFile) {
          await window.electronAPI.deleteFile(filePath);
        }
        const key = this.pathKey(filePath);
        const tab = this.tabs.find(t => t.filePath && this.pathKey(t.filePath) === key);
        if (tab) {
          tab.isDirty = false;
          this.closeTab(tab.id);
        }
      }

      cleanup();
      this.renderRecentProjects();
    });

    document.body.appendChild(overlay);
  }

  timeAgo(ts) {
    const diff = Date.now() - ts;
    if (diff < 60000) return '刚刚';
    if (diff < 3600000) return `${Math.floor(diff / 60000)} 分钟前`;
    if (diff < 86400000) return `${Math.floor(diff / 3600000)} 小时前`;
    return `${Math.floor(diff / 86400000)} 天前`;
  }

  escapeHtml(s) { return window.escapeHtml(s); }

  generateId() {
    return `tab_${Date.now()}_${Math.random().toString(36).slice(2, 11)}`;
  }

  generateUntitledName() {
    const existing = this.tabs.filter(t => !t.filePath && t.title.match(/^untitled\d*\.lstx$/));
    return `untitled${existing.length + 1}.lstx`;
  }

  getActiveTab() {
    return this.tabs.find(t => t.id === this.activeTabId);
  }

  createNewTab(title = '', content = '', filePath = null, forceNew = false, projectData = null) {
    if (!forceNew && this.tabs.length === 2) {
      const current = this.tabs.find(t => !t.isHome);
      if (current && !current.filePath && !current.isDirty && !current.content) {
        this.updateTab(current.id, {
          title: title || this.generateUntitledName(),
          content,
          filePath,
          isDirty: false,
          roles: projectData?.roles || [],
          effects: projectData?.effects || []
        });
        this.activateTab(current.id);
        return current.id;
      }
    }

    let tabTitle = title || this.generateUntitledName();
    console.log('[动作] 新建标签:', tabTitle);

    const tab = {
      id: this.generateId(),
      title: tabTitle,
      filePath,
      content: content || '',
      mode: 'block',
      isDirty: false,
      scrollPos: 0,
      roles: projectData?.roles || [],
      effects: projectData?.effects || []
    };

    this.tabs.push(tab);
    this.renderTabs();
    this.activateTab(tab.id);

    return tab.id;
  }

  updateTab(id, data) {
    const tab = this.tabs.find(t => t.id === id);
    if (tab) {
      Object.assign(tab, data);
      this.renderTabs();
    }
  }

  markActiveTabDirty(isDirty = true) {
    const tab = this.getActiveTab();
    if (tab && tab.isDirty !== isDirty) {
      tab.isDirty = isDirty;
      this.renderTabs();
    }
  }

  // 播放器是全局单例，切/关标签时若仍在播放则整队终止，避免声音残留、状态栏卡住、按新标签角色表串味
  _stopGlobalPlayback() {
    const app = window.app;
    const pq = app?.playQueue;
    if (!pq?.isPlaying) return;
    pq.stop();
    app?.updateStatus?.('就绪');
    document.querySelectorAll('.block.playing').forEach(el => el.classList.remove('playing'));
  }

  activateTab(id) {
    if (this.activeTabId === id) return;

    this._stopGlobalPlayback();

    if (this.activeTabId) {
      const currentTab = this.tabs.find(t => t.id === this.activeTabId);
      if (currentTab && !currentTab.isHome) {
        this.saveEditorStateToTab(currentTab);
      }
    }

    this.activeTabId = id;
    const newTab = this.tabs.find(t => t.id === id);

    if (newTab?.isHome) {
      this.showHomePage(true);
    } else {
      this.showHomePage(false);
      if (newTab) this.restoreEditorStateFromTab(newTab);
      window.getSelection()?.removeAllRanges();
      window.electronAPI?.sendTabContext?.(false);
    }

    this.renderTabs();
    this.scrollToActiveTab();
  }

  showHomePage(show) {
    if (this.homePage) this.homePage.style.display = show ? 'flex' : 'none';
    if (this.editorPanel) this.editorPanel.style.display = show ? 'none' : 'flex';
    // 主页没有打开工程：状态栏的字数统计与保存状态提示都不适用，隐藏掉
    const wordCountEl = document.getElementById('wordCountInfo');
    if (wordCountEl) wordCountEl.style.display = show ? 'none' : '';
    const fileEl = document.getElementById('currentFile');
    if (fileEl) fileEl.style.display = show ? 'none' : '';
    if (show) {
      this.renderRecentProjects();
      window.electronAPI?.sendTabContext?.(true);
    }
  }

  async closeTab(id) {
    const tab = this.tabs.find(t => t.id === id);
    if (!tab) return false;
    if (tab.isHome) return false;

    if (tab.isDirty) {
      const action = await this.editor.showUnsavedDialog(tab.title);
      if (action === 'cancel') return false;
      if (action === 'save') {
        const saved = await this.editor.saveSpecificTab(tab.id);
        if (!saved) return false;
      }
    }

    const index = this.tabs.indexOf(tab);
    if (this.activeTabId === id) this._stopGlobalPlayback();
    this.tabs.splice(index, 1);
    console.log('[动作] 关闭标签:', tab.title);

    if (tab.filePath && window.electronAPI?.releaseFileLock) {
      try { window.electronAPI.releaseFileLock(tab.filePath); } catch (e) { console.error('释放文件锁失败:', e); }
    }

    if (this.activeTabId === id) {
      if (this.tabs.length > 1) {
        const newIndex = Math.max(1, Math.min(index, this.tabs.length - 1));
        this.activateTab(this.tabs[newIndex].id);
      } else {
        this.activateTab(this.homeTabId);
      }
    } else {
      this.renderTabs();
    }
    return true;
  }

  async closeTabsSequential(ids) {
    for (const id of ids) {
      const closed = await this.closeTab(id);
      if (!closed) return false;
    }
    return true;
  }

  async closeTabsRight(id) {
    const index = this.tabs.findIndex(t => t.id === id);
    if (index === -1) return;
    const ids = this.tabs.slice(index + 1).filter(t => !t.isHome).map(t => t.id);
    await this.closeTabsSequential(ids);
  }

  async closeTabsOthers(id) {
    const ids = this.tabs.filter(t => t.id !== id && !t.isHome).map(t => t.id);
    await this.closeTabsSequential(ids);
  }

  showContextMenu(tabId, x, y) {
    if (!this.contextMenu) return;
    const tab = this.tabs.find(t => t.id === tabId);
    if (tab?.isHome) return;

    const items = [
      { label: '保存', action: 'save' },
      { label: '关闭当前标签页', action: 'close' },
      { label: '关闭右侧标签页', action: 'closeRight' },
      { label: '关闭其他标签页', action: 'closeOthers' }
    ];

    this.contextMenu.innerHTML = items.map(item => (
      `<div class="tab-context-item" data-action="${item.action}">${item.label}</div>`
    )).join('');

    this.contextMenu.style.display = 'block';
    const maxX = window.innerWidth - this.contextMenu.offsetWidth - 4;
    const maxY = window.innerHeight - this.contextMenu.offsetHeight - 4;
    this.contextMenu.style.left = `${Math.max(4, Math.min(x, maxX))}px`;
    this.contextMenu.style.top = `${Math.max(4, Math.min(y, maxY))}px`;

    this.contextMenu.querySelectorAll('.tab-context-item').forEach(item => {
      item.addEventListener('click', async () => {
        const action = item.dataset.action;
        this.hideContextMenu();
        if (action === 'save') {
          await this.editor.saveSpecificTab(tabId);
        } else if (action === 'close') {
          await this.closeTab(tabId);
        } else if (action === 'closeRight') {
          await this.closeTabsRight(tabId);
        } else if (action === 'closeOthers') {
          await this.closeTabsOthers(tabId);
        }
      });
    });
  }

  hideContextMenu() {
    if (!this.contextMenu) return;
    this.contextMenu.style.display = 'none';
    this.contextMenu.innerHTML = '';
  }

  saveEditorStateToTab(tab) {
    if (!tab) return;
    tab.content = this.editor.getContent();
    tab.mode = this.editor.currentMode;
    tab.roles = this.editor.codeEditor?.projectRoles || tab.roles || [];
    tab.effects = this.editor.codeEditor?.projectEffects || tab.effects || [];
    if (this.editor.codeEditor?.editor) {
      tab.scrollPos = this.editor.codeEditor.editor.scrollTop || 0;
    }
  }

  restoreEditorStateFromTab(tab) {
    if (!tab) return;
    this.editor.setContent(tab.content || '', tab.mode || 'block');
    this.editor.updateStatusForTab(tab);
    if (this.editor.codeEditor) {
      this.editor.codeEditor.projectRoles = tab.roles || [];
      this.editor.codeEditor.projectEffects = tab.effects || [];
      if (tab.scrollPos && this.editor.codeEditor.editor) {
        this.editor.codeEditor.editor.scrollTop = tab.scrollPos;
      }
    }
    if (window.electronAPI) {
      window.electronAPI.setProjectRoles(tab.roles || [], { silent: true }).catch(() => {});
      window.electronAPI.setProjectEffects(tab.effects || [], { silent: true }).catch(() => {});
    }
  }

  renderTabs() {
    if (!this.container) return;

    this.container.innerHTML = '';

    this.tabs.forEach(tab => {
      const tabEl = document.createElement('div');
      tabEl.className = `tab-item ${tab.id === this.activeTabId ? 'active' : ''}`;
      tabEl.title = tab.isHome ? '首页' : (tab.filePath || tab.title);

      const titleSpan = document.createElement('span');
      titleSpan.className = 'tab-title';
      titleSpan.textContent = tab.isHome ? '首页' : (tab.title + (tab.isDirty ? ' *' : ''));

      tabEl.appendChild(titleSpan);

      if (!tab.isHome) {
        const closeBtn = document.createElement('div');
        closeBtn.className = 'tab-close';
        closeBtn.innerHTML = '<span class="material-icons" style="font-size: 14px;">close</span>';
        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          this.closeTab(tab.id);
        });
        tabEl.appendChild(closeBtn);
      }

      tabEl.addEventListener('click', () => {
        this.activateTab(tab.id);
      });

      if (!tab.isHome) {
        // 拖拽排序（首页标签固定不参与）
        tabEl.draggable = true;
        tabEl.addEventListener('dragstart', (e) => {
          this._dragTabId = tab.id;
          e.dataTransfer.effectAllowed = 'move';
          e.dataTransfer.setData('text/plain', tab.id);
          tabEl.classList.add('dragging');
        });
        tabEl.addEventListener('dragend', () => {
          this._dragTabId = null;
          tabEl.classList.remove('dragging');
        });
        tabEl.addEventListener('dragover', (e) => {
          if (!this._dragTabId || this._dragTabId === tab.id) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
        });
        tabEl.addEventListener('drop', (e) => {
          e.preventDefault();
          const srcId = this._dragTabId || e.dataTransfer.getData('text/plain');
          if (!srcId || srcId === tab.id) return;
          const from = this.tabs.findIndex(t => t.id === srcId);
          if (from < 0) return;
          const rect = tabEl.getBoundingClientRect();
          const after = e.clientX > rect.left + rect.width / 2;
          const [moved] = this.tabs.splice(from, 1);
          let idx = this.tabs.findIndex(t => t.id === tab.id);
          if (idx < 0) { this.tabs.splice(from, 0, moved); return; }
          if (after) idx += 1;
          this.tabs.splice(idx, 0, moved);
          this._dragTabId = null;
          this.renderTabs();
        });
      }

      if (!tab.isHome) {
        tabEl.addEventListener('mouseup', (e) => {
          if (e.button === 1) this.closeTab(tab.id);
        });

        tabEl.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          this.showContextMenu(tab.id, e.clientX, e.clientY);
        });
      }

      this.container.appendChild(tabEl);
    });
  }

  scrollToActiveTab() {
    const activeEl = this.container.querySelector('.tab-item.active');
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
    }
  }
}
