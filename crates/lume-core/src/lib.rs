pub mod dsp;
pub mod lan_sync;
pub mod library;
pub mod metadata;
pub mod models;
pub mod online_meta;
pub mod palettes;
pub mod updater;

pub use models::*;

#[cfg(test)]
mod tests {
    use super::*;
    use std::f32::consts::PI;
    use std::fs::File;
    use std::io::Write;
    use std::path::Path;

    fn write_test_wav(path: &Path, sample_rate: u32, samples: &[f32]) {
        let mut f = File::create(path).expect("create wav");
        let num_samples = samples.len() as u32;
        let data_bytes = num_samples * 2;
        let file_size = 36 + data_bytes;
        f.write_all(b"RIFF").unwrap();
        f.write_all(&file_size.to_le_bytes()).unwrap();
        f.write_all(b"WAVEfmt ").unwrap();
        f.write_all(&16u32.to_le_bytes()).unwrap();
        f.write_all(&1u16.to_le_bytes()).unwrap(); // PCM
        f.write_all(&1u16.to_le_bytes()).unwrap(); // Mono
        f.write_all(&sample_rate.to_le_bytes()).unwrap();
        f.write_all(&(sample_rate * 2).to_le_bytes()).unwrap();
        f.write_all(&2u16.to_le_bytes()).unwrap();
        f.write_all(&16u16.to_le_bytes()).unwrap();
        f.write_all(b"data").unwrap();
        f.write_all(&data_bytes.to_le_bytes()).unwrap();
        for &s in samples {
            let v = (s.clamp(-1.0, 1.0) * 32767.0) as i16;
            f.write_all(&v.to_le_bytes()).unwrap();
        }
    }

    #[test]
    fn test_acoustic_profiling_distinguishes_calm_vs_energetic() {
        let tmp = std::env::temp_dir().join("lume_test_acoustic");
        let _ = std::fs::create_dir_all(&tmp);
        let sr = 44100u32;
        let len = (sr * 3) as usize;

        // Track A: Calm nocturnal warm sine chord (quiet, smooth, low brightness)
        let calm: Vec<f32> = (0..len)
            .map(|i| {
                let t = i as f32 / sr as f32;
                0.08 * (2.0 * PI * 220.0 * t).sin() + 0.05 * (2.0 * PI * 330.0 * t).sin()
            })
            .collect();
        let calm_path = tmp.join("nocturne_test.wav");
        write_test_wav(&calm_path, sr, &calm);

        // Track B: Bright percussive energetic electronic pulse
        let bright: Vec<f32> = (0..len)
            .map(|i| {
                let t = i as f32 / sr as f32;
                let beat_env = if (t * 4.0).fract() < 0.18 { 1.0 } else { 0.18 };
                let wave = 0.55 * (2.0 * PI * 3200.0 * t).sin()
                    + 0.35 * (2.0 * PI * 5400.0 * t).sin()
                    + 0.25 * (2.0 * PI * 110.0 * t).sin();
                (wave * beat_env).clamp(-0.95, 0.95)
            })
            .collect();
        let bright_path = tmp.join("solaris_test.wav");
        write_test_wav(&bright_path, sr, &bright);

        let p_calm = dsp::analyze_audio_file(&calm_path, None).expect("calm profile");
        let p_bright = dsp::analyze_audio_file(&bright_path, None).expect("bright profile");

        assert!(p_bright.energy > p_calm.energy + 0.15, "bright energy should exceed calm");
        assert!(p_bright.brightness > p_calm.brightness + 0.25, "bright centroid should exceed calm");
        assert_ne!(p_calm.mood_id, p_bright.mood_id, "distinct styles should map to distinct moods");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_color_evolver_smooth_intra_song_bloom() {
        let mut ev = palettes::ColorEvolver::new();
        let sol = palettes::palette_by_mood(MoodId::Solaris);
        ev.set_target(sol.id, sol.colors);

        let (_, bloom_quiet) = ev.step(0.016, 0.10, 0.3, true);
        let mut bloom_loud = bloom_quiet;
        for _ in 0..180 {
            let (_, b) = ev.step(0.016, 0.92, 0.78, true);
            bloom_loud = b;
        }
        assert!(bloom_loud > bloom_quiet + 0.2, "chorus bloom should rise smoothly on energetic chorus");
    }

    #[test]
    fn test_lrc_parser_multi_timestamps() {
        let raw = "[ti:Test]\n[offset:500]\n[00:10.50][01:02.00]流动的光影\n[00:15.25]在屏幕四周呼吸\n";
        let lines = metadata::parse_lrc(raw);
        assert_eq!(lines.len(), 3);
        assert_eq!(lines[0].time_ms, 10_000);
        assert_eq!(lines[1].time_ms, 14_750);
        assert_eq!(lines[2].time_ms, 61_500);
        assert_eq!(lines[2].text, "流动的光影");
    }

    #[test]
    fn test_bilingual_lrc_and_filename_cleaning() {
        assert_eq!(
            metadata::clean_filename_noise("DJ阿布 - 咏春 [FLAC] (320k)"),
            "DJ阿布 - 咏春"
        );
        let orig = "[00:05.00]Hello world\n[00:10.20]Into the prism\n";
        let trans = "[00:05.10]你好世界\n[00:10.25]步入棱镜\n";
        let merged = metadata::parse_lrc_bilingual(orig, Some(trans));
        assert_eq!(merged.len(), 2);
        assert_eq!(merged[0].translation.as_deref(), Some("你好世界"));
        assert_eq!(merged[1].translation.as_deref(), Some("步入棱镜"));

        let cand_exact = OnlineMatchCandidate {
            source: "netease".into(),
            source_label: "网易云曲库".into(),
            remote_id: "1".into(),
            title: "咏春 (DJ版)".into(),
            artist: "DJ阿布".into(),
            album: "咏春".into(),
            duration_ms: Some(126_200),
            cover_url: Some("https://example.com/a.jpg".into()),
            has_synced_lyrics: true,
            lyrics_preview: None,
            raw_lrc: None,
            raw_tlyric: None,
            score: 0.0,
        };
        let cand_wrong = OnlineMatchCandidate {
            duration_ms: Some(250_000),
            artist: "其他歌手".into(),
            ..cand_exact.clone()
        };
        let s1 = online_meta::score_candidate(&cand_exact, "咏春", "DJ阿布", 126_000);
        let s2 = online_meta::score_candidate(&cand_wrong, "咏春", "DJ阿布", 126_000);
        assert!(s1 > s2 + 0.25, "exact artist + duration match should score much higher");
    }

    #[test]
    fn test_library_persistence_and_sync_merge() {
        let tmp = std::env::temp_dir().join(format!("lume_lib_test_{}", uuid::Uuid::new_v4()));
        let store = library::LibraryStore::open(tmp.clone());

        let wav = tmp.join("Artist - Demo Song.wav");
        write_test_wav(&wav, 44100, &vec![0.1f32; 44100]);

        let added = store.import_paths(&[wav]);
        assert_eq!(added.len(), 1);
        assert_eq!(added[0].artist, "Artist");
        assert_eq!(added[0].title, "Demo Song");

        let tid = added[0].id.clone();
        let pl = store.create_playlist("深夜书房".into(), "Late night".into());
        store.add_track_to_playlist(&pl.id, &tid);

        let applied = store.merge_sync_patches(&[TrackSyncPatch {
            id: tid.clone(),
            favorite: true,
            custom_mood: Some(MoodId::Amber),
            custom_palette: None,
            updated_at: added[0].updated_at + 10,
        }]);
        assert_eq!(applied, 1);

        // Re-open from disk and confirm atomic persistence
        let reloaded = library::LibraryStore::open(tmp.clone());
        let t = reloaded.get_track(&tid).expect("persisted track");
        assert!(t.favorite);
        assert_eq!(t.custom_mood, Some(MoodId::Amber));
        assert_eq!(reloaded.snapshot().playlists.len(), 1);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_waveform_peaks_reflect_dynamic_loudness() {
        let tmp = std::env::temp_dir().join(format!("lume_wf_test_{}", uuid::Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&tmp);
        let sr = 44100u32;
        let len = (sr * 4) as usize;
        // First half quiet, second half loud chorus
        let samples: Vec<f32> = (0..len)
            .map(|i| {
                let t = i as f32 / sr as f32;
                let amp = if i < len / 2 { 0.08 } else { 0.78 };
                amp * (2.0 * PI * 330.0 * t).sin()
            })
            .collect();
        let p = tmp.join("dynamics.wav");
        write_test_wav(&p, sr, &samples);

        let peaks = dsp::extract_waveform_peaks(&p, dsp::WAVEFORM_BARS);
        assert_eq!(peaks.len(), dsp::WAVEFORM_BARS);
        let first_avg: f32 = peaks[4..28].iter().sum::<f32>() / 24.0;
        let second_avg: f32 = peaks[44..68].iter().sum::<f32>() / 24.0;
        assert!(second_avg > first_avg + 0.35, "chorus half should produce noticeably taller waveform bars");

        let _ = std::fs::remove_dir_all(&tmp);
    }

    fn write_stereo_test_wav(path: &Path, sample_rate: u32, left: &[f32], right: &[f32]) {
        let mut f = File::create(path).expect("create stereo wav");
        let frames = left.len().min(right.len()) as u32;
        let data_bytes = frames * 4;
        let file_size = 36 + data_bytes;
        f.write_all(b"RIFF").unwrap();
        f.write_all(&file_size.to_le_bytes()).unwrap();
        f.write_all(b"WAVEfmt ").unwrap();
        f.write_all(&16u32.to_le_bytes()).unwrap();
        f.write_all(&1u16.to_le_bytes()).unwrap(); // PCM
        f.write_all(&2u16.to_le_bytes()).unwrap(); // Stereo
        f.write_all(&sample_rate.to_le_bytes()).unwrap();
        f.write_all(&(sample_rate * 4).to_le_bytes()).unwrap();
        f.write_all(&4u16.to_le_bytes()).unwrap();
        f.write_all(&16u16.to_le_bytes()).unwrap();
        f.write_all(b"data").unwrap();
        f.write_all(&data_bytes.to_le_bytes()).unwrap();
        for i in 0..frames as usize {
            let l = (left[i].clamp(-1.0, 1.0) * 32767.0) as i16;
            let r = (right[i].clamp(-1.0, 1.0) * 32767.0) as i16;
            f.write_all(&l.to_le_bytes()).unwrap();
            f.write_all(&r.to_le_bytes()).unwrap();
        }
    }

    #[test]
    fn test_acoustic_lyric_alignment_recovers_large_and_small_offsets() {
        let tmp = std::env::temp_dir().join(format!("lume_align_test_{}", uuid::Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&tmp);
        let sr = 22050u32;
        let dur_secs = 42usize;
        let total = sr as usize * dur_secs;

        // True singing phrases in the audio (with a 6s instrumental intro & 4.5s mid-song interlude)
        let true_phrases: &[(f32, f32)] = &[
            (6.0, 8.8),
            (9.4, 12.2),
            (12.8, 15.6),
            (20.2, 23.0),
            (23.6, 26.5),
            (27.2, 30.0),
            (30.8, 33.8),
        ];

        let mut left = vec![0.0f32; total];
        let mut right = vec![0.0f32; total];
        for i in 0..total {
            let t = i as f32 / sr as f32;
            // Heavy continuous bass + wide stereo synth accompaniment throughout the whole song
            let bass = 0.28 * (2.0 * PI * 90.0 * t).sin();
            let wide_synth = 0.22 * (2.0 * PI * 740.0 * t).sin() + 0.14 * (2.0 * PI * 1480.0 * t).sin();
            let mut l = bass + wide_synth;
            let mut r = bass - wide_synth; // Side-channel wide accompaniment

            // Center-panned vocal formants (480Hz + 1120Hz + 2100Hz) with syllabic modulation during singing
            let is_singing = true_phrases.iter().any(|&(a, b)| t >= a && t <= b);
            if is_singing {
                let syll = 0.65 + 0.35 * (2.0 * PI * 4.2 * t).sin();
                let vocal = syll
                    * (0.24 * (2.0 * PI * 520.0 * t).sin()
                        + 0.18 * (2.0 * PI * 1180.0 * t).sin()
                        + 0.12 * (2.0 * PI * 2150.0 * t).sin());
                l += vocal;
                r += vocal;
            }
            left[i] = l.clamp(-0.95, 0.95);
            right[i] = r.clamp(-0.95, 0.95);
        }

        let wav = tmp.join("stereo_vocal.wav");
        write_stereo_test_wav(&wav, sr, &left, &right);

        // Test 3 distinct real-world shifts:
        // expected_offset = lyric_time - audio_time
        for &expected_offset_ms in &[2400i64, -3600i64, 9200i64] {
            let lyrics: Vec<LyricLine> = true_phrases
                .iter()
                .enumerate()
                .map(|(idx, &(start_s, _))| {
                    let t_ms = ((start_s * 1000.0) as i64 + expected_offset_ms).max(0) as u64;
                    LyricLine {
                        time_ms: t_ms,
                        text: format!("Mina linda perigosa rouba meu coração {}", idx + 1),
                        translation: None,
                    }
                })
                .collect();

            let est = dsp::estimate_lyric_offset_detailed(&wav, &lyrics).expect("align estimate");
            let err = (est.offset_ms - expected_offset_ms).abs();
            assert!(
                err <= 250,
                "expected offset {}ms, got {}ms (err={}ms, conf={:.2})",
                expected_offset_ms,
                est.offset_ms,
                err,
                est.confidence
            );
            assert!(est.confidence > 0.35, "confidence should be solid, got {}", est.confidence);
        }

        // Verify LRC export sign matches LyricsStage effectivePos = pos + offset
        let sample = vec![LyricLine {
            time_ms: 10_000,
            text: "测试歌词".into(),
            translation: None,
        }];
        let advanced = metadata::format_lyrics_as_lrc(&sample, 2500);
        assert!(advanced.starts_with("[00:07.50]"), "positive offset shifts LRC earlier: {}", advanced);
        let delayed = metadata::format_lyrics_as_lrc(&sample, -3000);
        assert!(delayed.starts_with("[00:13.00]"), "negative offset shifts LRC later: {}", delayed);

        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_acoustic_lyric_alignment_refuses_bogus_shift_on_periodic_edm() {
        let tmp = std::env::temp_dir().join(format!("lume_edm_test_{}", uuid::Uuid::new_v4()));
        let _ = std::fs::create_dir_all(&tmp);
        let sr = 22050u32;
        let dur_secs = 36usize;
        let total = sr as usize * dur_secs;

        // Dense repeating 4-on-the-floor EDM beat + center lead synth every 4 seconds (no clean vocal shift)
        let mut left = vec![0.0f32; total];
        let mut right = vec![0.0f32; total];
        for i in 0..total {
            let t = i as f32 / sr as f32;
            let bar = t % 4.0;
            let kick = if (t * 2.5).fract() < 0.14 {
                0.55 * (2.0 * PI * 75.0 * t).sin()
            } else {
                0.0
            };
            let lead = if bar < 2.2 {
                0.28 * (2.0 * PI * 880.0 * t).sin() + 0.18 * (2.0 * PI * 1320.0 * t).sin()
            } else {
                0.15 * (2.0 * PI * 660.0 * t).sin()
            };
            let s = (kick + lead).clamp(-0.95, 0.95);
            left[i] = s;
            right[i] = s;
        }
        let wav = tmp.join("periodic_edm.wav");
        write_stereo_test_wav(&wav, sr, &left, &right);

        // Already-synced lyrics over periodic beat
        let lyrics: Vec<LyricLine> = (0..8)
            .map(|k| LyricLine {
                time_ms: 4000 + k * 3500,
                text: format!("Jumpstyle drop beat line {}", k + 1),
                translation: None,
            })
            .collect();

        let est = dsp::estimate_lyric_offset_detailed(&wav, &lyrics).expect("edm align");
        assert_eq!(
            est.offset_ms, 0,
            "periodic EDM without a unique vocal shift must stay at 0ms instead of jumping to {}ms",
            est.offset_ms
        );
        let _ = std::fs::remove_dir_all(&tmp);
    }

    #[test]
    fn test_updater_semver_comparison() {
        assert!(updater::is_newer_version("1.1.0", "1.0.1"));
        assert!(updater::is_newer_version("v1.2.0", "1.1.9"));
        assert!(!updater::is_newer_version("1.0.1", "1.0.1"));
        assert!(!updater::is_newer_version("1.0.0", "1.0.1"));
    }
}
