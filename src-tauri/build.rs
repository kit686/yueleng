use std::env;
use std::fs;
use std::path::PathBuf;

fn main() {
    let target = env::var("TARGET").unwrap_or_default();

    if target.contains("windows") {
        let out_dir = PathBuf::from(env::var("OUT_DIR").expect("OUT_DIR not set"));

        // Copy icon.ico to pure-ASCII OUT_DIR so MinGW windres never chokes on non-ASCII workspace paths.
        let src_icon = PathBuf::from("icons/icon.ico");
        let ascii_icon = out_dir.join("lume_icon.ico");
        let _ = fs::copy(&src_icon, &ascii_icon);
        println!("cargo:rerun-if-changed=icons/icon.ico");

        let attrs = tauri_build::Attributes::new().windows_attributes(
            tauri_build::WindowsAttributes::new().window_icon_path(&ascii_icon),
        );
        tauri_build::try_build(attrs).expect("failed to run tauri-build");

        // When building with x86_64-pc-windows-gnu, webview2-com-sys relies on WebView2Loader.dll.
        // Automatically locate and copy it beside the compiled executable in target/{profile}/.
        if target.contains("windows-gnu") {
            if let Some(profile_dir) = out_dir.ancestors().nth(3) {
                let dest = profile_dir.join("WebView2Loader.dll");
                if !dest.exists() {
                    if let Some(dll) = find_webview2_loader(profile_dir) {
                        let _ = fs::copy(&dll, &dest);
                    }
                }
            }
        }
    } else {
        tauri_build::build();
    }
}

fn find_webview2_loader(profile_dir: &std::path::Path) -> Option<PathBuf> {
    let build_dir = profile_dir.join("build");
    if let Ok(entries) = fs::read_dir(build_dir) {
        for entry in entries.flatten() {
            let name = entry.file_name().to_string_lossy().to_string();
            if name.starts_with("webview2-com-sys-") {
                let candidate = entry.path().join("out").join("x64").join("WebView2Loader.dll");
                if candidate.exists() {
                    return Some(candidate);
                }
                let candidate2 = entry.path().join("out").join("WebView2Loader.dll");
                if candidate2.exists() {
                    return Some(candidate2);
                }
            }
        }
    }
    if let Ok(home) = env::var("CARGO_HOME").or_else(|_| env::var("USERPROFILE").map(|h| format!("{}\\.cargo", h))) {
        let reg = PathBuf::from(home).join("registry").join("src");
        if let Ok(indices) = fs::read_dir(reg) {
            for idx in indices.flatten() {
                if let Ok(crates) = fs::read_dir(idx.path()) {
                    for krate in crates.flatten() {
                        if krate.file_name().to_string_lossy().starts_with("webview2-com-sys-") {
                            let candidate = krate.path().join("x64").join("WebView2Loader.dll");
                            if candidate.exists() {
                                return Some(candidate);
                            }
                        }
                    }
                }
            }
        }
    }
    None
}
