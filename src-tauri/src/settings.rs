use crate::workspace;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use tauri::{AppHandle, Manager};

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DependencySpec {
    pub name: String,
    pub url: String,
    pub executables: Vec<String>,
}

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
    /// "basic" | "advance"
    #[serde(default = "default_mode")]
    pub mode: String,
    #[serde(default)]
    pub workspace_path: String,
    /// "ask" | "allowlist" | "always_allow"
    #[serde(default = "default_powershell_approval_mode")]
    pub powershell_approval_mode: String,
    #[serde(default = "default_powershell_allowlist")]
    pub powershell_allowlist: Vec<String>,
    #[serde(default = "default_powershell_timeout_secs")]
    pub powershell_timeout_secs: u64,
    #[serde(default = "default_max_tool_rounds")]
    pub max_tool_rounds: usize,
    #[serde(default = "default_dependencies")]
    pub dependencies: Vec<DependencySpec>,
    #[serde(default)]
    pub hf_token: String,
}

fn default_llm_url() -> String {
    "https://api.openai.com/v1".to_string()
}

fn default_model_name() -> String {
    "gpt-4o-mini".to_string()
}

fn default_system_prompt() -> String {
    String::new()
}

fn default_theme() -> String {
    "dark".to_string()
}

fn default_mode() -> String {
    "basic".to_string()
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
        "Select-Object",
        "Format-Table",
        "Format-List",
        "Sort-Object",
        "Measure-Object",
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

pub fn default_powershell_timeout_secs() -> u64 {
    300
}

pub fn default_max_tool_rounds() -> usize {
    20
}

pub fn default_dependencies() -> Vec<DependencySpec> {
    vec![
        DependencySpec {
            name: "ffmpeg".to_string(),
            url: "https://github.com/BtbN/FFmpeg-Builds/releases/download/latest/ffmpeg-master-latest-win64-gpl.zip".to_string(),
            executables: vec!["ffmpeg.exe".to_string(), "ffprobe.exe".to_string()],
        },
        DependencySpec {
            name: "yt-dlp".to_string(),
            url: "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe".to_string(),
            executables: vec!["yt-dlp.exe".to_string()],
        },
        DependencySpec {
            name: "deno".to_string(),
            url: "https://github.com/denoland/deno/releases/latest/download/deno-x86_64-pc-windows-msvc.zip".to_string(),
            executables: vec!["deno.exe".to_string()],
        },
    ]
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            llm_url: default_llm_url(),
            api_key: String::new(),
            model_name: default_model_name(),
            system_prompt: default_system_prompt(),
            theme: default_theme(),
            mode: default_mode(),
            workspace_path: String::new(),
            powershell_approval_mode: default_powershell_approval_mode(),
            powershell_allowlist: default_powershell_allowlist(),
            powershell_timeout_secs: default_powershell_timeout_secs(),
            max_tool_rounds: default_max_tool_rounds(),
            dependencies: default_dependencies(),
            hf_token: String::new(),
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
    let mut needs_save = !path.exists();
    let mut settings = if !path.exists() {
        AppSettings::default()
    } else {
        let raw = fs::read_to_string(&path)
            .map_err(|e| format!("Failed to read settings file: {e}"))?;
        if !raw.contains("powershellTimeoutSecs")
            || !raw.contains("maxToolRounds")
            || !raw.contains("dependencies")
            || !raw.contains("\"mode\"")
        {
            needs_save = true;
        }
        serde_json::from_str(&raw).unwrap_or_default()
    };

    if !matches!(settings.mode.as_str(), "basic" | "advance") {
        settings.mode = default_mode();
        needs_save = true;
    }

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

    let clamped_timeout = settings.powershell_timeout_secs.clamp(5, 3600);
    if clamped_timeout != settings.powershell_timeout_secs {
        settings.powershell_timeout_secs = clamped_timeout;
        needs_save = true;
    }

    let clamped_rounds = settings.max_tool_rounds.clamp(1, 250);
    if clamped_rounds != settings.max_tool_rounds {
        settings.max_tool_rounds = clamped_rounds;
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
    if !matches!(to_save.mode.as_str(), "basic" | "advance") {
        to_save.mode = default_mode();
    }
    if !matches!(
        to_save.powershell_approval_mode.as_str(),
        "ask" | "allowlist" | "always_allow"
    ) {
        to_save.powershell_approval_mode = default_powershell_approval_mode();
    }
    to_save.powershell_timeout_secs = to_save.powershell_timeout_secs.clamp(5, 3600);
    to_save.max_tool_rounds = to_save.max_tool_rounds.clamp(1, 250);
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
