use lume_core::MonitorInfo;

#[cfg(windows)]
mod imp {
    use super::*;
    use std::ffi::c_void;
    use std::mem::size_of;
    use windows::Win32::Foundation::{BOOL, HWND, LPARAM, RECT};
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
        GetClassNameW, GetForegroundWindow, GetSystemMetrics, GetWindowLongPtrW, GetWindowRect,
        IsIconic, IsWindowVisible, SetWindowDisplayAffinity, SetWindowLongPtrW, SetWindowPos,
        GWL_EXSTYLE, GWL_STYLE, HWND_TOPMOST, SM_CXVIRTUALSCREEN, SM_CYVIRTUALSCREEN,
        SM_XVIRTUALSCREEN, SM_YVIRTUALSCREEN, SWP_FRAMECHANGED, SWP_NOACTIVATE, SWP_SHOWWINDOW,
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

    /// Applies OS-level click-through, non-activating, toolwindow, screen-capture protection,
    /// and positions the transparent edge halo overlay over the chosen monitor(s).
    pub fn configure_halo_hwnd(
        hwnd_raw: isize,
        monitor_mode: &str,
        exclude_from_capture: bool,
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

            let (x, y, w, h) = resolve_monitor_rect(monitor_mode);
            let mut flags = SWP_NOACTIVATE | SWP_FRAMECHANGED;
            if show_now {
                flags |= SWP_SHOWWINDOW;
            }
            let _ = SetWindowPos(hwnd, HWND_TOPMOST, x, y, w, h, flags);
        }
    }

    fn resolve_monitor_rect(monitor_mode: &str) -> (i32, i32, i32, i32) {
        if monitor_mode == "all" {
            unsafe {
                let x = GetSystemMetrics(SM_XVIRTUALSCREEN);
                let y = GetSystemMetrics(SM_YVIRTUALSCREEN);
                let w = GetSystemMetrics(SM_CXVIRTUALSCREEN).max(640);
                let h = GetSystemMetrics(SM_CYVIRTUALSCREEN).max(480);
                return (x, y, w, h);
            }
        }
        let monitors = enumerate_monitors();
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
            (m.x, m.y, m.width as i32, m.height as i32)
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

    pub fn configure_halo_hwnd(_: isize, _: &str, _: bool, _: bool) {}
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
