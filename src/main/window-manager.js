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

const { app, BrowserWindow, Menu, dialog, ipcMain, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { cleanEdition } = require('../build-flags');

// 纯净版标记：渲染层通过 preload 读取该启动参数，决定隐藏作者相关入口
const CLEAN_ARGS = cleanEdition ? ['--listext-clean=1'] : [];

let mainWindow;
let settingsWindow = null;
let findWindow = null;

function readPackageMeta() {
  const candidates = [
    path.join(app.getAppPath(), 'package.json'),
    path.join(process.resourcesPath || '', 'app', 'package.json'),
    path.join(process.resourcesPath || '', 'app.asar', 'package.json'),
    path.join(__dirname, '../../package.json')
  ].filter(Boolean);

  for (const pkgPath of candidates) {
    try {
      if (!fs.existsSync(pkgPath)) continue;
      const raw = fs.readFileSync(pkgPath, 'utf-8');
      const pkg = JSON.parse(raw.replace(/^\uFEFF/, ""));
      return {
        name: pkg.productName || pkg.name || app.getName() || '亿方听力大师',
        version: app.getVersion() || pkg.version || '0.0.0',
        description: pkg.description || '',
        author: typeof pkg.author === 'string' ? pkg.author : (pkg.author?.name || '')
      };
    } catch (e) { console.warn('读取package.json失败:', e); }
  }

  return {
    name: app.getName() || '亿方听力大师',
    version: app.getVersion() || '0.0.0',
    description: '',
    author: ''
  };
}

function getFindWindow() {
  return findWindow && !findWindow.isDestroyed() ? findWindow : null;
}

function getMainWindow() { return mainWindow; }

function getMainTargetWindow() {
  const focused = BrowserWindow.getFocusedWindow();
  if (focused && focused === mainWindow) return focused;
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  return focused || null;
}

function sendToMain(channel, ...args) {
  const target = getMainTargetWindow();
  if (target && target.webContents && !target.webContents.isDestroyed()) target.webContents.send(channel, ...args);
}

function getAppTitle() {
  const meta = readPackageMeta();
  const osName = process.platform === 'win32' ? 'Windows' : process.platform === 'darwin' ? 'macOS' : 'Linux';
  return `${meta.name} v${meta.version} ${osName}`;
}

// 窗口级异常统一落盘（日志体系补齐）：过去白屏/无响应/preload 报错无任何记录
function attachWindowDiagnostics(win, label) {
  if (!win?.webContents) return;
  win.webContents.on('did-fail-load', (e, code, desc, url) => {
    console.error(`[${label}] 页面加载失败:`, code, desc, url);
  });
  win.webContents.on('render-process-gone', (e, details) => {
    console.error(`[${label}] 渲染进程退出:`, details?.reason, `exitCode=${details?.exitCode}`);
  });
  win.webContents.on('unresponsive', () => console.error(`[${label}] 渲染进程无响应`));
  win.webContents.on('responsive', () => console.log(`[${label}] 渲染进程已恢复响应`));
  win.webContents.on('preload-error', (e, preloadPath, error) => {
    console.error(`[${label}] preload 脚本报错:`, preloadPath, error?.stack || error?.message || String(error));
  });
  win.on('unresponsive', () => console.error(`[${label}] 窗口无响应`));
}

function createMainWindow() {
  let isClosing = false;

  mainWindow = new BrowserWindow({
    width: 1400,
    height: 900,
    minWidth: 1000,
    minHeight: 700,
    icon: path.join(__dirname, '../../assets/icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, '../../preload.js'),
      sandbox: false,
      webviewTag: true,
      additionalArguments: CLEAN_ARGS
    }
  });

  mainWindow.loadFile('pages/index.html');

  mainWindow.webContents.on('did-finish-load', () => {
    mainWindow.setTitle(getAppTitle());
  });

  attachWindowDiagnostics(mainWindow, '主窗口');

  const editContextMenu = Menu.buildFromTemplate([
    { role: 'undo',      label: '撤销' },
    { role: 'redo',      label: '重做' },
    { type: 'separator' },
    { role: 'cut',       label: '剪切' },
    { role: 'copy',      label: '复制' },
    { role: 'paste',     label: '粘贴' },
    { role: 'delete',    label: '删除' },
    { type: 'separator' },
    { role: 'selectAll', label: '全选' }
  ]);

  mainWindow.webContents.on('context-menu', (e, params) => {
    if (params.isEditable) {
      editContextMenu.popup({ window: mainWindow });
    } else {
      e.preventDefault();
    }
  });

  mainWindow.on('close', (e) => {
    if (isClosing) return;
    if (!mainWindow || mainWindow.isDestroyed()) return;

    e.preventDefault();
    isClosing = true;

    // 关闭时先把主窗口带到前台，避免未保存提示被设置等窗口盖住无法操作
    if (!mainWindow.isVisible()) mainWindow.show();
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();

    mainWindow.webContents.send('request-close-check');

    // 兜底看门狗：渲染进程崩溃时才强制关闭，留足够时间给用户响应未保存弹窗
    const closeTimeout = setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed() && mainWindow.webContents.isCrashed()) mainWindow.destroy();
    }, 30000);

    ipcMain.once('close-check-result', (event, shouldClose) => {
      if (!mainWindow || mainWindow.isDestroyed() || event.sender !== mainWindow.webContents) return;
      clearTimeout(closeTimeout);
      if (shouldClose) {
        mainWindow.destroy();
      } else {
        isClosing = false;
      }
    });
  });

  mainWindow.on('closed', () => {
    if (settingsWindow && !settingsWindow.isDestroyed()) settingsWindow.close();
    if (findWindow && !findWindow.isDestroyed()) findWindow.close();
    mainWindow = null;
  });

  createMenu();
  return mainWindow;
}

let menuItems = {};

function setMenuContext(isHome) {
  const editItems = ['edit-undo', 'edit-redo', 'edit-cut', 'edit-copy', 'edit-paste', 'edit-select-all'];
  const fileItems = ['file-save', 'file-save-as', 'file-export'];
  const playItems = ['play-preview', 'play-stop'];

  const targets = [...editItems, ...fileItems, ...playItems];
  for (const id of targets) {
    const item = menuItems[id];
    if (item) item.enabled = !isHome;
  }
}

function createMenu() {
  const sendEditAction = (action) => sendToMain('menu-edit', action);
  const openExternal = (url) => shell.openExternal(url);

  const menuTemplate = [
    {
      label: '文件',
      submenu: [
        { id: 'file-new', label: '新建', accelerator: 'CmdOrCtrl+Shift+N', click: () => sendToMain('menu-new') },
        {
          id: 'file-open', label: '打开项目', accelerator: 'CmdOrCtrl+O', click: async () => {
            const owner = getMainTargetWindow() || mainWindow;
            const result = await dialog.showOpenDialog(owner, {
              filters: [{ name: 'Listext Project', extensions: ['lstx'] }],
              properties: ['openFile']
            });
            if (!result.canceled && result.filePaths.length > 0) sendToMain('menu-open-project', result.filePaths[0]);
          }
        },
        { id: 'file-save', label: '保存项目', accelerator: 'CmdOrCtrl+S', click: () => sendToMain('menu-save') },
        {
          id: 'file-save-as', label: '项目另存为', accelerator: 'CmdOrCtrl+Shift+S', click: async () => {
            const owner = getMainTargetWindow() || mainWindow;
            const result = await dialog.showSaveDialog(owner, {
              filters: [{ name: 'Listext Project', extensions: ['lstx'] }],
              defaultPath: 'untitled.lstx'
            });
            if (!result.canceled) sendToMain('menu-save-as', result.filePath);
          }
        },
        { type: 'separator' },
        {
          id: 'file-export', label: '导出音频', accelerator: 'CmdOrCtrl+E', click: () => {
            sendToMain('export-audio');
          }
        },
        { type: 'separator' },
        { id: 'file-preferences', label: '首选项', click: () => openSettingsWindow() },
        { type: 'separator' },
        { id: 'file-quit', role: 'quit', label: '退出' }
      ]
    },
    {
      label: '编辑',
      submenu: [
        { id: 'edit-undo', label: '撤销', accelerator: 'CmdOrCtrl+Z', click: () => sendEditAction('undo') },
        { id: 'edit-redo', label: '重做', accelerator: 'CmdOrCtrl+Shift+Z', click: () => sendEditAction('redo') },
        { type: 'separator' },
        { id: 'edit-cut', label: '剪切', accelerator: 'CmdOrCtrl+X', click: () => sendEditAction('cut') },
        { id: 'edit-copy', label: '复制', accelerator: 'CmdOrCtrl+C', click: () => sendEditAction('copy') },
        { id: 'edit-paste', label: '粘贴', accelerator: 'CmdOrCtrl+V', click: () => sendEditAction('paste') },
        { id: 'edit-select-all', label: '全选', accelerator: 'CmdOrCtrl+A', click: () => sendEditAction('selectAll') }
      ]
    },
    {
      label: '播放',
      submenu: [
        { id: 'play-preview', label: '预览播放', accelerator: 'F5', click: () => sendToMain('preview-play') },
        { id: 'play-stop', label: '停止播放', accelerator: 'Escape', click: () => sendToMain('stop-play') }
      ]
    },
    {
      label: '工具',
      submenu: [
        { id: 'tool-audio-mixer', label: '给音频加背景音乐…', accelerator: 'CmdOrCtrl+Shift+B', click: () => sendToMain('open-audio-mixer') },
        { id: 'tool-lossy-audio', label: '一键全损音质…', accelerator: 'CmdOrCtrl+Shift+L', click: () => sendToMain('open-lossy-tool') }
      ]
    },
    {
      label: '帮助',
      // 纯净版：只去掉「官方视频教程」与「关注作者B站」两个自媒体入口，其余（官网/飞书文档/语法/AI导入）保留
      submenu: cleanEdition
        ? [
            { id: 'help-website', label: '访问软件官网', click: () => openExternal('https://www.yfyw.top') },
            { id: 'help-docs', label: '软件知识库文档', click: () => openExternal('https://xiaoyangtech.feishu.cn/wiki/space/7664618862058458330?ccm_open_type=lark_wiki_spaceLink&open_tab_from=wiki_home') },
            { id: 'help-syntax', label: 'Listext语法说明', click: () => openExternal('https://xiaoyangtech.feishu.cn/wiki/J1EQwIfuFi6pQTk9BytcwhumnFb?fromScene=spaceOverview') },
            { id: 'help-ai-prompt', label: 'AI一键导入听力原文', click: () => openExternal('https://xiaoyangtech.feishu.cn/wiki/LKkCwl7AvidXngkvJlkcCxg9nGd?fromScene=spaceOverview') },
            { type: 'separator' },
            { id: 'help-open-logs', label: '打开日志目录', click: () => {
              try {
                const { shell } = require('electron');
                shell.openPath(require('./logger').getLogDir());
              } catch (e) { console.error('打开日志目录失败:', e.message); }
            } },
            { type: 'separator' },
            { id: 'help-about', label: '关于', click: () => sendToMain('show-about') }
          ]
        : [
            { id: 'help-website', label: '访问软件官网', click: () => openExternal('https://www.yfyw.top') },
            { id: 'help-video-tutorial', label: '官方视频教程', click: () => openExternal('https://www.bilibili.com/video/BV137g56WEm9/') },
            { id: 'help-docs', label: '软件知识库文档', click: () => openExternal('https://xiaoyangtech.feishu.cn/wiki/space/7664618862058458330?ccm_open_type=lark_wiki_spaceLink&open_tab_from=wiki_home') },
            { id: 'help-syntax', label: 'Listext语法说明', click: () => openExternal('https://xiaoyangtech.feishu.cn/wiki/J1EQwIfuFi6pQTk9BytcwhumnFb?fromScene=spaceOverview') },
            { id: 'help-ai-prompt', label: 'AI一键导入听力原文', click: () => openExternal('https://xiaoyangtech.feishu.cn/wiki/LKkCwl7AvidXngkvJlkcCxg9nGd?fromScene=spaceOverview') },
            { type: 'separator' },
            { id: 'help-author-bilibili', label: '关注作者B站', click: () => openExternal('https://space.bilibili.com/413043448') },
            { id: 'help-donate', label: '捐助本软件', click: () => sendToMain('open-donate') },
            { type: 'separator' },
            { id: 'help-check-update', label: '检查更新', click: () => sendToMain('check-update') },
            { id: 'help-open-logs', label: '打开日志目录', click: () => {
              try {
                const { shell } = require('electron');
                shell.openPath(require('./logger').getLogDir());
              } catch (e) { console.error('打开日志目录失败:', e.message); }
            } },
            { type: 'separator' },
            { id: 'help-about', label: '关于',
              click: () => sendToMain('show-about')
            }
          ]
    }
  ];

  const menu = Menu.buildFromTemplate(menuTemplate);
  Menu.setApplicationMenu(menu);

  menuItems = {};
  for (const topLabel of menuTemplate) {
    for (const sub of topLabel.submenu) {
      if (!sub.id) continue;
      const item = menu.getMenuItemById(sub.id);
      if (item) menuItems[sub.id] = item;
    }
  }

  return menu;
}

ipcMain.on('tab-context-changed', (event, isHome) => {
  setMenuContext(isHome);
});

function buildChildWindow(options) {
  return new BrowserWindow({
    autoHideMenuBar: true,
    icon: path.join(__dirname, '../../assets/icon.png'),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, '../../preload.js'),
      sandbox: false,
      additionalArguments: CLEAN_ARGS
    },
    ...options
  });
}

function openSettingsWindow() {
  if (settingsWindow && !settingsWindow.isDestroyed()) return settingsWindow.focus();
  settingsWindow = buildChildWindow({ width: 800, height: 600, resizable: true, title: '设置' });
  settingsWindow.loadFile('pages/settings.html');
  settingsWindow.setMenu(null);
  settingsWindow.setMenuBarVisibility(false);
  attachWindowDiagnostics(settingsWindow, '设置窗口');
  settingsWindow.on('closed', () => { settingsWindow = null; });
}

// 独立的「查找和替换」窗口：不遮挡编辑区，方便边看高亮边操作
function openFindWindow() {
  if (findWindow && !findWindow.isDestroyed()) {
    findWindow.show();
    findWindow.focus();
    return;
  }
  findWindow = buildChildWindow({
    width: 520,
    height: 470,
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: '查找和替换'
  });
  findWindow.loadFile('pages/find.html');
  findWindow.setMenu(null);
  findWindow.setMenuBarVisibility(false);
  attachWindowDiagnostics(findWindow, '查找窗口');
  findWindow.on('closed', () => {
    findWindow = null;
    // 关闭查找窗口时清掉主窗口里的高亮
    try {
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send('find-window-closed');
    } catch (e) { /* 主窗口已关闭，忽略 */ }
  });
}

module.exports = { createMainWindow, getMainWindow, openSettingsWindow, openFindWindow, getFindWindow };
