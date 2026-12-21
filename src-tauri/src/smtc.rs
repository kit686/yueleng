use std::sync::mpsc::Sender;

#[derive(Debug, Clone)]
pub enum MediaKeyAction {
    Play,
    Pause,
    Toggle,
    Next,
    Previous,
    Stop,
}

#[cfg(windows)]
mod imp {
    use super::*;
    use souvlaki::{MediaControlEvent, MediaControls, MediaMetadata, MediaPlayback, PlatformConfig};
    use std::ffi::c_void;

    pub struct SmtcController {
        controls: Option<MediaControls>,
    }

    impl SmtcController {
        pub fn new(hwnd_raw: Option<isize>, tx: Sender<MediaKeyAction>) -> Self {
            let hwnd = hwnd_raw.map(|h| h as *mut c_void);
            let config = PlatformConfig {
                dbus_name: "studio.yueleng.player",
                display_name: "乐棱",
                hwnd,
            };

            let controls = MediaControls::new(config).ok().and_then(|mut ctrl| {
                let attach_res = ctrl.attach(move |event: MediaControlEvent| match event {
                    MediaControlEvent::Play => {
                        let _ = tx.send(MediaKeyAction::Play);
                    }
                    MediaControlEvent::Pause => {
                        let _ = tx.send(MediaKeyAction::Pause);
                    }
                    MediaControlEvent::Toggle => {
                        let _ = tx.send(MediaKeyAction::Toggle);
                    }
                    MediaControlEvent::Next => {
                        let _ = tx.send(MediaKeyAction::Next);
                    }
                    MediaControlEvent::Previous => {
                        let _ = tx.send(MediaKeyAction::Previous);
                    }
                    MediaControlEvent::Stop => {
                        let _ = tx.send(MediaKeyAction::Stop);
                    }
                    _ => {}
                });
                if attach_res.is_ok() {
                    Some(ctrl)
                } else {
                    None
                }
            });

            Self { controls }
        }

        pub fn set_metadata(
            &mut self,
            title: &str,
            artist: &str,
            album: &str,
            cover_url: Option<&str>,
            duration_ms: u64,
        ) {
            if let Some(ctrl) = self.controls.as_mut() {
                let dur = if duration_ms > 0 {
                    Some(std::time::Duration::from_millis(duration_ms))
                } else {
                    None
                };
                let _ = ctrl.set_metadata(MediaMetadata {
                    title: Some(title),
                    artist: Some(artist),
                    album: Some(album),
                    cover_url,
                    duration: dur,
                });
            }
        }

        pub fn set_playback(&mut self, playing: bool) {
            if let Some(ctrl) = self.controls.as_mut() {
                let state = if playing {
                    MediaPlayback::Playing { progress: None }
                } else {
                    MediaPlayback::Paused { progress: None }
                };
                let _ = ctrl.set_playback(state);
            }
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use super::*;

    pub struct SmtcController;
    impl SmtcController {
        pub fn new(_: Option<isize>, _: Sender<MediaKeyAction>) -> Self {
            Self
        }
        pub fn set_metadata(&mut self, _: &str, _: &str, _: &str, _: Option<&str>, _: u64) {}
        pub fn set_playback(&mut self, _: bool) {}
    }
}

pub use imp::SmtcController;
