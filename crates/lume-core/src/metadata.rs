use std::fs;
use std::path::Path;
use std::time::{SystemTime, UNIX_EPOCH};

use image::imageops::FilterType;
use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::prelude::{Accessor, ItemKey, TagExt};
use lofty::probe::Probe;
use lofty::tag::Tag;
use uuid::Uuid;

use crate::dsp::{analyze_audio_file, extract_waveform_peaks, WAVEFORM_BARS};
use crate::models::{LyricLine, PaletteColors, Track};

pub const SUPPORTED_EXTENSIONS: &[&str] = &["mp3", "flac", "wav", "m4a", "aac", "ogg", "opus"];
pub const SUPPORTED_IMAGE_EXTENSIONS: &[&str] = &["jpg", "jpeg", "png", "webp", "bmp"];

pub fn is_supported_audio(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| SUPPORTED_EXTENSIONS.contains(&e.to_lowercase().as_str()))
        .unwrap_or(false)
}

pub fn is_supported_image(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .map(|e| SUPPORTED_IMAGE_EXTENSIONS.contains(&e.to_lowercase().as_str()))
        .unwrap_or(false)
}

pub fn now_unix_secs() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

/// Cleans download-site noise suffixes from filenames like `[FLAC]`, `[MQMS2]`, `(320k)`,
/// URL-encoded `+` spaces (`DJ阿布+-+咏春`), and trailing numeric track IDs (`_3344422154`).
pub fn clean_filename_noise(raw: &str) -> String {
    let mut s = raw.trim().replace("+-+", " - ");
    // Replace URL-style '+' separators with spaces (keep C++ / A+ style if no surrounding text issues)
    if s.contains('+') {
        s = s.replace('+', " ");
    }
    let junk_tokens = [
        "[FLAC]",
        "[flac]",
        "[MP3]",
        "[mp3]",
        "[320K]",
        "[320k]",
        "[HQ]",
        "[SQ]",
        "[MQMS]",
        "[MQMS2]",
        "[无损]",
        "(无损)",
        "(320k)",
        "(320K)",
        "(320kbps)",
        "_320k",
        "-320k",
    ];
    for tok in junk_tokens {
        s = s.replace(tok, " ");
    }
    // Strip trailing `_123456...` (6+ digit music platform ID suffix)
    if let Some((head, tail)) = s.rsplit_once('_') {
        let t = tail.trim();
        if t.len() >= 6 && t.chars().all(|c| c.is_ascii_digit()) && !head.trim().is_empty() {
            s = head.to_string();
        }
    }
    let collapsed = s.split_whitespace().collect::<Vec<_>>().join(" ");
    if collapsed.is_empty() {
        raw.trim().to_string()
    } else {
        collapsed
    }
}

/// Decodes raw image bytes, resizes to a crisp 640x640 JPEG cache, and extracts its 3-color gallery palette.
pub fn save_cover_from_bytes(
    bytes: &[u8],
    cover_cache_dir: &Path,
    track_id: &str,
) -> Result<PaletteColors, String> {
    let img = image::load_from_memory(bytes).map_err(|e| format!("无法解析封面图片：{}", e))?;
    let colors = extract_cover_palette(&img);
    fs::create_dir_all(cover_cache_dir).map_err(|e| format!("创建封面缓存目录失败：{}", e))?;
    let thumb = img.resize(640, 640, FilterType::Triangle);
    let cover_path = cover_cache_dir.join(format!("{}.jpg", track_id));
    thumb
        .to_rgb8()
        .save(&cover_path)
        .map_err(|e| format!("保存封面缓存失败：{}", e))?;
    Ok(colors)
}

/// Looks for sibling cover art (`<stem>.jpg/png/webp`, or `cover/folder/front/album.jpg/png/webp`)
fn find_sibling_cover(audio_path: &Path) -> Option<std::path::PathBuf> {
    let parent = audio_path.parent()?;
    if let Some(stem) = audio_path.file_stem().and_then(|s| s.to_str()) {
        for ext in SUPPORTED_IMAGE_EXTENSIONS {
            let p = parent.join(format!("{}.{}", stem, ext));
            if p.is_file() {
                return Some(p);
            }
        }
    }
    for base in ["cover", "Cover", "folder", "Folder", "front", "Front", "album", "Album"] {
        for ext in ["jpg", "jpeg", "png", "webp"] {
            let p = parent.join(format!("{}.{}", base, ext));
            if p.is_file() {
                return Some(p);
            }
        }
    }
    None
}

/// Reads metadata, embedded or sibling cover art, cover color palette, synchronized lyrics,
/// and whole-track acoustic mood profile for a local audio file.
pub fn scan_track(path: &Path, cover_cache_dir: &Path) -> Result<Track, String> {
    let canonical = path.canonicalize().unwrap_or_else(|_| path.to_path_buf());
    let file_path = strip_windows_verbatim(&canonical.to_string_lossy());
    let file_name = path
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("Unknown")
        .to_string();
    let stem = path
        .file_stem()
        .and_then(|n| n.to_str())
        .unwrap_or("Untitled")
        .to_string();
    let clean_stem = clean_filename_noise(&stem);
    let format = path
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("mp3")
        .to_uppercase();

    let id = Uuid::new_v4().to_string();
    let mut title = clean_stem.clone();
    let mut artist = "未知艺术家".to_string();
    let mut album = "单曲集".to_string();
    let mut genre_tag: Option<String> = None;
    let mut duration_ms: u64 = 0;
    let mut has_cover = false;
    let mut cover_colors: Option<PaletteColors> = None;
    let mut lyrics: Vec<LyricLine> = Vec::new();

    if let Ok(tagged) = Probe::open(path).and_then(|p| p.read()) {
        duration_ms = tagged.properties().duration().as_millis() as u64;
        if let Some(tag) = tagged.primary_tag().or_else(|| tagged.first_tag()) {
            if let Some(t) = tag.title() {
                if !t.trim().is_empty() {
                    title = t.trim().to_string();
                }
            }
            if let Some(a) = tag.artist() {
                if !a.trim().is_empty() {
                    artist = a.trim().to_string();
                }
            }
            if let Some(al) = tag.album() {
                if !al.trim().is_empty() {
                    album = al.trim().to_string();
                }
            }
            if let Some(g) = tag.genre() {
                if !g.trim().is_empty() {
                    genre_tag = Some(g.trim().to_string());
                }
            }
            if let Some(lyr_item) = tag.get_string(&ItemKey::Lyrics) {
                let parsed = parse_lrc(lyr_item);
                if !parsed.is_empty() {
                    lyrics = parsed;
                }
            }
            if let Some(pic) = tag.pictures().first() {
                if let Ok(colors) = save_cover_from_bytes(pic.data(), cover_cache_dir, &id) {
                    cover_colors = Some(colors);
                    has_cover = true;
                }
            }
        }
    }

    // Fallback: parse "Artist - Title" from filename if tag artist is missing
    if artist == "未知艺术家" && (title == clean_stem || title == stem) {
        if let Some((left, right)) = clean_stem.split_once(" - ") {
            let l = left.trim();
            let r = right.trim();
            if !l.is_empty() && !r.is_empty() {
                artist = l.to_string();
                title = r.to_string();
            }
        } else if let Some((left, right)) = clean_stem.split_once('-') {
            let l = left.trim();
            let r = right.trim();
            if l.chars().count() >= 2 && r.chars().count() >= 1 {
                artist = l.to_string();
                title = r.to_string();
            }
        }
    }

    // Fallback: sibling cover art in the same folder
    if !has_cover {
        if let Some(sibling_cover) = find_sibling_cover(path) {
            if let Ok(bytes) = fs::read(&sibling_cover) {
                if let Ok(colors) = save_cover_from_bytes(&bytes, cover_cache_dir, &id) {
                    cover_colors = Some(colors);
                    has_cover = true;
                }
            }
        }
    }

    // Fallback: sibling .lrc file if embedded lyrics are absent
    if lyrics.is_empty() {
        let lrc_path = path.with_extension("lrc");
        if lrc_path.exists() {
            if let Ok(raw) = fs::read_to_string(&lrc_path) {
                lyrics = parse_lrc(&raw);
            }
        }
    }

    // Whole-track offline acoustic profiling & real sculptural 72-bar waveform peaks
    let acoustic = analyze_audio_file(path, genre_tag.as_deref());
    let waveform_peaks = extract_waveform_peaks(path, WAVEFORM_BARS);
    let now = now_unix_secs();

    Ok(Track {
        id,
        file_path,
        file_name,
        title,
        artist,
        album,
        genre_tag,
        duration_ms,
        format,
        has_cover,
        cover_colors,
        acoustic,
        favorite: false,
        custom_mood: None,
        custom_palette: None,
        play_count: 0,
        added_at: now,
        updated_at: now,
        lyrics,
        lyric_offset_ms: 0,
        auto_enriched: false,
        waveform_peaks,
    })
}

/// Losslessly embeds title, artist, album, front cover JPEG, and LRC lyrics directly into the audio file's tags.
pub fn write_metadata_to_file(track: &Track, cover_path: Option<&Path>) -> Result<(), String> {
    let audio_path = Path::new(&track.file_path);
    if !audio_path.is_file() {
        return Err("音频原文件不存在或已移动".to_string());
    }

    let mut tagged = Probe::open(audio_path)
        .and_then(|p| p.read())
        .map_err(|e| format!("无法打开音频文件标签：{}", e))?;

    let primary_type = tagged.primary_tag_type();
    if tagged.primary_tag_mut().is_none() {
        tagged.insert_tag(Tag::new(primary_type));
    }

    let tag = tagged
        .primary_tag_mut()
        .ok_or_else(|| "当前音频格式不支持写入元数据标签".to_string())?;

    if !track.title.trim().is_empty() {
        tag.set_title(track.title.trim().to_string());
    }
    if !track.artist.trim().is_empty() && track.artist != "未知艺术家" {
        tag.set_artist(track.artist.trim().to_string());
    }
    if !track.album.trim().is_empty() && track.album != "单曲集" {
        tag.set_album(track.album.trim().to_string());
    }

    if !track.lyrics.is_empty() {
        let lrc_text = format_lyrics_as_lrc(&track.lyrics, track.lyric_offset_ms);
        tag.insert_text(ItemKey::Lyrics, lrc_text);
    }

    if let Some(cp) = cover_path {
        if cp.is_file() {
            let bytes = fs::read(cp).map_err(|e| format!("读取封面缓存失败：{}", e))?;
            let pic = Picture::new_unchecked(
                PictureType::CoverFront,
                Some(MimeType::Jpeg),
                None,
                bytes,
            );
            tag.remove_picture_type(PictureType::CoverFront);
            tag.push_picture(pic);
        }
    }

    tag.save_to_path(audio_path, WriteOptions::default())
        .map_err(|e| format!("写入音频标签失败（可能文件正被占用或为只读）：{}", e))?;
    Ok(())
}

fn strip_windows_verbatim(p: &str) -> String {
    if let Some(rest) = p.strip_prefix(r"\\?\") {
        rest.to_string()
    } else {
        p.to_string()
    }
}

/// Extracts a 3-color palette (deep shadow, expressive midtone, bright highlight) from album art.
pub fn extract_cover_palette(img: &image::DynamicImage) -> PaletteColors {
    let small = img.resize_exact(48, 48, FilterType::Triangle).to_rgb8();
    let mut dark_acc = [0.0f64; 3];
    let mut dark_w = 0.0f64;
    let mut vivid_acc = [0.0f64; 3];
    let mut vivid_w = 0.0f64;
    let mut bright_acc = [0.0f64; 3];
    let mut bright_w = 0.0f64;

    for px in small.pixels() {
        let r = px[0] as f64 / 255.0;
        let g = px[1] as f64 / 255.0;
        let b = px[2] as f64 / 255.0;
        let maxc = r.max(g).max(b);
        let minc = r.min(g).min(b);
        let sat = if maxc > 1e-4 { (maxc - minc) / maxc } else { 0.0 };
        let lum = 0.2126 * r + 0.7152 * g + 0.0722 * b;

        if lum < 0.35 {
            let w = 0.5 + sat;
            dark_acc[0] += r * w;
            dark_acc[1] += g * w;
            dark_acc[2] += b * w;
            dark_w += w;
        }
        if (0.18..=0.85).contains(&lum) {
            let w = 0.15 + sat * sat * 3.0;
            vivid_acc[0] += r * w;
            vivid_acc[1] += g * w;
            vivid_acc[2] += b * w;
            vivid_w += w;
        }
        if lum > 0.45 {
            let w = 0.3 + sat * 1.6 + lum;
            bright_acc[0] += r * w;
            bright_acc[1] += g * w;
            bright_acc[2] += b * w;
            bright_w += w;
        }
    }

    let primary = if dark_w > 0.01 {
        [
            (dark_acc[0] / dark_w) as f32,
            (dark_acc[1] / dark_w) as f32,
            (dark_acc[2] / dark_w) as f32,
        ]
    } else {
        [0.09, 0.10, 0.16]
    };

    let secondary = if vivid_w > 0.01 {
        [
            (vivid_acc[0] / vivid_w) as f32,
            (vivid_acc[1] / vivid_w) as f32,
            (vivid_acc[2] / vivid_w) as f32,
        ]
    } else {
        [0.42, 0.50, 0.68]
    };

    let accent = if bright_w > 0.01 {
        [
            (bright_acc[0] / bright_w) as f32,
            (bright_acc[1] / bright_w) as f32,
            (bright_acc[2] / bright_w) as f32,
        ]
    } else {
        [0.86, 0.82, 0.75]
    };

    PaletteColors {
        primary,
        secondary,
        accent,
    }
}

/// Parses standard LRC timestamps (`[mm:ss.xx]` or `[mm:ss.xxx]`), supporting multiple tags per line
/// and honoring the standard `[offset:±ms]` header tag.
/// Also handles plain un-timed lyrics cleanly as fallback.
pub fn parse_lrc(raw: &str) -> Vec<LyricLine> {
    let mut lines = Vec::new();
    let mut plain_lines = Vec::new();
    let mut header_offset_ms: i64 = 0;

    for line in raw.lines() {
        let trimmed = line.trim();
        if trimmed.is_empty() {
            continue;
        }

        // Parse standard [offset:±ms] header tag (positive shifts lyrics earlier)
        if let Some(inner) = trimmed.strip_prefix('[').and_then(|s| s.strip_suffix(']')) {
            if let Some(val) = inner
                .strip_prefix("offset:")
                .or_else(|| inner.strip_prefix("OFFSET:"))
            {
                if let Ok(parsed) = val.trim().parse::<i64>() {
                    header_offset_ms = parsed.clamp(-30_000, 30_000);
                    continue;
                }
            }
        }

        let mut rest = trimmed;
        let mut timestamps = Vec::new();

        while rest.starts_with('[') {
            if let Some(end) = rest.find(']') {
                let tag = &rest[1..end];
                if let Some(ms) = parse_lrc_timestamp(tag) {
                    timestamps.push(ms);
                    rest = &rest[end + 1..];
                    continue;
                } else {
                    rest = &rest[end + 1..];
                    break;
                }
            } else {
                break;
            }
        }

        let text = rest.trim();
        if !timestamps.is_empty() {
            if !text.is_empty() {
                for t in timestamps {
                    let adjusted = (t as i64 - header_offset_ms).max(0) as u64;
                    lines.push(LyricLine {
                        time_ms: adjusted,
                        text: text.to_string(),
                        translation: None,
                    });
                }
            }
        } else if !text.is_empty() && !trimmed.starts_with('[') {
            plain_lines.push(text.to_string());
        }
    }

    if !lines.is_empty() {
        lines.sort_by_key(|l| l.time_ms);
        // Merge duplicate identical timestamps (common when original + translation are stacked in one LRC)
        let mut merged: Vec<LyricLine> = Vec::with_capacity(lines.len());
        for item in lines {
            if let Some(last) = merged.last_mut() {
                if last.time_ms == item.time_ms && last.translation.is_none() && last.text != item.text {
                    last.translation = Some(item.text);
                    continue;
                }
            }
            merged.push(item);
        }
        merged
    } else {
        plain_lines
            .into_iter()
            .enumerate()
            .map(|(idx, text)| LyricLine {
                time_ms: idx as u64 * 4000,
                text,
                translation: None,
            })
            .collect()
    }
}

/// Parses primary LRC and attaches optional translated LRC lines using 1-to-1 nearest timestamp matching (<= 280ms).
pub fn parse_lrc_bilingual(raw_lrc: &str, raw_tlyric: Option<&str>) -> Vec<LyricLine> {
    let mut main = parse_lrc(raw_lrc);
    let Some(tr_raw) = raw_tlyric else {
        return main;
    };
    if tr_raw.trim().is_empty() {
        return main;
    }
    let translations = parse_lrc(tr_raw);
    if translations.is_empty() {
        return main;
    }

    let is_credit_line = |s: &str| {
        let t = s.trim();
        t.starts_with("作词")
            || t.starts_with("作曲")
            || t.starts_with("编曲")
            || t.starts_with("制作")
            || t.starts_with("混音")
    };

    // Match each translation line to at most ONE closest non-credit main line within 280ms
    for tr in &translations {
        let best_idx = main
            .iter()
            .enumerate()
            .filter(|(_, m)| {
                m.translation.is_none()
                    && !is_credit_line(&m.text)
                    && m.text != tr.text
                    && m.time_ms.abs_diff(tr.time_ms) <= 280
            })
            .min_by_key(|(_, m)| m.time_ms.abs_diff(tr.time_ms))
            .map(|(idx, _)| idx);

        if let Some(idx) = best_idx {
            main[idx].translation = Some(tr.text.clone());
        }
    }
    main
}

/// Serializes LyricLine vector back to standard LRC text (with optional timing offset baked in).
/// Positive `offset_ms` advances lyrics earlier (`effectivePos = pos + offset`), so baked LRC
/// timestamps shift by `line.time_ms - offset_ms`.
pub fn format_lyrics_as_lrc(lyrics: &[LyricLine], offset_ms: i64) -> String {
    let mut out = String::new();
    for line in lyrics {
        let shifted = (line.time_ms as i64 - offset_ms).max(0) as u64;
        let mins = shifted / 60_000;
        let secs = (shifted % 60_000) / 1000;
        let hundredths = (shifted % 1000) / 10;
        out.push_str(&format!("[{:02}:{:02}.{:02}]{}\n", mins, secs, hundredths, line.text));
        if let Some(tr) = &line.translation {
            if !tr.trim().is_empty() {
                out.push_str(&format!("[{:02}:{:02}.{:02}]{}\n", mins, secs, hundredths, tr.trim()));
            }
        }
    }
    out
}

fn parse_lrc_timestamp(tag: &str) -> Option<u64> {
    let (m_str, s_part) = tag.split_once(':')?;
    let mins: u64 = m_str.trim().parse().ok()?;
    let (s_str, frac_str) = match s_part.split_once('.') {
        Some((s, f)) => (s, Some(f)),
        None => (s_part, None),
    };
    let secs: u64 = s_str.trim().parse().ok()?;
    let millis: u64 = match frac_str {
        Some(f) => {
            let f = f.trim();
            if f.len() == 2 {
                f.parse::<u64>().ok()? * 10
            } else if f.len() == 1 {
                f.parse::<u64>().ok()? * 100
            } else {
                f.chars().take(3).collect::<String>().parse::<u64>().ok()?
            }
        }
        None => 0,
    };
    Some(mins * 60_000 + secs * 1000 + millis)
}
