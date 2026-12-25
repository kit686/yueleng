use lume_core::MonitorInfo;

#[cfg(windows)]
mod imp {
    use super::*;
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM, POINT, RECT};
    use windows::Win32::Graphics::Gdi::{
        EnumDisplayMonitors, GetMonitorInfoW, MonitorFromWindow, HDC, HMONITOR, MONITORINFOEXW,
        MONITOR_DEFAULTTONEAREST,
    };
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    use windows::Win32::UI::Shell::{
        SHQueryUserNotificationState, QUERY_USER_NOTIFICATION_STATE, QUNS_PRESENTATION_MODE,
        QUNS_RUNNING_D3D_FULL_SCREEN,
    };
    use windows::Win32::UI::WindowsAndMessaging::{
        GetClassNameW, GetCursorPos, GetForegroundWindow, GetSystemMetrics, GetWindow,
        GetWindowLongPtrW, GetWindowRect, IsIconic, IsWindowVisible, SetWindowDisplayAffinity,
        SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE, GWL_STYLE, GW_HWNDPREV, HWND_TOPMOST,
        SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN, SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN,
        SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOSIZE, SWP_SHOWWINDOW,
        WDA_EXCLUDEFROMCAPTURE, WDA_NONE, WS_CAPTION, WS_EX_LAYERED, WS_EX_NOACTIVATE,
        WS_EX_TOOLWINDOW, WS_EX_TOPMOST, WS_EX_TRANSPARENT,
    };

    unsafe extern "system" fn monitor_enum_proc(
        hmonitor: HMONITOR,
        _hdc: HDC,
        _lprect: *mut RECT,
        lparam: LPARAM,
    ) -> BOOL {
        let list = &mut *(lparam.0 as *mut Vec<MonitorInfo>);
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(hmonitor, &mut info.monitorInfo as *mut _ as *mut _).as_bool() {
            let r = info.monitorInfo.rcMonitor;
            let raw_name = String::from_utf16_lossy(
                &info
                    .szDevice
                    .iter()
                    .copied()
                    .take_while(|&c| c != 0)
                    .collect::<Vec<u16>>(),
            );
            let is_primary = (info.monitorInfo.dwFlags & 1) != 0;
            let idx = list.len() + 1;
            let friendly = if is_primary {
                format!("主显示器 ({}×{})", r.right - r.left, r.bottom - r.top)
            } else {
                format!("显示器 {} ({}×{})", idx, r.right - r.left, r.bottom - r.top)
            };
            list.push(MonitorInfo {
                id: if raw_name.is_empty() {
                    format!("display_{}", idx)
                } else {
                    raw_name
                },
                name: friendly,
                x: r.left,
                y: r.top,
                width: (r.right - r.left).max(1) as u32,
                height: (r.bottom - r.top).max(1) as u32,
                is_primary,
            });
        }
        BOOL(1)
    }

    pub fn enumerate_monitors() -> Vec<MonitorInfo> {
        let mut list: Vec<MonitorInfo> = Vec::new();
        unsafe {
            let ptr = &mut list as *mut Vec<MonitorInfo> as isize;
            let _ = EnumDisplayMonitors(HDC(std::ptr::null_mut()), None, Some(monitor_enum_proc), LPARAM(ptr));
        }
        if list.is_empty() {
            list.push(MonitorInfo {
                id: "primary".to_string(),
                name: "主显示器".to_string(),
                x: 0,
                y: 0,
                width: 1920,
                height: 1080,
                is_primary: true,
            });
        }
        list
    }

    #[derive(Clone)]
    struct RawMonitorRects {
        id: String,
        is_primary: bool,
        full: RECT,
        work: RECT,
    }

    unsafe extern "system" fn raw_monitor_enum_proc(
        hmonitor: HMONITOR,
        _hdc: HDC,
        _lprect: *mut RECT,
        lparam: LPARAM,
    ) -> BOOL {
        let list = &mut *(lparam.0 as *mut Vec<RawMonitorRects>);
        let mut info = MONITORINFOEXW::default();
        info.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
        if GetMonitorInfoW(hmonitor, &mut info.monitorInfo as *mut _ as *mut _).as_bool() {
            let raw_name = String::from_utf16_lossy(
                &info
                    .szDevice
                    .iter()
                    .copied()
                    .take_while(|&c| c != 0)
                    .collect::<Vec<u16>>(),
            );
            let is_primary = (info.monitorInfo.dwFlags & 1) != 0;
            let idx = list.len() + 1;
            list.push(RawMonitorRects {
                id: if raw_name.is_empty() {
                    format!("display_{}", idx)
                } else {
                    raw_name
                },
                is_primary,
                full: info.monitorInfo.rcMonitor,
                work: info.monitorInfo.rcWork,
            });
        }
        BOOL(1)
    }

    fn enumerate_raw_monitors() -> Vec<RawMonitorRects> {
        let mut list: Vec<RawMonitorRects> = Vec::new();
        unsafe {
            let ptr = &mut list as *mut Vec<RawMonitorRects> as isize;
            let _ = EnumDisplayMonitors(
                HDC(std::ptr::null_mut()),
                None,
                Some(raw_monitor_enum_proc),
                LPARAM(ptr),
            );
        }
        list
    }

    /// Applies OS-level click-through, non-activating, toolwindow, screen-capture protection,
    /// and positions the transparent edge halo overlay over the chosen monitor(s).
    pub fn configure_halo_hwnd(
        hwnd_raw: isize,
        monitor_mode: &str,
        exclude_from_capture: bool,
        avoid_taskbar: bool,
        show_now: bool,
    ) {
        let hwnd = HWND(hwnd_raw as *mut c_void);
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let new_ex = ex
                | (WS_EX_LAYERED.0 as isize)
                | (WS_EX_TRANSPARENT.0 as isize)
                | (WS_EX_TOOLWINDOW.0 as isize)
                | (WS_EX_NOACTIVATE.0 as isize)
                | (WS_EX_TOPMOST.0 as isize);
            let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex);

            let affinity = if exclude_from_capture {
                WDA_EXCLUDEFROMCAPTURE
            } else {
                WDA_NONE
            };
            let _ = SetWindowDisplayAffinity(hwnd, affinity);

            let (x, y, w, h) = resolve_monitor_rect(monitor_mode, avoid_taskbar);
            let mut flags = SWP_NOACTIVATE | SWP_FRAMECHANGED;
            if show_now {
                flags |= SWP_SHOWWINDOW;
            }
            let _ = SetWindowPos(hwnd, HWND_TOPMOST, x, y, w, h, flags);
        }
    }

    /// Dynamically toggles WS_EX_TRANSPARENT on the background edge-halo HWND so ONLY a tiny
    /// close-button hit-rect on the corner track-change toast becomes clickable when hovered,
    /// while preserving WS_EX_NOACTIVATE (never steals focus) and 100% click-through everywhere else.
    pub fn set_halo_click_through(hwnd_raw: isize, click_through: bool) {
        let hwnd = HWND(hwnd_raw as *mut c_void);
        unsafe {
            let ex = GetWindowLongPtrW(hwnd, GWL_EXSTYLE);
            let base = ex
                | (WS_EX_LAYERED.0 as isize)
                | (WS_EX_TOOLWINDOW.0 as isize)
                | (WS_EX_NOACTIVATE.0 as isize)
                | (WS_EX_TOPMOST.0 as isize);
            let new_ex = if click_through {
                base | (WS_EX_TRANSPARENT.0 as isize)
            } else {
                base & !(WS_EX_TRANSPARENT.0 as isize)
            };
            if new_ex != ex {
                let _ = SetWindowLongPtrW(hwnd, GWL_EXSTYLE, new_ex);
                let _ = SetWindowPos(
                    hwnd,
                    HWND_TOPMOST,
                    0,
                    0,
                    0,
                    0,
                    SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE | SWP_FRAMECHANGED,
                );
            }
        }
    }

    pub fn cursor_in_rect(left: i32, top: i32, right: i32, bottom: i32) -> bool {
        unsafe {
            let mut pt = POINT::default();
            if GetCursorPos(&mut pt).is_ok() {
                return pt.x >= left && pt.x <= right && pt.y >= top && pt.y <= bottom;
            }
        }
        false
    }

    /// Gently re-asserts HWND_TOPMOST when Windows taskbar (`Shell_TrayWnd`) rises above our
    /// click-through halo after the user interacts with the taskbar or Start menu.
    pub fn reassert_halo_topmost(hwnd_raw: isize) {
        let hwnd = HWND(hwnd_raw as *mut c_void);
        unsafe {
            if !IsWindowVisible(hwnd).as_bool() {
                return;
            }
            // Check if any topmost window (such as Shell_TrayWnd) moved above us
            if let Ok(prev) = GetWindow(hwnd, GW_HWNDPREV) {
                if !prev.0.is_null() {
                    let _ = SetWindowPos(
                        hwnd,
                        HWND_TOPMOST,
                        0,
                        0,
                        0,
                        0,
                        SWP_NOMOVE | SWP_NOSIZE | SWP_NOACTIVATE,
                    );
                }
            }
        }
    }

    pub fn open_external_url(url: &str) -> Result<(), String> {
        std::process::Command::new("cmd")
            .args(["/C", "start", "", url])
            .spawn()
            .map(|_| ())
            .map_err(|e| format!("打开外部链接失败：{}", e))
    }

    fn resolve_monitor_rect(monitor_mode: &str, avoid_taskbar: bool) -> (i32, i32, i32, i32) {
        if monitor_mode == "all" {
            unsafe {
                let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
                let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
                let w = GetSystemMetrics(SM_CXVIRTUALSCREEN).max(640);
                let h = GetSystemMetrics(SM_CYVIRTUALSCREEN).max(480);
                return (x, y, w, h);
            }
        }
        let monitors = enumerate_raw_monitors();
        let chosen = if monitor_mode == "primary" {
            monitors.iter().find(|m| m.is_primary).or_else(|| monitors.first())
        } else {
            monitors
                .iter()
                .find(|m| m.id == monitor_mode)
                .or_else(|| monitors.iter().find(|m| m.is_primary))
                .or_else(|| monitors.first())
        };
        if let Some(m) = chosen {
            let r = if avoid_taskbar { m.work } else { m.full };
            (r.left, r.top, (r.right - r.left).max(640), (r.bottom - r.top).max(480))
        } else {
            (0, 0, 1920, 1080)
        }
    }

    /// Detects fullscreen D3D games, presentation mode, or borderless fullscreen video players.
    pub fn is_fullscreen_app_active(own_hwnds: &[isize]) -> bool {
        unsafe {
            if let Ok(state) = SHQueryUserNotificationState() {
                if state == QUNS_RUNNING_D3D_FULL_SCREEN || state == QUNS_PRESENTATION_MODE {
                    return true;
                }
                let _ = state as QUERY_USER_NOTIFICATION_STATE;
            }

            let fg = GetForegroundWindow();
            if fg.0.is_null() {
                return false;
            }
            let fg_raw = fg.0 as isize;
            if own_hwnds.contains(&fg_raw) {
                return false;
            }

            // Ignore Windows desktop & shell chrome
            let mut class_buf = [0u16; 128];
            let len = GetClassNameW(fg, &mut class_buf);
            if len > 0 {
                let class_name = String::from_utf16_lossy(&class_buf[..len as usize]);
                if matches!(
                    class_name.as_str(),
                    "Progman" | "WorkerW" | "Shell_TrayWnd" | "Shell_SecondaryTrayWnd" | "Windows.UI.Core.CoreWindow"
                ) {
                    return false;
                }
            }

            let style = GetWindowLongPtrW(fg, GWL_STYLE) as u32;
            let has_caption = (style & WS_CAPTION.0) == WS_CAPTION.0;

            let mut win_rect = RECT::default();
            if GetWindowRect(fg, &mut win_rect).is_err() {
                return false;
            }

            let hmon = MonitorFromWindow(fg, MONITOR_DEFAULTTONEAREST);
            let mut minfo = MONITORINFOEXW::default();
            minfo.monitorInfo.cbSize = size_of::<MONITORINFOEXW>() as u32;
            if !GetMonitorInfoW(hmon, &mut minfo.monitorInfo as *mut _ as *mut _).as_bool() {
                return false;
            }
            let mrect = minfo.monitorInfo.rcMonitor;

            let covers_monitor = win_rect.left <= mrect.left + 2
                && win_rect.top <= mrect.top + 2
                && win_rect.right >= mrect.right - 2
                && win_rect.bottom >= mrect.bottom - 2;

            // Fullscreen borderless video/game covers entire monitor including taskbar without caption
            covers_monitor && !has_caption
        }
    }

    pub fn is_on_battery() -> bool {
        unsafe {
            let mut status = SYSTEM_POWER_STATUS::default();
            if GetSystemPowerStatus(&mut status).is_ok() {
                return status.ACLineStatus == 0;
            }
        }
        false
    }

    /// Returns true when the main player window is minimized, hidden to tray, or unfocused behind other apps.
    pub fn is_main_window_backgrounded(main_hwnd_raw: isize) -> bool {
        let hwnd = HWND(main_hwnd_raw as *mut c_void);
        unsafe {
            if !IsWindowVisible(hwnd).as_bool() || IsIconic(hwnd).as_bool() {
                return true;
            }
            let fg = GetForegroundWindow();
            fg.0 as isize != main_hwnd_raw
        }
    }
}

#[cfg(not(windows))]
#[allow(dead_code)]
mod imp {
    use super::*;

    pub fn enumerate_monitors() -> Vec<MonitorInfo> {
        vec![MonitorInfo {
            id: "primary".to_string(),
            name: "主显示器".to_string(),
            x: 0,
            y: 0,
            width: 1920,
            height: 1080,
            is_primary: true,
        }]
    }

    pub fn configure_halo_hwnd(_: isize, _: &str, _: bool, _: bool, _: bool) {}
    pub fn set_halo_click_through(_: isize, _: bool) {}
    pub fn cursor_in_rect(_: i32, _: i32, _: i32, _: i32) -> bool {
        false
    }
    pub fn reassert_halo_topmost(_: isize) {}
    pub fn open_external_url(_: &str) -> Result<(), String> {
        Err("当前平台不支持桌面外部链接启动".to_string())
    }
    pub fn is_fullscreen_app_active(_: &[isize]) -> bool {
        false
    }
    pub fn is_on_battery() -> bool {
        false
    }
    pub fn is_main_window_backgrounded(_: isize) -> bool {
        false
    }
}

pub use imp::*;
