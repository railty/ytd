use crate::settings::{self, DependencySpec};
use chrono::Utc;
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tokio::io::AsyncWriteExt;

const USER_AGENT: &str = "ytd-ai-updater/0.1";

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
struct InstalledDepRecord {
    url: String,
    final_url: String,
    etag: Option<String>,
    last_modified: Option<String>,
    content_length: Option<u64>,
    updated_at: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
struct DepManifest {
    entries: HashMap<String, InstalledDepRecord>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DependenciesStatus {
    pub bin_dir: String,
    pub total: usize,
    pub installed: usize,
    pub all_installed: bool,
    pub missing: Vec<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum DepSyncEvent {
    Checking {
        name: String,
        index: usize,
        total: usize,
    },
    UpToDate {
        name: String,
        index: usize,
        total: usize,
    },
    Downloading {
        name: String,
        index: usize,
        total: usize,
        percent: u8,
    },
    Extracting {
        name: String,
        index: usize,
        total: usize,
    },
    CompletedItem {
        name: String,
        index: usize,
        total: usize,
    },
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DepSyncSummary {
    pub updated: usize,
    pub skipped: usize,
    pub total: usize,
    pub status: DependenciesStatus,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DepCheckItem {
    pub name: String,
    pub installed: bool,
    pub status: String,
    pub installed_last_modified: Option<String>,
    pub remote_last_modified: Option<String>,
    pub error: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DepCheckSummary {
    pub items: Vec<DepCheckItem>,
    pub missing_count: usize,
    pub update_count: usize,
    pub up_to_date_count: usize,
    pub unknown_count: usize,
    pub total: usize,
    pub status: DependenciesStatus,
}

#[derive(Debug, Clone)]
struct RemoteFingerprint {
    final_url: String,
    etag: Option<String>,
    last_modified: Option<String>,
    content_length: Option<u64>,
}

pub fn bin_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {e}"))?;
    let dir = config_dir.join("bin");
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create bin directory '{}': {e}", dir.display()))?;
    Ok(dir)
}

fn manifest_path(bin: &Path) -> PathBuf {
    bin.join("manifest.json")
}

fn load_manifest(bin: &Path) -> DepManifest {
    let path = manifest_path(bin);
    fs::read_to_string(&path)
        .ok()
        .and_then(|raw| serde_json::from_str(&raw).ok())
        .unwrap_or_default()
}

fn save_manifest(bin: &Path, manifest: &DepManifest) -> Result<(), String> {
    let path = manifest_path(bin);
    let json = serde_json::to_string_pretty(manifest)
        .map_err(|e| format!("Failed to serialize dependency manifest: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Failed to write dependency manifest: {e}"))
}

fn all_executables_exist(bin: &Path, dep: &DependencySpec) -> bool {
    !dep.executables.is_empty() && dep.executables.iter().all(|exe| bin.join(exe).is_file())
}

pub fn get_status(app: &AppHandle) -> Result<DependenciesStatus, String> {
    let current = settings::load_settings(app)?;
    let bin = bin_dir(app)?;
    Ok(compute_status(&bin, &current.dependencies))
}

fn compute_status(bin: &Path, deps: &[DependencySpec]) -> DependenciesStatus {
    let total = deps.len();
    let mut installed = 0;
    let mut missing = Vec::new();
    for dep in deps {
        if all_executables_exist(bin, dep) {
            installed += 1;
        } else {
            missing.push(dep.name.clone());
        }
    }
    DependenciesStatus {
        bin_dir: bin.to_string_lossy().to_string(),
        total,
        installed,
        all_installed: missing.is_empty(),
        missing,
    }
}

fn extract_header(headers: &reqwest::header::HeaderMap, key: &str) -> Option<String> {
    headers
        .get(key)
        .and_then(|v| v.to_str().ok())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
}

fn fingerprint_from_response(resp: &reqwest::Response) -> RemoteFingerprint {
    let headers = resp.headers();
    let content_length = resp.content_length().or_else(|| {
        extract_header(headers, "content-length").and_then(|s| s.parse::<u64>().ok())
    });
    RemoteFingerprint {
        final_url: resp.url().to_string(),
        etag: extract_header(headers, "etag"),
        last_modified: extract_header(headers, "last-modified"),
        content_length,
    }
}

fn is_up_to_date(
    record: &InstalledDepRecord,
    configured_url: &str,
    remote: &RemoteFingerprint,
) -> bool {
    if record.url != configured_url {
        return false;
    }

    if let (Some(local_etag), Some(remote_etag)) = (&record.etag, &remote.etag) {
        return local_etag == remote_etag;
    }

    if let (Some(local_lm), Some(remote_lm)) = (&record.last_modified, &remote.last_modified) {
        if local_lm == remote_lm {
            return match (record.content_length, remote.content_length) {
                (Some(a), Some(b)) => a == b,
                _ => true,
            };
        }
        return false;
    }

    // Fallback: redirected to a concrete versioned URL that matches our recorded final_url
    if remote.final_url != configured_url && record.final_url == remote.final_url {
        return match (record.content_length, remote.content_length) {
            (Some(a), Some(b)) => a == b,
            _ => true,
        };
    }

    false
}

fn extract_executables_from_zip(
    zip_path: &Path,
    bin: &Path,
    executables: &[String],
) -> Result<(), String> {
    let file = fs::File::open(zip_path)
        .map_err(|e| format!("Failed to open downloaded zip archive: {e}"))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| format!("Failed to read zip archive: {e}"))?;

    let wanted_lower: Vec<String> = executables.iter().map(|s| s.to_ascii_lowercase()).collect();
    let mut found: Vec<bool> = vec![false; executables.len()];

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed to read zip entry: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let Some(entry_name) = Path::new(entry.name())
            .file_name()
            .and_then(|n| n.to_str())
        else {
            continue;
        };
        let entry_lower = entry_name.to_ascii_lowercase();

        if let Some(pos) = wanted_lower.iter().position(|w| w == &entry_lower) {
            let dest = bin.join(&executables[pos]);
            let tmp_dest = bin.join(format!(".tmp-extract-{}", executables[pos]));
            let mut out = fs::File::create(&tmp_dest).map_err(|e| {
                format!("Failed to create '{}': {e}", tmp_dest.display())
            })?;
            io::copy(&mut entry, &mut out)
                .map_err(|e| format!("Failed to extract '{}': {e}", executables[pos]))?;
            drop(out);

            if dest.exists() {
                fs::remove_file(&dest).map_err(|e| {
                    format!(
                        "Failed to replace existing '{}' (is it currently running?): {e}",
                        dest.display()
                    )
                })?;
            }
            fs::rename(&tmp_dest, &dest).map_err(|e| {
                let _ = fs::remove_file(&tmp_dest);
                format!("Failed to install '{}': {e}", dest.display())
            })?;
            found[pos] = true;
        }
    }

    let missing: Vec<&str> = executables
        .iter()
        .enumerate()
        .filter(|(idx, _)| !found[*idx])
        .map(|(_, name)| name.as_str())
        .collect();
    if !missing.is_empty() {
        return Err(format!(
            "Zip archive did not contain expected executable(s): {}",
            missing.join(", ")
        ));
    }

    Ok(())
}

pub async fn check_dependencies(app: &AppHandle) -> Result<DepCheckSummary, String> {
    let current = settings::load_settings(app)?;
    let bin = bin_dir(app)?;
    let manifest = load_manifest(&bin);

    let client = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {e}"))?;

    let mut items = Vec::with_capacity(current.dependencies.len());
    let mut missing_count = 0usize;
    let mut update_count = 0usize;
    let mut up_to_date_count = 0usize;
    let mut unknown_count = 0usize;

    for dep in &current.dependencies {
        let installed = all_executables_exist(&bin, dep);
        if !installed {
            missing_count += 1;
            items.push(DepCheckItem {
                name: dep.name.clone(),
                installed: false,
                status: "missing".to_string(),
                installed_last_modified: None,
                remote_last_modified: None,
                error: None,
            });
            continue;
        }

        let record = manifest.entries.get(&dep.name);
        let installed_last_modified = record.and_then(|r| r.last_modified.clone());

        match client.head(&dep.url).send().await {
            Ok(resp) if resp.status().is_success() => {
                let remote = fingerprint_from_response(&resp);
                let remote_last_modified = remote.last_modified.clone();
                if let Some(rec) = record {
                    if is_up_to_date(rec, &dep.url, &remote) {
                        up_to_date_count += 1;
                        items.push(DepCheckItem {
                            name: dep.name.clone(),
                            installed: true,
                            status: "up_to_date".to_string(),
                            installed_last_modified,
                            remote_last_modified,
                            error: None,
                        });
                    } else {
                        update_count += 1;
                        items.push(DepCheckItem {
                            name: dep.name.clone(),
                            installed: true,
                            status: "update_available".to_string(),
                            installed_last_modified,
                            remote_last_modified,
                            error: None,
                        });
                    }
                } else {
                    unknown_count += 1;
                    items.push(DepCheckItem {
                        name: dep.name.clone(),
                        installed: true,
                        status: "unknown".to_string(),
                        installed_last_modified,
                        remote_last_modified,
                        error: Some("No local version record found; click Update to sync.".to_string()),
                    });
                }
            }
            Ok(resp) => {
                unknown_count += 1;
                items.push(DepCheckItem {
                    name: dep.name.clone(),
                    installed: true,
                    status: "unknown".to_string(),
                    installed_last_modified,
                    remote_last_modified: None,
                    error: Some(format!("HTTP {}", resp.status())),
                });
            }
            Err(err) => {
                unknown_count += 1;
                items.push(DepCheckItem {
                    name: dep.name.clone(),
                    installed: true,
                    status: "unknown".to_string(),
                    installed_last_modified,
                    remote_last_modified: None,
                    error: Some(err.to_string()),
                });
            }
        }
    }

    let status = compute_status(&bin, &current.dependencies);
    let total = items.len();
    Ok(DepCheckSummary {
        items,
        missing_count,
        update_count,
        up_to_date_count,
        unknown_count,
        total,
        status,
    })
}

pub async fn sync_dependencies(
    app: &AppHandle,
    mut emit: impl FnMut(DepSyncEvent),
) -> Result<DepSyncSummary, String> {
    let current = settings::load_settings(app)?;
    let bin = bin_dir(app)?;
    let mut manifest = load_manifest(&bin);

    let client = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(600))
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {e}"))?;

    let total = current.dependencies.len();
    let mut updated = 0usize;
    let mut skipped = 0usize;

    for (idx, dep) in current.dependencies.iter().enumerate() {
        let index = idx + 1;
        emit(DepSyncEvent::Checking {
            name: dep.name.clone(),
            index,
            total,
        });

        let files_present = all_executables_exist(&bin, dep);
        if files_present {
            if let Some(record) = manifest.entries.get(&dep.name) {
                if let Ok(head_resp) = client.head(&dep.url).send().await {
                    if head_resp.status().is_success() {
                        let remote = fingerprint_from_response(&head_resp);
                        if is_up_to_date(record, &dep.url, &remote) {
                            skipped += 1;
                            emit(DepSyncEvent::UpToDate {
                                name: dep.name.clone(),
                                index,
                                total,
                            });
                            continue;
                        }
                    }
                }
            }
        }

        // Download latest artifact
        let resp = client
            .get(&dep.url)
            .send()
            .await
            .map_err(|e| format!("Failed to download '{}': {e}", dep.name))?;

        if !resp.status().is_success() {
            return Err(format!(
                "Download failed for '{}' with HTTP status {}",
                dep.name,
                resp.status()
            ));
        }

        let remote_fp = fingerprint_from_response(&resp);
        let total_bytes = remote_fp.content_length.unwrap_or(0);
        let tmp_path = bin.join(format!(".tmp-download-{}", dep.name));

        let mut file = tokio::fs::File::create(&tmp_path)
            .await
            .map_err(|e| format!("Failed to create temp file for '{}': {e}", dep.name))?;

        let mut downloaded: u64 = 0;
        let mut last_percent: u8 = 255;
        let mut stream = resp.bytes_stream();

        while let Some(chunk) = stream.next().await {
            let bytes = chunk.map_err(|e| {
                format!("Network error while downloading '{}': {e}", dep.name)
            })?;
            file.write_all(&bytes)
                .await
                .map_err(|e| format!("Failed writing '{}': {e}", dep.name))?;
            downloaded += bytes.len() as u64;

            let pct = if total_bytes > 0 {
                ((downloaded as f64 / total_bytes as f64) * 100.0).min(100.0) as u8
            } else {
                0
            };
            if pct != last_percent {
                last_percent = pct;
                emit(DepSyncEvent::Downloading {
                    name: dep.name.clone(),
                    index,
                    total,
                    percent: pct,
                });
            }
        }
        file.flush()
            .await
            .map_err(|e| format!("Failed flushing '{}': {e}", dep.name))?;
        drop(file);

        let is_zip = dep.url.to_ascii_lowercase().ends_with(".zip")
            || remote_fp.final_url.to_ascii_lowercase().ends_with(".zip");

        if is_zip {
            emit(DepSyncEvent::Extracting {
                name: dep.name.clone(),
                index,
                total,
            });
            let zip_path_clone = tmp_path.clone();
            let bin_clone = bin.clone();
            let exes_clone = dep.executables.clone();
            let extract_res = tokio::task::spawn_blocking(move || {
                extract_executables_from_zip(&zip_path_clone, &bin_clone, &exes_clone)
            })
            .await
            .map_err(|e| format!("Extraction task failed for '{}': {e}", dep.name))?;

            let _ = fs::remove_file(&tmp_path);
            extract_res?;
        } else {
            let exe_name = dep.executables.first().ok_or_else(|| {
                let _ = fs::remove_file(&tmp_path);
                format!("Dependency '{}' has no target executable configured.", dep.name)
            })?;
            let dest = bin.join(exe_name);
            if dest.exists() {
                fs::remove_file(&dest).map_err(|e| {
                    let _ = fs::remove_file(&tmp_path);
                    format!(
                        "Failed to replace existing '{}' (is it currently running?): {e}",
                        dest.display()
                    )
                })?;
            }
            fs::rename(&tmp_path, &dest).map_err(|e| {
                let _ = fs::remove_file(&tmp_path);
                format!("Failed to install '{}': {e}", dest.display())
            })?;
        }

        manifest.entries.insert(
            dep.name.clone(),
            InstalledDepRecord {
                url: dep.url.clone(),
                final_url: remote_fp.final_url,
                etag: remote_fp.etag,
                last_modified: remote_fp.last_modified,
                content_length: remote_fp.content_length,
                updated_at: Utc::now().to_rfc3339(),
            },
        );
        save_manifest(&bin, &manifest)?;

        updated += 1;
        emit(DepSyncEvent::CompletedItem {
            name: dep.name.clone(),
            index,
            total,
        });
    }

    let status = compute_status(&bin, &current.dependencies);
    Ok(DepSyncSummary {
        updated,
        skipped,
        total,
        status,
    })
}
