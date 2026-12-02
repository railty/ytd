use crate::workspace;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    #[serde(default = "default_llm_url")]
    pub llm_url: String,
    #[serde(default)]
    pub api_key: String,
    #[serde(default = "default_model_name")]
    pub model_name: String,
    #[serde(default = "default_system_prompt")]
    pub system_prompt: String,
    #[serde(default = "default_theme")]
    pub theme: String,
    #[serde(default)]
    pub workspace_path: String,
    /// "ask" | "allowlist" | "always_allow"
    #[serde(default = "default_powershell_approval_mode")]
    pub powershell_approval_mode: String,
    #[serde(default = "default_powershell_allowlist")]
    pub powershell_allowlist: Vec<String>,
}

fn default_llm_url() -> String {
    "https://api.openai.com/v1".to_string()
}

fn default_model_name() -> String {
    "gpt-4o-mini".to_string()
}

fn default_system_prompt() -> String {
    "You are a helpful AI assistant.".to_string()
}

fn default_theme() -> String {
    "dark".to_string()
}

fn default_powershell_approval_mode() -> String {
    "allowlist".to_string()
}

pub fn default_powershell_allowlist() -> Vec<String> {
    vec![
        "Get-ChildItem",
        "dir",
        "ls",
        "Get-Content",
        "Get-Location",
        "pwd",
        "Select-String",
        "Test-Path",
        "git status",
        "git log",
        "git diff",
        "git branch",
    ]
    .into_iter()
    .map(String::from)
    .collect()
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            llm_url: default_llm_url(),
            api_key: String::new(),
            model_name: default_model_name(),
            system_prompt: default_system_prompt(),
            theme: default_theme(),
            workspace_path: String::new(),
            powershell_approval_mode: default_powershell_approval_mode(),
            powershell_allowlist: default_powershell_allowlist(),
        }
    }
}

fn settings_path(app: &AppHandle) -> Result<PathBuf, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {e}"))?;
    fs::create_dir_all(&config_dir)
        .map_err(|e| format!("Failed to create config directory: {e}"))?;
    Ok(config_dir.join("settings.json"))
}

pub fn load_settings(app: &AppHandle) -> Result<AppSettings, String> {
    let path = settings_path(app)?;
    let mut settings = if !path.exists() {
        AppSettings::default()
    } else {
        let raw = fs::read_to_string(&path)
            .map_err(|e| format!("Failed to read settings file: {e}"))?;
        serde_json::from_str(&raw).unwrap_or_default()
    };

    let mut needs_save = !path.exists();
    if settings.workspace_path.trim().is_empty() {
        if let Ok(default_ws) = workspace::default_workspace_dir(app) {
            settings.workspace_path = default_ws.to_string_lossy().to_string();
            needs_save = true;
        }
    }

    if !matches!(
        settings.powershell_approval_mode.as_str(),
        "ask" | "allowlist" | "always_allow"
    ) {
        settings.powershell_approval_mode = default_powershell_approval_mode();
        needs_save = true;
    }

    let _ = workspace::ensure_workspace_dir(app, &settings.workspace_path);

    if needs_save {
        save_settings(app, &settings)?;
    }

    Ok(settings)
}

pub fn save_settings(app: &AppHandle, settings: &AppSettings) -> Result<(), String> {
    let mut to_save = settings.clone();
    if to_save.workspace_path.trim().is_empty() {
        if let Ok(default_ws) = workspace::default_workspace_dir(app) {
            to_save.workspace_path = default_ws.to_string_lossy().to_string();
        }
    }
    if !matches!(
        to_save.powershell_approval_mode.as_str(),
        "ask" | "allowlist" | "always_allow"
    ) {
        to_save.powershell_approval_mode = default_powershell_approval_mode();
    }
    to_save.powershell_allowlist = to_save
        .powershell_allowlist
        .into_iter()
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .collect();

    workspace::ensure_workspace_dir(app, &to_save.workspace_path)?;

    let path = settings_path(app)?;
    let json = serde_json::to_string_pretty(&to_save)
        .map_err(|e| format!("Failed to serialize settings: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Failed to write settings file: {e}"))?;
    Ok(())
}
