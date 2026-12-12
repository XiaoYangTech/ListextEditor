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

class BlockRenderer {
  constructor(container, parser) {
    this.container = container;
    this.parser = parser;
    this.selectedBlocks = new Set();
    this.clipboard = null;
    this.history = [];
    this.historyIndex = -1;
    this.maxHistory = 100;
    this.isRestoring = false;
    this.lastSnapshot = '';
    this.draggingBlock = null;
    this.draggingMultiBlocks = null;
    this.multiGroupEl = null;
    this.placeholderEl = null;
    this.init();
  }

  init() {
    this.createEditDialog();
    this.createContextMenu();

    if (this.container) {
      this.container.addEventListener('click', (e) => {
        if (e.target === this.container || e.target.closest('.empty-state')) {
          this.clearSelection();
        }
      });
      this.container.addEventListener('contextmenu', (e) => {
        if (!e.target.closest('.block')) {
          e.preventDefault();
          this.hideContextMenu();
        }
      });
      this.enableDropZone(this.container);
      this.enableToolbarPointerDrag();

      document.addEventListener('dragover', (e) => {
        if (!this.draggingBlock && !this.draggingMultiBlocks) return;
        e.preventDefault();
        this.handleDragAutoScroll(this.container, e.clientY);
      });

      // 兜底：拖拽在窗口外松手 / 窗口失焦时收不到 pointerup，幽灵块和占位符会一直留在界面上
      window.addEventListener('blur', () => {
        if (this._ptr) this._finishPointerDrag(null, true);
      });
      // 兜底：任何拖放/拖拽结束事件之后，清掉残留的占位符与 dragging 样式
      document.addEventListener('dragend', () => this._cleanupDragLeftovers());
      document.addEventListener('drop', () => setTimeout(() => this._cleanupDragLeftovers(), 0));
    }
  }

  createEditDialog() {
    const dialog = document.createElement('div');
    dialog.id = 'blockEditDialog';
    dialog.className = 'dialog';
    dialog.innerHTML = `
      <div class="dialog-content dialog-small">
        <div class="dialog-header">
          <h2 id="editDialogTitle">编辑属性</h2>
          <button class="dialog-close">&times;</button>
        </div>
        <div class="dialog-body" id="editDialogBody"></div>
        <div class="dialog-footer">
          <button class="btn btn-cancel">取消</button>
          <button class="btn btn-primary" id="editDialogConfirm">确定</button>
        </div>
      </div>
    `;
    document.body.appendChild(dialog);
    this.editDialog = dialog;
    this._editDialogHandler = null;

    const closeDialog = () => {
      dialog.classList.remove('active');
      if (this._editDialogHandler) {
        dialog.querySelector('#editDialogConfirm').removeEventListener('click', this._editDialogHandler);
        this._editDialogHandler = null;
      }
    };
    dialog.querySelector('.dialog-close').addEventListener('click', closeDialog);
    dialog.querySelector('.btn-cancel').addEventListener('click', closeDialog);
  }

  openEditDialog(title, bodyHtml, onConfirm) {
    const dialog = this.editDialog;
    dialog.querySelector('#editDialogTitle').textContent = title;
    dialog.querySelector('#editDialogBody').innerHTML = bodyHtml;

    const confirmBtn = dialog.querySelector('#editDialogConfirm');
    if (this._editDialogHandler) {
      confirmBtn.removeEventListener('click', this._editDialogHandler);
    }
    const handler = () => {
      confirmBtn.removeEventListener('click', handler);
      this._editDialogHandler = null;
      dialog.classList.remove('active');
      onConfirm();
    };
    this._editDialogHandler = handler;
    confirmBtn.addEventListener('click', handler);
    dialog.classList.add('active');
  }

  createContextMenu() {
    const menu = document.createElement('div');
    menu.id = 'blockContextMenu';
    menu.className = 'context-menu';
    menu.innerHTML = `
      <div class="context-menu-item" data-action="edit"><span class="material-icons">edit</span>编辑</div>
      <div class="context-menu-item" data-action="duplicate"><span class="material-icons">content_copy</span>复制积木</div>
      <div class="context-menu-divider"></div>
      <div class="context-menu-item" data-action="copy"><span class="material-icons">file_copy</span>复制</div>
      <div class="context-menu-item" data-action="cut"><span class="material-icons">content_cut</span>剪切</div>
      <div class="context-menu-item" data-action="paste"><span class="material-icons">content_paste</span>粘贴</div>
      <div class="context-menu-divider"></div>
      <div class="context-menu-item" data-action="moveUp"><span class="material-icons">arrow_upward</span>上移</div>
      <div class="context-menu-item" data-action="moveDown"><span class="material-icons">arrow_downward</span>下移</div>
      <div class="context-menu-divider"></div>
      <div class="context-menu-item context-menu-danger" data-action="delete"><span class="material-icons">delete</span>删除</div>
    `;
    document.body.appendChild(menu);
    this.contextMenu = menu;

    menu.addEventListener('mousedown', (e) => {
      e.stopPropagation();
    });

    menu.addEventListener('click', (e) => {
      const item = e.target.closest('.context-menu-item');
      if (!item) return;
      e.stopPropagation();
      const action = item.dataset.action;
      const target = this._contextTarget;
      this.hideContextMenu();
      if (target && action) {
        this.handleContextAction(action, target);
      }
    });

    document.addEventListener('mousedown', (e) => {
      if (!menu.contains(e.target)) {
        this.hideContextMenu();
      }
    });
    document.addEventListener('scroll', () => this.hideContextMenu(), true);
  }

  showContextMenu(e, block) {
    e.preventDefault();
    e.stopPropagation();
    this._contextTarget = block;
    this.selectSingleBlock(block);

    const menu = this.contextMenu;
    const tag = block.dataset.tagName;
    const isRepeat = tag === 'repeat';

    menu.querySelector('[data-action="edit"]').style.display = block.querySelector('.btn-edit') ? '' : 'none';

    const parent = block.parentElement;
    const siblings = parent ? Array.from(parent.querySelectorAll(':scope > .block')) : [];
    const idx = siblings.indexOf(block);
    menu.querySelector('[data-action="moveUp"]').style.display = idx > 0 ? '' : 'none';
    menu.querySelector('[data-action="moveDown"]').style.display = idx < siblings.length - 1 ? '' : 'none';
    menu.querySelector('[data-action="paste"]').style.display = this.clipboard ? '' : 'none';

    const children = Array.from(menu.children);
    children.forEach((child, i) => {
      if (!child.classList.contains('context-menu-divider')) return;
      const hasVisibleBefore = children.slice(0, i).some(c =>
        c.classList.contains('context-menu-item') && c.style.display !== 'none'
      );
      const hasVisibleAfter = children.slice(i + 1).some(c =>
        c.classList.contains('context-menu-item') && c.style.display !== 'none'
      );
      child.style.display = (hasVisibleBefore && hasVisibleAfter) ? '' : 'none';
    });

    menu.style.left = e.clientX + 'px';
    menu.style.top = e.clientY + 'px';
    menu.classList.add('active');

    requestAnimationFrame(() => {
      const rect = menu.getBoundingClientRect();
      if (rect.right > window.innerWidth) menu.style.left = (e.clientX - rect.width) + 'px';
      if (rect.bottom > window.innerHeight) menu.style.top = (e.clientY - rect.height) + 'px';
    });
  }

  hideContextMenu() {
    if (this.contextMenu) this.contextMenu.classList.remove('active');
    this._contextTarget = null;
  }

  handleContextAction(action, block) {
    switch (action) {
      case 'edit': {
        const tag = block.dataset.tagName;
        if (tag === 'say') this.showSayEditor(block);
        else if (tag === 'pause') this.showPauseEditor(block);
        else if (tag === 'fx') this.showFxEditor(block);
        else if (tag === 'repeat') this.showRepeatEditor(block);
        else if (tag === 'section') this.showSectionEditor(block);
        else this.focusSelectedBlockEditor();
        break;
      }
      case 'duplicate': this.duplicateBlock(block); break;
      case 'copy': this.copySelectedBlocks(); break;
      case 'cut': this.cutSelectedBlocks(); break;
      case 'paste': this.pasteClipboard(); break;
      case 'moveUp': this.moveSelectedBlock(-1); break;
      case 'moveDown': this.moveSelectedBlock(1); break;
      case 'delete': this.deleteSelectedBlocks(); break;
    }
  }

  duplicateBlock(block) {
    const node = this.blockToNode(block);
    if (!node) return;
    const clone = JSON.parse(JSON.stringify(node));
    const newBlock = this.renderNode(clone);
    if (!newBlock) return;
    block.after(newBlock);
    this.syncNestedRepeatControl(newBlock);
    this.selectSingleBlock(newBlock);
    this.onBlockChange();
  }

  render(ast) {
    this.container.innerHTML = '';
    this.clearSelection();

    if (!ast || ast.length === 0) {
      this.showEmptyState();
      this.recordHistory();
      return;
    }

    for (const node of ast) {
      const block = this.renderNode(node);
      if (block) {
        this.container.appendChild(block);
      }
    }

    this.recordHistory();
  }

  // 按结构路径（如 "2.0.1"）定位积木：顶层 .block 按序数取，嵌套逐层下钻 .repeat-drop-zone
  getBlockByPath(path) {
    if (path == null || !this.container) return null;
    const parts = String(path).split('.');
    let scope = this.container;
    let block = null;
    for (let i = 0; i < parts.length; i++) {
      const idx = parseInt(parts[i], 10);
      if (Number.isNaN(idx) || !scope) return null;
      const blocks = Array.from(scope.children).filter(el => el.classList?.contains('block'));
      block = blocks[idx] || null;
      if (!block) return null;
      if (i < parts.length - 1) scope = block.querySelector(':scope > .repeat-drop-zone');
    }
    return block;
  }

  clear() {
    this.container.innerHTML = '';
    this.showEmptyState();
  }

  showEmptyState() {
    this.container.innerHTML = `
      <div class="empty-state">
        <span class="material-icons">add_circle_outline</span>
        <p>点击上方按钮添加积木块，或切换到代码模式输入 Listext 语法</p>
      </div>
    `;
  }

  renderNode(node) {
    if (node.type === 'comment') {
      const block = document.createElement('div');
      block.className = 'block block-comment';
      block.dataset.type = 'comment';
      block.style.display = 'none';
      block._nodeData = node;
      return block;
    }

    if (node.type === 'text') {
      if (!node.content || !node.content.trim()) return null;
      const block = document.createElement('div');
      block.className = 'block block-text';
      block.dataset.type = 'text';
      block.dataset.id = this.generateId();
      block.setAttribute('draggable', 'true');
      block.innerHTML = `
        <div class="block-content">
          <span class="text-content" style="font-style:italic;color:#666;">${this.escapeHtml(node.content)}</span>
        </div>
        <button class="block-action-btn btn-delete" title="删除"><span class="material-icons">delete</span></button>
      `;
      this.attachBlockEvents(block);
      return block;
    }

    switch ((node.tagName || '').toLowerCase()) {
      case 'say': return this.renderSayBlock(node);
      case 'pause': return this.renderPauseBlock(node);
      case 'repeat': return this.renderRepeatBlock(node);
      case 'fx': return this.renderFxBlock(node);
      case 'divider': return this.renderDividerBlock(node);
      case 'section': return this.renderSectionBlock(node);
      default: return null;
    }
  }

  createBaseBlock(tagName, node) {
    const block = document.createElement('div');
    block.className = `block block-${tagName}`;
    block.dataset.tagName = tagName;
    block.dataset.id = this.generateId();
    block.setAttribute('draggable', 'true');
    block._nodeData = node;
    return block;
  }

  createBlockHeader(tagName, title, icon, hasEdit = true) {
    const header = document.createElement('div');
    header.className = 'block-header';
    header.innerHTML = `
      <div class="block-icon"><span class="material-icons">${icon}</span></div>
      <span class="block-title">${title}</span>
      <div class="block-actions">
        <button class="block-action-btn btn-play-here" title="从此处播放"><span class="material-icons">play_circle</span></button>
        <button class="block-action-btn btn-play-only" title="只播放此块"><span class="material-icons">play_circle_outline</span></button>
        ${hasEdit ? `<button class="block-action-btn btn-edit" title="编辑属性"><span class="material-icons">edit</span></button>` : ''}
        <button class="block-action-btn btn-delete" title="删除"><span class="material-icons">delete</span></button>
      </div>
    `;
    return header;
  }

  renderSayBlock(node) {
    const block = this.createBaseBlock('say', node);
    const header = this.createBlockHeader('say', '朗读', 'record_voice_over', true);
    // 头部空白条加属性区：角色 · 语速，超出时跑马灯滚动
    const attr = document.createElement('span');
    attr.className = 'block-attr';
    attr.innerHTML = '<span class="block-attr-text"></span>';
    header.insertBefore(attr, header.querySelector('.block-actions'));
    const content = document.createElement('div');
    content.className = 'block-content';
    const textarea = document.createElement('textarea');
    textarea.className = 'block-textarea';
    textarea.placeholder = '输入朗读内容...';
    textarea.rows = 2;
    textarea.value = node.content || '';
    content.appendChild(textarea);

    block._roleId = node.attrs?.role || '';
    block._rate = node.attrs?.rate ? parseFloat(node.attrs.rate) : 1.0;

    block.appendChild(header);
    block.appendChild(content);
    this.attachBlockEvents(block, textarea, 'say');
    this.updateSayAttr(block);
    return block;
  }

  getRolesSync() {
    return window.app?.tabManager?.getActiveTab()?.roles || [];
  }

  // 刷新朗读块头部属性区显示（角色 · 语速），文字超宽加跑马灯
  updateSayAttr(block) {
    const attr = block?.querySelector('.block-attr');
    const textEl = attr?.querySelector('.block-attr-text');
    if (!attr || !textEl) return;
    const roles = this.getRolesSync();
    const role = block._roleId ? roles.find(r => r.id === block._roleId) : null;
    const roleText = role ? role.name : '不使用角色';
    textEl.textContent = `${roleText} · ${(block._rate ?? 1.0)}x`;
    attr.classList.remove('block-attr-marquee');
    textEl.style.removeProperty('--attr-shift');
    requestAnimationFrame(() => {
      const shift = textEl.scrollWidth - attr.clientWidth;
      if (shift > 2) {
        textEl.style.setProperty('--attr-shift', `-${shift}px`);
        attr.classList.add('block-attr-marquee');
      }
    });
  }

  // 角色表变化后刷新所有朗读块的属性显示（角色被删则显示回落为不使用角色）
  refreshSayRoleOptions() {
    this.container?.querySelectorAll('.block[data-tag-name="say"]').forEach(b => this.updateSayAttr(b));
  }

  renderPauseBlock(node) {
    const block = this.createBaseBlock('pause', node);
    const header = this.createBlockHeader('pause', '停顿', 'timer', true);
    const duration = parseInt(node.attrs?.dur || String(LISTEXT_CONSTANTS.DEFAULT_PAUSE_DURATION), 10) || LISTEXT_CONSTANTS.DEFAULT_PAUSE_DURATION;
    block._duration = duration;

    const content = document.createElement('div');
    content.className = 'block-content';
    content.innerHTML = `<div class="silence-display" style="padding:12px;cursor:pointer;">停顿 ${duration} 秒</div>`;

    block.appendChild(header);
    block.appendChild(content);
    this.attachBlockEvents(block, null, 'pause');
    content.querySelector('.silence-display').addEventListener('dblclick', () => this.showPauseEditor(block));
    return block;
  }

  renderFxBlock(node) {
    const block = this.createBaseBlock('fx', node);
    const header = this.createBlockHeader('fx', '音效', 'music_note', true);

    block._effectId = node.attrs?.id || '';
    block._effectDuration = node.attrs?.dur ? parseInt(node.attrs.dur, 10) : null;
    block._effectFade = node.attrs?.fade ? parseInt(node.attrs.fade, 10) : null;

    const content = document.createElement('div');
    content.className = 'block-content';
    content.innerHTML = `<div class="effect-display" style="padding:12px;cursor:pointer;"><span class="effect-text">${this.describeFx(block)}</span></div>`;

    block.appendChild(header);
    block.appendChild(content);
    this.attachBlockEvents(block, null, 'fx');
    content.querySelector('.effect-display').addEventListener('dblclick', () => this.showFxEditor(block));
    return block;
  }

  renderDividerBlock(node) {
    const block = this.createBaseBlock('divider', node);
    const content = document.createElement('div');
    content.className = 'block-content';
    content.innerHTML = `<div class="divider-visual" style="height:2px;background:#e0e0e0;margin:10px 0;position:relative;"><span style="position:absolute;left:50%;top:50%;transform:translate(-50%,-50%);background:#fff;padding:0 8px;color:#999;font-size:12px;">分割线</span></div>`;
    const del = document.createElement('button');
    del.className = 'block-action-btn btn-delete';
    del.innerHTML = '<span class="material-icons">delete</span>';
    del.style.position = 'absolute'; del.style.right = '0'; del.style.top = '-8px';

    block.style.position = 'relative';
    block.appendChild(content);
    block.appendChild(del);
    this.attachBlockEvents(block);
    return block;
  }

  renderSectionBlock(node) {
    const block = this.createBaseBlock('section', node);
    const header = this.createBlockHeader('section', '分节', 'bookmark', true);
    const title = node.attrs?.title || LISTEXT_CONSTANTS.DEFAULT_SECTION_TITLE;
    block._sectionTitle = title;
    const content = document.createElement('div');
    content.className = 'block-content';
    content.innerHTML = `<div class="section-display" style="padding:10px 12px;background:#FFF8E1;border:1px solid #FFE082;border-radius:6px;cursor:pointer;">📌 ${this.escapeHtml(title)}</div>`;

    block.appendChild(header);
    block.appendChild(content);
    this.attachBlockEvents(block, null, 'section');
    content.querySelector('.section-display').addEventListener('dblclick', () => this.showSectionEditor(block));
    return block;
  }

  renderRepeatBlock(node) {
    const block = this.createBaseBlock('repeat', node);
    const count = parseInt(node.attrs?.count || String(LISTEXT_CONSTANTS.DEFAULT_REPEAT_COUNT), 10) || LISTEXT_CONSTANTS.DEFAULT_REPEAT_COUNT;
    block._repeatCount = count;
    const header = this.createBlockHeader('repeat', `重复（${count} 次）`, 'repeat', true);
    const content = document.createElement('div');
    content.className = 'block-content repeat-drop-zone';

    if (node.children && node.children.length > 0) {
      for (const child of node.children) {
        const childBlock = this.renderNode(child);
        if (childBlock) {
          content.appendChild(childBlock);
          this.syncNestedRepeatControl(childBlock);
        }
      }
    } else {
      content.innerHTML = `<div class="empty-state" style="padding:16px;"><p>拖入积木到重复体内</p></div>`;
    }

    block.appendChild(header);
    block.appendChild(content);

    this.attachBlockEvents(block, null, 'repeat');
    this.enableDropZone(content);
    return block;
  }

  // 计算积木当前的结构路径（与 getBlockByPath 互逆），供单块/从某处播放预设 node.path
  getBlockPath(block) {
    const parts = [];
    let el = block;
    while (el?.classList?.contains('block')) {
      const scope = el.parentElement;
      if (!scope) return null;
      const blocks = Array.from(scope.children).filter(c => c.classList?.contains('block'));
      const idx = blocks.indexOf(el);
      if (idx < 0) return null;
      parts.unshift(String(idx));
      el = scope.classList?.contains('repeat-drop-zone') ? scope.closest('.block') : null;
    }
    return parts.join('.');
  }

  attachBlockEvents(block, textarea = null, editType = null) {
    block.setAttribute('draggable', 'false');

    const deleteBtn = block.querySelector('.btn-delete');
    if (deleteBtn) {
      deleteBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const parent = block.parentElement;
        console.log('[动作] 删除积木:', block.dataset.tagName || block.dataset.type || '未知');
        block.remove();
        this.ensureRepeatEmptyState(parent);
        this.onBlockChange();
      });
    }

    const editBtn = block.querySelector('.btn-edit');
    if (editBtn) {
      editBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        if (editType === 'pause') this.showPauseEditor(block);
        else if (editType === 'fx') this.showFxEditor(block);
        else if (editType === 'repeat') this.showRepeatEditor(block);
        else if (editType === 'say') this.showSayEditor(block);
        else if (editType === 'section') this.showSectionEditor(block);
      });
    }

    const playOnlyBtn = block.querySelector('.btn-play-only');
    if (playOnlyBtn) {
      playOnlyBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const app = window.app;
        if (app && app.ttsRenderer) {
          const nodeData = this.blockToNode(block);
          if (nodeData) {
            nodeData.path = this.getBlockPath(block);
            const ast = [nodeData];
            app.playQueue.stop();
            app.playQueue.play(ast);
            app.updateStatus('播放当前块...');
          }
        }
      });
    }

    const playHereBtn = block.querySelector('.btn-play-here');
    if (playHereBtn) {
      playHereBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const app = window.app;
        if (app && app.ttsRenderer) {
          const allBlocks = this.collectAllBlocks();
          const idx = allBlocks.indexOf(block);
          if (idx >= 0) {
            const nodes = allBlocks.slice(idx).map(b => {
              const n = this.blockToNode(b);
              if (n) n.path = this.getBlockPath(b);
              return n;
            }).filter(Boolean);
            if (nodes.length) {
              app.playQueue.stop();
              app.playQueue.play(nodes);
              app.updateStatus(`从第 ${idx + 1} 块开始播放...`);
            }
          }
        }
      });
    }

    const headerEl = block.querySelector('.block-header');
    const dragSource = headerEl || block;

    dragSource.setAttribute('draggable', 'true');
    // 触摸屏兜底：HTML5 拖放不响应触摸，标题栏按下走指针拖拽（见 _startPointerDrag）
    dragSource.addEventListener('pointerdown', (e) => this._onBlockPointerDown(e, block));

    if (textarea) {
      textarea.setAttribute('draggable', 'false');
      textarea.style.userSelect = 'text';
      textarea.style.webkitUserSelect = 'text';
      textarea.addEventListener('input', () => this.onBlockChange());
      textarea.addEventListener('dragstart', (e) => e.preventDefault());
      textarea.addEventListener('mousedown', (e) => e.stopPropagation());
      textarea.addEventListener('pointerdown', (e) => e.stopPropagation());
      textarea.addEventListener('selectstart', (e) => e.stopPropagation());
    }

    block.addEventListener('click', (e) => {
      if (e.target.closest('textarea, input, select')) return;
      if (e.ctrlKey || e.metaKey) this.toggleBlockSelection(block);
      else this.selectSingleBlock(block);
    });

    block.addEventListener('mousedown', (e) => {
      if (e.target.closest('textarea, input, select, .block-action-btn')) return;
      if (e.button !== 0) return;
      if (e.ctrlKey || e.metaKey) return;
      if (this.selectedBlocks.size > 1 && this.selectedBlocks.has(block)) {
        this.updateMultiGroupDisplay();
      }
    });

    block.addEventListener('contextmenu', (e) => {
      if (e.target.closest('textarea, input, select')) return;
      this.showContextMenu(e, block);
    });

    dragSource.addEventListener('dragstart', (e) => {
      if (e.target.closest('.block-action-btn')) {
        e.preventDefault();
        return;
      }
      if (textarea && !e.target.closest('.block-header')) {
        e.preventDefault();
        return;
      }
      if (this.selectedBlocks.size > 1 && this.selectedBlocks.has(block)) {
        this.draggingMultiBlocks = this.getSelectedBlocksOrdered();
        this._captureDragGrab(this.draggingMultiBlocks[0], e.clientY);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', 'multi');
        if (this.multiGroupEl) {
          this.multiGroupEl.style.opacity = '0.75';
          e.dataTransfer.setDragImage(this.multiGroupEl, 50, 25);
        }
        this.draggingMultiBlocks.forEach(b => b.classList.add('dragging'));
        if (!this.placeholderEl) this.placeholderEl = this.createPlaceholder();
      } else {
        this.draggingBlock = block;
        this._captureDragGrab(block, e.clientY);
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', block.dataset.id);
        this._suppressNativeDragImage(e.dataTransfer);
        block.classList.add('dragging');
        this._showHomeSheet(block);
        if (!this.placeholderEl) this.placeholderEl = this.createPlaceholder();
      }
    });

    dragSource.addEventListener('dragend', () => {
      block.classList.remove('dragging');
      this.draggingMultiBlocks?.forEach(b => b.classList.remove('dragging'));
      this.clearPlaceholder();
      this.stopDragAutoScroll();
      if (this.multiGroupEl) {
        this.multiGroupEl._hiddenBlocks?.forEach(b => { b.style.display = ''; });
        this.multiGroupEl.remove();
        this.multiGroupEl = null;
      }
      this.draggingBlock = null;
      this.draggingMultiBlocks = null;
      this.restoreAllRepeatEmptyStates();
    });

    block.addEventListener('dragover', (e) => {
      const placement = this.getDropPlacementForBlock(block, e.clientY);
      if (!placement) return;
      e.preventDefault();
      e.stopPropagation();
      // 落点就是原位（只是把积木拎起来看看）→ 只显示贴在积木后面的占位纸
      if (this._isNoopPlacement(placement)) {
        this._currentPlacement = null;
        this.clearPlaceholder();
        this._clearDropTargetHighlight();
        this._showHomeSheet(block);
        this.handleDragAutoScroll(this.container, e.clientY);
        return;
      }
      this._hideHomeSheet();
      this._setDropTargetHighlight(placement.referenceBlock);
      if (!this.placeholderEl) this.placeholderEl = this.createPlaceholder();
      const insertBefore = placement.before ? placement.referenceBlock : placement.referenceBlock.nextSibling;
      if (insertBefore) placement.container.insertBefore(this.placeholderEl, insertBefore);
      else placement.container.appendChild(this.placeholderEl);
      this.handleDragAutoScroll(this.container, e.clientY);
    });

    block.addEventListener('drop', (e) => {
      const placement = this.getDropPlacementForBlock(block, e.clientY);
      if (!placement) return;
      const dragBlocks = this.draggingMultiBlocks || (this.draggingBlock ? [this.draggingBlock] : []);
      if (!dragBlocks.length) return;
      if (this._isNoopPlacement(placement)) {
        e.preventDefault();
        e.stopPropagation();
        this.stopDragAutoScroll();
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      this.stopDragAutoScroll();
      const oldParents = new Set();
      dragBlocks.forEach(b => oldParents.add(b.parentElement));
      const emptyState = placement.container.querySelector(':scope > .empty-state');
      if (emptyState) emptyState.remove();
      const insertBefore = placement.before ? placement.referenceBlock : placement.referenceBlock.nextSibling;
      dragBlocks.forEach(b => {
        b.style.display = '';
        placement.container.insertBefore(b, insertBefore || null);
      });
      this.clearPlaceholder();
      oldParents.forEach(p => this.ensureRepeatEmptyState(p));
      this.ensureRepeatEmptyState(placement.container);
      dragBlocks.forEach(b => this.syncNestedRepeatControl(b));
      dragBlocks.forEach(b => b.classList.remove('dragging'));
      if (this.multiGroupEl) {
        this.multiGroupEl.remove();
        this.multiGroupEl = null;
      }
      this.draggingBlock = null;
      this.draggingMultiBlocks = null;
      this.onBlockChange();
    });
  }

  // 落点等于被拖积木自己所在的位置 = 原地不动。
  // 这种情况不该显示占位框（用户只是把积木拎起来看看，不该凭空多出一个空槽）。
  _isNoopPlacement(placement) {
    if (!placement || !placement.container) return false;
    const moves = this.draggingMultiBlocks || (this.draggingBlock ? [this.draggingBlock] : []);
    if (!moves.length) return false;
    const { container, referenceBlock, before } = placement;
    const first = moves[0];
    if (!first || first.parentElement !== container) return false;
    const skipPlaceholder = (node) => {
      let n = node;
      while (n && n.nodeType === 1 && n.classList && n.classList.contains('sortable-placeholder')) n = n.nextElementSibling;
      return n;
    };
    // 参照物就是被拖的积木：插到它前面/后面都等于没动
    if (referenceBlock && moves.includes(referenceBlock)) return true;
    // 插在被拖积木紧挨着的前一个积木之后 → 还是原位
    if (!before && referenceBlock && skipPlaceholder(referenceBlock.nextElementSibling) === first) return true;
    // 插在被拖积木紧挨着的后一个积木之前 → 还是原位
    if (before && referenceBlock && skipPlaceholder(first.nextElementSibling) === referenceBlock) return true;
    // 追加到末尾，而被拖积木本来就是最后一个 → 还是原位
    if (!before && !referenceBlock && skipPlaceholder(first.nextElementSibling) === null) return true;
    return false;
  }

  // 占位符自己会占高度：它插在某个积木前面时，那块积木会被顶下去。
  // 计算落点必须用「没有占位符时」的位置，否则每次判定都基于被顶过的新位置，
  // 占位符就会在两块积木之间反复跳（用户看到的就是虚空框忽上忽下）。
  _placeholderShiftFor(el) {
    const ph = this.placeholderEl;
    if (!ph || !el || ph === el) return 0;
    if (ph.parentElement !== el.parentElement) return 0;
    const following = (ph.compareDocumentPosition(el) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
    if (!following) return 0;
    const style = getComputedStyle(ph);
    return ph.offsetHeight + (parseFloat(style.marginBottom) || 0);
  }

  getDropPlacementForBlock(targetBlock, pointerY) {
    const clientY = this._decisionY(pointerY);
    const dragBlocks = this.draggingMultiBlocks || (this.draggingBlock ? [this.draggingBlock] : []);
    if (!targetBlock) return null;
    // 从顶部工具条拖入是「新建」，此时没有正在拖动的积木（dragBlocks 为空），
    // 不能直接判空返回，否则拖到已有积木或重复块上永远算不出落点。
    if (dragBlocks.length) {
      // 悬停在被拖动的积木自身上 = 原地不动。这里返回它自己的「原位置」，
      // 让占位符跟着挪过去；以前直接 return null，占位符会留在上一次算出的位置，
      // 看起来就是「虚空框莫名跑到另一个积木的上方/下方」。
      const self = dragBlocks.find(b => b === targetBlock || b.contains(targetBlock));
      if (self) {
        const host = self.parentElement;
        if (!host) return null;
        const anchor = dragBlocks.includes(targetBlock) ? targetBlock : self;
        // 拖着的积木自己的位置 = 原地不动。占位框统一停在它下面（底面），
        // 不再按“上半/下半”翻转，否则占位框会在它上方和下方来回跳。
        return { container: host, referenceBlock: anchor, before: false };
      }
    }

    // 目标是重复块本身时：指针落在它下面的「重复体内容区」里，应当插进重复体内部，
    // 而不是算成「插到重复块旁边」（此前拖普通积木进重复块永远只能停在它外面）
    if (targetBlock.dataset.tagName === 'repeat') {
      const zone = targetBlock.querySelector(':scope > .block-content.repeat-drop-zone');
      const zr = zone?.getBoundingClientRect();
      // 占位符插在重复块前面时会把整块顶下去，这里换算成「没有占位符时」的位置再判断
      const zoneShift = this._placeholderShiftFor(targetBlock);
      // 只有指针确实落在重复体内容区的纵向范围内才算「插进重复体」，落在下方/上方仍按块外处理
      if (zone && zr && clientY >= zr.top - zoneShift && clientY <= zr.bottom - zoneShift) {
        const children = Array.from(zone.querySelectorAll(':scope > .block'));
        for (const child of children) {
          const r = child.getBoundingClientRect();
          const mid = r.top - this._placeholderShiftFor(child) + r.height / 2;
          if (clientY < mid) return { container: zone, referenceBlock: child, before: true };
        }
        return { container: zone, referenceBlock: children[children.length - 1] || null, before: false };
      }
    }

    let container = targetBlock.parentElement;
    let referenceBlock = targetBlock;
    if (!container) return null;

    if (dragBlocks.length && targetBlock.contains(dragBlocks[0])) {
      if (targetBlock.dataset.tagName !== 'repeat') return null;
      container = targetBlock.parentElement;
      referenceBlock = targetBlock;
      if (!container) return null;
    }

    const rect = referenceBlock.getBoundingClientRect();
    const stableTop = rect.top - this._placeholderShiftFor(referenceBlock);
    // 参照物是正在拖动的积木：一律按原地不动处理，占位框停在它下面
    if (dragBlocks.includes(referenceBlock)) {
      return { container, referenceBlock, before: false };
    }
    return { container, referenceBlock, before: clientY < stableTop + rect.height / 2 };
  }

  ensureMoveOutButton(block) {
    const actions = block.querySelector('.block-header .block-actions');
    if (!actions || actions.querySelector('.btn-move-out')) return;

    const btn = document.createElement('button');
    btn.className = 'block-action-btn btn-move-out';
    btn.title = '移出重复块';
    btn.innerHTML = '<span class="material-icons">format_indent_decrease</span>';
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const repeatContent = block.parentElement;
      const repeatBlock = repeatContent?.closest('.block[data-tag-name="repeat"]');
      if (!repeatBlock || !repeatBlock.parentElement) return;
      repeatBlock.after(block);
      this.syncNestedRepeatControl(block);
      this.ensureRepeatEmptyState(repeatContent);
      this.onBlockChange();
    });

    actions.insertBefore(btn, actions.firstChild);
  }

  syncNestedRepeatControl(block) {
    if (!block) return;
    const actions = block.querySelector('.block-header .block-actions');
    if (!actions) return;

    const isNested = !!block.parentElement?.classList?.contains('repeat-drop-zone');
    const existing = actions.querySelector('.btn-move-out');

    if (isNested) {
      if (!existing) this.ensureMoveOutButton(block);
    } else if (existing) {
      existing.remove();
    }
  }

  showPauseEditor(block) {
    this.openEditDialog('设置停顿时长', `
      <div class="form-group"><label>秒数</label><input id="editPauseDuration" type="number" min="1" max="300" value="${block._duration || LISTEXT_CONSTANTS.DEFAULT_PAUSE_DURATION}" /></div>
    `, () => {
      block._duration = parseInt(document.getElementById('editPauseDuration').value, 10) || LISTEXT_CONSTANTS.DEFAULT_PAUSE_DURATION;
      block.querySelector('.silence-display').textContent = `停顿 ${block._duration} 秒`;
      this.onBlockChange();
    });
  }

  async showFxEditor(block) {
    window.app?.uiManager?.showEffectDialog((effectId, duration, fade) => {
      block._effectId = effectId;
      block._effectDuration = duration;
      block._effectFade = fade;
      block.querySelector('.effect-text').textContent = this.describeFx(block);
      this.onBlockChange();
    }, block._effectId);
  }

  showRepeatEditor(block) {
    this.openEditDialog('设置重复次数', `
      <div class="form-group"><label>次数</label><input id="editRepeatCount" type="number" min="1" max="20" value="${block._repeatCount || LISTEXT_CONSTANTS.DEFAULT_REPEAT_COUNT}" /></div>
    `, () => {
      block._repeatCount = parseInt(document.getElementById('editRepeatCount').value, 10) || LISTEXT_CONSTANTS.DEFAULT_REPEAT_COUNT;
      block.querySelector('.block-title').textContent = `重复（${block._repeatCount} 次）`;
      this.onBlockChange();
    });
  }

  showSectionEditor(block) {
    this.openEditDialog('设置分节标题', `
      <div class="form-group"><label>标题</label><input id="editSectionTitle" type="text" value="${this.escapeHtml(block._sectionTitle || LISTEXT_CONSTANTS.DEFAULT_SECTION_TITLE)}" /></div>
    `, () => {
      block._sectionTitle = document.getElementById('editSectionTitle').value.trim() || LISTEXT_CONSTANTS.DEFAULT_SECTION_TITLE;
      block.querySelector('.section-display').textContent = `📌 ${block._sectionTitle}`;
      this.onBlockChange();
    });
  }

  async showSayEditor(block) {
    const roles = await this.getRoles();
    this.openEditDialog('设置朗读属性', `
      <div class="form-group"><label>角色ID（可选）</label><select id="editSayRole"><option value="">不使用角色（默认中文，其他语言可能不准确）</option>${roles.map(r => `<option value="${this.escapeHtml(r.id)}" ${r.id === (block._roleId || '') ? 'selected' : ''}>${this.escapeHtml(r.name)} (${this.escapeHtml(r.id)})</option>`).join('')}</select></div>
      <div class="form-group"><label>语速（0.5 - 2.0）</label><input id="editSayRate" type="number" min="0.5" max="2" step="0.1" value="${block._rate || 1.0}" /></div>
    `, () => {
      block._roleId = document.getElementById('editSayRole').value || '';
      block._rate = parseFloat(document.getElementById('editSayRate').value) || 1.0;
      this.updateSayAttr(block);
      this.onBlockChange();
    });
  }

  describeFx(block) {
    let text = block._effectId || '（未选择音效）';
    if (block._effectDuration) text += ` (${block._effectDuration}秒)`;
    if (block._effectFade) text += ` 淡出${block._effectFade}秒`;
    return text;
  }

  onBlockChange() {
    // 最后一个积木被删走时恢复空态指引
    if (this.container && !this.container.querySelector(':scope > .block')) {
      this.showEmptyState();
    }
    this.recordHistory();
    if (this.onChangeCallback) this.onChangeCallback();
  }

  resetHistory() {
    this.history = [];
    this.historyIndex = -1;
    this.lastSnapshot = '';
  }

  recordHistory() {
    if (this.isRestoring) return;
    const snapshot = this.parser.stringify(this.collectAST()).trim();
    if (snapshot === this.lastSnapshot) return;
    this.lastSnapshot = snapshot;
    if (this.historyIndex < this.history.length - 1) {
      this.history = this.history.slice(0, this.historyIndex + 1);
    }
    this.history.push(snapshot);
    if (this.history.length > this.maxHistory) this.history.shift();
    this.historyIndex = this.history.length - 1;
  }

  undo() {
    if (this.historyIndex <= 0) return false;
    this.historyIndex -= 1;
    this.restoreFromHistory();
    return true;
  }

  redo() {
    if (this.historyIndex >= this.history.length - 1) return false;
    this.historyIndex += 1;
    this.restoreFromHistory();
    return true;
  }

  restoreFromHistory() {
    const snapshot = this.history[this.historyIndex] || '';
    this.isRestoring = true;
    try {
      const ast = snapshot ? this.parser.parse(snapshot) : [];
      this.render(ast);
    } finally {
      this.isRestoring = false;
    }
  }

  selectSingleBlock(block) {
    this.clearSelection();
    if (block) {
      block.classList.add('selected');
      this.selectedBlocks.add(block);
    }
  }

  toggleBlockSelection(block) {
    if (!block) return;
    if (this.selectedBlocks.has(block)) {
      block.classList.remove('selected');
      this.selectedBlocks.delete(block);
    } else {
      block.classList.add('selected');
      this.selectedBlocks.add(block);
    }
  }

  clearSelection() {
    this.selectedBlocks.forEach(b => b.classList.remove('selected'));
    this.selectedBlocks.clear();
    if (this.multiGroupEl) {
      this.multiGroupEl._hiddenBlocks?.forEach(b => { b.style.display = ''; });
      this.multiGroupEl.remove();
      this.multiGroupEl = null;
    }
  }

  selectAllBlocks() {
    this.clearSelection();
    this.container.querySelectorAll(':scope > .block').forEach(block => {
      if (block.style.display === 'none') return;
      block.classList.add('selected');
      this.selectedBlocks.add(block);
    });
  }

  updateMultiGroupDisplay() {
    const selected = this.getSelectedBlocksOrdered();

    if (selected.length < 2) {
      if (this.multiGroupEl) {
        this.multiGroupEl._hiddenBlocks?.forEach(b => { b.style.display = ''; });
        this.multiGroupEl.remove();
        this.multiGroupEl = null;
      }
      return;
    }

    const firstParent = selected[0].parentElement;
    if (!selected.every(b => b.parentElement === firstParent)) return;

    if (!this.multiGroupEl) {
      this.multiGroupEl = document.createElement('div');
      this.multiGroupEl.className = 'block-multi-group';
      this.multiGroupEl.setAttribute('draggable', 'true');

      this.multiGroupEl.addEventListener('dragstart', (e) => {
        e.stopPropagation();
        this.draggingMultiBlocks = this.getSelectedBlocksOrdered();
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('text/plain', 'multi');
        this.multiGroupEl.classList.add('dragging');
        this.draggingMultiBlocks.forEach(b => b.classList.add('dragging'));
        if (!this.placeholderEl) this.placeholderEl = this.createPlaceholder();
      });

      this.multiGroupEl.addEventListener('dragend', () => {
        this.multiGroupEl.classList.remove('dragging');
        this.draggingMultiBlocks?.forEach(b => b.classList.remove('dragging'));
        this.clearPlaceholder();
        this.stopDragAutoScroll();
        this.draggingMultiBlocks = null;
        this.restoreAllRepeatEmptyStates();
      });

      this.multiGroupEl.addEventListener('click', (e) => {
        e.stopPropagation();
        this.clearSelection();
      });
    }

    firstParent.insertBefore(this.multiGroupEl, selected[0]);

    if (this.multiGroupEl._hiddenBlocks) {
      this.multiGroupEl._hiddenBlocks.forEach(b => { b.style.display = ''; });
    }
    selected.forEach(b => { b.style.display = 'none'; });
    this.multiGroupEl._hiddenBlocks = selected;

    this.multiGroupEl.innerHTML = `
      <span class="material-icons">widgets</span>
      <span class="block-multi-group-text">已选择 <span class="block-multi-group-count">${selected.length}</span> 个积木，拖动以移动</span>
    `;
  }

  getSelectedBlocksOrdered() {
    const list = Array.from(this.selectedBlocks);
    return list.sort((a, b) => {
      if (a === b) return 0;
      const pos = a.compareDocumentPosition(b);
      if (pos & Node.DOCUMENT_POSITION_PRECEDING) return 1;
      if (pos & Node.DOCUMENT_POSITION_FOLLOWING) return -1;
      return 0;
    });
  }

  copySelectedBlocks() {
    const selected = this.getSelectedBlocksOrdered();
    if (!selected.length) return;
    const nodes = selected.map(block => this.blockToNode(block)).filter(Boolean);
    if (!nodes.length) return;
    this.clipboard = nodes;
  }

  cutSelectedBlocks() {
    this.copySelectedBlocks();
    this.deleteSelectedBlocks();
  }

  deleteSelectedBlocks() {
    const selected = this.getSelectedBlocksOrdered();
    if (!selected.length) return;
    selected.forEach(block => {
      const parent = block.parentElement;
      block.remove();
      this.ensureRepeatEmptyState(parent);
    });
    this.clearSelection();
    this.onBlockChange();
  }

  pasteClipboard() {
    if (!this.clipboard || !this.clipboard.length) return;
    const { container, after } = this.getPasteTarget();
    if (!container) return;

    const emptyState = container.querySelector?.(':scope > .empty-state');
    if (emptyState) emptyState.remove();

    let insertAfter = after;
    this.clipboard.forEach(node => {
      const clone = JSON.parse(JSON.stringify(node));
      const block = this.renderNode(clone);
      if (!block) return;
      if (insertAfter && insertAfter.parentElement === container) insertAfter.after(block);
      else container.appendChild(block);
      this.syncNestedRepeatControl(block);
      insertAfter = block;
    });

    if (insertAfter) this.selectSingleBlock(insertAfter);
    this.onBlockChange();
  }

  getPasteTarget() {
    const selected = this.getSelectedBlocksOrdered();
    if (!selected.length) return { container: this.container, after: null };
    const last = selected[selected.length - 1];
    return { container: last.parentElement || this.container, after: last };
  }

  collectAST() {
    const ast = [];
    const topLevelBlocks = this.container.querySelectorAll(':scope > .block');
    topLevelBlocks.forEach(block => {
      const node = this.blockToNode(block);
      if (node) ast.push(node);
    });
    return ast;
  }

  collectAllBlocks() {
    const all = [];
    const walk = (container) => {
      container.querySelectorAll(':scope > .block').forEach(block => {
        if (block._nodeData) all.push(block);
        if (block.dataset.tagName === 'repeat') {
          const inner = block.querySelector('.block-content');
          if (inner) walk(inner);
        }
      });
    };
    walk(this.container);
    return all;
  }

  blockToNode(block) {
    if (block.dataset.type === 'comment') return block._nodeData || { type: 'comment', content: '' };
    if (block.dataset.type === 'text') {
      const textSpan = block.querySelector('.text-content');
      return { type: 'text', content: textSpan ? textSpan.textContent : '' };
    }

    const tagName = block.dataset.tagName;

    if (tagName === 'repeat') {
      const contentContainer = block.querySelector('.block-content');
      const children = [];
      contentContainer.querySelectorAll(':scope > .block').forEach(childBlock => {
        const childNode = this.blockToNode(childBlock);
        if (childNode) children.push(childNode);
      });
      const attrs = {};
      if (block._repeatCount && block._repeatCount !== 2) attrs.count = String(block._repeatCount);
      return {
        type: 'element', tagName: 'repeat', attrs, children, content: '',
        definition: this.parser.tagDefinitions.repeat
      };
    }

    if (tagName === 'pause') {
      return {
        type: 'element', tagName: 'pause', attrs: { dur: String(block._duration || LISTEXT_CONSTANTS.DEFAULT_PAUSE_DURATION) }, children: [], content: '',
        definition: this.parser.tagDefinitions.pause, uiId: block.dataset.id
      };
    }

    if (tagName === 'fx') {
      const attrs = {};
      if (block._effectId) attrs.id = block._effectId;
      if (block._effectDuration) attrs.dur = String(block._effectDuration);
      if (block._effectFade) attrs.fade = String(block._effectFade);
      return {
        type: 'element', tagName: 'fx', attrs, children: [], content: '',
        definition: this.parser.tagDefinitions.fx, uiId: block.dataset.id
      };
    }

    if (tagName === 'divider') {
      return {
        type: 'element', tagName: 'divider', attrs: {}, children: [], content: '',
        definition: this.parser.tagDefinitions.divider, uiId: block.dataset.id
      };
    }

    if (tagName === 'section') {
      return {
        type: 'element', tagName: 'section', attrs: { title: block._sectionTitle || LISTEXT_CONSTANTS.DEFAULT_SECTION_TITLE }, children: [], content: '',
        definition: this.parser.tagDefinitions.section, uiId: block.dataset.id
      };
    }

    if (tagName === 'say') {
      const textarea = block.querySelector('textarea');
      const content = textarea ? textarea.value.trim() : '';
      const attrs = {};
      if (block._roleId) attrs.role = block._roleId;
      if (block._rate && block._rate !== 1.0) attrs.rate = String(block._rate);
      return {
        type: 'element', tagName: 'say', attrs, children: [], content,
        definition: this.parser.tagDefinitions.say, uiId: block.dataset.id
      };
    }

    return null;
  }

  addBlock(tagName, options = {}) {
    const node = {
      type: 'element',
      tagName,
      attrs: options.attrs || {},
      children: [],
      content: '',
      definition: this.parser.tagDefinitions[tagName]
    };

    if (tagName === 'pause') {
      node.attrs = { dur: String(options.duration || LISTEXT_CONSTANTS.DEFAULT_PAUSE_DURATION) };
    } else if (tagName === 'fx') {
      node.attrs = {};
      if (options.effectId) node.attrs.id = options.effectId;
      if (options.duration) node.attrs.dur = String(options.duration);
      if (options.fade) node.attrs.fade = String(options.fade);
    } else if (tagName === 'repeat') {
      if (options.repeatCount && options.repeatCount !== 2) node.attrs = { count: String(options.repeatCount) };
    } else if (tagName === 'say') {
      if (options.roleId) node.attrs.role = options.roleId;
      if (options.rate) node.attrs.rate = String(options.rate);
    } else if (tagName === 'section') {
      node.attrs = { title: options.title || LISTEXT_CONSTANTS.DEFAULT_SECTION_TITLE };
    }

    const block = this.renderNode(node);
    if (block) {
      const emptyState = this.container.querySelector('.empty-state');
      if (emptyState) emptyState.remove();

      const ref = this.getInsertTarget(options.insertBefore);
      if (ref) {
        ref.parentNode.insertBefore(block, options.insertBefore ? ref : ref.nextSibling);
      } else {
        this.container.appendChild(block);
      }

      const textarea = block.querySelector('textarea');
      if (textarea) textarea.focus();

      this.selectSingleBlock(block);
      block.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      console.log('[动作] 添加积木:', tagName);
      this.onBlockChange();
    }

    return block;
  }

  getInsertTarget(insertBefore) {
    const selected = this.getPrimarySelectedBlock();
    if (!selected) return null;
    if (selected.parentElement !== this.container) return null;
    return selected;
  }

  onChange(callback) {
    this.onChangeCallback = callback;
  }

  enableDropZone(container) {
    container.addEventListener('dragover', (e) => {
      const hasDrag = this.draggingBlock || this.draggingMultiBlocks;
      if (!hasDrag) return;
      const dragBlocks = this.draggingMultiBlocks || [this.draggingBlock];
      if (dragBlocks.some(b => container === b || b.contains(container))) return;
      e.preventDefault();
      e.stopPropagation();
      const children = Array.from(container.querySelectorAll(':scope > .block'));
      const decisionY = this._decisionY(e.clientY);
      let insertBefore = null;
      for (const child of children) {
        const rect = child.getBoundingClientRect();
        const mid = rect.top - this._placeholderShiftFor(child) + rect.height / 2;
        if (decisionY < mid) {
          insertBefore = child;
          break;
        }
      }
      // 参照物是正在拖动的积木：一律放到它后面（占位框停在它底面）
      if (insertBefore && dragBlocks.includes(insertBefore)) {
        insertBefore = insertBefore.nextSibling;
        while (insertBefore && insertBefore.nodeType === 1 && insertBefore.classList?.contains('sortable-placeholder')) {
          insertBefore = insertBefore.nextSibling;
        }
      }
      // 落点就是原位（只是把积木拎起来看看）→ 不画占位框
      const firstMove = dragBlocks[0];
      const skipPh = (node) => {
        let n = node;
        while (n && n.nodeType === 1 && n.classList && n.classList.contains('sortable-placeholder')) n = n.nextElementSibling;
        return n;
      };
      const isNoop = firstMove && firstMove.parentElement === container && (
        insertBefore === firstMove ||
        skipPh(firstMove.nextElementSibling) === insertBefore ||
        (!insertBefore && skipPh(firstMove.nextElementSibling) === null)
      );
      if (isNoop) {
        this._currentPlacement = null;
        this.clearPlaceholder();
        this._clearDropTargetHighlight();
        this._showHomeSheet(dragBlocks[0]);
        this.handleDragAutoScroll(container, e.clientY);
        return;
      }
      this._hideHomeSheet();
      this._setDropTargetHighlight(insertBefore ? insertBefore.previousElementSibling : container.lastElementChild);
      if (!this.placeholderEl) this.placeholderEl = this.createPlaceholder();
      if (insertBefore) {
        if (this.placeholderEl.parentElement !== container || this.placeholderEl.nextSibling !== insertBefore) {
          container.insertBefore(this.placeholderEl, insertBefore);
        }
      } else if (this.placeholderEl.parentElement !== container || this.placeholderEl.nextSibling !== null) {
        container.appendChild(this.placeholderEl);
      }
      this.handleDragAutoScroll(container, e.clientY);
    });

    container.addEventListener('drop', (e) => {
      const dragBlocks = this.draggingMultiBlocks || (this.draggingBlock ? [this.draggingBlock] : []);
      if (!dragBlocks.length || !this.placeholderEl) return;
      if (dragBlocks.some(b => container === b || b.contains(container))) return;
      e.preventDefault();
      e.stopPropagation();
      this.stopDragAutoScroll();

      const emptyState = container.querySelector(':scope > .empty-state');
      if (emptyState) emptyState.remove();

      const oldParents = new Set();
      dragBlocks.forEach(b => oldParents.add(b.parentElement));
      dragBlocks.forEach(b => {
        b.style.display = '';
        container.insertBefore(b, this.placeholderEl);
      });
      this.clearPlaceholder();
      oldParents.forEach(p => this.ensureRepeatEmptyState(p));
      this.ensureRepeatEmptyState(container);
      dragBlocks.forEach(b => this.syncNestedRepeatControl(b));
      dragBlocks.forEach(b => b.classList.remove('dragging'));
      if (this.multiGroupEl) {
        this.multiGroupEl.remove();
        this.multiGroupEl = null;
      }
      this.draggingBlock = null;
      this.draggingMultiBlocks = null;
      this.onBlockChange();
    });
  }

  handleDragAutoScroll(container, clientY) {
    this.stopDragAutoScroll();
    const rect = container.getBoundingClientRect();
    const scrollZone = 120;
    let speed = 0;

    if (clientY > rect.bottom - scrollZone) {
      const ratio = Math.min(1, (clientY - (rect.bottom - scrollZone)) / scrollZone);
      speed = 3 + 22 * Math.pow(ratio, 1.8);
    } else if (clientY < rect.top + scrollZone) {
      const ratio = Math.min(1, ((rect.top + scrollZone) - clientY) / scrollZone);
      speed = -(3 + 22 * Math.pow(ratio, 1.8));
    }

    if (speed === 0) return;

    const step = () => {
      container.scrollTop += speed;
      this._dragScrollTimer = requestAnimationFrame(step);
    };
    this._dragScrollTimer = requestAnimationFrame(step);
  }

  stopDragAutoScroll() {
    if (this._dragScrollTimer) {
      cancelAnimationFrame(this._dragScrollTimer);
      this._dragScrollTimer = null;
    }
  }

  ensureRepeatEmptyState(container) {
    if (!container || !container.classList?.contains('repeat-drop-zone')) return;
    const hasBlocks = container.querySelector(':scope > .block');
    const empty = container.querySelector(':scope > .empty-state');
    if (!hasBlocks && !empty) {
      const el = document.createElement('div');
      el.className = 'empty-state';
      el.style.padding = '16px';
      el.innerHTML = '<p>拖入积木到重复体内</p>';
      container.appendChild(el);
    }
    if (hasBlocks && empty) empty.remove();
  }

  restoreAllRepeatEmptyStates() {
    this.container.querySelectorAll('.repeat-drop-zone').forEach(z => this.ensureRepeatEmptyState(z));
  }

  createPlaceholder() {
    const el = document.createElement('div');
    el.className = 'sortable-placeholder';
    return el;
  }

  // 「原位占位纸」：贴在正在拖动的积木几何位置后面，不参与排版。
  // 用户把积木拎起来但没打算移动时，看到的就是这张纸的边缘，而不会多出一个空槽。
  _positionHomeSheet(block) {
    if (!block || !this._homeSheet) return;
    const host = block.parentElement;
    if (!host) return;
    if (this._homeSheet.parentElement !== host) host.appendChild(this._homeSheet);
    const hostRect = host.getBoundingClientRect();
    const r = block.getBoundingClientRect();
    // 比积木略大一圈，露出来的虚线边就是「压在下面那张纸」的轮廓
    const PAD = 6;
    this._homeSheet.style.left = (r.left - hostRect.left - PAD + host.scrollLeft) + 'px';
    this._homeSheet.style.top = (r.top - hostRect.top - PAD + host.scrollTop) + 'px';
    this._homeSheet.style.width = (r.width + PAD * 2) + 'px';
    this._homeSheet.style.height = (r.height + PAD * 2) + 'px';
  }

  // 关掉浏览器原生拖影：它是一张跟着鼠标的积木快照，会盖住下面的积木，
  // 让人以为「可以把积木摞到别人头上」。拖动反馈改由占位纸 + 落点槽位承担。
  // 记录「抓在积木的哪个位置」：拖动时用它还原出这块积木的虚拟位置，
  // 落点判断改用「虚拟积木的中心」，于是「把它盖到下一块身上」就等于交换。
  _captureDragGrab(block, clientY) {
    if (!block) return;
    const r = block.getBoundingClientRect();
    let grabY = Number(clientY);
    // 拿不到有效坐标（合成事件 / 异常值）就按「抓在积木中线」处理
    if (!Number.isFinite(grabY) || grabY < r.top || grabY > r.bottom) grabY = r.top + r.height / 2;
    this._dragGrab = { offsetY: grabY - r.top, height: r.height };
  }

  // 落点判断用的 Y：拖动积木时用它的虚拟中心，其它情况（从工具条新建）用指针本身
  _decisionY(clientY) {
    const g = this._dragGrab;
    if (!g) return clientY;
    return clientY - g.offsetY + g.height / 2;
  }

  _suppressNativeDragImage(dataTransfer) {
    if (!dataTransfer) return;
    try {
      // 必须用「已挂在文档里」的透明元素：data URI 图片在调用时往往还没解码完，
      // 宽高为 0，Chromium 会退回默认拖影，等于没关掉。
      if (!this._blankDragImage) {
        const el = document.createElement('div');
        el.className = 'drag-blank-image';
        document.body.appendChild(el);
        this._blankDragImage = el;
      }
      dataTransfer.setDragImage(this._blankDragImage, 0, 0);
    } catch (e) { /* 不支持就算了 */ }
  }

  // 高亮「会被换下去」的那块积木，让用户知道松手后谁跟谁换位
  _setDropTargetHighlight(block) {
    if (this._dropTargetBlock === block) return;
    if (this._dropTargetBlock) this._dropTargetBlock.classList.remove('drop-target');
    this._dropTargetBlock = block || null;
    if (this._dropTargetBlock) this._dropTargetBlock.classList.add('drop-target');
  }

  _clearDropTargetHighlight() {
    if (this._dropTargetBlock) this._dropTargetBlock.classList.remove('drop-target');
    this._dropTargetBlock = null;
  }

  _showHomeSheet(block) {
    const target = block || (this.draggingMultiBlocks && this.draggingMultiBlocks[0]) || this.draggingBlock;
    if (!target) return;
    if (!this._homeSheet) {
      this._homeSheet = document.createElement('div');
      this._homeSheet.className = 'drag-home-sheet';
    }
    this._positionHomeSheet(target);
    this._homeSheet.style.display = '';
  }

  _hideHomeSheet() {
    if (this._homeSheet && this._homeSheet.parentElement) this._homeSheet.parentElement.removeChild(this._homeSheet);
    this._homeSheet = null;
  }

  // 清理拖拽残留：占位符 / dragging 样式 / 重复块空提示
  _cleanupDragLeftovers() {
    this.clearPlaceholder();
    this._hideHomeSheet();
    this._clearDropTargetHighlight();
    this._dragGrab = null;
    this.stopDragAutoScroll();
    this.container?.querySelectorAll('.block.dragging').forEach(b => b.classList.remove('dragging'));
    if (this.multiGroupEl) {
      this.multiGroupEl._hiddenBlocks?.forEach(b => { b.style.display = ''; });
      this.multiGroupEl.remove();
      this.multiGroupEl = null;
    }
    this.draggingBlock = null;
    this.draggingMultiBlocks = null;
    this.container?.classList.remove('pointer-dragging');
    this.restoreAllRepeatEmptyStates();
  }

  clearPlaceholder() {
    if (this.placeholderEl?.parentElement) this.placeholderEl.parentElement.removeChild(this.placeholderEl);
    this.placeholderEl = null;
  }

  async getRoles() {
    if (window.electronAPI) {
      try {
        const data = await window.electronAPI.getProjectData();
        return data?.roles || [];
      } catch (e) { console.error('getRoles failed:', e); }
    }
    return [];
  }

  getSections() {
    const list = [];
    this.container.querySelectorAll('.block[data-tag-name="section"]').forEach(block => {
      list.push({ id: block.dataset.id, title: block._sectionTitle || LISTEXT_CONSTANTS.DEFAULT_SECTION_TITLE });
    });
    return list;
  }

  scrollToBlockId(blockId) {
    if (!blockId) return;
    const target = this.container.querySelector(`.block[data-id="${blockId}"]`);
    if (!target) return;

    const containerRect = this.container.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const top = this.container.scrollTop + (targetRect.top - containerRect.top) - (this.container.clientHeight / 2) + (targetRect.height / 2);
    this.container.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });

    target.classList.add('selected');
    setTimeout(() => {
      if (!this.selectedBlocks.has(target)) target.classList.remove('selected');
    }, 1200);
  }

  // ================= 查找替换（WPS 风格） =================
  // 返回按文档顺序排列的匹配列表：[{ block, type: 'say'|'section', text, start, end }]
  // 全角 ASCII（！-～）折成半角、全角空格折成普通空格；长度 1:1，匹配偏移可直接复用
  _foldFullWidth(text) {
    return String(text || '')
      .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
      .replace(/\u3000/g, ' ');
  }

  findMatches(keyword, opts = {}) {
    const q = String(keyword ?? '');
    if (!q) return [];
    const caseSensitive = opts.caseSensitive === true;
    const inSay = opts.say !== false;
    const inSection = opts.section !== false;
    // 不勾「区分全/半角」时把全角折半角再比较（默认不区分）
    const fold = (s) => (opts.distinguishWidth === true ? String(s ?? '') : this._foldFullWidth(s));
    const needle = caseSensitive ? fold(q) : fold(q).toLowerCase();
    const out = [];
    const collect = (block, type, text) => {
      const hay = caseSensitive ? fold(text) : fold(text).toLowerCase();
      let from = 0;
      while (from <= hay.length) {
        const idx = hay.indexOf(needle, from);
        if (idx < 0) break;
        out.push({ block, type, text, start: idx, end: idx + q.length });
        from = idx + Math.max(1, q.length);
      }
    };
    this.container.querySelectorAll('.block').forEach(block => {
      const tag = block.dataset.tagName;
      if (tag === 'section') {
        if (inSection) collect(block, 'section', block._sectionTitle || '');
        return;
      }
      if (!inSay) return;
      const ta = block.querySelector(':scope > .block-content textarea');
      if (ta) collect(block, 'say', ta.value || '');
    });
    return out;
  }

  // 定位某处匹配：滚动到积木、选中；朗读块还会在文本框里选中该片段
  focusSearchMatch(match) {
    if (!match?.block) return;
    this.scrollToBlockId(match.block.dataset.id);
    if (match.type === 'say') {
      const ta = match.block.querySelector(':scope > .block-content textarea');
      if (ta) {
        try {
          ta.focus({ preventScroll: true });
          ta.setSelectionRange(match.start, match.end);
        } catch { /* 忽略选区失败 */ }
      }
    } else {
      this.selectSingleBlock(match.block);
    }
  }

  // 替换单处匹配；文本在使用者点击前被改过则放弃（返回 false）
  replaceSearchMatch(match, replacement) {
    if (!match?.block) return false;
    const rep = String(replacement ?? '');
    if (match.type === 'say') {
      const ta = match.block.querySelector('textarea');
      if (!ta) return false;
      const text = ta.value || '';
      if (text.slice(match.start, match.end) !== match.text.slice(match.start, match.end)) return false;
      ta.value = text.slice(0, match.start) + rep + text.slice(match.end);
      ta.dispatchEvent(new Event('input', { bubbles: true }));
      return true;
    }
    const title = match.block._sectionTitle || '';
    if (title.slice(match.start, match.end) !== match.text.slice(match.start, match.end)) return false;
    this.setSectionTitle(match.block, title.slice(0, match.start) + rep + title.slice(match.end));
    return true;
  }

  // 全部替换：按块从后往前替换，保证偏移不串位
  replaceAllSearch(keyword, replacement, opts = {}) {
    const matches = this.findMatches(keyword, opts);
    if (!matches.length) return 0;
    const rep = String(replacement ?? '');
    const byBlock = new Map();
    for (const m of matches) {
      if (!byBlock.has(m.block)) byBlock.set(m.block, []);
      byBlock.get(m.block).push(m);
    }
    let count = 0;
    for (const [block, list] of byBlock) {
      if (list[0].type === 'say') {
        const ta = block.querySelector(':scope > .block-content textarea');
        if (!ta) continue;
        let text = ta.value || '';
        for (const m of list.slice().sort((a, b) => b.start - a.start)) {
          text = text.slice(0, m.start) + rep + text.slice(m.end);
          count++;
        }
        ta.value = text;
        ta.dispatchEvent(new Event('input', { bubbles: true }));
      } else {
        let title = block._sectionTitle || '';
        for (const m of list.slice().sort((a, b) => b.start - a.start)) {
          title = title.slice(0, m.start) + rep + title.slice(m.end);
          count++;
        }
        this.setSectionTitle(block, title);
      }
    }
    if (count) this.onBlockChange();
    return count;
  }

  setSectionTitle(block, title) {
    if (!block) return;
    const value = String(title ?? '').trim() || LISTEXT_CONSTANTS.DEFAULT_SECTION_TITLE;
    block._sectionTitle = value;
    const display = block.querySelector('.section-display');
    if (display) display.textContent = `📌 ${value}`;
  }

  // ================= 查找高亮：积木描边 + 文本内高亮 =================
  // 朗读块是 textarea（没法给文字上色），所以用同尺寸的透明文字叠层放在它下面，
  // 在叠层里用 <mark> 画出命中背景；分节块直接把标题重绘成带 <mark> 的 HTML。
  _findEsc(text) {
    return this.escapeHtml(text);
  }

  _findMarkHtml(text, matches, current) {
    let html = '';
    let pos = 0;
    for (const m of matches) {
      const start = Math.max(pos, m.start);
      if (start > m.end) continue;
      html += this._findEsc(text.slice(pos, start));
      const isCurrent = current && m.block === current.block && m.start === current.start;
      html += `<mark class="find-mark${isCurrent ? ' find-mark-current' : ''}">${this._findEsc(text.slice(start, m.end))}</mark>`;
      pos = m.end;
    }
    html += this._findEsc(text.slice(pos));
    return html;
  }

  _layoutSayLayer(block) {
    const content = block.querySelector(':scope > .block-content');
    const ta = content?.querySelector(':scope > textarea');
    const layer = content?.querySelector(':scope > .say-find-layer');
    if (!ta || !layer) return;
    const cs = getComputedStyle(ta);
    const cr = content.getBoundingClientRect();
    const tr = ta.getBoundingClientRect();
    Object.assign(layer.style, {
      left: (tr.left - cr.left + content.scrollLeft) + 'px',
      top: (tr.top - cr.top + content.scrollTop) + 'px',
      width: ta.clientWidth + 'px',
      height: ta.clientHeight + 'px',
      padding: cs.padding,
      border: '0',
      borderRadius: cs.borderRadius,
      fontFamily: cs.fontFamily,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      lineHeight: cs.lineHeight,
      letterSpacing: cs.letterSpacing,
      boxSizing: 'border-box'
    });
    layer.scrollTop = ta.scrollTop;
  }

  _ensureSayLayer(block) {
    const content = block.querySelector(':scope > .block-content');
    const ta = content?.querySelector(':scope > textarea');
    if (!content || !ta) return null;
    let layer = content.querySelector(':scope > .say-find-layer');
    if (!layer) {
      layer = document.createElement('div');
      layer.className = 'say-find-layer';
      content.classList.add('has-find-layer');
      content.insertBefore(layer, content.firstChild);
      layer._ta = ta;
      layer._syncScroll = () => { layer.scrollTop = ta.scrollTop; };
      ta.addEventListener('scroll', layer._syncScroll);
      if (typeof ResizeObserver !== 'undefined') {
        layer._resizeObserver = new ResizeObserver(() => this._layoutSayLayer(block));
        layer._resizeObserver.observe(ta);
      }
    }
    this._layoutSayLayer(block);
    return layer;
  }

  _renderSayFindMarks(block, matches, current) {
    const layer = this._ensureSayLayer(block);
    if (!layer) return false;
    const text = layer._ta?.value || '';
    layer.innerHTML = this._findMarkHtml(text, matches, current);
    this._layoutSayLayer(block);
    return true;
  }

  _renderSectionFindMarks(block, matches, current) {
    const display = block.querySelector(':scope > .block-content > .section-display');
    if (!display) return false;
    const title = block._sectionTitle || '';
    display.innerHTML = '📌 ' + this._findMarkHtml(title, matches, current);
    return true;
  }

  highlightFindMatches(matches, current = null) {
    this.clearFindHighlights();
    const byBlock = new Map();
    for (const m of matches || []) {
      if (!byBlock.has(m.block)) byBlock.set(m.block, []);
      byBlock.get(m.block).push(m);
    }
    const blocks = [];
    for (const [block, list] of byBlock) {
      block.classList.add('find-hit');
      blocks.push(block);
      this._renderSayFindMarks(block, list, current) || this._renderSectionFindMarks(block, list, current);
    }
    this._findHitBlocks = blocks;
    if (current?.block) {
      current.block.classList.add('find-current');
      this.scrollToBlockId(current.block.dataset.id);
      // 让当前命中在文本框里也尽量滚到可视区中部
      const ta = current.block.querySelector(':scope > .block-content > textarea');
      if (ta) {
        const line = (ta.value.slice(0, current.start).match(/\n/g) || []).length;
        const lh = parseFloat(getComputedStyle(ta).lineHeight) || 20;
        ta.scrollTop = Math.max(0, line * lh - ta.clientHeight / 2 + lh);
        ta.dispatchEvent(new Event('scroll'));
      }
    }
  }

  clearFindHighlights() {
    (this._findHitBlocks || []).forEach(b => b.classList.remove('find-hit', 'find-current'));
    this._findHitBlocks = null;
    this.container.querySelectorAll('.say-find-layer').forEach(layer => {
      if (layer._resizeObserver) layer._resizeObserver.disconnect();
      if (layer._ta && layer._syncScroll) layer._ta.removeEventListener('scroll', layer._syncScroll);
      layer.remove();
      layer.parentElement?.classList.remove('has-find-layer');
    });
    this.container.querySelectorAll('.block-content.has-find-layer').forEach(el => el.classList.remove('has-find-layer'));
    this.container.querySelectorAll('.block[data-tag-name="section"]').forEach(block => {
      const display = block.querySelector(':scope > .block-content > .section-display');
      if (display) display.textContent = '📌 ' + (block._sectionTitle || '');
    });
  }

  // ================= 字数统计 =================
  // 多语言统计：中日韩按字符数，拉丁/其他文字按单词数
  // 汉字（含扩展A/兼容区）、日文假名、韩文、拉丁字母（含 é/ü 等重音）、其他文字（西里尔/希腊/阿拉伯/泰文等）
  _textStats(text, acc) {
    const s = String(text || '');
    acc.chars += s.length;
    acc.charsNoSpace += s.replace(/\s/g, '').length;
    const CN = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3007]/;
    const KANA = /[\u3040-\u30FF\u31F0-\u31FF\uFF66-\uFF9D]/;
    const HANGUL = /[\u1100-\u11FF\u3130-\u318F\uAC00-\uD7AF]/;
    const LATIN = /[A-Za-z\u00C0-\u024F\u1E00-\u1EFF]/;
    for (const run of (s.match(/\p{L}+/gu) || [])) {
      const chars = [...run];
      if (chars.every(ch => CN.test(ch))) { acc.chinese += chars.length; continue; }
      if (chars.every(ch => KANA.test(ch))) { acc.kana += chars.length; continue; }
      if (chars.every(ch => HANGUL.test(ch))) { acc.hangul += chars.length; continue; }
      if (chars.every(ch => LATIN.test(ch))) { acc.latinWords += 1; continue; }
      // 混合文字串（如 "第II章"、中英混写）：拉丁/其他文字按单词、中日韩按字符
      let inLatinWord = false;
      let inOtherWord = false;
      for (const ch of chars) {
        if (LATIN.test(ch)) {
          if (inOtherWord) { acc.otherWords += 1; inOtherWord = false; }
          inLatinWord = true;
          continue;
        }
        if (inLatinWord) { acc.latinWords += 1; inLatinWord = false; }
        if (CN.test(ch)) { if (inOtherWord) { acc.otherWords += 1; inOtherWord = false; } acc.chinese += 1; }
        else if (KANA.test(ch)) { if (inOtherWord) { acc.otherWords += 1; inOtherWord = false; } acc.kana += 1; }
        else if (HANGUL.test(ch)) { if (inOtherWord) { acc.otherWords += 1; inOtherWord = false; } acc.hangul += 1; }
        else inOtherWord = true;
      }
      if (inLatinWord) acc.latinWords += 1;
      if (inOtherWord) acc.otherWords += 1;
    }
    acc.numbers += (s.match(/\d+(?:[.,]\d+)*/g) || []).length;
    acc.punctuation += (s.match(/[\p{P}\p{S}]/gu) || []).length;
    return acc;
  }

  getDocumentStats() {
    const content = window.app?.getContent?.() || '';
    let ast = [];
    try { ast = this.parser.parse(content) || []; } catch { ast = []; }
    const acc = {
      chars: 0, charsNoSpace: 0, chinese: 0, kana: 0, hangul: 0, otherWords: 0,
      latinWords: 0, numbers: 0, punctuation: 0,
      blocks: { say: 0, pause: 0, repeat: 0, section: 0, fx: 0, divider: 0 }, blocksTotal: 0
    };
    const walk = (nodes, factor) => {
      for (const node of nodes || []) {
        if (!node || node.type !== 'element') continue;
        const attrs = node.attrs || {};
        const tag = node.tagName;
        if (acc.blocks[tag] !== undefined) acc.blocks[tag]++;
        acc.blocksTotal++;
        if (tag === 'say') {
          this._textStats(node.content || '', acc);
        } else if (tag === 'section') {
          this._textStats(attrs.title || '', acc);
        } else if (tag === 'repeat') {
          const count = Math.max(1, parseInt(attrs.count, 10) || LISTEXT_CONSTANTS.DEFAULT_REPEAT_COUNT);
          walk(node.children, factor * count);
        }
      }
    };
    walk(ast, 1);
    // 字数 = 中日韩字符 + 拉丁/其他语言单词 + 数字串（与 WPS/Word 的统计口径一致）
    acc.wordCount = acc.chinese + acc.kana + acc.hangul + acc.latinWords + acc.otherWords + acc.numbers;
    acc.roles = (window.app?.tabManager?.getActiveTab()?.roles || []).length;
    return acc;
  }

  getTopLevelBlocks() {
    return Array.from(this.container.querySelectorAll(':scope > .block'));
  }

  getPrimarySelectedBlock() {
    const ordered = this.getSelectedBlocksOrdered();
    return ordered.length ? ordered[0] : null;
  }

  selectNextBlock() {
    const blocks = this.getTopLevelBlocks();
    if (!blocks.length) return;
    const current = this.getPrimarySelectedBlock();
    if (!current) {
      this.selectSingleBlock(blocks[0]);
      return;
    }
    const idx = blocks.indexOf(current);
    const next = blocks[Math.min(blocks.length - 1, idx + 1)];
    if (next) this.selectSingleBlock(next);
  }

  selectPrevBlock() {
    const blocks = this.getTopLevelBlocks();
    if (!blocks.length) return;
    const current = this.getPrimarySelectedBlock();
    if (!current) {
      this.selectSingleBlock(blocks[0]);
      return;
    }
    const idx = blocks.indexOf(current);
    const prev = blocks[Math.max(0, idx - 1)];
    if (prev) this.selectSingleBlock(prev);
  }

  moveSelectedBlock(offset) {
    const block = this.getPrimarySelectedBlock();
    if (!block || !offset) return;
    const parent = block.parentElement;
    if (!parent) return;
    const siblings = Array.from(parent.querySelectorAll(':scope > .block'));
    const idx = siblings.indexOf(block);
    if (idx < 0) return;
    const targetIdx = idx + offset;
    if (targetIdx < 0 || targetIdx >= siblings.length) return;

    if (offset < 0) {
      parent.insertBefore(block, siblings[targetIdx]);
    } else {
      const ref = siblings[targetIdx].nextSibling;
      parent.insertBefore(block, ref);
    }

    this.selectSingleBlock(block);
    this.onBlockChange();
  }

  focusSelectedBlockEditor() {
    const block = this.getPrimarySelectedBlock();
    if (!block) return;
    const textarea = block.querySelector('textarea');
    if (textarea) {
      textarea.focus();
      return;
    }
    const tag = block.dataset.tagName;
    if (tag === 'pause') this.showPauseEditor(block);
    else if (tag === 'fx') this.showFxEditor(block);
    else if (tag === 'repeat') this.showRepeatEditor(block);
    else if (tag === 'section') this.showSectionEditor(block);
    else if (tag === 'say') this.showSayEditor(block);
  }

  // ================= 指针拖拽（触摸屏兜底 + 顶部工具条拖入） =================
  // HTML5 drag 事件在触摸设备上不会触发，连 dragstart 都没有，所以积木在触屏上根本拖不动。
  // 这里用 Pointer Events 实现一套等价的拖拽：
  //   · 触摸拖动积木标题栏 → 移动积木（复用占位符/自动滚动/重复体内插入等既有逻辑）
  //   · 从顶部工具条按下并拖动 → 拖动中显示预览块，松手落在工作区即在落点插入新积木
  enableToolbarPointerDrag() {
    document.querySelectorAll('#sharedToolbar .add-block-btn[data-type]').forEach(btn => {
      if (btn.dataset.pointerDragBound) return;
      btn.dataset.pointerDragBound = '1';
      btn.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        if (window.app?.currentMode && window.app.currentMode !== 'block') return; // 代码模式不拖积木
        this._startPointerDrag(e, { tagName: btn.dataset.type, sourceEl: btn });
      });
    });
  }

  _onBlockPointerDown(e, block) {
    if (e.button !== 0) return;
    if (e.pointerType === 'mouse') return; // 鼠标继续走原生 HTML5 拖放
    const header = block.querySelector('.block-header');
    if (header && !header.contains(e.target)) return; // 只从标题栏拖
    if (e.target.closest('textarea, input, select, .block-action-btn, button')) return;
    this._startPointerDrag(e, { block });
  }

  _startPointerDrag(e, { block = null, tagName = null, sourceEl = null }) {
    if (this._ptr) return;
    const isMulti = !!(block && this.selectedBlocks.size > 1 && this.selectedBlocks.has(block));
    const moves = block ? (isMulti ? this.getSelectedBlocksOrdered() : [block]) : [];
    this._ptr = { block, tagName, sourceEl, moves, isMulti, startX: e.clientX, startY: e.clientY, started: false, ghost: null };
    this._currentPlacement = null;
    try { e.preventDefault(); } catch { /* 忽略 */ }
    this._ptrMoveBound = (ev) => this._onPointerDragMove(ev);
    this._ptrUpBound = (ev) => this._finishPointerDrag(ev, false);
    this._ptrCancelBound = (ev) => this._finishPointerDrag(ev, true);
    document.addEventListener('pointermove', this._ptrMoveBound, { passive: false });
    document.addEventListener('pointerup', this._ptrUpBound);
    document.addEventListener('pointercancel', this._ptrCancelBound);
  }

  _onPointerDragMove(ev) {
    const d = this._ptr;
    if (!d) return;
    if (!d.started) {
      if (Math.hypot(ev.clientX - d.startX, ev.clientY - d.startY) < 6) return; // 防误触：移动超过 6px 才算拖拽
      d.started = true;
      this._beginPointerDragVisuals(d);
    }
    try { ev.preventDefault(); } catch { /* 忽略 */ }
    this._moveGhost(d, ev.clientX, ev.clientY);
    this._updatePointerPlacement(ev.clientX, ev.clientY);
  }

  _beginPointerDragVisuals(d) {
    if (d.moves.length && d.startY !== undefined) {
      this._captureDragGrab(d.moves[0], d.startY);
    }
    if (d.moves.length) {
      this.draggingBlock = d.isMulti ? null : d.block;
      this.draggingMultiBlocks = d.isMulti ? d.moves : null;
      d.moves.forEach(b => b.classList.add('dragging'));
    }
    d.ghost = this._createGhost(d);
    if (d.ghost) document.body.appendChild(d.ghost);
    if (!this.placeholderEl) this.placeholderEl = this.createPlaceholder();
    this.container?.classList.add('pointer-dragging');
  }

  _createGhost(d) {
    const el = document.createElement('div');
    el.className = 'block-pointer-ghost';
    if (d.moves.length) {
      const src = d.moves[0];
      const clone = src.cloneNode(true);
      clone.classList.remove('dragging', 'selected', 'multi-selected');
      clone.style.width = src.getBoundingClientRect().width + 'px';
      el.appendChild(clone);
    } else {
      const label = { say: '朗读', pause: '停顿', repeat: '重复', section: '分节', fx: '音效', divider: '分割线' }[d.tagName] || d.tagName;
      el.classList.add('is-tool');
      el.innerHTML = `<span class="material-icons" style="font-size:18px">add_circle</span><span>${label}</span>`;
    }
    return el;
  }

  _moveGhost(d, x, y) {
    if (!d.ghost) return;
    const w = d.ghost.offsetWidth || 0;
    // 让幽灵块以「抓取点」为参照，避免左上角偏移导致落点判断不直观
    d.ghost.style.left = x - Math.min(60, w / 3) + 'px';
    d.ghost.style.top = y - 18 + 'px';
  }

  _updatePointerPlacement(x, pointerY) {
    const placement = this._findPointerPlacement(x, pointerY);
    if (placement && this._isNoopPlacement(placement)) {
      // 只是拎起来看看，没打算移动 → 只显示贴在积木后面的占位纸
      this._currentPlacement = null;
      this.clearPlaceholder();
      this._clearDropTargetHighlight();
      this._showHomeSheet();
      this.handleDragAutoScroll(this.container, pointerY);
      return;
    }
    this._currentPlacement = placement;
    if (!placement) { this.clearPlaceholder(); return; }
    this._hideHomeSheet();
    this._setDropTargetHighlight(placement.referenceBlock);
    const { container, referenceBlock, before } = placement;
    if (!this.placeholderEl) this.placeholderEl = this.createPlaceholder();
    if (referenceBlock) {
      container.insertBefore(this.placeholderEl, before ? referenceBlock : (referenceBlock.nextSibling || null));
    } else {
      container.appendChild(this.placeholderEl);
    }
    this.handleDragAutoScroll(this.container, y);
  }

  _findPointerPlacement(x, pointerY) {
    const y = this._decisionY(pointerY);
    const el = document.elementFromPoint(x, pointerY);
    if (!el) return null;
    const moves = this._ptr?.moves || [];
    // 拖到自己身上 = 原地不动：占位符停在自己下面，别留旧位置
    const selfHit = moves.find(b => b === el || b.contains(el));
    if (selfHit) {
      const host = selfHit.parentElement;
      if (!host) return null;
      return { container: host, referenceBlock: selfHit, before: false };
    }
    const targetBlock = el.closest('.block');
    if (targetBlock) {
      // 只拒绝「拖到自身或自己的子孙里」；拖到自己所在的祖先（如从重复体里往外拖）要允许
      if (moves.some(b => b === targetBlock || b.contains(targetBlock))) return null;
      return this.getDropPlacementForBlock(targetBlock, y);
    }
    // 空白处：找最近的块容器（重复块内部优先），按子块中线判断插入位置
    let container = el.closest('.block-content');
    if (!container || !this.container?.contains(container)) container = this.container;
    if (!container) return null;
    if (moves.some(b => b === container || b.contains(container))) return null;
    const children = Array.from(container.querySelectorAll(':scope > .block'));
    for (const child of children) {
      const r = child.getBoundingClientRect();
      const stableTop = r.top - this._placeholderShiftFor(child);
      if (y < stableTop + r.height / 2) {
        // 参照物是正在拖动的积木：一律放它后面（占位框停在它底面）
        if (moves.includes(child)) return { container, referenceBlock: child, before: false };
        return { container, referenceBlock: child, before: true };
      }
    }
    return { container, referenceBlock: children[children.length - 1] || null, before: false };
  }

  _finishPointerDrag(ev, canceled) {
    const d = this._ptr;
    if (!d) return;
    this._ptr = null;
    document.removeEventListener('pointermove', this._ptrMoveBound, { passive: false });
    document.removeEventListener('pointerup', this._ptrUpBound);
    document.removeEventListener('pointercancel', this._ptrCancelBound);
    this.stopDragAutoScroll();
    this.container?.classList.remove('pointer-dragging');

    if (!d.started) { this._cleanupGhost(d); return; }
    // 工具条拖拽松手后浏览器还会补发一次 click（会又插一个积木），这里标记一下让 click 处理器吞掉
    if (d.sourceEl) this._suppressToolbarClickUntil = Date.now() + 200;
    const placement = canceled ? null : this._currentPlacement;
    this._currentPlacement = null;
    const moves = d.moves;
    this.clearPlaceholder();

    let changed = false;
    try {
      if (moves.length) {
        if (placement) {
          const { container, referenceBlock, before } = placement;
          const emptyState = container.querySelector(':scope > .empty-state');
          if (emptyState) emptyState.remove();
          const oldParents = new Set(moves.map(b => b.parentElement));
          const ref = referenceBlock ? (before ? referenceBlock : (referenceBlock.nextSibling || null)) : null;
          moves.forEach(b => { b.style.display = ''; container.insertBefore(b, ref || null); });
          oldParents.forEach(p => this.ensureRepeatEmptyState(p));
          this.ensureRepeatEmptyState(container);
          moves.forEach(b => this.syncNestedRepeatControl(b));
          changed = true;
        }
      } else if (d.tagName && placement) {
        changed = this._createBlockAtPointer(d.tagName, placement);
      }
    } finally {
      moves.forEach(b => {
        if (!b.parentElement) return;
        b.classList.remove('dragging');
        b.style.display = '';
      });
      this.draggingBlock = null;
      this.draggingMultiBlocks = null;
      this.restoreAllRepeatEmptyStates();
      this._cleanupGhost(d);
    }
    if (changed) this.onBlockChange();
  }

  _cleanupGhost(d) {
    if (d?.ghost?.parentElement) d.ghost.parentElement.removeChild(d.ghost);
    if (d) d.ghost = null;
  }

  // 从工具条拖入：按默认属性新建积木，并插到落点
  _createBlockAtPointer(tagName, placement) {
    const opts = {};
    if (tagName === 'say') {
      const roles = window.app?.tabManager?.getActiveTab()?.roles || [];
      opts.roleId = roles[0]?.id || '';
      opts.rate = 1.0;
    } else if (tagName === 'pause') {
      opts.duration = LISTEXT_CONSTANTS.DEFAULT_PAUSE_DURATION;
    } else if (tagName === 'repeat') {
      opts.repeatCount = LISTEXT_CONSTANTS.DEFAULT_REPEAT_COUNT;
    } else if (tagName === 'section') {
      const pool = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
      opts.title = `分节-${Array.from({ length: 4 }, () => pool[Math.floor(Math.random() * pool.length)]).join('')}`;
    }
    const block = this.addBlock(tagName, opts);
    if (!block) return false;
    const { container, referenceBlock, before } = placement;
    if (container && container !== block.parentElement) {
      container.insertBefore(block, referenceBlock ? (before ? referenceBlock : (referenceBlock.nextSibling || null)) : null);
    } else if (container) {
      container.insertBefore(block, referenceBlock ? (before ? referenceBlock : (referenceBlock.nextSibling || null)) : null);
    }
    this.ensureRepeatEmptyState(container);
    this.selectSingleBlock(block);
    return true;
  }

  generateId() {
    return `block_${Math.random().toString(36).slice(2, 10)}`;
  }

  escapeHtml(text) {
    return window.escapeHtml(text);
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = BlockRenderer;
}

