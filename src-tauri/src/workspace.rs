use std::fs;
use std::path::{Component, Path, PathBuf};
use tauri::{AppHandle, Manager};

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
    let canon_root = fs::canonicalize(workspace_root).unwrap_or_else(|_| workspace_root.to_path_buf());

    // Check existing path or nearest existing ancestor against symlink escapes
    let mut check = candidate.as_path();
    while !check.exists() {
        match check.parent() {
            Some(parent) => check = parent,
            None => break,
        }
    }
    if check.exists() {
        if let Ok(canon_check) = fs::canonicalize(check) {
            if !canon_check.starts_with(&canon_root) {
                return Err("Resolved path escapes the workspace directory via symlink.".to_string());
            }
        }
    }

    Ok(candidate)
}
