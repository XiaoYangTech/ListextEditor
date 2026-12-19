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
 * 多音字替换规则（朗读前文本替换）
 *
 * 规则形如 { from: '重庆', to: '崇庆' }：把「要朗读的文本」里出现的 from 替换成 to，
 * 也就是用户指定「这个词在朗读时念成什么」。只作用于送去 TTS 合成的文本，
 * 不改工程里的原文，也不影响 LRC 字幕、字数统计和界面显示。
 *
 * 同一条规则可以同时被主进程（保存设置时校验）和渲染进程（朗读/导出时应用）使用。
 */
(function (root) {
  'use strict';

  const MAX_RULES = 500;     // 最多规则条数
  const MAX_FROM_LEN = 60;   // 单条「原文」最大长度
  const MAX_TO_LEN = 120;    // 单条「朗读为」最大长度

  /**
   * 清洗规则列表：去首尾空白、丢掉原文为空的、按原文去重（保留第一条）、限制长度与条数。
   * @param {any} raw
   * @returns {{from: string, to: string}[]}
   */
  function normalizeRules(raw) {
    if (!Array.isArray(raw)) return [];
    const out = [];
    const seen = new Set();
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      let from = typeof item.from === 'string' ? item.from.trim() : '';
      let to = typeof item.to === 'string' ? item.to.trim() : '';
      if (!from) continue;
      if (from.length > MAX_FROM_LEN) from = from.slice(0, MAX_FROM_LEN);
      if (to.length > MAX_TO_LEN) to = to.slice(0, MAX_TO_LEN);
      if (seen.has(from)) continue;
      seen.add(from);
      out.push({ from, to });
      if (out.length >= MAX_RULES) break;
    }
    return out;
  }

  function escapeRegExp(s) {
    return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  // 按规则内容缓存已编译的匹配器（避免每次朗读都重新构造正则）
  let _cacheKey = null;
  let _cacheMatcher = null;

  function getMatcher(rules) {
    const list = normalizeRules(rules);
    const key = JSON.stringify(list);
    if (key === _cacheKey) return _cacheMatcher;
    _cacheKey = key;
    if (!list.length) {
      _cacheMatcher = null;
      return null;
    }
    // 长词优先：避免「重庆」被更短的「重」先匹配掉。
    // 用一次 replace 完成全部替换（而不是逐条跑），替换后的文本不会被其它规则再次命中。
    const sorted = list.slice().sort((a, b) => b.from.length - a.from.length);
    const map = new Map();
    for (const r of sorted) if (!map.has(r.from)) map.set(r.from, r.to);
    const pattern = new RegExp(sorted.map(r => escapeRegExp(r.from)).join('|'), 'g');
    _cacheMatcher = { pattern, map };
    return _cacheMatcher;
  }

  /**
   * 按规则替换文本（同步、纯函数）。规则为空或文本为空时原样返回。
   * to 为空串表示朗读时把这个词直接去掉。
   */
  function apply(text, rules) {
    if (typeof text !== 'string' || !text) return text;
    const matcher = getMatcher(rules);
    if (!matcher) return text;
    return text.replace(matcher.pattern, (hit) => (matcher.map.has(hit) ? matcher.map.get(hit) : hit));
  }

  // ---------- 渲染进程：从设置里取当前生效的规则 ----------
  let _activeRules = [];
  let _activeLoaded = false;
  let _loadingPromise = null;
  let _hasListener = false;

  function setActiveRules(rules) {
    _activeRules = normalizeRules(rules);
    _activeLoaded = true;
  }

  function getActiveRules() {
    return _activeRules;
  }

  async function refreshActiveRules() {
    try {
      const api = root.electronAPI;
      if (api?.getSettings) {
        const settings = await api.getSettings();
        setActiveRules(settings?.polyphoneRules);
      }
    } catch (e) {
      // 读不到设置就沿用上一次的规则（首次失败时为空规则 = 原文朗读）
    }
    return _activeRules;
  }

  // 设置被保存时主进程会广播 settings-changed，这里实时更新缓存
  try {
    if (root.electronAPI?.onSettingsChanged) {
      root.electronAPI.onSettingsChanged((settings) => setActiveRules(settings?.polyphoneRules));
      _hasListener = true;
    }
  } catch (e) { /* 忽略 */ }

  /**
   * 朗读前调用：返回按当前设置替换后的「朗读文本」。
   * 没有规则、或读取设置失败时原样返回。
   */
  async function applyToSpeech(text) {
    if (typeof text !== 'string' || !text) return text;
    let rules = _activeRules;
    if (!_activeLoaded || !_hasListener) {
      if (!_loadingPromise) {
        _loadingPromise = refreshActiveRules().finally(() => { _loadingPromise = null; });
      }
      rules = await _loadingPromise;
    }
    return apply(text, rules);
  }

  const api = {
    MAX_RULES, MAX_FROM_LEN, MAX_TO_LEN,
    normalizeRules, apply, applyToSpeech,
    refreshActiveRules, setActiveRules, getActiveRules
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.PolyphoneRules = api;
})(typeof window !== 'undefined' ? window : globalThis);
