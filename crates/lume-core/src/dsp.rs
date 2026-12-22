use std::f32::consts::PI;
use std::fs::File;
use std::path::Path;
use std::sync::Arc;

use rustfft::{num_complex::Complex, Fft, FftPlanner};
use symphonia::core::audio::SampleBuffer;
use symphonia::core::codecs::{DecoderOptions, CODEC_TYPE_NULL};
use symphonia::core::errors::Error as SymphoniaError;
use symphonia::core::formats::FormatOptions;
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::probe::Hint;

use crate::models::{AcousticProfile, LyricLine};
use crate::palettes::classify_acoustic_mood;

const FFT_SIZE: usize = 2048;
pub const SPECTRUM_BINS: usize = 64;
pub const WAVEFORM_BARS: usize = 72;

/// Fast offline whole-track acoustic profiling.
/// Decodes evenly sampled windows across the track to establish its signature museum mood palette.
pub fn analyze_audio_file(path: &Path, genre_tag: Option<&str>) -> Option<AcousticProfile> {
    let file = File::open(path).ok()?;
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
        .ok()?;

    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)?;

    let track_id = track.id;
    let sample_rate = track.codec_params.sample_rate.unwrap_or(44100) as f32;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .ok()?;

    let mut planner = FftPlanner::<f32>::new();
    let fft = planner.plan_fft_forward(FFT_SIZE);
    let hann: Vec<f32> = (0..FFT_SIZE)
        .map(|i| 0.5 * (1.0 - (2.0 * PI * i as f32 / (FFT_SIZE - 1) as f32).cos()))
        .collect();

    let mut mono_buf: Vec<f32> = Vec::with_capacity(FFT_SIZE * 2);
    let mut rms_acc = 0.0f64;
    let mut centroid_acc = 0.0f64;
    let mut bass_acc = 0.0f64;
    let mut mid_acc = 0.0f64;
    let mut high_acc = 0.0f64;
    let mut flux_acc = 0.0f64;
    let mut onset_peaks = 0u32;
    let mut prev_mags = vec![0.0f32; FFT_SIZE / 2];
    let mut frame_count = 0u32;
    let mut packet_idx = 0u32;

    // Sample packets across the track (up to ~65 FFT frames, striding every few packets for speed)
    while frame_count < 64 {
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(_)) | Err(SymphoniaError::ResetRequired) => break,
            Err(_) => continue,
        };
        if packet.track_id() != track_id {
            continue;
        }
        packet_idx += 1;
        // Skip packets periodically so we scan deep into chorus sections without spending >100ms
        if packet_idx > 16 && packet_idx % 7 != 0 {
            continue;
        }

        let decoded = match decoder.decode(&packet) {
            Ok(d) => d,
            Err(_) => continue,
        };
        let spec = *decoded.spec();
        let channels = spec.channels.count().max(1);
        let mut sbuf = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
        sbuf.copy_interleaved_ref(decoded);
        let samples = sbuf.samples();

        for chunk in samples.chunks(channels) {
            let sum: f32 = chunk.iter().copied().sum();
            mono_buf.push(sum / channels as f32);
        }

        while mono_buf.len() >= FFT_SIZE && frame_count < 64 {
            let slice = &mono_buf[..FFT_SIZE];
            let rms = (slice.iter().map(|s| s * s).sum::<f32>() / FFT_SIZE as f32).sqrt();
            rms_acc += rms as f64;

            let mut complex: Vec<Complex<f32>> = slice
                .iter()
                .zip(hann.iter())
                .map(|(s, w)| Complex::new(s * w, 0.0))
                .collect();
            fft.process(&mut complex);

            let bin_hz = sample_rate / FFT_SIZE as f32;
            let mut mag_sum = 0.0f32;
            let mut weighted_freq = 0.0f32;
            let mut bass_e = 0.0f32;
            let mut mid_e = 0.0f32;
            let mut high_e = 0.0f32;
            let mut flux = 0.0f32;

            for (i, c) in complex.iter().take(FFT_SIZE / 2).enumerate().skip(1) {
                let mag = c.norm() / (FFT_SIZE as f32 * 0.5);
                let freq = i as f32 * bin_hz;
                mag_sum += mag;
                weighted_freq += mag * freq;

                if freq < 240.0 {
                    bass_e += mag * mag;
                } else if freq < 2400.0 {
                    mid_e += mag * mag;
                } else if freq < 14000.0 {
                    high_e += mag * mag;
                }

                let diff = (mag - prev_mags[i]).max(0.0);
                flux += diff;
                prev_mags[i] = mag;
            }

            let total_band = (bass_e + mid_e + high_e).max(1e-9);
            bass_acc += (bass_e / total_band) as f64;
            mid_acc += (mid_e / total_band) as f64;
            high_acc += (high_e / total_band) as f64;

            if mag_sum > 1e-6 {
                let centroid = weighted_freq / mag_sum;
                centroid_acc += centroid as f64;
            }
            flux_acc += flux as f64;
            if flux > 0.32 {
                onset_peaks += 1;
            }

            frame_count += 1;
            mono_buf.drain(..FFT_SIZE);
        }
    }

    if frame_count == 0 {
        return None;
    }

    let n = frame_count as f64;
    let avg_rms = (rms_acc / n) as f32;
    let avg_centroid = (centroid_acc / n) as f32;
    let bass_ratio = (bass_acc / n) as f32;
    let mid_ratio = (mid_acc / n) as f32;
    let high_ratio = (high_acc / n) as f32;
    let avg_flux = (flux_acc / n) as f32;

    // Perceptually calibrated normalizations for typical mastered audio
    let energy = (avg_rms * 3.4).clamp(0.0, 1.0);
    let brightness = ((avg_centroid - 450.0) / 3600.0).clamp(0.0, 1.0);
    let warmth = (mid_ratio * 0.72 + (1.0 - brightness) * 0.28).clamp(0.0, 1.0);
    let percussiveness = (avg_flux * 2.1 + (onset_peaks as f32 / n as f32) * 0.55).clamp(0.0, 1.0);
    let estimated_bpm = (68.0 + percussiveness * 56.0 + energy * 32.0).clamp(62.0, 168.0);

    let mut profile = AcousticProfile {
        energy,
        brightness,
        warmth,
        bass_ratio,
        mid_ratio,
        high_ratio,
        percussiveness,
        estimated_bpm,
        mood_id: crate::models::MoodId::Nocturne,
    };
    profile.mood_id = classify_acoustic_mood(&profile, genre_tag);
    Some(profile)
}

/// Ultra-low-contention PCM sample tap shared between the real-time audio callback
/// and the telemetry FFT thread so audio callbacks never drop samples while FFT runs.
pub struct PcmTap {
    ring: Vec<f32>,
    write_pos: usize,
    sample_rate: u32,
}

impl PcmTap {
    pub fn new(sample_rate: u32) -> Self {
        Self {
            ring: vec![0.0; FFT_SIZE * 2],
            write_pos: 0,
            sample_rate: sample_rate.max(8000),
        }
    }

    pub fn set_sample_rate(&mut self, sample_rate: u32) {
        self.sample_rate = sample_rate.max(8000);
    }

    pub fn sample_rate(&self) -> u32 {
        self.sample_rate
    }

    #[inline]
    pub fn push_mono(&mut self, samples: &[f32]) {
        let cap = self.ring.len();
        if cap == 0 || samples.is_empty() {
            return;
        }
        // Keep only the latest `cap` samples if a huge chunk arrives
        let slice = if samples.len() > cap {
            &samples[samples.len() - cap..]
        } else {
            samples
        };
        let first = (cap - self.write_pos).min(slice.len());
        self.ring[self.write_pos..self.write_pos + first].copy_from_slice(&slice[..first]);
        let rem = slice.len() - first;
        if rem > 0 {
            self.ring[..rem].copy_from_slice(&slice[first..]);
            self.write_pos = rem;
        } else {
            self.write_pos = (self.write_pos + first) % cap;
        }
    }

    /// Copies the most recent `out.len()` samples in chronological order (<1 microsecond).
    pub fn snapshot_latest(&self, out: &mut [f32]) {
        let cap = self.ring.len();
        let n = out.len().min(cap);
        let start = (self.write_pos + cap - n) % cap;
        let first = (cap - start).min(n);
        out[..first].copy_from_slice(&self.ring[start..start + first]);
        if n > first {
            out[first..n].copy_from_slice(&self.ring[..n - first]);
        }
    }
}

/// Real-time 64-bin logarithmic perceptual FFT analyzer for the living stage & silk edge halo.
pub struct RealtimeAnalyzer {
    fft: Arc<dyn Fft<f32>>,
    hann: Vec<f32>,
    ring: Vec<f32>,
    write_pos: usize,
    smoothed_bins: Vec<f32>,
    sample_rate: f32,
    prev_sub_raw: f32,
    sub_mean: f32,
    prev_snare_raw: f32,
    snare_mean: f32,
    kick_cooldown: u8,
    pub bass: f32,
    pub mid: f32,
    pub treble: f32,
    pub energy: f32,
    pub brightness: f32,
    pub beat_kick: f32,
    pub snare_snap: f32,
}

impl RealtimeAnalyzer {
    pub fn new(sample_rate: u32) -> Self {
        let mut planner = FftPlanner::<f32>::new();
        let fft = planner.plan_fft_forward(FFT_SIZE);
        let hann = (0..FFT_SIZE)
            .map(|i| 0.5 * (1.0 - (2.0 * PI * i as f32 / (FFT_SIZE - 1) as f32).cos()))
            .collect();
        Self {
            fft,
            hann,
            ring: vec![0.0; FFT_SIZE],
            write_pos: 0,
            smoothed_bins: vec![0.0; SPECTRUM_BINS],
            sample_rate: sample_rate.max(8000) as f32,
            prev_sub_raw: 0.0,
            sub_mean: 0.08,
            prev_snare_raw: 0.0,
            snare_mean: 0.06,
            kick_cooldown: 0,
            bass: 0.0,
            mid: 0.0,
            treble: 0.0,
            energy: 0.0,
            brightness: 0.45,
            beat_kick: 0.0,
            snare_snap: 0.0,
        }
    }

    pub fn set_sample_rate(&mut self, sample_rate: u32) {
        self.sample_rate = sample_rate.max(8000) as f32;
    }

    pub fn push_mono_samples(&mut self, samples: &[f32]) {
        for &s in samples {
            self.ring[self.write_pos] = s;
            self.write_pos = (self.write_pos + 1) % FFT_SIZE;
        }
    }

    pub fn decay_when_paused(&mut self) {
        for b in &mut self.smoothed_bins {
            *b *= 0.86;
            if *b < 0.001 {
                *b = 0.0;
            }
        }
        self.bass *= 0.84;
        self.mid *= 0.86;
        self.treble *= 0.86;
        self.energy *= 0.86;
        self.beat_kick *= 0.72;
        self.snare_snap *= 0.72;
        self.prev_sub_raw *= 0.8;
        self.prev_snare_raw *= 0.8;
        self.kick_cooldown = 0;
    }

    pub fn compute(&mut self) -> Vec<f32> {
        let mut window = [0.0f32; FFT_SIZE];
        for i in 0..FFT_SIZE {
            let idx = (self.write_pos + i) % FFT_SIZE;
            window[i] = self.ring[idx];
        }
        self.compute_window(&window)
    }

    pub fn compute_from_window(&mut self, window: &[f32], sample_rate: u32) -> Vec<f32> {
        self.sample_rate = sample_rate.max(8000) as f32;
        let mut arr = [0.0f32; FFT_SIZE];
        let copy_len = window.len().min(FFT_SIZE);
        arr[..copy_len].copy_from_slice(&window[..copy_len]);
        self.compute_window(&arr)
    }

    pub fn compute_from_tap(&mut self, tap: &PcmTap) -> Vec<f32> {
        self.sample_rate = tap.sample_rate() as f32;
        let mut window = [0.0f32; FFT_SIZE];
        tap.snapshot_latest(&mut window);
        self.compute_window(&window)
    }

    fn compute_window(&mut self, window: &[f32; FFT_SIZE]) -> Vec<f32> {
        let mut buffer = Vec::with_capacity(FFT_SIZE);
        let mut sum_sq = 0.0f32;
        for i in 0..FFT_SIZE {
            let sample = window[i];
            sum_sq += sample * sample;
            buffer.push(Complex::new(sample * self.hann[i], 0.0));
        }

        let rms = (sum_sq / FFT_SIZE as f32).sqrt();
        self.fft.process(&mut buffer);

        let half = FFT_SIZE / 2;
        let bin_hz = self.sample_rate / FFT_SIZE as f32;
        let min_hz = 32.0f32;
        let max_hz = (self.sample_rate * 0.45).min(14500.0);
        let log_min = min_hz.ln();
        let log_max = max_hz.ln();

        // Instantaneous pre-smoothed sub-bass (38..145Hz) & snare/percussion (1400..5200Hz)
        // energy for tight, low-latency beat impulse detection (fixes off-beat lag on Android & Desktop)
        let sub_i0 = ((38.0 / bin_hz).floor() as usize).clamp(1, half - 1);
        let sub_i1 = ((145.0 / bin_hz).ceil() as usize).clamp(sub_i0 + 1, half);
        let sn_i0 = ((1400.0 / bin_hz).floor() as usize).clamp(1, half - 1);
        let sn_i1 = ((5200.0 / bin_hz).ceil() as usize).clamp(sn_i0 + 1, half);

        let mut sub_energy = 0.0f32;
        for idx in sub_i0..sub_i1 {
            let m = buffer[idx].norm() / (FFT_SIZE as f32 * 0.25);
            sub_energy += m * m;
        }
        let sub_raw = ((sub_energy / (sub_i1 - sub_i0).max(1) as f32).sqrt() * 2.2)
            .ln_1p()
            .clamp(0.0, 1.5);

        let mut sn_energy = 0.0f32;
        for idx in sn_i0..sn_i1 {
            let m = buffer[idx].norm() / (FFT_SIZE as f32 * 0.25);
            sn_energy += m * m;
        }
        let snare_raw = ((sn_energy / (sn_i1 - sn_i0).max(1) as f32).sqrt() * 3.8)
            .ln_1p()
            .clamp(0.0, 1.5);

        // Adaptive spectral-flux onset detector with refractory debounce
        let sub_flux = (sub_raw - self.prev_sub_raw).max(0.0);
        let sub_excess = (sub_raw - self.sub_mean * 1.14 - 0.025).max(0.0);
        self.prev_sub_raw = sub_raw;
        self.sub_mean = self.sub_mean * 0.93 + sub_raw * 0.07;

        if self.kick_cooldown > 0 {
            self.kick_cooldown -= 1;
        }
        let kick_strength = (sub_flux * 2.8 + sub_excess * 2.1).clamp(0.0, 1.0);
        if self.kick_cooldown == 0 && sub_flux > 0.032 && sub_raw > self.sub_mean * 1.10 + 0.04 {
            self.beat_kick = self.beat_kick.max((0.36 + kick_strength * 0.64).clamp(0.0, 1.0));
            self.kick_cooldown = 7; // ~115ms @ 60Hz -> clean single pulse per kick up to ~260 BPM
        } else {
            self.beat_kick *= 0.80;
            if self.beat_kick < 0.005 {
                self.beat_kick = 0.0;
            }
        }

        let snare_flux = (snare_raw - self.prev_snare_raw).max(0.0);
        let snare_excess = (snare_raw - self.snare_mean * 1.18 - 0.02).max(0.0);
        self.prev_snare_raw = snare_raw;
        self.snare_mean = self.snare_mean * 0.92 + snare_raw * 0.08;
        let sn_pulse = (snare_flux * 3.2 + snare_excess * 1.8).clamp(0.0, 1.0);
        if sn_pulse > 0.14 {
            self.snare_snap = self.snare_snap.max(sn_pulse);
        } else {
            self.snare_snap *= 0.78;
            if self.snare_snap < 0.005 {
                self.snare_snap = 0.0;
            }
        }

        let mut mag_sum = 0.0f32;
        let mut freq_weighted = 0.0f32;
        for (i, c) in buffer.iter().take(half).enumerate().skip(1) {
            let m = c.norm();
            mag_sum += m;
            freq_weighted += m * (i as f32 * bin_hz);
        }

        for b in 0..SPECTRUM_BINS {
            let f0 = (log_min + (log_max - log_min) * (b as f32 / SPECTRUM_BINS as f32)).exp();
            let f1 = (log_min + (log_max - log_min) * ((b + 1) as f32 / SPECTRUM_BINS as f32)).exp();
            let i0 = ((f0 / bin_hz).floor() as usize).clamp(1, half - 1);
            let i1 = ((f1 / bin_hz).ceil() as usize).clamp(i0 + 1, half);

            let mut peak = 0.0f32;
            for idx in i0..i1 {
                let mag = buffer[idx].norm() / (FFT_SIZE as f32 * 0.25);
                if mag > peak {
                    peak = mag;
                }
            }
            // Gentle perceptual tilt (high frequencies naturally carry less energy)
            let tilt = 1.0 + (b as f32 / SPECTRUM_BINS as f32) * 1.45;
            let val = ((peak * tilt).ln_1p() * 1.35).clamp(0.0, 1.0);

            // Crisp attack (0.56) so bass/percussion hits right on the beat, silky velvet decay (0.18)
            let prev = self.smoothed_bins[b];
            let alpha = if val > prev { 0.56 } else { 0.18 };
            self.smoothed_bins[b] = prev + (val - prev) * alpha;
        }

        // Spatial neighbor blend for ultra-silky curve aesthetics
        let mut silky = self.smoothed_bins.clone();
        for i in 1..(SPECTRUM_BINS - 1) {
            silky[i] = self.smoothed_bins[i - 1] * 0.18
                + self.smoothed_bins[i] * 0.64
                + self.smoothed_bins[i + 1] * 0.18;
        }

        let bass_raw: f32 = silky[0..12].iter().sum::<f32>() / 12.0;
        let mid_raw: f32 = silky[12..38].iter().sum::<f32>() / 26.0;
        let treble_raw: f32 = silky[38..64].iter().sum::<f32>() / 26.0;

        // Asymmetric fast-attack bass tracking eliminates sluggish rhythm lag
        let bass_alpha = if bass_raw > self.bass { 0.55 } else { 0.24 };
        self.bass = self.bass + (bass_raw - self.bass) * bass_alpha;
        self.mid = self.mid * 0.72 + mid_raw * 0.28;
        self.treble = self.treble * 0.68 + treble_raw * 0.32;
        let target_e = (rms * 3.2).clamp(0.0, 1.0);
        let e_alpha = if target_e > self.energy { 0.38 } else { 0.18 };
        self.energy = self.energy + (target_e - self.energy) * e_alpha;

        if mag_sum > 1e-4 {
            let centroid = freq_weighted / mag_sum;
            let bright = ((centroid - 450.0) / 3600.0).clamp(0.0, 1.0);
            self.brightness = self.brightness * 0.90 + bright * 0.10;
        }

        silky
    }
}

/// Detailed result from offline acoustic lyric alignment.
#[derive(Debug, Clone, Copy)]
pub struct LyricAlignEstimate {
    /// Optimal `lyric_offset_ms` (`effectivePos = audioPos + offset_ms`).
    pub offset_ms: i64,
    /// Confidence in 0.0..=1.0 reflecting vocal-template correlation strength & peak sharpness.
    pub confidence: f32,
}

/// 2nd-order RBJ biquad filter for clean multi-band Mid/Side vocal isolation.
#[derive(Clone, Copy)]
struct Biquad {
    b0: f32,
    b1: f32,
    b2: f32,
    a1: f32,
    a2: f32,
    z1: f32,
    z2: f32,
}

impl Biquad {
    fn lowpass(sr: f32, cutoff_hz: f32, q: f32) -> Self {
        let f = cutoff_hz.clamp(20.0, sr * 0.45);
        let w0 = 2.0 * PI * f / sr;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(0.2));
        let a0 = 1.0 + alpha;
        Self {
            b0: ((1.0 - cos_w0) * 0.5) / a0,
            b1: (1.0 - cos_w0) / a0,
            b2: ((1.0 - cos_w0) * 0.5) / a0,
            a1: (-2.0 * cos_w0) / a0,
            a2: (1.0 - alpha) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    fn highpass(sr: f32, cutoff_hz: f32, q: f32) -> Self {
        let f = cutoff_hz.clamp(20.0, sr * 0.45);
        let w0 = 2.0 * PI * f / sr;
        let cos_w0 = w0.cos();
        let alpha = w0.sin() / (2.0 * q.max(0.2));
        let a0 = 1.0 + alpha;
        Self {
            b0: ((1.0 + cos_w0) * 0.5) / a0,
            b1: (-(1.0 + cos_w0)) / a0,
            b2: ((1.0 + cos_w0) * 0.5) / a0,
            a1: (-2.0 * cos_w0) / a0,
            a2: (1.0 - alpha) / a0,
            z1: 0.0,
            z2: 0.0,
        }
    }

    #[inline]
    fn process(&mut self, x: f32) -> f32 {
        let y = self.b0 * x + self.z1;
        self.z1 = self.b1 * x - self.a1 * y + self.z2;
        self.z2 = self.b2 * x - self.a2 * y;
        y
    }
}

fn is_lyric_credit_line(s: &str, line_idx: usize, time_ms: u64) -> bool {
    let t = s.trim();
    if t.is_empty() {
        return true;
    }
    let lower = t.to_lowercase();
    let zh_prefixes = [
        "作词", "作曲", "编曲", "制作", "混音", "母带", "和声", "监制", "出品", "发行",
        "吉他", "贝斯", "鼓手", "录音", "统筹", "词：", "曲：", "词:", "曲:", "演唱", "歌手",
        "原唱", "翻唱", "纯音乐",
    ];
    if zh_prefixes.iter().any(|p| t.starts_with(p)) {
        return true;
    }
    let en_prefixes = [
        "lyrics by",
        "composed by",
        "written by",
        "produced by",
        "arranged by",
        "mixed by",
        "mastered by",
        "music by",
        "vocal:",
        "vocals:",
        "artist:",
        "composer:",
        "lyricist:",
    ];
    if en_prefixes.iter().any(|p| lower.starts_with(p)) {
        return true;
    }
    // Common opening title-artist banner on line 0 at 00:00..00:02.5s (e.g., "Song Title - Artist")
    if line_idx == 0 && time_ms <= 2500 && (t.contains(" - ") || t.contains("—") || t.contains("：")) {
        return true;
    }
    false
}

/// Estimates how long a lyric line is actively sung in milliseconds based on its textual length.
fn estimate_line_sing_ms(text: &str, gap_to_next_ms: i64) -> i64 {
    let mut cjk = 0usize;
    let mut non_cjk_words = 0usize;
    let mut in_word = false;
    for ch in text.chars() {
        let u = ch as u32;
        let is_cjk = (0x4E00..=0x9FFF).contains(&u)
            || (0x3040..=0x30FF).contains(&u)
            || (0xAC00..=0xD7AF).contains(&u);
        if is_cjk {
            cjk += 1;
            in_word = false;
        } else if ch.is_alphanumeric() {
            if !in_word {
                non_cjk_words += 1;
                in_word = true;
            }
        } else {
            in_word = false;
        }
    }
    let est = (cjk as i64) * 260 + (non_cjk_words as i64) * 380;
    let max_allowed = (gap_to_next_ms - 120).clamp(750, 5600);
    est.clamp(850, max_allowed)
}

/// Offline acoustic lyric progress auto-alignment (v2.0: Mid-Side biquad vocal prominence
/// + syllabic onset contrast + wide ±25s coarse-to-fine normalized cross-correlation).
/// Returns `Ok(LyricAlignEstimate)` with optimal `lyric_offset_ms` (`effectivePos = pos + offset`).
pub fn estimate_lyric_offset_detailed(
    path: &Path,
    lyrics: &[LyricLine],
) -> Result<LyricAlignEstimate, String> {
    let vocal_lines: Vec<&LyricLine> = lyrics
        .iter()
        .enumerate()
        .filter(|(idx, l)| !is_lyric_credit_line(&l.text, *idx, l.time_ms))
        .map(|(_, l)| l)
        .collect();
    if vocal_lines.len() < 3 {
        return Err("有效人声歌词行数过少（至少需要 3 行），请手动微调".to_string());
    }

    let file = File::open(path).map_err(|e| format!("无法读取原音频文件：{}", e))?;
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
        .map_err(|e| format!("音频格式解析失败：{}", e))?;
    let mut format = probed.format;
    let track = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
        .ok_or_else(|| "文件中未找到可解码音轨".to_string())?;
    let track_id = track.id;
    let sr = track.codec_params.sample_rate.unwrap_or(44100) as f32;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .map_err(|e| format!("创建音频解码器失败：{}", e))?;

    // 50ms frame hop, scan up to 240 seconds (4800 frames) covering intro, verses, chorus & bridge
    const HOP_MS: usize = 50;
    const MAX_FRAMES: usize = 4800;
    let hop_samples = ((sr * HOP_MS as f32) / 1000.0).round().max(1.0) as usize;

    // 2nd-order Butterworth biquads for clean vocal-formant isolation on Mid & Side channels
    let mut mid_hp = Biquad::highpass(sr, 320.0, 0.707);
    let mut mid_lp = Biquad::lowpass(sr, 3000.0, 0.707);
    let mut side_hp = Biquad::highpass(sr, 320.0, 0.707);
    let mut side_lp = Biquad::lowpass(sr, 3000.0, 0.707);
    let mut low_lp = Biquad::lowpass(sr, 220.0, 0.707);
    let mut high_hp = Biquad::highpass(sr, 4200.0, 0.707);

    let mut raw_vocal: Vec<f32> = Vec::with_capacity(MAX_FRAMES);
    let mut mid_v_sq = 0.0f64;
    let mut side_v_sq = 0.0f64;
    let mut low_sq = 0.0f64;
    let mut high_sq = 0.0f64;
    let mut frame_samples = 0usize;

    while raw_vocal.len() < MAX_FRAMES {
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(_)) | Err(SymphoniaError::ResetRequired) => break,
            Err(_) => continue,
        };
        if packet.track_id() != track_id {
            continue;
        }
        let decoded = match decoder.decode(&packet) {
            Ok(d) => d,
            Err(_) => continue,
        };
        let spec = *decoded.spec();
        let channels = spec.channels.count().max(1);
        let mut sbuf = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
        sbuf.copy_interleaved_ref(decoded);

        for chunk in sbuf.samples().chunks(channels) {
            let (mid, side) = if channels >= 2 && chunk.len() >= 2 {
                let l = chunk[0];
                let r = chunk[1];
                ((l + r) * 0.5, (l - r) * 0.5)
            } else {
                (chunk[0], 0.0)
            };

            let mv = mid_lp.process(mid_hp.process(mid));
            let sv = side_lp.process(side_hp.process(side));
            let lo = low_lp.process(mid);
            let hi = high_hp.process(mid);

            mid_v_sq += (mv * mv) as f64;
            side_v_sq += (sv * sv) as f64;
            low_sq += (lo * lo) as f64;
            high_sq += (hi * hi) as f64;
            frame_samples += 1;

            if frame_samples >= hop_samples {
                let inv_n = 1.0 / frame_samples as f64;
                let mv_rms = (mid_v_sq * inv_n).sqrt() as f32;
                let sv_rms = (side_v_sq * inv_n).sqrt() as f32;
                let lo_rms = (low_sq * inv_n).sqrt() as f32;
                let hi_rms = (high_sq * inv_n).sqrt() as f32;

                // Center-panned vocal dominance: attenuates wide stereo synths/guitars/reverb
                // while preserving full sensitivity for mono mixes (where sv_rms == 0).
                let center_v = (mv_rms - 0.72 * sv_rms).max(mv_rms * 0.22);
                // Spectral prominence suppresses bass/kick drops and cymbal hits
                let prominence = center_v / (center_v + lo_rms * 0.65 + hi_rms * 0.55 + 0.012);
                let loud = (center_v * 6.5).ln_1p();
                raw_vocal.push(loud * (0.42 + 1.05 * prominence));

                mid_v_sq = 0.0;
                side_v_sq = 0.0;
                low_sq = 0.0;
                high_sq = 0.0;
                frame_samples = 0;
                if raw_vocal.len() >= MAX_FRAMES {
                    break;
                }
            }
        }
    }

    let n = raw_vocal.len();
    if n < 60 {
        return Err("音频有效时长过短，无法执行声学对齐".to_string());
    }

    // Light 3-frame (150ms) smoothing + 3-7Hz syllabic modulation contrast
    // Real singing fluctuates strongly at syllable pace (~150-350ms), whereas flat synth drones stay static.
    let mut smooth_v = vec![0.0f32; n];
    for i in 0..n {
        let p = raw_vocal[i.saturating_sub(1)];
        let c = raw_vocal[i];
        let nx = raw_vocal[(i + 1).min(n - 1)];
        smooth_v[i] = p * 0.22 + c * 0.56 + nx * 0.22;
    }

    let mut modulated_v = vec![0.0f32; n];
    for i in 0..n {
        let lo = i.saturating_sub(6);
        let hi = (i + 7).min(n);
        let mut local_mean = 0.0f32;
        for k in lo..hi {
            local_mean += smooth_v[k];
        }
        local_mean /= (hi - lo).max(1) as f32;
        let mut local_dev = 0.0f32;
        for k in lo..hi {
            local_dev += (smooth_v[k] - local_mean).abs();
        }
        local_dev /= (hi - lo).max(1) as f32;
        // Boost passages with authentic syllabic dynamics while keeping core vocal level dominant
        modulated_v[i] = smooth_v[i] * (0.82 + (local_dev * 1.8).min(0.45));
    }

    // Robust percentile scaling (p15 = instrumental floor, p90 = strong vocal peak)
    let mut sorted = modulated_v.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p15 = sorted[((n as f32 * 0.15) as usize).min(n - 1)];
    let p90 = sorted[((n as f32 * 0.90) as usize).min(n - 1)];
    let span = (p90 - p15).max(1e-4);

    // Normalized vocal activity curve in [-1, 1] centered around mid-threshold + positive onset flux
    let mut v_act = vec![0.0f32; n];
    let mut v_onset = vec![0.0f32; n];
    for i in 0..n {
        let u = ((modulated_v[i] - p15) / span).clamp(0.0, 1.35);
        v_act[i] = (u * 2.0 - 0.85).clamp(-1.0, 1.5);
        if i >= 2 {
            // 100ms step-up onset catches syllable/phrase entrances much cleaner than 50ms jitter
            let delta = (modulated_v[i] - modulated_v[i - 2].min(modulated_v[i - 1])) / span;
            v_onset[i] = delta.max(0.0).min(1.8);
        }
    }

    // Build lyric singing-activity template & phrase onset markers in lyric-time coordinates
    let first_lrc_ms = vocal_lines[0].time_ms as i64;
    let last_lrc_ms = vocal_lines.last().map(|l| l.time_ms as i64).unwrap_or(first_lrc_ms) + 4000;
    let max_audio_ms = (n * HOP_MS) as i64;

    struct PhraseSpan {
        start_ms: i64,
        end_ms: i64,
        gap_before_ms: i64,
        is_entry: bool,
    }
    let mut phrases: Vec<PhraseSpan> = Vec::with_capacity(vocal_lines.len());
    for i in 0..vocal_lines.len() {
        let start_ms = vocal_lines[i].time_ms as i64;
        let next_ms = vocal_lines
            .get(i + 1)
            .map(|l| l.time_ms as i64)
            .unwrap_or(start_ms + 3600);
        let gap_next = (next_ms - start_ms).max(400);
        let sing_ms = estimate_line_sing_ms(&vocal_lines[i].text, gap_next);
        let gap_before = if i == 0 {
            start_ms
        } else {
            let prev_end = phrases[i - 1].end_ms;
            (start_ms - prev_end).max(0)
        };
        let is_entry = i == 0 || gap_before >= 1800;
        phrases.push(PhraseSpan {
            start_ms,
            end_ms: start_ms + sing_ms,
            gap_before_ms: gap_before,
            is_entry,
        });
    }

    // Template timeline in 50ms frames covering [0 .. template_frames] in lyric time
    let tpl_frames = ((last_lrc_ms.min(max_audio_ms + 26_000).max(1000) as usize) / HOP_MS) + 1;
    let mut lrc_tpl = vec![-0.75f32; tpl_frames];
    let mut lrc_weight = vec![0.45f32; tpl_frames];

    // Intro before first vocal line: strong negative anchor (no lead vocal yet)
    let first_f = (first_lrc_ms.max(0) as usize / HOP_MS).min(tpl_frames);
    let intro_guard = first_f.saturating_sub(3);
    for f in 0..intro_guard {
        lrc_tpl[f] = -0.95;
        // Weight the last 8 seconds right before the first vocal entry most strongly
        let dist_from_entry = intro_guard - f;
        lrc_weight[f] = if dist_from_entry <= 160 { 1.15 } else { 0.55 };
    }

    // Fill active singing spans and clear inter-phrase instrumental gaps
    for p in &phrases {
        let f0 = (p.start_ms.max(0) as usize / HOP_MS).min(tpl_frames);
        let f1 = (p.end_ms.max(0) as usize / HOP_MS).min(tpl_frames);
        for f in f0..f1 {
            lrc_tpl[f] = 1.0;
            lrc_weight[f] = if f - f0 < 6 { 1.25 } else { 1.0 };
        }
        // Highlight clear instrumental interludes between phrases
        if p.gap_before_ms >= 1400 && f0 >= 6 {
            let gap_f = (p.gap_before_ms as usize / HOP_MS).min(f0);
            let g0 = f0.saturating_sub(gap_f).saturating_add(3);
            let g1 = f0.saturating_sub(3);
            for f in g0..g1 {
                lrc_tpl[f] = -0.90;
                lrc_weight[f] = 1.15;
            }
        }
    }

    // Scoring function over an arbitrary lyric frame slice [range_lo..range_hi) so we can verify
    // both global alignment AND first-half / second-half split consistency (prevents chorus/synth false locks!)
    // Returns `(composite_score, pearson_r)`.
    let score_offset_range = |offset_ms: i64, range_lo: usize, range_hi: usize, phrase_lo: usize, phrase_hi: usize, require_full_coverage: bool| -> Option<(f32, f32)> {
        // Physically, the first vocal line cannot happen more than 1.8s before the audio even starts.
        if require_full_coverage && (first_lrc_ms - offset_ms) < -1800 {
            return None;
        }
        let shift_f = (offset_ms as f32 / HOP_MS as f32).round() as isize;

        let mut sw = 0.0f64;
        let mut sx = 0.0f64;
        let mut sy = 0.0f64;
        let mut sxx = 0.0f64;
        let mut syy = 0.0f64;
        let mut sxy = 0.0f64;
        let mut overlap_frames = 0usize;

        let f_start_lrc = (shift_f.max(0) as usize).max(range_lo);
        let f_end_lrc = ((n as isize + shift_f).max(0) as usize).min(tpl_frames).min(range_hi);
        let range_span = range_hi.saturating_sub(range_lo).max(1);
        if f_end_lrc <= f_start_lrc + 30 {
            return None;
        }
        if require_full_coverage && (f_end_lrc - f_start_lrc) * 100 < range_span * 62 {
            return None;
        }

        for lf in f_start_lrc..f_end_lrc {
            let af = (lf as isize - shift_f) as usize;
            let w = lrc_weight[lf] as f64;
            let x = lrc_tpl[lf] as f64;
            let y = v_act[af] as f64;
            sw += w;
            sx += w * x;
            sy += w * y;
            sxx += w * x * x;
            syy += w * y * y;
            sxy += w * x * y;
            overlap_frames += 1;
        }

        if overlap_frames < 36 || sw < 8.0 {
            return None;
        }

        let mx = sx / sw;
        let my = sy / sw;
        let vx = (sxx / sw - mx * mx).max(1e-6);
        let vy = (syy / sw - my * my).max(1e-6);
        let pearson_r = ((sxy / sw - mx * my) / (vx * vy).sqrt()) as f32;

        // Phrase onset & step-up contrast score
        let mut onset_acc = 0.0f32;
        let mut onset_w = 0.0f32;
        let mut covered_phrases = 0usize;

        let sub_phrases = &phrases[phrase_lo..phrase_hi.min(phrases.len())];
        for (rel_idx, p) in sub_phrases.iter().enumerate() {
            let pi = phrase_lo + rel_idx;
            let audio_start_ms = p.start_ms - offset_ms;
            if audio_start_ms < 0 {
                continue;
            }
            let af = (audio_start_ms as usize) / HOP_MS;
            if af + 4 >= n {
                break;
            }
            covered_phrases += 1;

            let mut local_onset = 0.0f32;
            let lo_idx = af.saturating_sub(1);
            let hi_idx = (af + 4).min(n - 1);
            for k in lo_idx..=hi_idx {
                if v_onset[k] > local_onset {
                    local_onset = v_onset[k];
                }
            }
            let post_hi = (af + 8).min(n);
            let post_avg = v_act[af..post_hi].iter().sum::<f32>() / (post_hi - af).max(1) as f32;

            let mut phrase_score = local_onset * 0.52 + post_avg * 0.36;
            let mut w = if p.is_entry { 2.1 } else { 0.85 };
            if pi == 0 {
                w = 2.8;
            }

            if p.is_entry && af >= 8 {
                let pre_lo = af.saturating_sub(12);
                let pre_hi = af.saturating_sub(3);
                let pre_avg = v_act[pre_lo..pre_hi].iter().sum::<f32>()
                    / (pre_hi - pre_lo).max(1) as f32;
                phrase_score += (post_avg - pre_avg) * 0.65;
            }

            onset_acc += phrase_score * w;
            onset_w += w;
        }

        let min_needed = if require_full_coverage {
            ((sub_phrases.len() * 7) / 10).max(3)
        } else {
            (sub_phrases.len() / 2).clamp(2, 5)
        };
        if covered_phrases < min_needed || onset_w < 1.0 {
            return None;
        }

        let onset_norm = (onset_acc / onset_w).clamp(-1.5, 1.5);
        Some((pearson_r * 0.68 + onset_norm * 0.32, pearson_r))
    };

    let score_offset = |offset_ms: i64| -> Option<(f32, f32)> {
        score_offset_range(offset_ms, 0, tpl_frames, 0, phrases.len(), true)
    };

    // Stage 1: Controlled coarse sweep across [-15,000ms .. +15,000ms] in 200ms steps
    // Tighter ±15s bound covers real intro/radio-edit offsets while preventing wild chorus-skip aliasing!
    const MAX_SEARCH_MS: i64 = 15_000;
    const COARSE_STEP_MS: i64 = 200;

    let mut coarse: Vec<(i64, f32)> = Vec::with_capacity(160);
    let mut cand = -MAX_SEARCH_MS;
    while cand <= MAX_SEARCH_MS {
        if let Some((raw_sc, _)) = score_offset(cand) {
            // Mild distance prior around 0ms so noisy flat spectra never drift to distant offsets
            let tie_prior = (cand.abs() as f32 / MAX_SEARCH_MS as f32) * 0.032;
            coarse.push((cand, raw_sc - tie_prior));
        }
        cand += COARSE_STEP_MS;
    }

    if coarse.is_empty() {
        return Ok(LyricAlignEstimate {
            offset_ms: 0,
            confidence: 0.0,
        });
    }

    // Collect top 6 distinct coarse peaks separated by >= 600ms
    let mut sorted_coarse = coarse.clone();
    sorted_coarse.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    let mut top_peaks: Vec<i64> = Vec::with_capacity(7);
    top_peaks.push(0);
    for (off, _) in &sorted_coarse {
        if top_peaks.iter().all(|p| (p - off).abs() >= 600) {
            top_peaks.push(*off);
            if top_peaks.len() >= 7 {
                break;
            }
        }
    }

    // Stage 2: Fine 50ms refinement around top peaks & 0ms
    let (zero_score, zero_r) = score_offset(0).unwrap_or((-2.0, 0.0));
    let mut best_offset: i64 = 0;
    let mut best_score: f32 = zero_score;
    let mut best_pearson_r: f32 = zero_r;

    for center in top_peaks {
        let lo = (center - 350).max(-MAX_SEARCH_MS);
        let hi = (center + 350).min(MAX_SEARCH_MS);
        let mut fine = lo;
        while fine <= hi {
            if let Some((raw_sc, r)) = score_offset(fine) {
                let tie_prior = (fine.abs() as f32 / MAX_SEARCH_MS as f32) * 0.032;
                let sc = raw_sc - tie_prior;
                if sc > best_score {
                    best_score = sc;
                    best_offset = fine;
                    best_pearson_r = r;
                }
            }
            fine += 50;
        }
    }

    // Measure peak uniqueness against competing distant peaks (>= 1400ms away) + median noise floor
    let median_score = sorted_coarse[sorted_coarse.len() / 2].1;
    let second_distant_score = sorted_coarse
        .iter()
        .find(|(off, _)| (off - best_offset).abs() >= 1400)
        .map(|(_, sc)| *sc)
        .unwrap_or(median_score);
    let peak_margin = (best_score - median_score).max(0.0);
    let uniqueness_margin = (best_score - second_distant_score).max(0.0);

    // Stage 3: Split-half consistency gate (a real global lyric shift MUST agree across first & second half!)
    let mut half_consistent = true;
    if best_offset != 0 && phrases.len() >= 6 {
        let mid_p = phrases.len() / 2;
        let mid_f = ((phrases[mid_p].start_ms.max(0) as usize) / HOP_MS)
            .clamp(40, tpl_frames.saturating_sub(40));
        let h1_best = score_offset_range(best_offset, 0, mid_f, 0, mid_p, false);
        let h2_best = score_offset_range(best_offset, mid_f, tpl_frames, mid_p, phrases.len(), false);
        let h1_zero = score_offset_range(0, 0, mid_f, 0, mid_p, false);
        let h2_zero = score_offset_range(0, mid_f, tpl_frames, mid_p, phrases.len(), false);

        match (h1_best, h2_best) {
            (Some((b1, r1)), Some((b2, r2))) => {
                let z1 = h1_zero.map(|v| v.0).unwrap_or(0.0);
                let z2 = h2_zero.map(|v| v.0).unwrap_or(0.0);
                // Both halves must maintain positive vocal correlation and neither half may degrade vs 0ms
                if b1 < 0.10 || b2 < 0.10 || r1 < 0.14 || r2 < 0.14 || (b1 < z1 - 0.03) || (b2 < z2 - 0.03) {
                    half_consistent = false;
                }
            }
            _ => {
                // If shifting drops either half's lyrics out of the track, reject the bogus shift!
                half_consistent = false;
            }
        }
    }

    let raw_confidence = ((peak_margin * 1.10) + (uniqueness_margin * 1.35) + (best_pearson_r.max(0.0) * 0.42)).clamp(0.0, 1.0);

    // Strict anti-false-positive gate: refuse to jump away from 0ms on periodic EDM/synth ambiguity or weak noise
    let beats_zero_cleanly = (best_score - zero_score) >= 0.06;
    let is_unique_peak = uniqueness_margin >= 0.045;
    let is_positive_match = best_score >= 0.16 && best_pearson_r >= 0.24;

    if best_offset != 0
        && (best_offset.abs() <= 120
            || !beats_zero_cleanly
            || !is_unique_peak
            || !is_positive_match
            || !half_consistent)
    {
        return Ok(LyricAlignEstimate {
            offset_ms: 0,
            confidence: (raw_confidence * 0.55).min(0.28),
        });
    }

    // Round cleanly to nearest 50ms
    let snapped = ((best_offset as f32 / 50.0).round() as i64) * 50;
    Ok(LyricAlignEstimate {
        offset_ms: snapped.clamp(-MAX_SEARCH_MS, MAX_SEARCH_MS),
        confidence: raw_confidence,
    })
}

/// Convenience wrapper for conservative automatic alignment.
/// Only adopts non-zero offsets when acoustic confidence is unmistakably high.
pub fn estimate_lyric_offset_ms(path: &Path, lyrics: &[LyricLine]) -> Option<i64> {
    let est = estimate_lyric_offset_detailed(path, lyrics).ok()?;
    if est.confidence >= 0.58 {
        Some(est.offset_ms)
    } else {
        Some(0)
    }
}

/// Fast whole-track real waveform loudness peak extractor (72 sculptural bars).
/// Scans packets across the full song duration and returns perceptual normalized heights in 0.12..1.0
/// so intros, verses, drops, and choruses are genuinely visible along the transport timeline.
pub fn extract_waveform_peaks(path: &Path, bars: usize) -> Vec<f32> {
    let bars = bars.clamp(16, 160);
    let Ok(file) = File::open(path) else {
        return Vec::new();
    };
    let mss = MediaSourceStream::new(Box::new(file), Default::default());

    let mut hint = Hint::new();
    if let Some(ext) = path.extension().and_then(|e| e.to_str()) {
        hint.with_extension(ext);
    }

    let Ok(probed) = symphonia::default::get_probe().format(
        &hint,
        mss,
        &FormatOptions::default(),
        &MetadataOptions::default(),
    ) else {
        return Vec::new();
    };

    let mut format = probed.format;
    let Some(track) = format
        .tracks()
        .iter()
        .find(|t| t.codec_params.codec != CODEC_TYPE_NULL)
    else {
        return Vec::new();
    };

    let track_id = track.id;
    let Ok(mut decoder) = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
    else {
        return Vec::new();
    };

    let mut packet_rms: Vec<f32> = Vec::with_capacity(2048);
    let mut packet_idx: usize = 0;

    loop {
        let packet = match format.next_packet() {
            Ok(p) => p,
            Err(SymphoniaError::IoError(_)) | Err(SymphoniaError::ResetRequired) => break,
            Err(_) => continue,
        };
        if packet.track_id() != track_id {
            continue;
        }
        packet_idx += 1;
        // Stride every 3rd packet for super-fast (<60ms) full-song scanning while capturing full phrasing
        if packet_idx > 12 && packet_idx % 3 != 0 {
            continue;
        }

        let Ok(decoded) = decoder.decode(&packet) else {
            continue;
        };
        let spec = *decoded.spec();
        let channels = spec.channels.count().max(1);
        let mut sbuf = SampleBuffer::<f32>::new(decoded.capacity() as u64, spec);
        sbuf.copy_interleaved_ref(decoded);
        let samples = sbuf.samples();
        if samples.is_empty() {
            continue;
        }

        // Sub-sample every 4th frame inside packet for speed
        let mut sum_sq = 0.0f32;
        let mut count = 0usize;
        for chunk in samples.chunks(channels * 4) {
            let mut mono = 0.0f32;
            let c_len = channels.min(chunk.len());
            for &s in &chunk[..c_len] {
                mono += s;
            }
            mono /= c_len.max(1) as f32;
            sum_sq += mono * mono;
            count += 1;
        }
        if count > 0 {
            packet_rms.push((sum_sq / count as f32).sqrt());
        }
        if packet_rms.len() >= 12_000 {
            break;
        }
    }

    if packet_rms.len() < 4 {
        return Vec::new();
    }

    // Aggregate raw packet RMS into `bars` evenly spaced buckets
    let total = packet_rms.len();
    let mut raw_bars = vec![0.0f32; bars];
    for b in 0..bars {
        let s0 = (b * total) / bars;
        let s1 = (((b + 1) * total) / bars).max(s0 + 1).min(total);
        let mut peak = 0.0f32;
        let mut mean = 0.0f32;
        for &v in &packet_rms[s0..s1] {
            if v > peak {
                peak = v;
            }
            mean += v;
        }
        mean /= (s1 - s0).max(1) as f32;
        // Blend 60% mean + 40% local peak so beats & chorus plateaus both sculpt cleanly
        raw_bars[b] = mean * 0.60 + peak * 0.40;
    }

    // Robust 96th-percentile normalization so one transient spike doesn't flatten the entire song
    let mut sorted = raw_bars.clone();
    sorted.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    let p96 = sorted[((bars as f32 * 0.96) as usize).min(bars - 1)].max(0.02);
    let p10 = sorted[((bars as f32 * 0.10) as usize).min(bars - 1)];
    let span = (p96 - p10 * 0.55).max(0.02);

    let mut out = Vec::with_capacity(bars);
    for (i, &v) in raw_bars.iter().enumerate() {
        // Gentle 3-tap spatial smoothing to preserve architectural flow
        let prev = raw_bars[i.saturating_sub(1)];
        let next = raw_bars[(i + 1).min(bars - 1)];
        let smooth = prev * 0.16 + v * 0.68 + next * 0.16;
        let norm = ((smooth - p10 * 0.55) / span).clamp(0.0, 1.0);
        // Perceptual gamma curve so musical dynamics pop cleanly
        let sculpted = 0.14 + norm.powf(0.82) * 0.86;
        out.push((sculpted * 1000.0).round() / 1000.0);
    }
    out
}
