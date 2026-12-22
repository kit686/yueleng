use std::collections::VecDeque;
use std::fs::File;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::Arc;
use std::thread;
use std::time::Duration;

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
use cpal::{FromSample, SampleFormat};
use lume_core::dsp::PcmTap;
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::{FormatOptions, SeekMode, SeekTo};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;
use symphonia::core::units::Time;

const BUFFER_TARGET_SAMPLES: usize = 48_000 * 2; // ~1s stereo headroom

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AudioDeviceInfo {
    pub name: String,
    pub is_default: bool,
    pub active: bool,
}

enum DecoderCommand {
    Load {
        path: PathBuf,
        generation: u64,
        reply: std::sync::mpsc::Sender<Result<u64, String>>,
    },
    Seek {
        position_ms: u64,
    },
    Stop,
}

enum OutputCommand {
    /// Switch to specific device name (None = current system default) or ensure stream is healthy
    EnsureOrSwitch(Option<String>),
}

/// Bulletproof cross-format Windows/Desktop native audio playback engine.
/// - Supports F32, I16, U16, I32 CPAL output formats seamlessly
/// - Zero heap allocation inside real-time WASAPI audio callback
/// - Automatically recovers or switches output devices cleanly without restarting the app
/// - Synchronously validates decoding & pre-buffers initial audio before confirming playback
pub struct SafeAudioEngine {
    dec_tx: std::sync::mpsc::Sender<DecoderCommand>,
    out_tx: std::sync::mpsc::Sender<OutputCommand>,
    is_playing: Arc<AtomicBool>,
    volume_bits: Arc<AtomicU32>,
    position_ms: Arc<AtomicU64>,
    duration_ms: Arc<AtomicU64>,
    output_sample_rate: Arc<AtomicU32>,
    generation: Arc<AtomicU64>,
    finished_flag: Arc<AtomicBool>,
    active_device_name: Arc<Mutex<String>>,
    stream_healthy: Arc<AtomicBool>,
    last_error: Arc<Mutex<Option<String>>>,
}

impl SafeAudioEngine {
    pub fn new(pcm_tap: Arc<Mutex<PcmTap>>) -> Self {
        let is_playing = Arc::new(AtomicBool::new(false));
        let volume_bits = Arc::new(AtomicU32::new(0.85f32.to_bits()));
        let position_ms = Arc::new(AtomicU64::new(0));
        let duration_ms = Arc::new(AtomicU64::new(0));
        let output_sample_rate = Arc::new(AtomicU32::new(48000));
        let generation = Arc::new(AtomicU64::new(0));
        let finished_flag = Arc::new(AtomicBool::new(false));
        let pcm_ring: Arc<Mutex<VecDeque<f32>>> =
            Arc::new(Mutex::new(VecDeque::with_capacity(BUFFER_TARGET_SAMPLES * 2)));
        let eof_reached = Arc::new(AtomicBool::new(false));
        let active_device_name = Arc::new(Mutex::new(String::new()));
        let stream_healthy = Arc::new(AtomicBool::new(false));
        let last_error = Arc::new(Mutex::new(None));

        let (dec_tx, dec_rx) = std::sync::mpsc::channel::<DecoderCommand>();
        let (out_tx, out_rx) = std::sync::mpsc::channel::<OutputCommand>();

        // ==================== Dedicated Output Stream Owner Thread ====================
        {
            let ring_out = pcm_ring.clone();
            let playing_out = is_playing.clone();
            let vol_out = volume_bits.clone();
            let pos_out = position_ms.clone();
            let sr_out = output_sample_rate.clone();
            let eof_out = eof_reached.clone();
            let fin_out = finished_flag.clone();
            let tap_out = pcm_tap.clone();
            let dev_name_out = active_device_name.clone();
            let healthy_out = stream_healthy.clone();
            let err_out = last_error.clone();

            let (ready_tx, ready_rx) = std::sync::mpsc::channel::<()>();

            thread::spawn(move || {
                let mut current_stream: Option<cpal::Stream> = None;
                let mut preferred_device: Option<String> = None;

                let mut rebuild_stream = |target_name: Option<&str>| {
                    current_stream = None;
                    healthy_out.store(false, Ordering::Relaxed);

                    let host = cpal::default_host();
                    #[cfg(target_os = "android")]
                    let device = {
                        let _ = target_name;
                        host.default_output_device()
                    };
                    #[cfg(not(target_os = "android"))]
                    let device = if let Some(name) = target_name {
                        host.output_devices()
                            .ok()
                            .and_then(|mut devs| devs.find(|d| d.name().ok().as_deref() == Some(name)))
                            .or_else(|| host.default_output_device())
                    } else {
                        host.default_output_device()
                    };

                    let Some(device) = device else {
                        let msg = "未检测到可用的音频输出设备".to_string();
                        tracing::error!("{}", msg);
                        *err_out.lock() = Some(msg);
                        return;
                    };

                    let dev_label = device.name().unwrap_or_else(|_| "默认音频输出".to_string());

                    // On Android (Oboe), try a tight low-latency 20ms (960 frames @ 48kHz) buffer first
                    // so visual beat reactivity stays locked to speaker output, falling back to Default if rejected.
                    #[cfg(target_os = "android")]
                    let (sample_rate, channels, sample_format, config) = {
                        let sr = 48_000u32;
                        let ch = 2usize;
                        let cfg = cpal::StreamConfig {
                            channels: ch as u16,
                            sample_rate: cpal::SampleRate(sr),
                            buffer_size: cpal::BufferSize::Fixed(960),
                        };
                        (sr, ch, SampleFormat::F32, cfg)
                    };

                    #[cfg(not(target_os = "android"))]
                    let (sample_rate, channels, sample_format, config) = {
                        let default_cfg = match device.default_output_config() {
                            Ok(c) => c,
                            Err(e) => {
                                let msg = format!("无法读取音频设备配置 ({}): {}", dev_label, e);
                                tracing::error!("{}", msg);
                                *err_out.lock() = Some(msg);
                                return;
                            }
                        };
                        let sr = default_cfg.sample_rate().0;
                        let ch = default_cfg.channels() as usize;
                        let fmt = default_cfg.sample_format();
                        let cfg: cpal::StreamConfig = default_cfg.into();
                        (sr, ch, fmt, cfg)
                    };

                    sr_out.store(sample_rate, Ordering::Relaxed);
                    tap_out.lock().set_sample_rate(sample_rate);

                    tracing::info!(
                        "Opening audio stream: device='{}', sr={}Hz, ch={}, fmt={:?}",
                        dev_label,
                        sample_rate,
                        channels,
                        sample_format
                    );

                    let build_attempt = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
                        let res = match sample_format {
                            SampleFormat::F32 => build_typed_stream::<f32>(
                                &device,
                                &config,
                                channels,
                                sample_rate,
                                ring_out.clone(),
                                playing_out.clone(),
                                vol_out.clone(),
                                pos_out.clone(),
                                eof_out.clone(),
                                fin_out.clone(),
                                tap_out.clone(),
                                healthy_out.clone(),
                                err_out.clone(),
                            ),
                            SampleFormat::I16 => build_typed_stream::<i16>(
                                &device,
                                &config,
                                channels,
                                sample_rate,
                                ring_out.clone(),
                                playing_out.clone(),
                                vol_out.clone(),
                                pos_out.clone(),
                                eof_out.clone(),
                                fin_out.clone(),
                                tap_out.clone(),
                                healthy_out.clone(),
                                err_out.clone(),
                            ),
                            SampleFormat::U16 => build_typed_stream::<u16>(
                                &device,
                                &config,
                                channels,
                                sample_rate,
                                ring_out.clone(),
                                playing_out.clone(),
                                vol_out.clone(),
                                pos_out.clone(),
                                eof_out.clone(),
                                fin_out.clone(),
                                tap_out.clone(),
                                healthy_out.clone(),
                                err_out.clone(),
                            ),
                            SampleFormat::I32 => build_typed_stream::<i32>(
                                &device,
                                &config,
                                channels,
                                sample_rate,
                                ring_out.clone(),
                                playing_out.clone(),
                                vol_out.clone(),
                                pos_out.clone(),
                                eof_out.clone(),
                                fin_out.clone(),
                                tap_out.clone(),
                                healthy_out.clone(),
                                err_out.clone(),
                            ),
                            other => Err(format!("不支持的音频采样格式: {:?}", other)),
                        };

                        // Android fallback chain: F32 Fixed(960) -> F32 Default -> I16 Default
                        #[cfg(target_os = "android")]
                        let res = if res.is_err() {
                            let default_cfg = cpal::StreamConfig {
                                channels: channels as u16,
                                sample_rate: cpal::SampleRate(sample_rate),
                                buffer_size: cpal::BufferSize::Default,
                            };
                            let f32_def = build_typed_stream::<f32>(
                                &device,
                                &default_cfg,
                                channels,
                                sample_rate,
                                ring_out.clone(),
                                playing_out.clone(),
                                vol_out.clone(),
                                pos_out.clone(),
                                eof_out.clone(),
                                fin_out.clone(),
                                tap_out.clone(),
                                healthy_out.clone(),
                                err_out.clone(),
                            );
                            if f32_def.is_ok() {
                                f32_def
                            } else {
                                build_typed_stream::<i16>(
                                    &device,
                                    &default_cfg,
                                    channels,
                                    sample_rate,
                                    ring_out.clone(),
                                    playing_out.clone(),
                                    vol_out.clone(),
                                    pos_out.clone(),
                                    eof_out.clone(),
                                    fin_out.clone(),
                                    tap_out.clone(),
                                    healthy_out.clone(),
                                    err_out.clone(),
                                )
                            }
                        } else {
                            res
                        };

                        res
                    }));

                    let stream_res = match build_attempt {
                        Ok(r) => r,
                        Err(_) => Err("初始化音频输出流时发生系统异常".to_string()),
                    };

                    match stream_res {
                        Ok(stream) => match stream.play() {
                            Ok(()) => {
                                *dev_name_out.lock() = dev_label.clone();
                                *err_out.lock() = None;
                                healthy_out.store(true, Ordering::Relaxed);
                                current_stream = Some(stream);
                                tracing::info!("Audio output stream started on '{}'", dev_label);
                            }
                            Err(e) => {
                                let msg = format!("启动音频输出流失败 ({}): {}", dev_label, e);
                                tracing::error!("{}", msg);
                                *err_out.lock() = Some(msg);
                            }
                        },
                        Err(msg) => {
                            tracing::error!("{}", msg);
                            *err_out.lock() = Some(msg);
                        }
                    }
                };

                // On Desktop, open the default output stream immediately.
                // On Android, defer opening Oboe until playback begins so cold startup is instant
                // and never blocks or races Android AudioManager / JNI during Activity launch.
                #[cfg(not(target_os = "android"))]
                rebuild_stream(None);
                let _ = ready_tx.send(());

                // Command loop: handle manual device switches or recovery when stream breaks/device changes
                loop {
                    match out_rx.recv_timeout(Duration::from_millis(500)) {
                        Ok(OutputCommand::EnsureOrSwitch(next_pref)) => {
                            let force_switch = next_pref.is_some() && next_pref != preferred_device;
                            if next_pref.is_some() {
                                preferred_device = next_pref;
                            }
                            let default_changed = if cfg!(target_os = "android") {
                                false
                            } else {
                                preferred_device.is_none()
                                    && cpal::default_host()
                                        .default_output_device()
                                        .and_then(|d| d.name().ok())
                                        .map(|n| n != *dev_name_out.lock())
                                        .unwrap_or(false)
                            };

                            if force_switch || !healthy_out.load(Ordering::Relaxed) || default_changed {
                                rebuild_stream(preferred_device.as_deref());
                            }
                        }
                        Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {
                            // Auto-recover if stream errored while playing
                            if playing_out.load(Ordering::Relaxed) && !healthy_out.load(Ordering::Relaxed) {
                                rebuild_stream(preferred_device.as_deref());
                            }
                        }
                        Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => break,
                    }
                }
            });

            let _ = ready_rx.recv_timeout(Duration::from_secs(2));
        }

        // ==================== Dedicated Symphonia Decoding + Resampling Thread ====================
        {
            let ring_dec = pcm_ring.clone();
            let pos_dec = position_ms.clone();
            let dur_dec = duration_ms.clone();
            let out_sr_dec = output_sample_rate.clone();
            let eof_dec = eof_reached.clone();
            let playing_dec = is_playing.clone();
            let gen_dec = generation.clone();

            thread::spawn(move || {
                let mut current_format: Option<Box<dyn symphonia::core::formats::FormatReader>> =
                    None;
                let mut current_decoder: Option<Box<dyn symphonia::core::codecs::Decoder>> = None;
                let mut current_track_id: u32 = 0;
                let mut src_sr: u32 = 44100;
                let mut active_gen: u64 = 0;
                let mut resample_frac: f64 = 0.0;
                let mut prev_l: f32 = 0.0;
                let mut prev_r: f32 = 0.0;

                loop {
                    while let Ok(cmd) = dec_rx.try_recv() {
                        match cmd {
                            DecoderCommand::Load {
                                path,
                                generation,
                                reply,
                            } => {
                                active_gen = generation;
                                playing_dec.store(false, Ordering::Relaxed);
                                ring_dec.lock().clear();
                                eof_dec.store(false, Ordering::Relaxed);
                                pos_dec.store(0, Ordering::Relaxed);
                                resample_frac = 0.0;
                                prev_l = 0.0;
                                prev_r = 0.0;
                                current_format = None;
                                current_decoder = None;

                                match open_audio_decoder(&path) {
                                    Ok((mut fmt, mut dec, tid, sr, dur)) => {
                                        // Synchronously pre-decode initial ~120ms so playback starts immediately
                                        let out_sr = out_sr_dec.load(Ordering::Relaxed).max(8000);
                                        let mut prefilled = 0usize;
                                        let mut decode_attempts = 0usize;
                                        while prefilled < (out_sr as usize / 4) && decode_attempts < 24 {
                                            decode_attempts += 1;
                                            match decode_one_packet(
                                                fmt.as_mut(),
                                                dec.as_mut(),
                                                tid,
                                                sr,
                                                out_sr,
                                                &mut resample_frac,
                                                &mut prev_l,
                                                &mut prev_r,
                                            ) {
                                                PacketOutcome::Samples(samples) => {
                                                    prefilled += samples.len();
                                                    ring_dec.lock().extend(samples);
                                                }
                                                PacketOutcome::Skip => continue,
                                                PacketOutcome::Eof => {
                                                    eof_dec.store(true, Ordering::Relaxed);
                                                    break;
                                                }
                                            }
                                        }

                                        current_format = Some(fmt);
                                        current_decoder = Some(dec);
                                        current_track_id = tid;
                                        src_sr = sr;
                                        dur_dec.store(dur, Ordering::Relaxed);
                                        playing_dec.store(true, Ordering::Relaxed);
                                        tracing::info!(
                                            "Loaded track {:?}: src_sr={}Hz -> out_sr={}Hz, dur={}ms, prefilled={} samples",
                                            path.file_name().unwrap_or_default(),
                                            sr,
                                            out_sr,
                                            dur,
                                            prefilled
                                        );
                                        let _ = reply.send(Ok(dur));
                                    }
                                    Err(err) => {
                                        tracing::error!("Failed to open audio {:?}: {}", path, err);
                                        let _ = reply.send(Err(err));
                                    }
                                }
                            }
                            DecoderCommand::Seek { position_ms: ms } => {
                                if let (Some(fmt), Some(dec)) =
                                    (current_format.as_mut(), current_decoder.as_mut())
                                {
                                    let dur = dur_dec.load(Ordering::Relaxed);
                                    let clamped = if dur > 600 {
                                        ms.min(dur - 500)
                                    } else {
                                        ms
                                    };
                                    let secs = clamped / 1000;
                                    let frac = (clamped % 1000) as f64 / 1000.0;
                                    match fmt.seek(
                                        SeekMode::Coarse,
                                        SeekTo::Time {
                                            time: Time::new(secs, frac),
                                            track_id: Some(current_track_id),
                                        },
                                    ) {
                                        Ok(_) => {
                                            dec.reset();
                                            ring_dec.lock().clear();
                                            eof_dec.store(false, Ordering::Relaxed);
                                            pos_dec.store(clamped, Ordering::Relaxed);
                                            resample_frac = 0.0;
                                        }
                                        Err(e) => {
                                            tracing::warn!("Seek to {}ms failed: {:?}", clamped, e);
                                        }
                                    }
                                }
                            }
                            DecoderCommand::Stop => {
                                current_format = None;
                                current_decoder = None;
                                ring_dec.lock().clear();
                                eof_dec.store(false, Ordering::Relaxed);
                                playing_dec.store(false, Ordering::Relaxed);
                                pos_dec.store(0, Ordering::Relaxed);
                            }
                        }
                    }

                    let need_samples = ring_dec.lock().len() < BUFFER_TARGET_SAMPLES;
                    if current_format.is_none()
                        || !need_samples
                        || active_gen != gen_dec.load(Ordering::Relaxed)
                    {
                        thread::sleep(Duration::from_millis(8));
                        continue;
                    }

                    let (Some(fmt), Some(dec)) =
                        (current_format.as_mut(), current_decoder.as_mut())
                    else {
                        thread::sleep(Duration::from_millis(12));
                        continue;
                    };

                    let out_sr = out_sr_dec.load(Ordering::Relaxed).max(8000);
                    match decode_one_packet(
                        fmt.as_mut(),
                        dec.as_mut(),
                        current_track_id,
                        src_sr,
                        out_sr,
                        &mut resample_frac,
                        &mut prev_l,
                        &mut prev_r,
                    ) {
                        PacketOutcome::Samples(samples) => {
                            ring_dec.lock().extend(samples);
                        }
                        PacketOutcome::Skip => {}
                        PacketOutcome::Eof => {
                            eof_dec.store(true, Ordering::Relaxed);
                            current_format = None;
                            current_decoder = None;
                        }
                    }
                }
            });
        }

        Self {
            dec_tx,
            out_tx,
            is_playing,
            volume_bits,
            position_ms,
            duration_ms,
            output_sample_rate,
            generation,
            finished_flag,
            active_device_name,
            stream_healthy,
            last_error,
        }
    }

    pub fn load_and_play(&self, path: PathBuf) -> Result<u64, String> {
        // Ensure output device stream is healthy & matches current system default
        let _ = self.out_tx.send(OutputCommand::EnsureOrSwitch(None));
        self.finished_flag.store(false, Ordering::Relaxed);
        let gen = self.generation.fetch_add(1, Ordering::Relaxed) + 1;
        let (reply_tx, reply_rx) = std::sync::mpsc::channel();
        self.dec_tx
            .send(DecoderCommand::Load {
                path,
                generation: gen,
                reply: reply_tx,
            })
            .map_err(|_| "音频解码线程已停止".to_string())?;

        let dur = reply_rx
            .recv_timeout(Duration::from_secs(5))
            .map_err(|_| "音频打开超时".to_string())??;

        if !self.stream_healthy.load(Ordering::Relaxed) {
            if let Some(err) = self.last_error.lock().clone() {
                return Err(err);
            }
        }
        Ok(dur)
    }

    pub fn list_output_devices(&self) -> Vec<AudioDeviceInfo> {
        #[cfg(target_os = "android")]
        {
            return vec![AudioDeviceInfo {
                name: "系统音频输出".to_string(),
                is_default: true,
                active: true,
            }];
        }
        #[cfg(not(target_os = "android"))]
        {
            let host = cpal::default_host();
            let default_name = host
                .default_output_device()
                .and_then(|d| d.name().ok())
                .unwrap_or_default();
            let active_name = self.active_device_name.lock().clone();

            host.output_devices()
                .map(|devs| {
                    devs.filter_map(|d| d.name().ok())
                        .map(|name| AudioDeviceInfo {
                            is_default: name == default_name,
                            active: name == active_name,
                            name,
                        })
                        .collect()
                })
                .unwrap_or_default()
        }
    }

    pub fn set_output_device(&self, device_name: Option<String>) {
        let _ = self.out_tx.send(OutputCommand::EnsureOrSwitch(device_name));
    }

    pub fn set_playing(&self, playing: bool) {
        if playing {
            let _ = self.out_tx.send(OutputCommand::EnsureOrSwitch(None));
        }
        self.is_playing.store(playing, Ordering::Relaxed);
    }

    pub fn is_playing(&self) -> bool {
        self.is_playing.load(Ordering::Relaxed)
    }

    pub fn seek(&self, position_ms: u64) {
        let _ = self.dec_tx.send(DecoderCommand::Seek { position_ms });
    }

    pub fn stop(&self) {
        self.is_playing.store(false, Ordering::Relaxed);
        let _ = self.dec_tx.send(DecoderCommand::Stop);
    }

    pub fn set_volume(&self, vol: f32) {
        self.volume_bits
            .store(vol.clamp(0.0, 1.5).to_bits(), Ordering::Relaxed);
    }

    #[allow(dead_code)]
    pub fn volume(&self) -> f32 {
        f32::from_bits(self.volume_bits.load(Ordering::Relaxed))
    }

    pub fn position_ms(&self) -> u64 {
        self.position_ms.load(Ordering::Relaxed)
    }

    pub fn duration_ms(&self) -> u64 {
        self.duration_ms.load(Ordering::Relaxed)
    }

    pub fn take_finished(&self) -> bool {
        self.finished_flag.swap(false, Ordering::Relaxed)
    }

    #[allow(dead_code)]
    pub fn sample_rate(&self) -> u32 {
        self.output_sample_rate.load(Ordering::Relaxed)
    }
}

#[allow(clippy::too_many_arguments)]
fn build_typed_stream<T>(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    channels: usize,
    sample_rate: u32,
    ring_out: Arc<Mutex<VecDeque<f32>>>,
    playing_out: Arc<AtomicBool>,
    vol_out: Arc<AtomicU32>,
    pos_out: Arc<AtomicU64>,
    eof_out: Arc<AtomicBool>,
    fin_out: Arc<AtomicBool>,
    tap_out: Arc<Mutex<PcmTap>>,
    healthy_out: Arc<AtomicBool>,
    err_out: Arc<Mutex<Option<String>>>,
) -> Result<cpal::Stream, String>
where
    T: cpal::SizedSample + FromSample<f32>,
{
    let mut frames_accum: u64 = 0;

    device
        .build_output_stream(
            config,
            move |data: &mut [T], _: &cpal::OutputCallbackInfo| {
                if !playing_out.load(Ordering::Relaxed) {
                    for s in data.iter_mut() {
                        *s = T::EQUILIBRIUM;
                    }
                    return;
                }

                let vol = f32::from_bits(vol_out.load(Ordering::Relaxed)).clamp(0.0, 1.5);
                let mut mono_buf = [0.0f32; 2048];
                let mut mono_len = 0usize;
                let mut played_frames: u64 = 0;

                // Non-blocking try_lock keeps real-time WASAPI / Oboe thread stall-free
                if let Some(mut ring) = ring_out.try_lock() {
                    for frame in data.chunks_mut(channels.max(1)) {
                        if ring.len() >= 2 {
                            let l = ring.pop_front().unwrap_or(0.0);
                            let r = ring.pop_front().unwrap_or(l);
                            let mono = (l + r) * 0.5;
                            mono_buf[mono_len] = mono;
                            mono_len += 1;
                            if mono_len == mono_buf.len() {
                                if let Some(mut tap) = tap_out.try_lock() {
                                    tap.push_mono(&mono_buf[..mono_len]);
                                }
                                mono_len = 0;
                            }
                            if frame.len() == 1 {
                                frame[0] = T::from_sample((mono * vol).clamp(-1.0, 1.0));
                            } else {
                                frame[0] = T::from_sample((l * vol).clamp(-1.0, 1.0));
                                frame[1] = T::from_sample((r * vol).clamp(-1.0, 1.0));
                                let extra_s = T::from_sample((mono * vol).clamp(-1.0, 1.0));
                                for extra in frame.iter_mut().skip(2) {
                                    *extra = extra_s;
                                }
                            }
                            played_frames += 1;
                        } else {
                            for s in frame.iter_mut() {
                                *s = T::EQUILIBRIUM;
                            }
                        }
                    }

                    if ring.is_empty() && eof_out.load(Ordering::Relaxed) {
                        playing_out.store(false, Ordering::Relaxed);
                        eof_out.store(false, Ordering::Relaxed);
                        fin_out.store(true, Ordering::Relaxed);
                    }
                } else {
                    for s in data.iter_mut() {
                        *s = T::EQUILIBRIUM;
                    }
                }

                if played_frames > 0 {
                    frames_accum += played_frames;
                    let delta_ms = (frames_accum * 1000) / sample_rate.max(1) as u64;
                    if delta_ms > 0 {
                        frames_accum -= (delta_ms * sample_rate as u64) / 1000;
                        pos_out.fetch_add(delta_ms, Ordering::Relaxed);
                    }
                }

                if mono_len > 0 {
                    // Ultra-short lock (<1µs memcpy) never collides with FFT computation
                    if let Some(mut tap) = tap_out.try_lock() {
                        tap.push_mono(&mono_buf[..mono_len]);
                    }
                }
            },
            move |err| {
                let msg = format!("音频输出流异常: {}", err);
                tracing::error!("{}", msg);
                *err_out.lock() = Some(msg);
                healthy_out.store(false, Ordering::Relaxed);
            },
            None,
        )
        .map_err(|e| format!("创建音频输出流失败: {}", e))
}

enum PacketOutcome {
    Samples(Vec<f32>),
    Skip,
    Eof,
}

#[allow(clippy::too_many_arguments)]
fn decode_one_packet(
    fmt: &mut dyn symphonia::core::formats::FormatReader,
    dec: &mut dyn symphonia::core::codecs::Decoder,
    track_id: u32,
    src_sr: u32,
    out_sr: u32,
    resample_frac: &mut f64,
    prev_l: &mut f32,
    prev_r: &mut f32,
) -> PacketOutcome {
    match fmt.next_packet() {
        Ok(packet) => {
            if packet.track_id() != track_id {
                return PacketOutcome::Skip;
            }
            match dec.decode(&packet) {
                Ok(decoded) => {
                    let spec = *decoded.spec();
                    let ch = spec.channels.count().max(1);
                    let mut sbuf = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
                    sbuf.copy_interleaved_ref(decoded);
                    let interleaved = sbuf.samples();

                    let frame_count = interleaved.len() / ch;
                    if frame_count == 0 {
                        return PacketOutcome::Skip;
                    }
                    let mut stereo_in = Vec::with_capacity(frame_count * 2);
                    for f in 0..frame_count {
                        let base = f * ch;
                        let l = interleaved[base];
                        let r = if ch >= 2 { interleaved[base + 1] } else { l };
                        stereo_in.push(l);
                        stereo_in.push(r);
                    }

                    if src_sr == out_sr {
                        return PacketOutcome::Samples(stereo_in);
                    }

                    let ratio = src_sr as f64 / out_sr.max(1) as f64;
                    let mut resampled =
                        Vec::with_capacity(((frame_count as f64 / ratio) as usize + 4) * 2);
                    let mut pos = *resample_frac;
                    while pos < frame_count as f64 {
                        let idx = pos.floor() as isize;
                        let frac = (pos - idx as f64) as f32;
                        let (l0, r0) = if idx < 0 {
                            (*prev_l, *prev_r)
                        } else {
                            let u = (idx as usize).min(frame_count - 1);
                            (stereo_in[u * 2], stereo_in[u * 2 + 1])
                        };
                        let u1 = ((idx + 1).max(0) as usize).min(frame_count - 1);
                        let (l1, r1) = (stereo_in[u1 * 2], stereo_in[u1 * 2 + 1]);
                        resampled.push(l0 + (l1 - l0) * frac);
                        resampled.push(r0 + (r1 - r0) * frac);
                        pos += ratio;
                    }
                    *resample_frac = pos - frame_count as f64;
                    *prev_l = stereo_in[(frame_count - 1) * 2];
                    *prev_r = stereo_in[(frame_count - 1) * 2 + 1];

                    PacketOutcome::Samples(resampled)
                }
                Err(SymphoniaError::DecodeError(_)) => PacketOutcome::Skip,
                Err(_) => PacketOutcome::Eof,
            }
        }
        Err(SymphoniaError::ResetRequired) => {
            dec.reset();
            PacketOutcome::Skip
        }
        Err(_) => PacketOutcome::Eof,
    }
}

fn open_audio_decoder(
    path: &PathBuf,
) -> Result<
    (
        Box<dyn symphonia::core::formats::FormatReader>,
        Box<dyn symphonia::core::codecs::Decoder>,
        u32,
        u32,
        u64,
    ),
    String,
> {
    let file = File::open(path).map_err(|e| format!("无法打开音频文件: {}", e))?;
    let mss = MediaSourceStream::new(Box::new(file), Default::default());
    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }
    let probed = symphonia::default::get_probe()
        .format(
            &hint,
            mss,
            &FormatOptions::default(),
            &MetadataOptions::default(),
        )
        .map_err(|e| format!("不支持或损坏的音频格式: {}", e))?;
    let format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| "文件中未找到有效音轨".to_string())?;

    let tid = track.id;
    let sr = track.codec_params.sample_rate.unwrap_or(44100);
    let dur_ms = match (track.codec_params.n_frames, track.codec_params.time_base) {
        (Some(frames), Some(tb)) => {
            let t = tb.calc_time(frames);
            t.seconds * 1000 + (t.frac * 1000.0) as u64
        }
        (Some(frames), None) => (frames * 1000) / sr.max(1) as u64,
        _ => 0,
    };

    let decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("无法初始化音频解码器: {}", e))?;

    Ok((format, decoder, tid, sr, dur_ms))
}
