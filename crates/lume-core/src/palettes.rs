use crate::models::{AcousticProfile, ColorMode, MoodId, MoodPalette, PaletteColors, Track};

fn hex_to_rgb(hex: &str) -> [f32; 3] {
    let h = hex.trim_start_matches('#');
    if h.len() != 6 {
        return [0.2, 0.25, 0.35];
    }
    let r = u8::from_str_radix(&h[0..2], 16).unwrap_or(40) as f32 / 255.0;
    let g = u8::from_str_radix(&h[2..4], 16).unwrap_or(50) as f32 / 255.0;
    let b = u8::from_str_radix(&h[4..6], 16).unwrap_or(70) as f32 / 255.0;
    [r, g, b]
}

pub fn rgb_to_hex(rgb: [f32; 3]) -> String {
    let r = (rgb[0].clamp(0.0, 1.0) * 255.0).round() as u8;
    let g = (rgb[1].clamp(0.0, 1.0) * 255.0).round() as u8;
    let b = (rgb[2].clamp(0.0, 1.0) * 255.0).round() as u8;
    format!("#{:02X}{:02X}{:02X}", r, g, b)
}

fn make_palette(
    id: MoodId,
    label_en: &str,
    label_zh: &str,
    subtitle: &str,
    primary_hex: &str,
    secondary_hex: &str,
    accent_hex: &str,
) -> MoodPalette {
    MoodPalette {
        id,
        label_en: label_en.to_string(),
        label_zh: label_zh.to_string(),
        subtitle: subtitle.to_string(),
        primary_hex: primary_hex.to_string(),
        secondary_hex: secondary_hex.to_string(),
        accent_hex: accent_hex.to_string(),
        colors: PaletteColors {
            primary: hex_to_rgb(primary_hex),
            secondary: hex_to_rgb(secondary_hex),
            accent: hex_to_rgb(accent_hex),
        },
    }
}

/// Curated museum-gallery color palettes inspired by color-field art & architectural lighting.
pub fn curated_palettes() -> Vec<MoodPalette> {
    vec![
        make_palette(
            MoodId::Nocturne,
            "NOCTURNE",
            "夜曲",
            "钢琴 · 深夜民谣 · 沉静抒情",
            "#151B30",
            "#546EA3",
            "#E0D8C8",
        ),
        make_palette(
            MoodId::Amber,
            "AMBER",
            "琥珀爵士",
            "爵士 · 灵魂乐 · 温润器乐",
            "#2B1912",
            "#CE813E",
            "#F2CA8C",
        ),
        make_palette(
            MoodId::Velvet,
            "VELVET",
            "丝绒微醺",
            "Lo-fi · 独立流行 · 梦幻复古",
            "#271625",
            "#BE6E84",
            "#EBBDA6",
        ),
        make_palette(
            MoodId::Solaris,
            "SOLARIS",
            "炽阳电波",
            "电子 · 合成器波 · 律动舞曲",
            "#1C113A",
            "#8252EA",
            "#4FDAD6",
        ),
        make_palette(
            MoodId::Verdant,
            "VERDANT",
            "雾林呼吸",
            "环境音乐 · 新古典 · 空灵声景",
            "#0E2421",
            "#4C9484",
            "#BCE0D6",
        ),
        make_palette(
            MoodId::Vermilion,
            "VERMILION",
            "熔岩余烬",
            "摇滚 · 史诗配乐 · 炽烈情绪",
            "#2B1115",
            "#D14936",
            "#EDA052",
        ),
        make_palette(
            MoodId::Cobalt,
            "COBALT",
            "靛蓝潮汐",
            "R&B · 节奏布鲁斯 · 深潜低频",
            "#0E1A30",
            "#326BC2",
            "#A3CAF0",
        ),
        make_palette(
            MoodId::Alabaster,
            "ALABASTER",
            "素白回响",
            "人声清唱 · 室内乐 · 明澈原声",
            "#151518",
            "#6F6A62",
            "#DDD4C5",
        ),
    ]
}

pub fn palette_by_mood(id: MoodId) -> MoodPalette {
    curated_palettes()
        .into_iter()
        .find(|p| p.id == id)
        .unwrap_or_else(|| curated_palettes().remove(0))
}

/// Maps whole-track acoustic features (plus optional genre tag tie-breaker) to a curated gallery MoodId.
pub fn classify_acoustic_mood(profile: &AcousticProfile, genre_tag: Option<&str>) -> MoodId {
    // Gentle genre hint bonus (only nudges close ties; acoustic measurements remain primary!)
    let g = genre_tag.unwrap_or("").to_lowercase();
    let genre_bonus = |mood: MoodId| -> f32 {
        match mood {
            MoodId::Amber if g.contains("jazz") || g.contains("soul") || g.contains("blues") || g.contains("bossa") => 0.28,
            MoodId::Solaris if g.contains("elec") || g.contains("edm") || g.contains("synth") || g.contains("house") || g.contains("techno") || g.contains("trance") => 0.30,
            MoodId::Vermilion if g.contains("rock") || g.contains("metal") || g.contains("punk") || g.contains("epic") => 0.28,
            MoodId::Verdant if g.contains("ambient") || g.contains("new age") || g.contains("chill") || g.contains("meditat") => 0.28,
            MoodId::Nocturne if g.contains("classical") || g.contains("piano") || g.contains("ballad") || g.contains("soundtrack") => 0.24,
            MoodId::Cobalt if g.contains("hip") || g.contains("rap") || g.contains("r&b") || g.contains("rnb") || g.contains("trap") => 0.28,
            MoodId::Velvet if g.contains("lofi") || g.contains("lo-fi") || g.contains("indie") || g.contains("dream") || g.contains("pop") => 0.16,
            MoodId::Alabaster if g.contains("folk") || g.contains("acoustic") || g.contains("vocal") || g.contains("chamber") => 0.24,
            _ => 0.0,
        }
    };

    let e = profile.energy.clamp(0.0, 1.0);
    let b = profile.brightness.clamp(0.0, 1.0);
    let w = profile.warmth.clamp(0.0, 1.0);
    let bass = profile.bass_ratio.clamp(0.0, 1.0);
    let perc = profile.percussiveness.clamp(0.0, 1.0);
    let bpm_norm = ((profile.estimated_bpm - 60.0) / 100.0).clamp(0.0, 1.0);

    let candidates: [(MoodId, f32); 8] = [
        // Quiet, nocturnal, low percussiveness, darker warmth
        (
            MoodId::Nocturne,
            (1.0 - e) * 0.42 + (1.0 - perc) * 0.30 + (1.0 - b) * 0.20 + (1.0 - bpm_norm) * 0.15
                + genre_bonus(MoodId::Nocturne),
        ),
        // Warm midrange, moderate energy & organic groove
        (
            MoodId::Amber,
            w * 0.48 + (1.0 - (e - 0.50).abs() * 2.0).max(0.0) * 0.26 + (1.0 - b) * 0.14 + perc * 0.12
                + genre_bonus(MoodId::Amber),
        ),
        // Mellow warm-muted, balanced bass & mid, relaxed groove
        (
            MoodId::Velvet,
            (1.0 - (e - 0.42).abs() * 2.0).max(0.0) * 0.34
                + (1.0 - (b - 0.42).abs() * 2.0).max(0.0) * 0.28
                + w * 0.22
                + (1.0 - perc) * 0.16
                + genre_bonus(MoodId::Velvet),
        ),
        // High energy, bright crisp highs, fast/electronic punch
        (
            MoodId::Solaris,
            e * 0.34 + b * 0.32 + bpm_norm * 0.22 + perc * 0.20 + genre_bonus(MoodId::Solaris),
        ),
        // Airy highs, low percussiveness, calm spacious ambient
        (
            MoodId::Verdant,
            (1.0 - perc) * 0.42 + b * 0.26 + (1.0 - e) * 0.24 + (1.0 - bass) * 0.14
                + genre_bonus(MoodId::Verdant),
        ),
        // High energy + strong percussiveness + warmer/grittier mid-low punch
        (
            MoodId::Vermilion,
            e * 0.38 + perc * 0.34 + w * 0.22 + (1.0 - b) * 0.14 + genre_bonus(MoodId::Vermilion),
        ),
        // Deep bass dominance + steady groove
        (
            MoodId::Cobalt,
            bass * 0.52 + perc * 0.22 + (1.0 - b) * 0.16 + e * 0.12 + genre_bonus(MoodId::Cobalt),
        ),
        // Bright, delicate, low bass, clean vocal/acoustic clarity
        (
            MoodId::Alabaster,
            b * 0.40 + (1.0 - bass) * 0.32 + (1.0 - perc) * 0.18 + (1.0 - (e - 0.45).abs() * 2.0).max(0.0) * 0.15
                + genre_bonus(MoodId::Alabaster),
        ),
    ];

    candidates
        .into_iter()
        .max_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal))
        .map(|(m, _)| m)
        .unwrap_or(MoodId::Nocturne)
}

/// Harmonizes a gallery mood palette with album cover colors while preserving museum-dark elegance.
pub fn harmonize_with_cover(base: &PaletteColors, cover: &PaletteColors) -> PaletteColors {
    // Keep primary dark enough for dark gallery framing, blend secondary/accent more expressively
    let dark_cover_primary = [
        (cover.primary[0] * 0.45).clamp(0.04, 0.24),
        (cover.primary[1] * 0.45).clamp(0.04, 0.24),
        (cover.primary[2] * 0.45).clamp(0.06, 0.28),
    ];
    let lifted_accent = boost_gallery_luminance(cover.accent, 0.62, 0.92);
    let lifted_secondary = boost_gallery_luminance(cover.secondary, 0.32, 0.72);
    PaletteColors {
        primary: [
            base.primary[0] * 0.48 + dark_cover_primary[0] * 0.52,
            base.primary[1] * 0.48 + dark_cover_primary[1] * 0.52,
            base.primary[2] * 0.48 + dark_cover_primary[2] * 0.52,
        ],
        secondary: [
            base.secondary[0] * 0.38 + lifted_secondary[0] * 0.62,
            base.secondary[1] * 0.38 + lifted_secondary[1] * 0.62,
            base.secondary[2] * 0.38 + lifted_secondary[2] * 0.62,
        ],
        accent: [
            base.accent[0] * 0.35 + lifted_accent[0] * 0.65,
            base.accent[1] * 0.35 + lifted_accent[1] * 0.65,
            base.accent[2] * 0.35 + lifted_accent[2] * 0.65,
        ],
    }
}

fn boost_gallery_luminance(c: [f32; 3], min_lum: f32, max_lum: f32) -> [f32; 3] {
    let lum = 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
    if lum < 0.001 {
        return [min_lum, min_lum * 0.96, min_lum * 0.92];
    }
    let scale = if lum < min_lum {
        min_lum / lum
    } else if lum > max_lum {
        max_lum / lum
    } else {
        1.0
    };
    [
        (c[0] * scale).clamp(0.0, 1.0),
        (c[1] * scale).clamp(0.0, 1.0),
        (c[2] * scale).clamp(0.0, 1.0),
    ]
}

/// Resolves the track's base gallery mood & palette according to ColorMode & manual overrides.
pub fn resolve_track_palette(track: &Track, mode: ColorMode) -> (MoodId, PaletteColors) {
    let acoustic_mood = track
        .acoustic
        .as_ref()
        .map(|a| a.mood_id)
        .unwrap_or(MoodId::Nocturne);

    // Explicit per-track manual lock always wins in Manual mode or when custom_palette/custom_mood is set
    if let Some(custom_pal) = track.custom_palette {
        let mood = track.custom_mood.unwrap_or(acoustic_mood);
        return (mood, custom_pal);
    }
    if let Some(custom_mood) = track.custom_mood {
        let base = palette_by_mood(custom_mood).colors;
        return (custom_mood, base);
    }

    let base = palette_by_mood(acoustic_mood).colors;
    match mode {
        ColorMode::Acoustic | ColorMode::Manual => (acoustic_mood, base),
        ColorMode::CoverBlend => {
            if let Some(cover) = track.cover_colors {
                (acoustic_mood, harmonize_with_cover(&base, &cover))
            } else {
                (acoustic_mood, base)
            }
        }
    }
}

/// Stateful intra-song color evolution engine:
/// - Smoothly transitions between tracks over ~2.4s (never snappy/flashy)
/// - Evolves verse <-> chorus luminance, warmth & accent prominence over ~3.2s breathing time constant
pub struct ColorEvolver {
    target_base: PaletteColors,
    current_base: PaletteColors,
    current_mood: MoodId,
    slow_energy: f32,
    fast_energy: f32,
    chorus_bloom: f32,
    warmth_shift: f32,
}

impl ColorEvolver {
    pub fn new() -> Self {
        let initial = palette_by_mood(MoodId::Nocturne);
        Self {
            target_base: initial.colors,
            current_base: initial.colors,
            current_mood: initial.id,
            slow_energy: 0.25,
            fast_energy: 0.25,
            chorus_bloom: 0.15,
            warmth_shift: 0.0,
        }
    }

    pub fn set_target(&mut self, mood: MoodId, palette: PaletteColors) {
        self.current_mood = mood;
        self.target_base = palette;
    }

    pub fn current_mood(&self) -> MoodId {
        self.current_mood
    }

    /// Advance one telemetry tick (`dt` in seconds, typically 1/60 or 1/30).
    pub fn step(&mut self, dt: f32, energy: f32, brightness: f32, is_playing: bool) -> (PaletteColors, f32) {
        let dt = dt.clamp(0.004, 0.2);

        // 2.4-second track transition ease
        let track_alpha = 1.0 - (-dt / 1.1).exp();
        self.current_base = self.current_base.lerp(&self.target_base, track_alpha);

        if is_playing {
            // Fast envelope (0.55s) vs slow phrase baseline (6.0s) detects chorus/climax swells!
            let fast_a = 1.0 - (-dt / 0.55).exp();
            let slow_a = 1.0 - (-dt / 6.0).exp();
            self.fast_energy += (energy - self.fast_energy) * fast_a;
            self.slow_energy += (energy - self.slow_energy) * slow_a;

            // Relative swell + absolute energy blend
            let relative_swell = ((self.fast_energy - self.slow_energy * 0.85) * 2.6).clamp(0.0, 1.0);
            let target_bloom = (relative_swell * 0.65 + self.fast_energy * 0.55).clamp(0.0, 1.0);

            // 2.8s silky breathing constant for chorus bloom
            let bloom_a = 1.0 - (-dt / 2.6).exp();
            self.chorus_bloom += (target_bloom - self.chorus_bloom) * bloom_a;

            let target_warmth = ((brightness - 0.45) * 0.22).clamp(-0.12, 0.12);
            let warm_a = 1.0 - (-dt / 3.5).exp();
            self.warmth_shift += (target_warmth - self.warmth_shift) * warm_a;
        } else {
            let idle_a = 1.0 - (-dt / 2.2).exp();
            self.chorus_bloom += (0.12 - self.chorus_bloom) * idle_a;
            self.warmth_shift += (0.0 - self.warmth_shift) * idle_a;
        }

        // Apply restrained gallery evolution:
        // quiet verse -> deeper shadow & softer secondary; chorus -> radiant accent bloom without overexposing
        let b = self.chorus_bloom;
        let sec_lift = 0.84 + b * 0.18;
        let acc_lift = 0.86 + b * 0.14;

        let primary = [
            (self.current_base.primary[0] * (0.86 + b * 0.16)).clamp(0.0, 0.24),
            (self.current_base.primary[1] * (0.86 + b * 0.16)).clamp(0.0, 0.24),
            (self.current_base.primary[2] * (0.88 + b * 0.16)).clamp(0.0, 0.28),
        ];
        // Blend secondary slightly toward accent during climax for seamless gallery glow
        let secondary = [
            ((self.current_base.secondary[0] * (1.0 - b * 0.20) + self.current_base.accent[0] * (b * 0.20)) * sec_lift + self.warmth_shift * 0.18).clamp(0.0, 1.0),
            ((self.current_base.secondary[1] * (1.0 - b * 0.20) + self.current_base.accent[1] * (b * 0.20)) * sec_lift).clamp(0.0, 1.0),
            ((self.current_base.secondary[2] * (1.0 - b * 0.20) + self.current_base.accent[2] * (b * 0.20)) * sec_lift - self.warmth_shift * 0.15).clamp(0.0, 1.0),
        ];
        let accent = [
            (self.current_base.accent[0] * acc_lift + self.warmth_shift * 0.12).clamp(0.0, 1.0),
            (self.current_base.accent[1] * acc_lift).clamp(0.0, 1.0),
            (self.current_base.accent[2] * acc_lift - self.warmth_shift * 0.10).clamp(0.0, 1.0),
        ];

        (
            PaletteColors {
                primary,
                secondary,
                accent,
            },
            self.chorus_bloom,
        )
    }
}

impl Default for ColorEvolver {
    fn default() -> Self {
        Self::new()
    }
}
