use std::path::PathBuf;
use std::sync::mpsc::Sender;

use lume_core::{AudioTelemetry, HaloConfig};

use crate::smtc::MediaKeyAction;

#[cfg(target_os = "android")]
mod imp {
    use super::*;
    use std::sync::atomic::{AtomicBool, Ordering};
    use std::sync::OnceLock;

    use jni::objects::{GlobalRef, JClass, JValue};
    use jni::sys::{jboolean, jint, JNI_TRUE};
    use jni::{JNIEnv, JavaVM};
    use parking_lot::Mutex;

    static JAVA_VM: OnceLock<JavaVM> = OnceLock::new();
    static BRIDGE_CLASS: OnceLock<GlobalRef> = OnceLock::new();
    static MEDIA_TX: OnceLock<Mutex<Option<Sender<MediaKeyAction>>>> = OnceLock::new();
    static HALO_TILE_CB: OnceLock<Mutex<Option<Box<dyn Fn() + Send + Sync>>>> = OnceLock::new();
    static APP_BACKGROUNDED: AtomicBool = AtomicBool::new(false);
    static HALO_VISIBLE: AtomicBool = AtomicBool::new(false);

    pub fn register_media_sender(tx: Sender<MediaKeyAction>) {
        let lock = MEDIA_TX.get_or_init(|| Mutex::new(None));
        *lock.lock() = Some(tx);
    }

    pub fn register_tile_toggle_callback(cb: Box<dyn Fn() + Send + Sync>) {
        let lock = HALO_TILE_CB.get_or_init(|| Mutex::new(None));
        *lock.lock() = Some(cb);
    }

    pub fn is_app_backgrounded() -> bool {
        APP_BACKGROUNDED.load(Ordering::Relaxed)
    }

    pub fn is_halo_visible() -> bool {
        HALO_VISIBLE.load(Ordering::Relaxed)
    }

    fn with_bridge<F, R>(f: F) -> Option<R>
    where
        F: FnOnce(&mut JNIEnv<'_>, &JClass<'_>) -> jni::errors::Result<R>,
    {
        let vm = JAVA_VM.get()?;
        let cls_ref = BRIDGE_CLASS.get()?;
        let mut env = vm.attach_current_thread().ok()?;
        let cls = <&JClass>::from(cls_ref.as_obj());
        match f(&mut env, cls) {
            Ok(v) => Some(v),
            Err(err) => {
                tracing::warn!("Android JNI bridge call failed: {:?}", err);
                let _ = env.exception_clear();
                None
            }
        }
    }

    pub fn has_overlay_permission() -> bool {
        with_bridge(|env, cls| {
            let res = env.call_static_method(cls, "hasOverlayPermission", "()Z", &[])?;
            res.z()
        })
        .unwrap_or(false)
    }

    pub fn has_audio_permission() -> bool {
        with_bridge(|env, cls| {
            let res = env.call_static_method(cls, "hasAudioPermission", "()Z", &[])?;
            res.z()
        })
        .unwrap_or(false)
    }

    pub fn request_overlay_permission() -> bool {
        with_bridge(|env, cls| {
            env.call_static_method(cls, "requestOverlayPermission", "()V", &[])?;
            Ok(true)
        })
        .unwrap_or(false)
    }

    pub fn request_audio_permission() -> bool {
        with_bridge(|env, cls| {
            env.call_static_method(cls, "requestAudioPermission", "()V", &[])?;
            Ok(true)
        })
        .unwrap_or(false)
    }

    pub fn request_camera_permission() -> bool {
        with_bridge(|env, cls| {
            env.call_static_method(cls, "requestCameraPermission", "()V", &[])?;
            Ok(true)
        })
        .unwrap_or(false)
    }

    pub fn open_external_url(url: &str) -> Result<(), String> {
        let ok = with_bridge(|env, cls| {
            let j_url = env.new_string(url)?;
            let res = env.call_static_method(
                cls,
                "openExternalUrl",
                "(Ljava/lang/String;)Z",
                &[JValue::Object(&j_url)],
            )?;
            res.z()
        })
        .unwrap_or(false);
        if ok {
            Ok(())
        } else {
            Err("无法调起系统浏览器打开链接".to_string())
        }
    }

    pub fn set_halo_visible(show: bool, cfg: &HaloConfig) -> bool {
        let style_idx: jint = match cfg.style {
            lume_core::HaloStyle::Aurora => 0,
            lume_core::HaloStyle::Prism => 1,
            lume_core::HaloStyle::Razor => 2,
        };
        let shown = with_bridge(|env, cls| {
            let res = env.call_static_method(
                cls,
                "setHaloVisible",
                "(ZIF)Z",
                &[
                    JValue::Bool(if show { 1 } else { 0 }),
                    JValue::Int(style_idx),
                    JValue::Float(cfg.intensity),
                ],
            )?;
            res.z()
        })
        .unwrap_or(false);
        HALO_VISIBLE.store(shown, Ordering::Relaxed);
        shown
    }

    pub fn update_halo_config(cfg: &HaloConfig) {
        let style_idx: jint = match cfg.style {
            lume_core::HaloStyle::Aurora => 0,
            lume_core::HaloStyle::Prism => 1,
            lume_core::HaloStyle::Razor => 2,
        };
        let _ = with_bridge(|env, cls| {
            env.call_static_method(
                cls,
                "updateHaloConfig",
                "(ZZIFZ)V",
                &[
                    JValue::Bool(if cfg.enabled { 1 } else { 0 }),
                    JValue::Bool(if cfg.auto_background { 1 } else { 0 }),
                    JValue::Int(style_idx),
                    JValue::Float(cfg.intensity),
                    JValue::Bool(if cfg.show_track_toast { 1 } else { 0 }),
                ],
            )?;
            Ok(())
        });
    }

    /// Zero-JSON high-frequency telemetry push directly to native OpenGL ES 3.0 EdgeHaloOverlayService.
    /// Packs 64 spectrum bins + 18 scalar parameters into a flat 82-float primitive array.
    pub fn push_telemetry(tel: &AudioTelemetry, cfg: &HaloConfig) {
        if !HALO_VISIBLE.load(Ordering::Relaxed) {
            return;
        }
        let style_val = match cfg.style {
            lume_core::HaloStyle::Aurora => 0.0f32,
            lume_core::HaloStyle::Prism => 1.0f32,
            lume_core::HaloStyle::Razor => 2.0f32,
        };

        let mut payload = [0.0f32; 84];
        for (i, v) in tel.spectrum.iter().take(64).enumerate() {
            payload[i] = *v;
        }
        payload[64] = tel.active_colors.primary[0];
        payload[65] = tel.active_colors.primary[1];
        payload[66] = tel.active_colors.primary[2];
        payload[67] = tel.active_colors.secondary[0];
        payload[68] = tel.active_colors.secondary[1];
        payload[69] = tel.active_colors.secondary[2];
        payload[70] = tel.active_colors.accent[0];
        payload[71] = tel.active_colors.accent[1];
        payload[72] = tel.active_colors.accent[2];
        payload[73] = tel.bass;
        payload[74] = tel.mid;
        payload[75] = tel.treble;
        payload[76] = tel.chorus_bloom;
        payload[77] = cfg.intensity;
        payload[78] = style_val;
        payload[79] = if tel.is_playing { 1.0 } else { 0.0 };
        payload[80] = tel.fps_target as f32;
        payload[81] = tel.energy;
        payload[82] = tel.beat_kick;
        payload[83] = tel.snare_snap;

        let _ = with_bridge(|env, cls| {
            let jarr = env.new_float_array(84)?;
            env.set_float_array_region(&jarr, 0, &payload)?;
            env.call_static_method(cls, "onTelemetry", "([F)V", &[JValue::Object(&jarr)])?;
            Ok(())
        });
    }

    pub fn update_playback_notification(
        title: &str,
        artist: &str,
        album: &str,
        is_playing: bool,
        cover_path: Option<&str>,
    ) {
        let _ = with_bridge(|env, cls| {
            let j_title = env.new_string(title)?;
            let j_artist = env.new_string(artist)?;
            let j_album = env.new_string(album)?;
            let j_cover = env.new_string(cover_path.unwrap_or(""))?;
            env.call_static_method(
                cls,
                "updatePlaybackNotification",
                "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;ZLjava/lang/String;)V",
                &[
                    JValue::Object(&j_title),
                    JValue::Object(&j_artist),
                    JValue::Object(&j_album),
                    JValue::Bool(if is_playing { 1 } else { 0 }),
                    JValue::Object(&j_cover),
                ],
            )?;
            Ok(())
        });
    }

    pub fn scan_android_music_dirs() -> Vec<PathBuf> {
        let candidates = [
            "/storage/emulated/0/Music",
            "/storage/emulated/0/Download",
            "/storage/emulated/0/Downloads",
            "/storage/emulated/0/Netease/cloudmusic/Music",
            "/storage/emulated/0/netease/cloudmusic/Music",
            "/storage/emulated/0/qqmusic/song",
            "/storage/emulated/0/KuGou/Music",
            "/storage/emulated/0/kgmusic/download",
            "/storage/emulated/0/MIUI/music/mp3",
            "/storage/emulated/0/Audio",
        ];
        candidates
            .iter()
            .map(PathBuf::from)
            .filter(|p| p.exists() && p.is_dir())
            .collect()
    }

    // ==================== JNI Entry Points Called by Kotlin ====================

    #[no_mangle]
    pub extern "system" fn Java_studio_yueleng_player_YuelengNativeBridge_nativeInitBridge(
        env: JNIEnv<'_>,
        class: JClass<'_>,
    ) {
        if let Ok(vm) = env.get_java_vm() {
            let _ = JAVA_VM.set(vm);
        }
        if let Ok(global_cls) = env.new_global_ref(class) {
            let _ = BRIDGE_CLASS.set(global_cls);
        }
        tracing::info!("Yueleng Android JNI bridge initialized");
    }

    #[no_mangle]
    pub extern "system" fn Java_studio_yueleng_player_YuelengNativeBridge_nativeMediaAction(
        _env: JNIEnv<'_>,
        _class: JClass<'_>,
        action: jint,
    ) {
        let mapped = match action {
            0 => MediaKeyAction::Toggle,
            1 => MediaKeyAction::Play,
            2 => MediaKeyAction::Pause,
            3 => MediaKeyAction::Next,
            4 => MediaKeyAction::Previous,
            5 => MediaKeyAction::Stop,
            _ => return,
        };
        if let Some(lock) = MEDIA_TX.get() {
            if let Some(tx) = lock.lock().as_ref() {
                let _ = tx.send(mapped);
            }
        }
    }

    #[no_mangle]
    pub extern "system" fn Java_studio_yueleng_player_YuelengNativeBridge_nativeOnAppForegroundChanged(
        _env: JNIEnv<'_>,
        _class: JClass<'_>,
        is_foreground: jboolean,
    ) {
        APP_BACKGROUNDED.store(is_foreground != JNI_TRUE, Ordering::Relaxed);
    }

    #[no_mangle]
    pub extern "system" fn Java_studio_yueleng_player_YuelengNativeBridge_nativeToggleHaloFromTile(
        _env: JNIEnv<'_>,
        _class: JClass<'_>,
    ) {
        if let Some(lock) = HALO_TILE_CB.get() {
            if let Some(cb) = lock.lock().as_ref() {
                cb();
            }
        }
    }
}

#[cfg(not(target_os = "android"))]
#[allow(dead_code)]
mod imp {
    use super::*;

    pub fn register_media_sender(_tx: Sender<MediaKeyAction>) {}
    pub fn register_tile_toggle_callback(_cb: Box<dyn Fn() + Send + Sync>) {}
    pub fn is_app_backgrounded() -> bool {
        false
    }
    pub fn is_halo_visible() -> bool {
        false
    }
    pub fn has_overlay_permission() -> bool {
        true
    }
    pub fn has_audio_permission() -> bool {
        true
    }
    pub fn request_overlay_permission() -> bool {
        false
    }
    pub fn request_audio_permission() -> bool {
        false
    }
    pub fn request_camera_permission() -> bool {
        false
    }
    pub fn open_external_url(_url: &str) -> Result<(), String> {
        Err("非 Android 环境".to_string())
    }
    pub fn set_halo_visible(_show: bool, _cfg: &HaloConfig) -> bool {
        false
    }
    pub fn update_halo_config(_cfg: &HaloConfig) {}
    pub fn push_telemetry(_tel: &AudioTelemetry, _cfg: &HaloConfig) {}
    pub fn update_playback_notification(
        _title: &str,
        _artist: &str,
        _album: &str,
        _is_playing: bool,
        _cover_path: Option<&str>,
    ) {
    }
    pub fn scan_android_music_dirs() -> Vec<PathBuf> {
        Vec::new()
    }
}

pub use imp::*;
