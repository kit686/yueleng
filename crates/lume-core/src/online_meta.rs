use std::time::Duration;

use reqwest::Client;
use serde::Deserialize;

use crate::metadata::{clean_filename_noise, parse_lrc_bilingual};
use crate::models::{LyricLine, OnlineMatchCandidate, Track};

fn build_client() -> Result<Client, String> {
    Client::builder()
        .timeout(Duration::from_secs(9))
        .connect_timeout(Duration::from_secs(5))
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36")
        .build()
        .map_err(|e| format!("初始化网络客户端失败：{}", e))
}

/// Builds clean search keywords from a track's title and artist.
pub fn build_query_terms(title: &str, artist: &str) -> (String, String) {
    let clean_title = clean_filename_noise(title);
    let clean_artist = if artist.trim().is_empty()
        || artist.trim() == "未知艺术家"
        || artist.trim().eq_ignore_ascii_case("unknown")
    {
        String::new()
    } else {
        clean_filename_noise(artist)
    };
    let full = if clean_artist.is_empty() {
        clean_title.clone()
    } else {
        format!("{} {}", clean_title, clean_artist)
    };
    (full, clean_title)
}

/// Searches Netease Cloud Music, LRCLIB, and iTunes Search concurrently and ranks candidates.
pub async fn search_online_candidates(
    title: &str,
    artist: &str,
    duration_ms: u64,
    query_override: Option<&str>,
) -> Result<Vec<OnlineMatchCandidate>, String> {
    let client = build_client()?;
    let (default_q, title_only) = build_query_terms(title, artist);
    let query = query_override
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or(default_q);

    if query.is_empty() {
        return Ok(Vec::new());
    }

    let (ne_res, lrc_res, itunes_res) = tokio::join!(
        search_netease(&client, &query),
        search_lrclib(&client, &query),
        search_itunes(&client, &query),
    );

    let mut all: Vec<OnlineMatchCandidate> = Vec::new();
    if let Ok(mut list) = ne_res {
        all.append(&mut list);
    }
    if let Ok(mut list) = lrc_res {
        all.append(&mut list);
    }
    if let Ok(mut list) = itunes_res {
        all.append(&mut list);
    }

    // Fallback: if full "title + artist" yielded nothing, retry with title alone
    if all.is_empty() && query_override.is_none() && title_only != query && !title_only.is_empty() {
        let (ne2, lrc2, it2) = tokio::join!(
            search_netease(&client, &title_only),
            search_lrclib(&client, &title_only),
            search_itunes(&client, &title_only),
        );
        if let Ok(mut list) = ne2 {
            all.append(&mut list);
        }
        if let Ok(mut list) = lrc2 {
            all.append(&mut list);
        }
        if let Ok(mut list) = it2 {
            all.append(&mut list);
        }
    }

    // Score every candidate against target track metadata & exact duration
    for cand in &mut all {
        cand.score = score_candidate(cand, title, artist, duration_ms);
    }
    all.sort_by(|a, b| b.score.partial_cmp(&a.score).unwrap_or(std::cmp::Ordering::Equal));
    all.truncate(16);
    Ok(all)
}

/// Fetches raw JPEG/PNG cover bytes from a candidate's artwork URL.
pub async fn download_cover_bytes(cover_url: &str) -> Result<Vec<u8>, String> {
    let client = build_client()?;
    let url = upgrade_cover_url(cover_url);
    let resp = client
        .get(&url)
        .header("Referer", "https://music.163.com/")
        .send()
        .await
        .map_err(|e| format!("下载封面网络失败：{}", e))?;
    if !resp.status().is_success() {
        return Err(format!("封面服务器返回状态码 {}", resp.status()));
    }
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("读取封面数据失败：{}", e))?;
    if bytes.len() < 512 {
        return Err("下载到的封面文件无效".to_string());
    }
    Ok(bytes.to_vec())
}

/// Fetches and parses synchronized (optionally bilingual) lyrics for a specific candidate.
pub async fn fetch_candidate_lyrics(candidate: &OnlineMatchCandidate) -> Result<Vec<LyricLine>, String> {
    if let Some(raw) = candidate.raw_lrc.as_deref() {
        if !raw.trim().is_empty() {
            return Ok(parse_lrc_bilingual(raw, candidate.raw_tlyric.as_deref()));
        }
    }
    if candidate.source == "netease" {
        let client = build_client()?;
        let (lrc, tlrc) = fetch_netease_lyric(&client, &candidate.remote_id).await?;
        if let Some(raw) = lrc {
            if !raw.trim().is_empty() {
                return Ok(parse_lrc_bilingual(&raw, tlrc.as_deref()));
            }
        }
    }
    Ok(Vec::new())
}

pub struct AutoEnrichedAssets {
    pub cover_bytes: Option<Vec<u8>>,
    pub cover_source: Option<String>,
    pub lyrics: Option<Vec<LyricLine>>,
    pub lyrics_source: Option<String>,
    pub suggested_title: Option<String>,
    pub suggested_artist: Option<String>,
    pub suggested_album: Option<String>,
}

/// Automatically selects the best cover art and best synchronized lyrics across all sources
/// (independently picking the strongest cover source and strongest lyric source when helpful).
pub async fn auto_enrich_track_online(track: &Track) -> Result<AutoEnrichedAssets, String> {
    let need_cover = !track.has_cover;
    let need_lyrics = track.lyrics.is_empty();
    if !need_cover && !need_lyrics {
        return Ok(AutoEnrichedAssets {
            cover_bytes: None,
            cover_source: None,
            lyrics: None,
            lyrics_source: None,
            suggested_title: None,
            suggested_artist: None,
            suggested_album: None,
        });
    }

    let candidates =
        search_online_candidates(&track.title, &track.artist, track.duration_ms, None).await?;
    if candidates.is_empty() {
        return Ok(AutoEnrichedAssets {
            cover_bytes: None,
            cover_source: None,
            lyrics: None,
            lyrics_source: None,
            suggested_title: None,
            suggested_artist: None,
            suggested_album: None,
        });
    }

    let mut cover_bytes: Option<Vec<u8>> = None;
    let mut cover_source: Option<String> = None;
    let mut suggested_title: Option<String> = None;
    let mut suggested_artist: Option<String> = None;
    let mut suggested_album: Option<String> = None;

    let title_looks_noisy = track.title.contains("+-+")
        || track
            .title
            .rsplit_once('_')
            .map(|(_, tail)| tail.len() >= 6 && tail.chars().all(|c| c.is_ascii_digit()))
            .unwrap_or(false);

    // 1. Pick highest-scoring candidate with a cover URL (threshold >= 0.34 prevents wild mismatches)
    if need_cover {
        for cand in candidates
            .iter()
            .filter(|c| c.cover_url.is_some() && c.score >= 0.34)
            .take(3)
        {
            if let Some(url) = &cand.cover_url {
                if let Ok(bytes) = download_cover_bytes(url).await {
                    cover_bytes = Some(bytes);
                    cover_source = Some(cand.source_label.clone());
                    if title_looks_noisy && !cand.title.trim().is_empty() {
                        suggested_title = Some(cand.title.clone());
                    }
                    if track.artist == "未知艺术家" && !cand.artist.trim().is_empty() {
                        suggested_artist = Some(cand.artist.clone());
                    }
                    if track.album == "单曲集" && !cand.album.trim().is_empty() {
                        suggested_album = Some(cand.album.clone());
                    }
                    break;
                }
            }
        }
    }

    // 2. Pick highest-scoring candidate for synchronized lyrics (prefer LRCLIB synced or Netease)
    let mut lyrics: Option<Vec<LyricLine>> = None;
    let mut lyrics_source: Option<String> = None;
    if need_lyrics {
        for cand in candidates
            .iter()
            .filter(|c| (c.source == "netease" || c.source == "lrclib") && c.score >= 0.34)
            .take(4)
        {
            if let Ok(parsed) = fetch_candidate_lyrics(cand).await {
                if parsed.len() >= 2 {
                    lyrics = Some(parsed);
                    lyrics_source = Some(cand.source_label.clone());
                    break;
                }
            }
        }
    }

    Ok(AutoEnrichedAssets {
        cover_bytes,
        cover_source,
        lyrics,
        lyrics_source,
        suggested_title,
        suggested_artist,
        suggested_album,
    })
}

fn upgrade_cover_url(url: &str) -> String {
    let secure = if let Some(rest) = url.strip_prefix("http://") {
        format!("https://{}", rest)
    } else {
        url.to_string()
    };
    if secure.contains("music.126.net") && !secure.contains("?param=") {
        format!("{}?param=640y640", secure)
    } else if secure.contains("mzstatic.com") {
        secure
            .replace("100x100bb", "600x600bb")
            .replace("100x100-", "600x600-")
    } else {
        secure
    }
}

// ======================= Source A: Netease Cloud Music =======================

#[derive(Deserialize)]
struct NeteaseSearchResp {
    result: Option<NeteaseSearchResult>,
}

#[derive(Deserialize)]
struct NeteaseSearchResult {
    songs: Option<Vec<NeteaseSong>>,
}

#[derive(Deserialize)]
struct NeteaseSong {
    id: u64,
    name: String,
    #[serde(default)]
    dt: Option<u64>,
    #[serde(default)]
    ar: Vec<NeteaseArtist>,
    #[serde(default)]
    al: Option<NeteaseAlbum>,
}

#[derive(Deserialize)]
struct NeteaseArtist {
    name: String,
}

#[derive(Deserialize)]
struct NeteaseAlbum {
    #[serde(default)]
    name: String,
    #[serde(rename = "picUrl")]
    pic_url: Option<String>,
}

#[derive(Deserialize)]
struct NeteaseLyricResp {
    lrc: Option<NeteaseLyricInner>,
    tlyric: Option<NeteaseLyricInner>,
}

#[derive(Deserialize)]
struct NeteaseLyricInner {
    lyric: Option<String>,
}

async fn search_netease(client: &Client, query: &str) -> Result<Vec<OnlineMatchCandidate>, String> {
    let encoded = urlencoding::encode(query);
    let url = format!(
        "https://music.163.com/api/cloudsearch/pc?s={}&type=1&limit=6",
        encoded
    );
    let resp = client
        .get(&url)
        .header("Referer", "https://music.163.com/")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let parsed: NeteaseSearchResp = resp.json().await.map_err(|e| e.to_string())?;
    let songs = parsed
        .result
        .and_then(|r| r.songs)
        .unwrap_or_default();

    let out = songs
        .into_iter()
        .map(|s| {
            let artist = s
                .ar
                .into_iter()
                .map(|a| a.name)
                .filter(|n| !n.is_empty())
                .collect::<Vec<_>>()
                .join(" / ");
            let album_name = s.al.as_ref().map(|a| a.name.clone()).unwrap_or_default();
            let cover_url = s
                .al
                .and_then(|a| a.pic_url)
                .filter(|u| !u.is_empty())
                .map(|u| upgrade_cover_url(&u));

            OnlineMatchCandidate {
                source: "netease".to_string(),
                source_label: "网易云曲库".to_string(),
                remote_id: s.id.to_string(),
                title: s.name,
                artist,
                album: album_name,
                duration_ms: s.dt,
                cover_url,
                has_synced_lyrics: true,
                lyrics_preview: None,
                raw_lrc: None,
                raw_tlyric: None,
                score: 0.0,
            }
        })
        .collect();
    Ok(out)
}

async fn fetch_netease_lyric(
    client: &Client,
    song_id: &str,
) -> Result<(Option<String>, Option<String>), String> {
    let url = format!(
        "https://music.163.com/api/song/lyric?id={}&lv=1&kv=1&tv=-1",
        urlencoding::encode(song_id)
    );
    let resp = client
        .get(&url)
        .header("Referer", "https://music.163.com/")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let parsed: NeteaseLyricResp = resp.json().await.map_err(|e| e.to_string())?;
    let lrc = parsed.lrc.and_then(|l| l.lyric).filter(|s| !s.trim().is_empty());
    let tlrc = parsed
        .tlyric
        .and_then(|l| l.lyric)
        .filter(|s| !s.trim().is_empty());
    Ok((lrc, tlrc))
}

// ======================= Source B: LRCLIB =======================

#[derive(Deserialize)]
struct LrcLibItem {
    id: u64,
    #[serde(rename = "trackName", default)]
    track_name: String,
    #[serde(rename = "artistName", default)]
    artist_name: String,
    #[serde(rename = "albumName", default)]
    album_name: String,
    duration: Option<f64>,
    #[serde(rename = "syncedLyrics")]
    synced_lyrics: Option<String>,
    #[serde(rename = "plainLyrics")]
    plain_lyrics: Option<String>,
}

async fn search_lrclib(client: &Client, query: &str) -> Result<Vec<OnlineMatchCandidate>, String> {
    let encoded = urlencoding::encode(query);
    let url = format!("https://lrclib.net/api/search?q={}", encoded);
    let resp = client
        .get(&url)
        .header("Lrclib-Client", "Yueleng/0.1.0 (https://yueleng.studio)")
        .send()
        .await
        .map_err(|e| e.to_string())?;
    let items: Vec<LrcLibItem> = resp.json().await.map_err(|e| e.to_string())?;

    let out = items
        .into_iter()
        .take(5)
        .filter_map(|it| {
            let synced = it.synced_lyrics.filter(|s| !s.trim().is_empty());
            let plain = it.plain_lyrics.filter(|s| !s.trim().is_empty());
            let has_synced = synced.is_some();
            let raw = synced.or(plain)?;
            let preview = raw
                .lines()
                .filter_map(|l| {
                    let clean = if let Some(idx) = l.rfind(']') {
                        l[idx + 1..].trim()
                    } else {
                        l.trim()
                    };
                    if clean.is_empty() {
                        None
                    } else {
                        Some(clean.to_string())
                    }
                })
                .take(2)
                .collect::<Vec<_>>()
                .join(" / ");

            Some(OnlineMatchCandidate {
                source: "lrclib".to_string(),
                source_label: "LRCLIB 词库".to_string(),
                remote_id: it.id.to_string(),
                title: it.track_name,
                artist: it.artist_name,
                album: it.album_name,
                duration_ms: it.duration.map(|d| (d * 1000.0) as u64),
                cover_url: None,
                has_synced_lyrics: has_synced,
                lyrics_preview: if preview.is_empty() { None } else { Some(preview) },
                raw_lrc: Some(raw),
                raw_tlyric: None,
                score: 0.0,
            })
        })
        .collect();
    Ok(out)
}

// ======================= Source C: iTunes Search API =======================

#[derive(Deserialize)]
struct ItunesResp {
    #[serde(default)]
    results: Vec<ItunesTrack>,
}

#[derive(Deserialize)]
struct ItunesTrack {
    #[serde(rename = "trackId")]
    track_id: Option<u64>,
    #[serde(rename = "trackName", default)]
    track_name: String,
    #[serde(rename = "artistName", default)]
    artist_name: String,
    #[serde(rename = "collectionName", default)]
    collection_name: String,
    #[serde(rename = "trackTimeMillis")]
    track_time_millis: Option<u64>,
    #[serde(rename = "artworkUrl100")]
    artwork_url_100: Option<String>,
}

async fn search_itunes(client: &Client, query: &str) -> Result<Vec<OnlineMatchCandidate>, String> {
    let encoded = urlencoding::encode(query);
    let url = format!(
        "https://itunes.apple.com/search?term={}&entity=song&limit=5",
        encoded
    );
    let resp = client.get(&url).send().await.map_err(|e| e.to_string())?;
    let parsed: ItunesResp = resp.json().await.map_err(|e| e.to_string())?;

    let out = parsed
        .results
        .into_iter()
        .filter(|t| !t.track_name.is_empty())
        .map(|t| {
            let cover_url = t.artwork_url_100.map(|u| upgrade_cover_url(&u));
            OnlineMatchCandidate {
                source: "itunes".to_string(),
                source_label: "Apple Music 封面".to_string(),
                remote_id: t.track_id.map(|i| i.to_string()).unwrap_or_default(),
                title: t.track_name,
                artist: t.artist_name,
                album: t.collection_name,
                duration_ms: t.track_time_millis,
                cover_url,
                has_synced_lyrics: false,
                lyrics_preview: None,
                raw_lrc: None,
                raw_tlyric: None,
                score: 0.0,
            }
        })
        .collect();
    Ok(out)
}

// ======================= Relevance & Duration Scoring =======================

fn norm_text(s: &str) -> String {
    s.to_lowercase()
        .chars()
        .filter(|c| c.is_alphanumeric() || (*c as u32) >= 0x4E00)
        .collect()
}

fn text_similarity(a: &str, b: &str) -> f32 {
    let na = norm_text(a);
    let nb = norm_text(b);
    if na.is_empty() || nb.is_empty() {
        return 0.0;
    }
    if na == nb {
        return 1.0;
    }
    if na.contains(&nb) || nb.contains(&na) {
        let min_len = na.chars().count().min(nb.chars().count()) as f32;
        let max_len = na.chars().count().max(nb.chars().count()) as f32;
        return 0.65 + 0.30 * (min_len / max_len.max(1.0));
    }
    // Character overlap Dice coefficient (works well for both CJK and Latin scripts)
    let chars_a: Vec<char> = na.chars().collect();
    let chars_b: Vec<char> = nb.chars().collect();
    let mut hits = 0usize;
    let mut used = vec![false; chars_b.len()];
    for ca in &chars_a {
        if let Some(pos) = chars_b
            .iter()
            .enumerate()
            .position(|(i, cb)| !used[i] && cb == ca)
        {
            used[pos] = true;
            hits += 1;
        }
    }
    (2.0 * hits as f32) / (chars_a.len() + chars_b.len()) as f32
}

pub fn score_candidate(
    cand: &OnlineMatchCandidate,
    target_title: &str,
    target_artist: &str,
    target_duration_ms: u64,
) -> f32 {
    let clean_target_title = clean_filename_noise(target_title);
    let title_sim = text_similarity(&cand.title, &clean_target_title);
    let artist_known = !target_artist.trim().is_empty() && target_artist != "未知艺术家";
    let artist_sim = if artist_known {
        text_similarity(&cand.artist, target_artist)
    } else {
        0.5
    };

    let dur_bonus = match (target_duration_ms > 1000, cand.duration_ms) {
        (true, Some(cd)) => {
            let diff_sec = (target_duration_ms.abs_diff(cd) as f32) / 1000.0;
            if diff_sec <= 3.5 {
                0.24
            } else if diff_sec <= 10.0 {
                0.14
            } else if diff_sec <= 25.0 {
                0.04
            } else if diff_sec >= 65.0 {
                -0.18
            } else {
                -0.06
            }
        }
        _ => 0.0,
    };

    let mut score = if artist_known {
        title_sim * 0.56 + artist_sim * 0.30 + dur_bonus
    } else {
        title_sim * 0.78 + dur_bonus
    };

    if cand.cover_url.is_some() {
        score += 0.04;
    }
    if cand.has_synced_lyrics {
        score += 0.04;
    }
    score.clamp(0.0, 1.2)
}
