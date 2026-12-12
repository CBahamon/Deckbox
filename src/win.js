// Small Windows helpers through user32/kernel32 (koffi FFI).
import koffi from 'koffi'
import { basename } from 'node:path'

const user32 = koffi.load('user32.dll')
const kernel32 = koffi.load('kernel32.dll')

const HWND = koffi.pointer('HWND', koffi.opaque())
const EnumWindowsProc = koffi.proto('bool __stdcall EnumWindowsProc(HWND hwnd, intptr_t lParam)')

const EnumWindows = user32.func('bool __stdcall EnumWindows(EnumWindowsProc *cb, intptr_t lParam)')
const IsWindowVisible = user32.func('bool __stdcall IsWindowVisible(HWND hwnd)')
const IsIconic = user32.func('bool __stdcall IsIconic(HWND hwnd)')
const GetWindowTextLengthW = user32.func('int __stdcall GetWindowTextLengthW(HWND hwnd)')
const GetWindow = user32.func('HWND __stdcall GetWindow(HWND hwnd, uint32_t cmd)')
const GetWindowThreadProcessId = user32.func('uint32_t __stdcall GetWindowThreadProcessId(HWND hwnd, _Out_ uint32_t *pid)')
const ShowWindow = user32.func('bool __stdcall ShowWindow(HWND hwnd, int cmd)')
const SetForegroundWindow = user32.func('bool __stdcall SetForegroundWindow(HWND hwnd)')
const BringWindowToTop = user32.func('bool __stdcall BringWindowToTop(HWND hwnd)')
const GetForegroundWindow = user32.func('HWND __stdcall GetForegroundWindow()')
const keybd_event = user32.func('void __stdcall keybd_event(uint8_t vk, uint8_t scan, uint32_t flags, uintptr_t extra)')

const OpenProcess = kernel32.func('void * __stdcall OpenProcess(uint32_t access, bool inherit, uint32_t pid)')
const CloseHandle = kernel32.func('bool __stdcall CloseHandle(void *h)')
const QueryFullProcessImageNameW = kernel32.func(
  'bool __stdcall QueryFullProcessImageNameW(void *h, uint32_t flags, _Out_ uint16_t *name, _Inout_ uint32_t *size)',
)

const SW_RESTORE = 9
const GW_OWNER = 4
const VK_MENU = 0x12
const KEYUP = 0x0002
const PROCESS_QUERY_LIMITED_INFORMATION = 0x1000

const pathCache = new Map()
/** Full path of a process's program, or null (e.g. protected processes). */
function exePathOf(pid) {
  if (pathCache.has(pid)) return pathCache.get(pid)
  let path = null
  const h = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid)
  if (h) {
    const buf = new Uint16Array(1024)
    const size = [buf.length]
    if (QueryFullProcessImageNameW(h, 0, buf, size)) path = Buffer.from(buf.buffer, 0, size[0] * 2).toString('utf16le')
    CloseHandle(h)
  }
  if (pathCache.size > 500) pathCache.clear()
  pathCache.set(pid, path)
  return path
}
const exeNameOf = (pid) => {
  const p = exePathOf(pid)
  return p ? basename(p).toLowerCase() : null
}

const GetWindowTextW = user32.func('int __stdcall GetWindowTextW(HWND hwnd, _Out_ uint16_t *text, int max)')

function titleOf(hwnd) {
  const buf = new Uint16Array(512)
  const n = GetWindowTextW(hwnd, buf, buf.length)
  return Buffer.from(buf.buffer, 0, n * 2).toString('utf16le')
}

/**
 * Top-level app windows (visible, titled, not owned) of a program, e.g. 'discord.exe'.
 * @param {RegExp} [title] only windows whose title matches
 */
export function windowsOf(exe, title) {
  exe = exe.toLowerCase()
  const found = []
  const cb = koffi.register((hwnd) => {
    if (IsWindowVisible(hwnd) && GetWindowTextLengthW(hwnd) > 0 && !GetWindow(hwnd, GW_OWNER)) {
      const pid = [0]
      GetWindowThreadProcessId(hwnd, pid)
      if (exeNameOf(pid[0]) === exe && (!title || title.test(titleOf(hwnd)))) found.push(hwnd)
    }
    return true
  }, koffi.pointer(EnumWindowsProc))
  try {
    EnumWindows(cb, 0)
  } finally {
    koffi.unregister(cb)
  }
  return found
}

/** Restore and bring a window to the front, past Windows' focus-stealing lock. */
export function focusWindow(hwnd) {
  if (IsIconic(hwnd)) ShowWindow(hwnd, SW_RESTORE)
  // A tapped Alt key counts as user input, which lets this process change the foreground window.
  keybd_event(VK_MENU, 0, 0, 0)
  keybd_event(VK_MENU, 0, KEYUP, 0)
  SetForegroundWindow(hwnd)
  BringWindowToTop(hwnd)
  return koffi.address(GetForegroundWindow()) === koffi.address(hwnd)
}

/** Focus the program's window if it has one. @returns true when a window was found */
export function focusApp(exe, title) {
  const [hwnd] = windowsOf(exe, title)
  if (!hwnd) return false
  focusWindow(hwnd)
  return true
}

const RECT = koffi.struct('RECT', { left: 'int32', top: 'int32', right: 'int32', bottom: 'int32' })
const MONITORINFO = koffi.struct('MONITORINFO', { cbSize: 'uint32', rcMonitor: RECT, rcWork: RECT, dwFlags: 'uint32' })
const GetWindowRect = user32.func('bool __stdcall GetWindowRect(HWND hwnd, _Out_ RECT *rect)')
const MonitorFromWindow = user32.func('void * __stdcall MonitorFromWindow(HWND hwnd, uint32_t flags)')
const GetMonitorInfoW = user32.func('bool __stdcall GetMonitorInfoW(void *mon, _Inout_ MONITORINFO *info)')
const GetClassNameW = user32.func('int __stdcall GetClassNameW(HWND hwnd, _Out_ uint16_t *name, int max)')

function classOf(hwnd) {
  const buf = new Uint16Array(256)
  const n = GetClassNameW(hwnd, buf, buf.length)
  return Buffer.from(buf.buffer, 0, n * 2).toString('utf16le')
}

const SHELL_CLASSES = new Set(['Progman', 'WorkerW', 'Shell_TrayWnd', 'Shell_SecondaryTrayWnd'])

/** The window in front: its program, title and whether it covers its whole monitor (a game, a video…). */
export function foregroundInfo() {
  const fg = GetForegroundWindow()
  if (!fg) return null
  const pid = [0]
  GetWindowThreadProcessId(fg, pid)
  const cls = classOf(fg)
  const rect = {}
  const info = { cbSize: koffi.sizeof(MONITORINFO), rcMonitor: {}, rcWork: {}, dwFlags: 0 }
  let fullscreen = false
  if (!SHELL_CLASSES.has(cls) && GetWindowRect(fg, rect) && GetMonitorInfoW(MonitorFromWindow(fg, 2), info)) {
    const m = info.rcMonitor
    fullscreen = rect.left <= m.left && rect.top <= m.top && rect.right >= m.right && rect.bottom >= m.bottom
  }
  return { exe: exeNameOf(pid[0]), path: exePathOf(pid[0]), title: titleOf(fg), fullscreen }
}

/** Is the program (optionally a window whose title matches) the one in front right now? */
export function isInFront(exe, title) {
  const fg = GetForegroundWindow()
  if (!fg) return null
  const pid = [0]
  GetWindowThreadProcessId(fg, pid)
  if (exeNameOf(pid[0]) !== exe.toLowerCase()) return null
  if (title && !title.test(titleOf(fg))) return null
  return fg
}

export function minimizeWindow(hwnd) {
  ShowWindow(hwnd, 6) // SW_MINIMIZE: also activates the next window, like clicking "_"
}

/** Switch to the previous window, like a quick Alt+Tab. */
export function altTab() {
  keybd_event(VK_MENU, 0, 0, 0)
  keybd_event(0x09, 0, 0, 0) // Tab
  keybd_event(0x09, 0, KEYUP, 0)
  keybd_event(VK_MENU, 0, KEYUP, 0)
}

export const VK = Object.freeze({ VOLUME_MUTE: 0xad, VOLUME_DOWN: 0xae, VOLUME_UP: 0xaf, LWIN: 0x5b, ALT: 0x12, PRINT: 0x2c })

/** Press keys together and release them in reverse order, e.g. combo(VK.LWIN, VK.ALT, VK.PRINT). */
export function combo(...vks) {
  for (const vk of vks) keybd_event(vk, 0, 0, 0)
  for (const vk of [...vks].reverse()) keybd_event(vk, 0, KEYUP, 0)
}

/** Does the program still have a window (the game is still open)? */
export const hasWindow = (exe) => windowsOf(exe).length > 0

/** Tap a key like the keyboard would (volume keys show Windows' own volume flyout). */
export function tapKey(vk, times = 1) {
  for (let i = 0; i < times; i++) {
    keybd_event(vk, 0, 0, 0)
    keybd_event(vk, 0, KEYUP, 0)
  }
}
