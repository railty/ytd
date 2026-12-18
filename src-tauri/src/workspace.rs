use chrono::{DateTime, Utc};
use serde::Serialize;
use std::fs;
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceEntry {
    pub name: String,
    pub relative_path: String,
    pub absolute_path: String,
    pub is_dir: bool,
    pub size: u64,
    pub modified_at: Option<String>,
    pub media_kind: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceListing {
    pub workspace_root: String,
    pub relative_path: String,
    pub entries: Vec<WorkspaceEntry>,
}

pub fn allow_workspace_asset_scope(app: &AppHandle, workspace_dir: &Path) {
    let scope = app.asset_protocol_scope();
    let _ = scope.allow_directory(workspace_dir, true);
    if let Ok(canon) = fs::canonicalize(workspace_dir) {
        let _ = scope.allow_directory(canon, true);
    }
}

fn classify_media_kind(path: &Path, is_dir: bool) -> &'static str {
    if is_dir {
        return "folder";
    }
    let ext = path
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.to_ascii_lowercase())
        .unwrap_or_default();

    match ext.as_str() {
        "mp4" | "webm" | "mkv" | "mov" | "m4v" | "avi" | "ogv" | "ts" | "flv" | "wmv" => "video",
        "mp3" | "wav" | "m4a" | "ogg" | "flac" | "aac" | "opus" | "wma" => "audio",
        "png" | "jpg" | "jpeg" | "gif" | "webp" | "bmp" | "svg" => "image",
        _ => "other",
    }
}

fn normalize_relative_path(path: &Path) -> String {
    path.components()
        .filter_map(|c| match c {
            Component::Normal(part) => Some(part.to_string_lossy().to_string()),
            _ => None,
        })
        .collect::<Vec<_>>()
        .join("/")
}

pub fn list_directory_entries(
    workspace_root: &Path,
    relative_path: &str,
) -> Result<WorkspaceListing, String> {
    let target_dir = resolve_safe_path(workspace_root, relative_path)?;
    if !target_dir.exists() {
        return Err(format!("Directory does not exist: {}", target_dir.display()));
    }
    if !target_dir.is_dir() {
        return Err(format!("Path is not a directory: {}", target_dir.display()));
    }

    let read_dir = fs::read_dir(&target_dir)
        .map_err(|e| format!("Failed to read directory '{}': {e}", target_dir.display()))?;

    let mut entries = Vec::new();
    for item in read_dir.flatten() {
        let path = item.path();
        let name = item.file_name().to_string_lossy().to_string();
        let metadata = match item.metadata() {
            Ok(m) => m,
            Err(_) => continue,
        };
        let is_dir = metadata.is_dir();
        let size = if is_dir { 0 } else { metadata.len() };
        let modified_at = metadata
            .modified()
            .ok()
            .map(|t| DateTime::<Utc>::from(t).to_rfc3339());

        let rel = path
            .strip_prefix(workspace_root)
            .map(normalize_relative_path)
            .unwrap_or_else(|_| name.clone());

        let media_kind = classify_media_kind(&path, is_dir).to_string();

        entries.push(WorkspaceEntry {
            name,
            relative_path: rel,
            absolute_path: path.to_string_lossy().to_string(),
            is_dir,
            size,
            modified_at,
            media_kind,
        });
    }

    entries.sort_by(|a, b| {
        b.is_dir
            .cmp(&a.is_dir)
            .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
    });

    let normalized_rel = target_dir
        .strip_prefix(workspace_root)
        .map(normalize_relative_path)
        .unwrap_or_default();

    Ok(WorkspaceListing {
        workspace_root: workspace_root.to_string_lossy().to_string(),
        relative_path: normalized_rel,
        entries,
    })
}

pub fn build_workspace_entry(workspace_root: &Path, path: &Path) -> Option<WorkspaceEntry> {
    let metadata = fs::metadata(path).ok()?;
    let is_dir = metadata.is_dir();
    let name = path.file_name()?.to_string_lossy().to_string();
    let size = if is_dir { 0 } else { metadata.len() };
    let modified_at = metadata
        .modified()
        .ok()
        .map(|t| DateTime::<Utc>::from(t).to_rfc3339());
    let rel = path
        .strip_prefix(workspace_root)
        .map(normalize_relative_path)
        .unwrap_or_else(|_| name.clone());
    let media_kind = classify_media_kind(path, is_dir).to_string();

    Some(WorkspaceEntry {
        name,
        relative_path: rel,
        absolute_path: path.to_string_lossy().to_string(),
        is_dir,
        size,
        modified_at,
        media_kind,
    })
}

fn find_file_by_name_bfs(root: &Path, target_name_lower: &str, max_depth: usize) -> Option<PathBuf> {
    use std::collections::VecDeque;

    let mut queue = VecDeque::new();
    queue.push_back((root.to_path_buf(), 0usize));
    let mut visited_dirs = 0usize;

    while let Some((dir, depth)) = queue.pop_front() {
        if visited_dirs >= 200 {
            break;
        }
        visited_dirs += 1;

        let read_dir = match fs::read_dir(&dir) {
            Ok(rd) => rd,
            Err(_) => continue,
        };

        let mut subdirs = Vec::new();
        for item in read_dir.flatten() {
            let path = item.path();
            let file_type = match item.file_type() {
                Ok(ft) => ft,
                Err(_) => continue,
            };
            if file_type.is_symlink() {
                continue;
            }
            if file_type.is_file() {
                if item.file_name().to_string_lossy().to_lowercase() == target_name_lower {
                    return Some(path);
                }
            } else if file_type.is_dir() && depth < max_depth {
                subdirs.push(path);
            }
        }

        for sub in subdirs {
            queue.push_back((sub, depth + 1));
        }
    }

    None
}

pub fn find_workspace_entry(
    workspace_root: &Path,
    conv_dir: Option<&Path>,
    file_ref: &str,
) -> Option<WorkspaceEntry> {
    let trimmed = file_ref
        .trim()
        .trim_matches(|c| c == '`' || c == '"' || c == '\'')
        .trim();
    if trimmed.is_empty() {
        return None;
    }

    // 1. Direct path lookup (conversation dir first with workspace fallback, or workspace root)
    if let Some(cd) = conv_dir {
        if let Ok(candidate) = resolve_read_path(workspace_root, cd, trimmed, None, true) {
            if candidate.is_file() {
                return build_workspace_entry(workspace_root, &candidate);
            }
        }
    } else {
        let stripped = if trimmed.len() >= 10 && trimmed[..10].eq_ignore_ascii_case("workspace:") {
            trimmed[10..].trim_start_matches(|c| c == '/' || c == '\\')
        } else {
            trimmed
        };
        if let Ok(candidate) = resolve_safe_path(workspace_root, stripped) {
            if candidate.is_file() {
                return build_workspace_entry(workspace_root, &candidate);
            }
        }
    }

    // 2. Fallback: search by filename inside conversation dir (depth <= 3), then workspace root (depth <= 2)
    let file_name = Path::new(trimmed)
        .file_name()
        .map(|n| n.to_string_lossy().to_lowercase())?;
    if file_name.is_empty() {
        return None;
    }

    if let Some(cd) = conv_dir {
        if cd.is_dir() {
            if let Some(found) = find_file_by_name_bfs(cd, &file_name, 3) {
                if check_symlink_within_root(workspace_root, &found).is_ok() {
                    return build_workspace_entry(workspace_root, &found);
                }
            }
        }
    }

    if let Some(found) = find_file_by_name_bfs(workspace_root, &file_name, 2) {
        if check_symlink_within_root(workspace_root, &found).is_ok() {
            return build_workspace_entry(workspace_root, &found);
        }
    }

    None
}

pub fn default_workspace_dir(app: &AppHandle) -> Result<PathBuf, String> {
    if let Ok(doc_dir) = app.path().document_dir() {
        return Ok(doc_dir.join("YTD AI"));
    }
    if let Ok(home_dir) = app.path().home_dir() {
        return Ok(home_dir.join("YTD AI"));
    }
    let data_dir = app
        .path()
        .app_data_dir()
        .map_err(|e| format!("Failed to resolve fallback workspace directory: {e}"))?;
    Ok(data_dir.join("workspace"))
}

pub fn ensure_workspace_dir(app: &AppHandle, configured_path: &str) -> Result<PathBuf, String> {
    let trimmed = configured_path.trim();
    let dir = if trimmed.is_empty() {
        default_workspace_dir(app)?
    } else {
        PathBuf::from(trimmed)
    };

    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create workspace directory '{}': {e}", dir.display()))?;

    Ok(dir)
}

pub const CHATS_DIR_NAME: &str = "chats";

pub fn conversation_relative_dir(folder_name: &str) -> String {
    let trimmed = folder_name.trim().trim_matches(|c| c == '/' || c == '\\');
    format!("{CHATS_DIR_NAME}/{trimmed}")
}

pub fn conversation_dir_path(workspace_root: &Path, folder_name: &str) -> Result<PathBuf, String> {
    let trimmed = folder_name.trim();
    if trimmed.is_empty()
        || trimmed.contains('/')
        || trimmed.contains('\\')
        || trimmed.contains("..")
    {
        return Err(format!("Invalid conversation folder name: '{folder_name}'"));
    }
    resolve_safe_path(workspace_root, &conversation_relative_dir(trimmed))
}

pub fn ensure_conversation_dir(conv_dir: &Path) -> Result<(), String> {
    fs::create_dir_all(conv_dir).map_err(|e| {
        format!(
            "Failed to create conversation directory '{}': {e}",
            conv_dir.display()
        )
    })
}

fn check_symlink_within_root(root: &Path, candidate: &Path) -> Result<(), String> {
    let canon_root = fs::canonicalize(root).unwrap_or_else(|_| root.to_path_buf());
    let mut check = candidate;
    while !check.exists() {
        match check.parent() {
            Some(parent) => check = parent,
            None => break,
        }
    }
    if check.exists() {
        if let Ok(canon_check) = fs::canonicalize(check) {
            if !canon_check.starts_with(&canon_root) {
                return Err("Resolved path escapes the allowed directory via symlink.".to_string());
            }
        }
    }
    Ok(())
}

/// Resolves a write/delete path strictly inside the current conversation directory.
pub fn resolve_write_path(conv_dir: &Path, relative: &str) -> Result<PathBuf, String> {
    let trimmed = relative.trim();
    if trimmed.len() >= 10 && trimmed[..10].eq_ignore_ascii_case("workspace:") {
        return Err(
            "Cannot write or delete outside the current conversation folder. Save new files inside the current conversation folder using a relative path."
                .to_string(),
        );
    }
    resolve_safe_path(conv_dir, trimmed).map_err(|_| {
        "Writes and deletes are restricted to the current conversation folder. Use a relative path inside the current conversation folder without '..'.".to_string()
    })
}

/// Resolves a read-only path. Defaults to the current conversation directory, but allows
/// reading from anywhere inside `workspace_root` via `scope = Some("workspace")`, a
/// `workspace:/...` prefix, relative `../` traversal staying inside `workspace_root`,
/// or optional fallback to `workspace_root` when the file is not in `conv_dir`.
pub fn resolve_read_path(
    workspace_root: &Path,
    conv_dir: &Path,
    path: &str,
    scope: Option<&str>,
    fallback_to_workspace: bool,
) -> Result<PathBuf, String> {
    let trimmed = path.trim();

    // Explicit `workspace:/...` or `workspace:...` prefix
    if trimmed.len() >= 10 && trimmed[..10].eq_ignore_ascii_case("workspace:") {
        let rest = trimmed[10..].trim_start_matches(|c| c == '/' || c == '\\');
        return resolve_safe_path(workspace_root, rest);
    }

    // Explicit workspace scope
    if scope
        .map(|s| s.trim().eq_ignore_ascii_case("workspace"))
        .unwrap_or(false)
    {
        return resolve_safe_path(workspace_root, trimmed);
    }

    if trimmed.is_empty() || trimmed == "." || trimmed == "./" || trimmed == ".\\" {
        return Ok(conv_dir.to_path_buf());
    }

    let rel = Path::new(trimmed);
    if rel.is_absolute() {
        return Err(
            "Absolute paths are not allowed. Use a path relative to the current conversation folder, or prefix with 'workspace:/' to read from elsewhere in the workspace."
                .to_string(),
        );
    }

    let has_parent_dir = rel
        .components()
        .any(|c| matches!(c, Component::ParentDir));

    if has_parent_dir {
        let mut parts: Vec<std::ffi::OsString> = conv_dir
            .strip_prefix(workspace_root)
            .map_err(|_| "Conversation directory is outside the workspace root.".to_string())?
            .components()
            .filter_map(|c| match c {
                Component::Normal(p) => Some(p.to_os_string()),
                _ => None,
            })
            .collect();

        for component in rel.components() {
            match component {
                Component::Normal(p) => parts.push(p.to_os_string()),
                Component::CurDir => {}
                Component::ParentDir => {
                    if parts.pop().is_none() {
                        return Err("Path escapes the workspace directory.".to_string());
                    }
                }
                Component::RootDir | Component::Prefix(_) => {
                    return Err("Path escapes the workspace directory.".to_string());
                }
            }
        }

        let mut candidate = workspace_root.to_path_buf();
        for p in parts {
            candidate.push(p);
        }
        check_symlink_within_root(workspace_root, &candidate)?;
        return Ok(candidate);
    }

    let in_conv = resolve_safe_path(conv_dir, trimmed)?;
    if in_conv.exists() || !fallback_to_workspace {
        return Ok(in_conv);
    }

    if let Ok(in_ws) = resolve_safe_path(workspace_root, trimmed) {
        if in_ws.exists() {
            return Ok(in_ws);
        }
    }

    Ok(in_conv)
}

/// Resolves a relative path safely within the workspace root, blocking path traversal (`..`,
/// absolute paths, drive prefixes, and symlink escapes outside the workspace root).
pub fn resolve_safe_path(workspace_root: &Path, relative: &str) -> Result<PathBuf, String> {
    let trimmed = relative.trim();
    if trimmed.is_empty() || trimmed == "." || trimmed == "./" || trimmed == ".\\" {
        return Ok(workspace_root.to_path_buf());
    }

    let rel = Path::new(trimmed);
    if rel.is_absolute() {
        return Err("Absolute paths are not allowed. Use a path relative to the workspace folder.".to_string());
    }

    let mut clean = PathBuf::new();
    for component in rel.components() {
        match component {
            Component::Normal(part) => clean.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                return Err("Path escapes the workspace directory.".to_string());
            }
        }
    }

    let candidate = workspace_root.join(&clean);
    check_symlink_within_root(workspace_root, &candidate)?;

    Ok(candidate)
}
