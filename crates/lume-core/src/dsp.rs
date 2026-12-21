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

/// Real-time 64-bin logarithmic perceptual FFT analyzer for the living stage & silk edge halo.
pub struct RealtimeAnalyzer {
    fft: Arc<dyn Fft<f32>>,
    hann: Vec<f32>,
    ring: Vec<f32>,
    write_pos: usize,
    smoothed_bins: Vec<f32>,
    sample_rate: f32,
    pub bass: f32,
    pub mid: f32,
    pub treble: f32,
    pub energy: f32,
    pub brightness: f32,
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
            bass: 0.0,
            mid: 0.0,
            treble: 0.0,
            energy: 0.0,
            brightness: 0.45,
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
        self.bass *= 0.86;
        self.mid *= 0.86;
        self.treble *= 0.86;
        self.energy *= 0.86;
    }

    pub fn compute(&mut self) -> Vec<f32> {
        let mut buffer = Vec::with_capacity(FFT_SIZE);
        let mut sum_sq = 0.0f32;
        for i in 0..FFT_SIZE {
            let idx = (self.write_pos + i) % FFT_SIZE;
            let sample = self.ring[idx];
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

            // Fast silky attack, graceful velvet decay
            let prev = self.smoothed_bins[b];
            let alpha = if val > prev { 0.44 } else { 0.16 };
            self.smoothed_bins[b] = prev + (val - prev) * alpha;
        }

        // Spatial neighbor blend for ultra-silky curve aesthetics
        let mut silky = self.smoothed_bins.clone();
        for i in 1..(SPECTRUM_BINS - 1) {
            silky[i] = self.smoothed_bins[i - 1] * 0.2
                + self.smoothed_bins[i] * 0.6
                + self.smoothed_bins[i + 1] * 0.2;
        }

        let bass_raw: f32 = silky[0..12].iter().sum::<f32>() / 12.0;
        let mid_raw: f32 = silky[12..38].iter().sum::<f32>() / 26.0;
        let treble_raw: f32 = silky[38..64].iter().sum::<f32>() / 26.0;

        self.bass = self.bass * 0.72 + bass_raw * 0.28;
        self.mid = self.mid * 0.75 + mid_raw * 0.25;
        self.treble = self.treble * 0.72 + treble_raw * 0.28;
        let target_e = (rms * 3.2).clamp(0.0, 1.0);
        self.energy = self.energy * 0.80 + target_e * 0.20;

        if mag_sum > 1e-4 {
            let centroid = freq_weighted / mag_sum;
            let bright = ((centroid - 450.0) / 3600.0).clamp(0.0, 1.0);
            self.brightness = self.brightness * 0.90 + bright * 0.10;
        }

        silky
    }
}

/// Offline acoustic lyric progress auto-alignment.
/// Extracts a 50ms-resolution center-channel vocal-band (300Hz–3200Hz) energy + onset envelope
/// and cross-correlates it against the LRC lyric singing timeline to detect lead-in silence
/// or slight version shifts, returning the optimal `lyric_offset_ms` (`effectivePos = pos + offset`).
pub fn estimate_lyric_offset_ms(path: &Path, lyrics: &[LyricLine]) -> Option<i64> {
    let is_credit = |s: &str| {
        let t = s.trim();
        t.is_empty()
            || t.starts_with("作词")
            || t.starts_with("作曲")
            || t.starts_with("编曲")
            || t.starts_with("制作")
            || t.starts_with("混音")
            || t.starts_with("母带")
            || t.starts_with("词：")
            || t.starts_with("曲：")
    };

    let vocal_lines: Vec<&LyricLine> = lyrics
        .iter()
        .filter(|l| !is_credit(&l.text))
        .collect();
    if vocal_lines.len() < 4 {
        return Some(0);
    }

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
    let sr = track.codec_params.sample_rate.unwrap_or(44100) as f32;
    let mut decoder = symphonia::default::get_codecs()
        .make(&track.codec_params, &DecoderOptions::default())
        .ok()?;

    // 50ms frame hop, scan up to 160 seconds (3200 frames) for speed & accuracy
    const HOP_MS: usize = 50;
    const MAX_FRAMES: usize = 3200;
    let hop_samples = ((sr * HOP_MS as f32) / 1000.0).round().max(1.0) as usize;

    // Simple 1-pole high-pass (~300Hz) + low-pass (~3200Hz) to isolate vocal presence band
    let dt = 1.0 / sr;
    let rc_hp = 1.0 / (2.0 * PI * 300.0);
    let alpha_hp = rc_hp / (rc_hp + dt);
    let rc_lp = 1.0 / (2.0 * PI * 3200.0);
    let alpha_lp = dt / (rc_lp + dt);

    let mut prev_in = 0.0f32;
    let mut hp_state = 0.0f32;
    let mut lp_state = 0.0f32;

    let mut vocal_env: Vec<f32> = Vec::with_capacity(MAX_FRAMES);
    let mut frame_energy = 0.0f64;
    let mut frame_samples = 0usize;

    while vocal_env.len() < MAX_FRAMES {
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
            let mono: f32 = chunk.iter().copied().sum::<f32>() / channels as f32;
            hp_state = alpha_hp * (hp_state + mono - prev_in);
            prev_in = mono;
            lp_state += alpha_lp * (hp_state - lp_state);
            frame_energy += (lp_state * lp_state) as f64;
            frame_samples += 1;

            if frame_samples >= hop_samples {
                let rms = (frame_energy / frame_samples as f64).sqrt() as f32;
                vocal_env.push(rms.ln_1p() * 4.0);
                frame_energy = 0.0;
                frame_samples = 0;
                if vocal_env.len() >= MAX_FRAMES {
                    break;
                }
            }
        }
    }

    let n = vocal_env.len();
    if n < 40 {
        return Some(0);
    }

    // Normalize vocal envelope & compute positive vocal onset flux
    let mean: f32 = vocal_env.iter().sum::<f32>() / n as f32;
    let var: f32 = vocal_env.iter().map(|v| (v - mean) * (v - mean)).sum::<f32>() / n as f32;
    let std = var.sqrt().max(1e-4);

    let mut feat = vec![0.0f32; n];
    for i in 0..n {
        let z = ((vocal_env[i] - mean) / std).clamp(-2.5, 3.0);
        let onset = if i > 0 {
            ((vocal_env[i] - vocal_env[i - 1]) / std).max(0.0).min(3.0)
        } else {
            0.0
        };
        feat[i] = z * 0.68 + onset * 0.55;
    }

    // Evaluate candidate offsets from -5000ms to +5000ms in 100ms steps
    // Remember: audio_time = lyric_time - offset_ms
    let score_for_offset = |offset_ms: i64| -> f32 {
        let mut acc = 0.0f32;
        let mut weight_sum = 0.0f32;

        for i in 0..vocal_lines.len() {
            let t_start = vocal_lines[i].time_ms as i64 - offset_ms;
            if t_start < 0 {
                continue;
            }
            let f_start = (t_start as usize) / HOP_MS;
            if f_start >= n {
                break;
            }
            let next_t = vocal_lines
                .get(i + 1)
                .map(|l| l.time_ms as i64 - offset_ms)
                .unwrap_or(t_start + 3500);
            let gap_ms = (next_t - t_start).clamp(600, 12_000);
            let sing_frames = ((gap_ms.min(3400) as usize) / HOP_MS).max(2);

            // Reward vocal energy & onset right at line start and during singing phrase
            for k in 0..sing_frames {
                let idx = f_start + k;
                if idx >= n {
                    break;
                }
                let w = if k <= 3 { 1.45 } else { 0.85 };
                acc += feat[idx] * w;
                weight_sum += w;
            }

            // Reward quieter gap right before line start after a long instrumental break (> 4.5s)
            if i > 0 {
                let prev_t = vocal_lines[i - 1].time_ms as i64 - offset_ms;
                if t_start - prev_t > 4500 && f_start >= 6 {
                    for k in 2..=6 {
                        acc -= feat[f_start - k] * 0.45;
                        weight_sum += 0.45;
                    }
                }
            }
        }

        if weight_sum > 1.0 {
            acc / weight_sum
        } else {
            -10.0
        }
    };

    let zero_score = score_for_offset(0);
    let mut best_offset: i64 = 0;
    let mut best_score = zero_score;

    let mut cand = -5000i64;
    while cand <= 5000 {
        // Gentle prior favoring zero/small offsets unless acoustic match clearly improves
        let prior_penalty = (cand.abs() as f32 / 5000.0) * 0.045;
        let sc = score_for_offset(cand) - prior_penalty;
        if sc > best_score {
            best_score = sc;
            best_offset = cand;
        }
        cand += 100;
    }

    // Only adopt non-zero offset if it beats 0ms by a meaningful acoustic confidence margin
    if best_offset != 0 && (best_score - zero_score) < 0.095 {
        return Some(0);
    }

    Some(best_offset)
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
