use std::time::Duration;

use serde::Deserialize;

use crate::models::UpdateCheckResult;

const REPO_SLUG: &str = "kit686/yueleng";
const RELEASE_PAGE_URL: &str = "https://github.com/kit686/yueleng/releases/latest";

#[derive(Debug, Deserialize)]
struct VersionManifest {
    version: String,
    #[serde(default)]
    notes: String,
    #[serde(default)]
    windows_installer: Option<String>,
    #[serde(default)]
    android_apk: Option<String>,
    #[serde(default)]
    release_url: Option<String>,
}

#[derive(Debug, Deserialize)]
struct PackageJsonVersion {
    version: String,
}

#[derive(Debug, Deserialize)]
struct GithubReleaseAsset {
    name: String,
    browser_download_url: String,
}

#[derive(Debug, Deserialize)]
struct GithubLatestRelease {
    tag_name: String,
    #[serde(default)]
    body: String,
    #[serde(default)]
    html_url: String,
    #[serde(default)]
    assets: Vec<GithubReleaseAsset>,
}

pub fn parse_semver_tuple(raw: &str) -> Option<(u32, u32, u32)> {
    let cleaned = raw.trim().trim_start_matches('v').trim_start_matches('V');
    let core = cleaned.split('-').next()?.split('+').next()?;
    let mut parts = core.split('.');
    let major = parts.next()?.parse::<u32>().ok()?;
    let minor = parts.next().unwrap_or("0").parse::<u32>().ok()?;
    let patch = parts.next().unwrap_or("0").parse::<u32>().ok()?;
    Some((major, minor, patch))
}

pub fn is_newer_version(latest: &str, current: &str) -> bool {
    match (parse_semver_tuple(latest), parse_semver_tuple(current)) {
        (Some(l), Some(c)) => l > c,
        _ => false,
    }
}

fn build_asset_urls(version: &str, platform: &str, custom_name: Option<&str>) -> (String, String) {
    let clean_v = version.trim().trim_start_matches('v');
    let file_name = if let Some(name) = custom_name {
        name.to_string()
    } else if platform == "android" {
        format!("Yueleng_{}_android_arm64_signed.apk", clean_v)
    } else {
        format!("Yueleng_{}_windows_x64_setup.exe", clean_v)
    };
    let direct = format!(
        "https://github.com/{}/releases/download/v{}/{}",
        REPO_SLUG, clean_v, file_name
    );
    let mirror = format!("https://ghfast.top/{}", direct);
    (direct, mirror)
}

async fn fetch_manifest_url(
    client: &reqwest::Client,
    url: &str,
    source_name: &str,
    current_version: &str,
    platform: &str,
) -> Option<UpdateCheckResult> {
    let resp = client.get(url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let text = resp.text().await.ok()?;
    if let Ok(m) = serde_json::from_str::<VersionManifest>(&text) {
        let latest = m.version.trim().trim_start_matches('v').to_string();
        if parse_semver_tuple(&latest).is_none() {
            return None;
        }
        let custom_name = if platform == "android" {
            m.android_apk.as_deref()
        } else {
            m.windows_installer.as_deref()
        };
        let (download_url, mirror_download_url) = build_asset_urls(&latest, platform, custom_name);
        return Some(UpdateCheckResult {
            has_update: is_newer_version(&latest, current_version),
            current_version: current_version.to_string(),
            latest_version: latest,
            release_notes: m.notes,
            download_url,
            mirror_download_url,
            release_page_url: m
                .release_url
                .unwrap_or_else(|| RELEASE_PAGE_URL.to_string()),
            source: source_name.to_string(),
        });
    }
    if let Ok(pkg) = serde_json::from_str::<PackageJsonVersion>(&text) {
        let latest = pkg.version.trim().trim_start_matches('v').to_string();
        if parse_semver_tuple(&latest).is_none() {
            return None;
        }
        let (download_url, mirror_download_url) = build_asset_urls(&latest, platform, None);
        return Some(UpdateCheckResult {
            has_update: is_newer_version(&latest, current_version),
            current_version: current_version.to_string(),
            latest_version: latest,
            release_notes: String::new(),
            download_url,
            mirror_download_url,
            release_page_url: RELEASE_PAGE_URL.to_string(),
            source: source_name.to_string(),
        });
    }
    None
}

async fn fetch_github_release(
    client: &reqwest::Client,
    url: &str,
    source_name: &str,
    current_version: &str,
    platform: &str,
) -> Option<UpdateCheckResult> {
    let resp = client.get(url).send().await.ok()?;
    if !resp.status().is_success() {
        return None;
    }
    let rel = resp.json::<GithubLatestRelease>().await.ok()?;
    let latest = rel.tag_name.trim().trim_start_matches('v').to_string();
    if parse_semver_tuple(&latest).is_none() {
        return None;
    }
    let matched_asset = rel.assets.iter().find(|a| {
        let lower = a.name.to_lowercase();
        if platform == "android" {
            lower.ends_with(".apk")
        } else {
            lower.ends_with("setup.exe") || lower.ends_with(".exe")
        }
    });
    let (download_url, mirror_download_url) = if let Some(asset) = matched_asset {
        (
            asset.browser_download_url.clone(),
            format!("https://ghfast.top/{}", asset.browser_download_url),
        )
    } else {
        build_asset_urls(&latest, platform, None)
    };
    let notes = rel
        .body
        .lines()
        .take(12)
        .collect::<Vec<_>>()
        .join("\n")
        .trim()
        .to_string();
    Some(UpdateCheckResult {
        has_update: is_newer_version(&latest, current_version),
        current_version: current_version.to_string(),
        latest_version: latest,
        release_notes: notes,
        download_url,
        mirror_download_url,
        release_page_url: if rel.html_url.is_empty() {
            RELEASE_PAGE_URL.to_string()
        } else {
            rel.html_url
        },
        source: source_name.to_string(),
    })
}

/// Checks for new 乐棱 releases with automatic China-accessible CDN & mirror fallbacks.
/// Queries jsDelivr CDN (`version.json` / `package.json`), China GitHub proxy mirrors,
/// and official GitHub Releases API concurrently so users in mainland China get instant results.
pub async fn check_for_updates(
    current_version: &str,
    platform: &str,
) -> Result<UpdateCheckResult, String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(6))
        .connect_timeout(Duration::from_secs(4))
        .user_agent(format!("Yueleng/{}", current_version))
        .build()
        .map_err(|e| format!("初始化更新检测失败：{}", e))?;

    let c1 = client.clone();
    let c2 = client.clone();
    let c3 = client.clone();
    let c4 = client.clone();
    let c5 = client.clone();
    let cur = current_version.to_string();
    let plat = platform.to_string();

    let u_cdn_v = format!("https://cdn.jsdelivr.net/gh/{}@main/version.json", REPO_SLUG);
    let u_fastly_v = format!("https://fastly.jsdelivr.net/gh/{}@main/version.json", REPO_SLUG);
    let u_gh_api = format!("https://api.github.com/repos/{}/releases/latest", REPO_SLUG);
    let u_mirror_v = format!(
        "https://ghfast.top/https://raw.githubusercontent.com/{}/main/version.json",
        REPO_SLUG
    );
    let u_cdn_pkg = format!("https://cdn.jsdelivr.net/gh/{}@main/package.json", REPO_SLUG);

    // Query China-accessible CDNs + proxy + official GitHub concurrently
    let (r_cdn_v, r_fastly_v, r_gh_api, r_mirror_v, r_cdn_pkg) = tokio::join!(
        fetch_manifest_url(&c1, &u_cdn_v, "jsDelivr 国内镜像", &cur, &plat),
        fetch_manifest_url(&c2, &u_fastly_v, "Fastly CDN 镜像", &cur, &plat),
        fetch_github_release(&c3, &u_gh_api, "GitHub Releases", &cur, &plat),
        fetch_manifest_url(&c4, &u_mirror_v, "国内加速镜像", &cur, &plat),
        fetch_manifest_url(&c5, &u_cdn_pkg, "jsDelivr 节点", &cur, &plat),
    );

    // Prefer the highest valid semver response with release notes
    let candidates: Vec<UpdateCheckResult> = [r_gh_api, r_cdn_v, r_fastly_v, r_mirror_v, r_cdn_pkg]
        .into_iter()
        .flatten()
        .collect();

    if let Some(best) = candidates.into_iter().max_by(|a, b| {
        let va = parse_semver_tuple(&a.latest_version).unwrap_or((0, 0, 0));
        let vb = parse_semver_tuple(&b.latest_version).unwrap_or((0, 0, 0));
        va.cmp(&vb)
            .then_with(|| (!a.release_notes.is_empty()).cmp(&(!b.release_notes.is_empty())))
    }) {
        return Ok(best);
    }

    Err("暂时无法连接更新服务，请检查网络或稍后再试".to_string())
}
