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
 * 设备锚点：machine_code（SMBIOS 机器码）与 disk_code（系统盘锚点）
 *
 * 与亿方智云文档《1. 设备上报》第 1.1 / 1.2 节保持同一口径：
 *   machine_code = sha256("yfyw-hwid-v2:<uuid>|<board>|<bios>")
 *   disk_code    = sha256("yfyw-disk-v1:<规范化磁盘序列号>")
 *
 * 纪律（别改）：
 * - 只读 SMBIOS/DMI 硬件字段，绝不用 /etc/machine-id、MachineGuid、MAC、主机名等兜底；
 * - 取不到的槽位留空、不改变位次；三个槽位全空时不发 machine_code；
 * - 读不到磁盘序列号时不发 disk_code，不拿盘符/卷标/分区 GUID 凑数；
 * - 结果只缓存在内存里，不落本地文件（重装/清缓存不影响）。
 * 算法一旦随客户端发出即冻结，要改必须升到 v3 并在服务端合并旧码。
 */

const { execFile } = require('child_process');
const { createHash } = require('crypto');
const fs = require('fs');

// 占位垃圾值：比对时忽略空格与点号，统一成「去分隔符 + 大写」
const GARBAGE = new Set([
  'NONE', 'NULL', 'TOBEFILLEDBYOEM', 'DEFAULTSTRING', 'SYSTEMSERIALNUMBER', 'NOTSPECIFIED', 'INVALID',
  '03000200040005000006000700080009', '00020003000405000006000700080009',
]);

// 去分隔符 + 转大写；全 0、全 F、命中占位值的一律当空
function clean(value) {
  const text = String(value ?? '').toUpperCase().replace(/[^0-9A-Z]/g, '');
  if (text === '' || /^0+$/.test(text) || /^F{8,}$/.test(text)) return '';
  return GARBAGE.has(text) ? '' : text;
}

// Linux 的 product_uuid 是原始字节序：前 3 组倒过来才等于 Windows 的文本顺序
function uuidFromRawOrder(hex32) {
  const bytes = String(hex32 || '').match(/../g) || [];
  if (bytes.length !== 16) return '';
  const rev = (part) => part.reverse().join('');
  return rev(bytes.slice(0, 4)) + rev(bytes.slice(4, 6)) + rev(bytes.slice(6, 8)) + bytes.slice(8).join('');
}

function run(command, args, timeoutMs = 6000) {
  return new Promise((resolve) => {
    try {
      execFile(command, args, { timeout: timeoutMs, windowsHide: true, encoding: 'utf8' }, (error, stdout) => {
        resolve(error ? '' : String(stdout || ''));
      });
    } catch {
      resolve('');
    }
  });
}

function readText(filePath) {
  try { return fs.readFileSync(filePath, 'utf8'); } catch { return ''; }
}

function splitLines(text) {
  return String(text || '').split(/\r?\n/);
}

// Windows：一次 PowerShell 取完 SMBIOS 三槽位 + 系统盘序列号
// （实际测过：分开拉两次 PowerShell 时偶发第二次返回空，合并成一次最稳）
let windowsInfoPromise = null;
function windowsSysInfo() {
  if (!windowsInfoPromise) {
    const script = [
      "$ErrorActionPreference = 'SilentlyContinue'",
      '(Get-CimInstance Win32_ComputerSystemProduct).UUID',
      '(Get-CimInstance Win32_BaseBoard).SerialNumber',
      '(Get-CimInstance Win32_BIOS).SerialNumber',
      'try { (Get-Partition -DriveLetter C | Get-Disk).SerialNumber } catch { }',
    ].join('; ');
    windowsInfoPromise = run('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], 12000)
      .then((out) => {
        const lines = splitLines(out);
        return { uuid: lines[0] || '', board: lines[1] || '', bios: lines[2] || '', disk: lines[3] || '' };
      })
      .catch(() => ({ uuid: '', board: '', bios: '', disk: '' }));
  }
  return windowsInfoPromise;
}

// ---- SMBIOS 三个槽位 ----
async function smbiosParts() {
  if (process.platform === 'win32') {
    // Win11 已移除 wmic，统一走 CIM（PowerShell 5.1+ 即可）；WMI 已是文本顺序
    const info = await windowsSysInfo();
    return [clean(info.uuid), clean(info.board), clean(info.bios)];
  }
  if (process.platform === 'darwin') {
    const ioreg = await run('ioreg', ['-rd1', '-c', 'IOPlatformExpertDevice']);
    return [clean((ioreg.match(/"IOPlatformUUID"\s*=\s*"([^"]+)"/) || [])[1]), '', ''];
  }
  // Linux：普通用户可能读不到（0400 root），读不到就留空，绝不拿 machine-id 顶
  return [
    uuidFromRawOrder(clean(readText('/sys/class/dmi/id/product_uuid'))),
    clean(readText('/sys/class/dmi/id/board_serial')),
    clean(readText('/sys/class/dmi/id/product_serial')),
  ];
}

async function buildMachineCode() {
  let parts = [];
  try { parts = await smbiosParts(); } catch { parts = []; }
  if (!parts.some(Boolean)) return '';
  return createHash('sha256').update(`yfyw-hwid-v2:${parts.join('|')}`).digest('hex');
}

// ---- 系统盘锚点 ----
async function windowsDiskSerial() {
  // 关键取系统分区所在物理盘：Get-Partition C → Get-Disk；不要拿 Index 0 凑数
  return (await windowsSysInfo()).disk;
}

async function linuxDiskSerial() {
  const source = (await run('findmnt', ['-no', 'SOURCE', '/'])).trim();
  if (!source) return '';
  const parent = (await run('lsblk', ['-no', 'PKNAME', source])).trim();
  if (!parent) return '';
  return readText(`/sys/block/${parent}/device/serial`) || readText(`/sys/block/${parent}/serial`);
}

async function macDiskSerial() {
  const plist = await run('diskutil', ['info', '-plist', '/']);
  return ((plist.match(/<key>MediaUUID<\/key>\s*<string>([^<]+)<\/string>/) || [])[1]) || '';
}

async function buildDiskCode() {
  let raw = '';
  try {
    if (process.platform === 'win32') raw = await windowsDiskSerial();
    else if (process.platform === 'linux') raw = await linuxDiskSerial();
    else if (process.platform === 'darwin') raw = await macDiskSerial();
  } catch { raw = ''; }
  const serial = clean(raw);
  return serial ? createHash('sha256').update(`yfyw-disk-v1:${serial}`).digest('hex') : '';
}

// 同一次进程内只采集一次（内存缓存，不落盘：清缓存/重装不影响机器码）
let cachePromise = null;
function collectDeviceIds() {
  if (!cachePromise) {
    cachePromise = (async () => {
      const collectOnce = async () => {
        const machineCode = await buildMachineCode().catch(() => '');
        const diskCode = await buildDiskCode().catch(() => '');
        return { machine_code: machineCode, disk_code: diskCode };
      };
      let ids = await collectOnce();
      // Windows 首次拉起 PowerShell 冷启动偶发超时/返回空：清掉缓存后重试一次
      if (process.platform === 'win32' && (!ids.machine_code || !ids.disk_code)) {
        windowsInfoPromise = null;
        await new Promise((resolve) => setTimeout(resolve, 1000));
        const retry = await collectOnce();
        ids = {
          machine_code: ids.machine_code || retry.machine_code,
          disk_code: ids.disk_code || retry.disk_code,
        };
      }
      return ids;
    })();
  }
  return cachePromise;
}

module.exports = { clean, uuidFromRawOrder, buildMachineCode, buildDiskCode, collectDeviceIds };
