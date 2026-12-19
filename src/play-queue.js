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

/**
 * PlayQueue - 播放队列管理器
 */
class PlayQueue {
  constructor(ttsEngine, parser) {
    this.ttsEngine = ttsEngine;
    this.parser = parser;
    this.queue = [];
    this.currentIndex = 0;
    this.isPlaying = false;
    this.isPaused = false;
    this.effectLibrary = {};

    this.onProgress = null;
    this.onComplete = null;
    this.onError = null;
    this.onBlockHighlight = null;
    this.onTtsError = null;
    this.currentEffectAudio = null;
    this.effectFadeTimer = null;
    this.activeAudios = new Set(); // 所有在响音频，stop/pause 遍历处理，避免单槽引用被覆盖后失控
    this._playGen = 0; // 播放代际号：每次 play/stop 自增，挂起的旧会话据此作废
  }

  async loadEffects() {
    const tab = window.app?.tabManager?.getActiveTab();
    const projectEffects = tab?.effects || [];
    const builtinSounds = window.electronAPI ? await window.electronAPI.listBuiltinSounds() || [] : [];

    this.effectLibrary = {};
    for (const effect of projectEffects) {
      let effectPath = effect.path;
      if (!effectPath && effect.source === 'builtin') {
        const builtin = builtinSounds.find(b => b.filename === effect.filename);
        if (builtin) effectPath = builtin.path;
      }
      const key = effect.id;
      if (effectPath && key) {
        this.effectLibrary[key] = effectPath;
      }
    }

    for (const builtin of builtinSounds) {
      const key = builtin.id;
      if (key && !this.effectLibrary[key] && builtin.path) {
        this.effectLibrary[key] = builtin.path;
      }
    }
  }

  buildQueue(ast) {
    this.queue = [];
    this._skippedEmpty = 0;
    this.buildQueueFromNodes(ast);
    this.currentIndex = 0;
    return this.queue;
  }

  // 与 BlockRenderer.renderNode 同口径：该节点是否会渲染出一个 .block（文本块/隐藏注释块也占序位）
  _rendersAsBlock(node) {
    if (node.type === 'comment') return true;
    if (node.type === 'text') return !!(node.content && node.content.trim());
    return ['say', 'pause', 'repeat', 'fx', 'divider', 'section'].includes((node.tagName || '').toLowerCase());
  }

  buildQueueFromNodes(nodes) {
    let uiIndex = 0;
    for (const node of nodes) {
      if (!this._rendersAsBlock(node)) continue;
      // 结构路径：与积木渲染的 .block 序数一一对应，跨重渲染稳定；调用方可预设 node.path（单块/从某处播放）
      const path = node.path != null ? String(node.path) : String(uiIndex);
      uiIndex++;
      const task = this.createTaskForNode(node);

      if (node.tagName === 'repeat') {
        const childTasks = [];
        this.collectChildTasks(node.children || [], childTasks, path);
        const count = node.attrs?.count ? parseInt(node.attrs.count, 10) : LISTEXT_CONSTANTS.DEFAULT_REPEAT_COUNT;
        for (let i = 0; i < count; i++) this.queue.push(...childTasks);
      } else if (task) {
        task.path = path;
        this.queue.push(task);
      }
    }
  }

  collectChildTasks(children, tasks, basePath) {
    let uiIndex = 0;
    for (const node of children) {
      let path = null;
      if (this._rendersAsBlock(node)) {
        path = node.path != null ? String(node.path) : (basePath != null ? `${basePath}.${uiIndex}` : null);
        uiIndex++;
      }
      if (node.tagName === 'repeat') {
        const inner = [];
        this.collectChildTasks(node.children || [], inner, path);
        const count = node.attrs?.count ? parseInt(node.attrs.count, 10) : LISTEXT_CONSTANTS.DEFAULT_REPEAT_COUNT;
        for (let i = 0; i < count; i++) tasks.push(...inner);
        continue;
      }
      const task = this.createTaskForNode(node);
      if (task) {
        if (path != null) task.path = path;
        tasks.push(task);
      }
      // 非 repeat 节点的子节点不渲染为独立积木，不分配路径
      if (node.children?.length) this.collectChildTasks(node.children, tasks, null);
    }
  }

  createTaskForNode(node) {
    switch (node.tagName) {
      case 'say': {
        // 空白朗读块不产生任务（空文本合成必出坏文件），由 buildQueue 统一提示
        if (!node.content || !node.content.trim()) {
          this._skippedEmpty = (this._skippedEmpty || 0) + 1;
          return null;
        }
        const roleId = node.attrs?.role || '';
        const role = roleId ? this.getRole(roleId) : null;
        const defaultTtsType = 'edge';
        const ttsType = role?.type || defaultTtsType;
        const voice = role?.voice || null;
        const rate = node.attrs?.rate ? parseFloat(node.attrs.rate) : 1.0;
        return {
          type: 'tts', node, text: node.content || '', ttsType, roleId, voice, rate,
        };
      }
      case 'pause': {
        const duration = this.parsePause(node);
        return { type: 'silence', node, duration };
      }
      case 'fx': {
        return {
          type: 'effect',
          node,
          effectId: node.attrs?.id || '',
          maxDuration: node.attrs?.dur ? parseInt(node.attrs.dur, 10) : null,
          fadeDuration: node.attrs?.fade ? parseInt(node.attrs.fade, 10) : null,
        };
      }
      case 'divider':
      case 'section':
      default:
        return null;
    }
  }

  parsePause(node) {
    if (node.attrs?.dur) return parseInt(node.attrs.dur, 10) || LISTEXT_CONSTANTS.DEFAULT_PAUSE_DURATION;
    return LISTEXT_CONSTANTS.DEFAULT_PAUSE_DURATION;
  }

  async play(ast) {
    if (this.isPlaying && this.isPaused) {
      this.resume();
      return;
    }

    // 角色专项前置检查（重复定义/免费超限）：拒绝播放
    if (window.app) {
      const roleIssue = window.app.preflightRoles?.();
      if (roleIssue) { window.app.uiManager?.showInfoDialog?.('无法播放', roleIssue); return; }
    }

    if (this.isPlaying) this.stop();

    const gen = ++this._playGen;
    await this.loadEffects();
    if (gen !== this._playGen) return; // 等待期间已被新的播放/停止取代
    this.buildQueue(ast);
    this.isPlaying = true;
    this.isPaused = false;

    this.executeQueue(gen);
  }

  async executeQueue(gen) {
    while (this.currentIndex < this.queue.length && this.isPlaying) {
      if (gen !== this._playGen) return; // 旧队列立即退出，不触发 onComplete
      if (this.isPaused) await this.waitForResume();
      const task = this.queue[this.currentIndex];

      if (this.onProgress) this.onProgress({ current: this.currentIndex, total: this.queue.length, task });
      if (this.onBlockHighlight) this.onBlockHighlight(task.node, true, task);

      try {
        await this.executeTask(task, gen);
      } catch (error) {
        if (this.onError) this.onError(error, task);
      }

      if (this.onBlockHighlight) this.onBlockHighlight(task.node, false, task);
      this.currentIndex++;
    }

    // 旧队列（gen 已过期）在这里退出：既不能改共享的 isPlaying，也不能上报「播放完成」，
    // 否则会出现「先提示播放完成、随后新队列的音频才开始播」的怪象
    if (gen !== this._playGen) return;
    this.isPlaying = false;
    if (this.onComplete) this.onComplete();
  }

  async executeTask(task, gen) {
    if (task.type === 'tts') await this.playTTS(task, gen);
    else if (task.type === 'silence') await this.playSilence(task);
    else if (task.type === 'effect') await this.playEffect(task);
  }

  // 多音字替换：只把送去合成的文本换成规则里的「朗读为」，任务原文（字幕/高亮/字数）保持不变
  async _speechText(text) {
    try {
      const P = window.PolyphoneRules;
      if (P?.applyToSpeech) return await P.applyToSpeech(text || '');
    } catch (e) {
      console.warn('[多音字替换] 应用失败，按原文朗读:', e);
    }
    return text || '';
  }

  async playTTS(task, gen) {
    // 开放神州（公测）：本地 ONNX 推理合成，不联网
    if (task.ttsType === 'openshenzhou' && window.electronAPI?.openshenzhouSynthesize) {
      const voiceId = this.resolveVoice(task);
      try {
        const spokenText = await this._speechText(task.text || '');
        const res = await window.electronAPI.openshenzhouSynthesize(spokenText, voiceId, task.rate || 1.0);
        if (gen !== this._playGen || !this.isPlaying) return;
        if (res?.success && res.path) {
          await this._playAudioFile(res.path, gen);
          return;
        }
        const msg = res?.error || '开放神州合成失败';
        if (this.onTtsError) this.onTtsError(msg);
        throw new Error(msg);
      } catch (error) {
        if (!this.isPlaying) return;
        if (this.onTtsError) this.onTtsError('开放神州合成失败：' + (error?.message || String(error)));
      }
      return;
    }

    if (task.ttsType === 'edge' && window.electronAPI) {
      const ratePercent = this.convertRateToEdge(task.rate || 1.0);
      const voiceName = this.resolveVoice(task);
      try {
        const spokenText = await this._speechText(task.text || '');
        const res = await window.electronAPI.synthesizeTTS(spokenText, voiceName, ratePercent);
        if (gen !== this._playGen || !this.isPlaying) return; // 停止/新播放后丢弃迟到结果，不再开播
        if (res?.success && res.path) {
          await this._playAudioFile(res.path, gen);
          return;
        }
        const err = new Error(res?.error || 'EdgeTTS 合成失败');
        if (res?.network) err.network = true;
        if (res?.code) err.code = res.code;
        throw err;
      } catch (error) {
        if (!this.isPlaying) return;
        const msg = error?.message || String(error);
        // 错误码（如 HTTP 403 / ECONNRESET）带进弹窗，用户能直接看到具体原因
        const codeText = error?.code ? `（${error.code}）` : '';
        if (error.network || /网络/.test(msg)) {
          if (this.onTtsError) this.onTtsError(`网络连接失败${codeText}：EdgeTTS 无法连接服务器，请检查网络后稍后重试`);
        } else if (this.onTtsError) {
          this.onTtsError('EdgeTTS 合成失败: ' + msg);
        }
      }
      return;
    }

    return this.playLocalTTS(task, gen);
  }

  // 播放一段音频文件；stop() 时主动结算，避免 executeQueue 永久挂起（EdgeTTS 与本地 TTS 共用）
  _playAudioFile(filePath, gen) {
    return new Promise((resolve, reject) => {
      const audio = new Audio();
      this.currentAudio = audio;
      this.activeAudios.add(audio);
      audio.src = this.toFileUrl(filePath);
      let settled = false;
      const finish = (isError, e) => {
        if (settled) return;
        settled = true;
        if (this._ttsSettle === onStop) this._ttsSettle = null;
        if (this.currentAudio === audio) this.currentAudio = null;
        this.activeAudios.delete(audio);
        const stale = gen !== undefined && gen !== this._playGen;
        if (!isError || !this.isPlaying || stale) resolve();
        else reject(e);
      };
      const onStop = () => { try { audio.pause(); } catch {} finish(false); };
      this._ttsSettle = onStop;
      audio.onended = () => finish(false);
      audio.onerror = (e) => finish(true, e);
      audio.play().catch(e => finish(true, e));
    });
  }

  async playLocalTTS(task, gen) {
    const platform = window.electronAPI?.platform;
    if (platform === 'linux' || platform === 'darwin') {
      const msg = '当前平台已禁用系统TTS，请改用 EdgeTTS 角色';
      if (this.onTtsError) this.onTtsError(msg);
      throw new Error(msg);
    }

    const voiceName = this.resolveVoice(task);
    const spokenText = await this._speechText(task.text || '');

    // 首选本机合成桥（PowerShell/System.Speech）：Chromium 看不到 Windows 自然音色，
    // 只有桥能覆盖全部本地音色（自然音色 + 经典 SAPI5 + OneCore）
    if (window.electronAPI?.synthesizeLocalTTS) {
      const res = await window.electronAPI
        .synthesizeLocalTTS(spokenText, voiceName, task.rate || 1.0)
        .catch((e) => ({ success: false, error: e?.message || String(e) }));
      if (gen !== this._playGen || !this.isPlaying) return;
      if (res?.success && res.path) {
        await this._playAudioFile(res.path, gen);
        return;
      }
      // 桥不可用但 Chromium 能朗读该音色（例如 PowerShell 被安全策略拦住）→ 继续走 Chromium
      if (!this.canSpeakVoice(voiceName)) {
        const msg = res?.error || '系统TTS合成失败';
        if (this.onTtsError) this.onTtsError(msg);
        throw new Error(msg);
      }
    }

    return new Promise((resolve, reject) => {
      if (!('speechSynthesis' in window)) {
        reject(new Error('系统TTS不可用'));
        return;
      }
      const utterance = new SpeechSynthesisUtterance(spokenText);
      const voices = speechSynthesis.getVoices();
      let targetVoice = null;
      if (voiceName) targetVoice = this.findSpeakableVoice(voices, voiceName);
      if (targetVoice) {
        utterance.voice = targetVoice;
        utterance.lang = targetVoice.lang;
      }
      utterance.rate = task.rate || 1.0;
      utterance.onend = () => resolve();
      utterance.onerror = (e) => reject(e);
      speechSynthesis.speak(utterance);
    });
  }

  // Chromium 可见的本地音色（名字做归一化，兼容注册表长名与 WinRT 短名）
  _chromiumLocalVoices() {
    try {
      if (!('speechSynthesis' in window)) return [];
      return speechSynthesis.getVoices().filter(v => v.localService);
    } catch { return []; }
  }

  _normalizeVoiceName(name) {
    return String(name || '').split(' - ')[0].trim().toLowerCase();
  }

  findSpeakableVoice(voices, voiceName) {
    const want = this._normalizeVoiceName(voiceName);
    if (!want) return null;
    return voices.find(v => this._normalizeVoiceName(v.name) === want)
      || voices.find(v => this._normalizeVoiceName(v.name).includes(want))
      || voices.find(v => want.includes(this._normalizeVoiceName(v.name)))
      || null;
  }

  canSpeakVoice(voiceName) {
    const voices = this._chromiumLocalVoices();
    if (!voices.length) return false;
    if (!voiceName) return true;
    return !!this.findSpeakableVoice(voices, voiceName);
  }

  async playSilence(task) {
    return new Promise((resolve) => setTimeout(resolve, task.duration * 1000));
  }

  async playEffect(task) {
    return new Promise((resolve) => {
      if (!task.effectId) return resolve();
      const effectPath = this.effectLibrary[task.effectId];
      if (!effectPath) {
        console.warn(`音效 "${task.effectId}" 无法播放：文件路径无效`);
        window.app?.updateStatus?.(`警告: 音效 "${task.effectId}" 文件未找到`);
        return resolve();
      }

      const audio = new Audio();
      this.activeAudios.add(audio);
      audio.src = this.toFileUrl(effectPath);
      let resolved = false;
      const done = () => {
        if (!resolved) {
          resolved = true;
          this.activeAudios.delete(audio);
          if (this.currentEffectAudio === audio) {
            this.currentEffectAudio = null;
          }
          if (this.effectFadeTimer) {
            clearInterval(this.effectFadeTimer);
            this.effectFadeTimer = null;
          }
          resolve();
        }
      };

      this.currentEffectAudio = audio;

      audio.onended = done;
      audio.onerror = done;

      if (task.maxDuration) {
        // 用 currentTime 轮询实现截断/淡出：暂停时 currentTime 冻结，计时随之暂停
        const total = task.maxDuration;
        const fade = Math.max(0, task.fadeDuration || 0);
        const startVolume = audio.volume;
        this.effectFadeTimer = setInterval(() => {
          if (resolved) return;
          const t = audio.currentTime;
          if (fade > 0 && t >= total - fade) {
            audio.volume = Math.max(0, startVolume * (total - t) / fade);
          }
          if (t >= total) {
            try { audio.pause(); } catch (e) { console.error('音频暂停失败:', e); }
            done();
          }
        }, 50);
      }

      audio.play().catch(done);
    });
  }

  getRole(id) {
    const tab = window.app?.tabManager?.getActiveTab();
    const roles = tab?.roles || [];
    return roles.find(r => r.id === id) || null;
  }

  resolveVoice(task) {
    if (task.voice) return task.voice;
    const role = task.roleId ? this.getRole(task.roleId) : null;
    if (role?.voice) return role.voice;
    if (task.ttsType === 'edge') return LISTEXT_CONSTANTS.DEFAULT_EDGE_VOICE;
    return null;
  }

  convertRateToEdge(rate) {
    const percent = Math.round((rate - 1) * 100);
    const sign = percent >= 0 ? '+' : '';
    return `${sign}${percent}%`;
  }

  toFileUrl(filePath) {
    if (!filePath) return '';
    const normalized = filePath.replace(/\\/g, '/');
    return `file:///${encodeURI(normalized)}`;
  }

  pause() {
    if (this.isPlaying) {
      this.isPaused = true;
      this.ttsEngine.pause();
      for (const audio of this.activeAudios) { try { audio.pause(); } catch {} }
    }
  }

  stop() {
    this._playGen++; // 使所有挂起的播放会话（await 中的 TTS 等）作废
    this.isPlaying = false;
    this.isPaused = false;
    this.currentIndex = 0;
    this.ttsEngine.stop();
    for (const audio of this.activeAudios) {
      try { audio.pause(); audio.currentTime = 0; } catch {}
    }
    this.activeAudios.clear();
    this.currentAudio = null;
    this.currentEffectAudio = null;
    if (this.effectFadeTimer) {
      clearInterval(this.effectFadeTimer);
      this.effectFadeTimer = null;
    }
    // 主动结算挂起的 TTS 播放 Promise，避免 executeQueue 永久 await
    if (this._ttsSettle) {
      const settle = this._ttsSettle;
      this._ttsSettle = null;
      settle();
    }
  }

  resume() {
    if (this.isPaused && this.isPlaying) {
      this.isPaused = false;
      this.ttsEngine.resume();
      for (const audio of this.activeAudios) audio.play().catch(() => {});
    }
  }

  waitForResume() {
    return new Promise((resolve) => {
      const check = () => {
        if (!this.isPaused || !this.isPlaying) resolve();
        else setTimeout(check, 100);
      };
      check();
    });
  }

}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PlayQueue;
}
