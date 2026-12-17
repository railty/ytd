use crate::deps;
use chrono::Utc;
use futures::StreamExt;
use serde::{Deserialize, Serialize};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::time::Duration;
use tauri::{AppHandle, Manager};
use tokio::io::{AsyncBufReadExt, AsyncWriteExt, BufReader};
use tokio::process::Command;

const USER_AGENT: &str = "ytd-ai-addins/0.1";
const UV_WINDOWS_ZIP_URL: &str =
    "https://github.com/astral-sh/uv/releases/latest/download/uv-x86_64-pc-windows-msvc.zip";
const MIN_VRAM_MB: u64 = 8192;

pub const DEFAULT_VOXCPM_2B_MODEL: &str = "openbmb/VoxCPM2";
pub const DEFAULT_VOXCPM_HALF_B_MODEL: &str = "openbmb/VoxCPM-0.5B";
pub const DEFAULT_WHISPERX_MODEL: &str = "large-v3";

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct GpuInfo {
    pub has_nvidia_gpu: bool,
    pub name: Option<String>,
    pub vram_mb: Option<u64>,
    pub driver_version: Option<String>,
    pub cuda_version: Option<String>,
    pub meets_minimum: bool,
    pub recommended_model: String,
    pub reason: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct VoxCpmStateFile {
    pub model_id: String,
    pub cuda_index: String,
    pub installed_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct VoxCpmStatus {
    pub installed: bool,
    pub uv_installed: bool,
    pub venv_installed: bool,
    pub model_id: Option<String>,
    pub cuda_index: Option<String>,
    pub installed_at: Option<String>,
    pub venv_dir: String,
    pub models_dir: String,
}

#[derive(Debug, Clone, Serialize, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub struct WhisperXStateFile {
    pub model_id: String,
    pub cuda_index: String,
    pub installed_at: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WhisperXStatus {
    pub installed: bool,
    pub uv_installed: bool,
    pub venv_installed: bool,
    pub model_id: Option<String>,
    pub cuda_index: Option<String>,
    pub installed_at: Option<String>,
    pub venv_dir: String,
    pub models_dir: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum AddinInstallEvent {
    Stage {
        stage: String,
        message: String,
        percent: Option<u8>,
    },
    Log {
        line: String,
    },
}

fn configure_hidden(cmd: &mut Command) {
    #[cfg(target_os = "windows")]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
}

pub fn addins_root(app: &AppHandle) -> Result<PathBuf, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {e}"))?;
    Ok(config_dir.join("addins"))
}

pub fn voxcpm_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(addins_root(app)?.join("voxcpm"))
}

pub fn voxcpm_venv_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(voxcpm_root(app)?.join("venv"))
}

pub fn voxcpm_python_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(voxcpm_root(app)?.join("python"))
}

pub fn voxcpm_models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(voxcpm_root(app)?.join("models"))
}

pub fn voxcpm_scripts_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let venv = voxcpm_venv_dir(app)?;
    #[cfg(target_os = "windows")]
    {
        Ok(venv.join("Scripts"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(venv.join("bin"))
    }
}

pub fn voxcpm_exe_path(app: &AppHandle) -> Result<PathBuf, String> {
    let scripts = voxcpm_scripts_dir(app)?;
    #[cfg(target_os = "windows")]
    {
        Ok(scripts.join("voxcpm.exe"))
    }
    #[cfg(not(target_os = "windows"))]
    {
        Ok(scripts.join("voxcpm"))
    }
}

fn voxcpm_python_exe(venv_dir: &Path) -> PathBuf {
    #[cfg(target_os = "windows")]
    {
        venv_dir.join("Scripts").join("python.exe")
    }
    #[cfg(not(target_os = "windows"))]
    {
        venv_dir.join("bin").join("python")
    }
}

fn voxcpm_state_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(voxcpm_root(app)?.join("state.json"))
}

pub fn load_voxcpm_state(app: &AppHandle) -> Option<VoxCpmStateFile> {
    let path = voxcpm_state_path(app).ok()?;
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_voxcpm_state(app: &AppHandle, state: &VoxCpmStateFile) -> Result<(), String> {
    let root = voxcpm_root(app)?;
    fs::create_dir_all(&root)
        .map_err(|e| format!("Failed to create VoxCPM add-in directory: {e}"))?;
    let path = voxcpm_state_path(app)?;
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("Failed to serialize VoxCPM state: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Failed to write VoxCPM state: {e}"))
}

pub fn get_voxcpm_status(app: &AppHandle) -> Result<VoxCpmStatus, String> {
    let bin = deps::bin_dir(app)?;
    let uv_exe = bin.join("uv.exe");
    let venv_dir = voxcpm_venv_dir(app)?;
    let models_dir = voxcpm_models_dir(app)?;
    let voxcpm_exe = voxcpm_exe_path(app)?;
    let state = load_voxcpm_state(app);

    let venv_installed = voxcpm_exe.is_file();
    let installed = venv_installed && state.is_some();

    Ok(VoxCpmStatus {
        installed,
        uv_installed: uv_exe.is_file(),
        venv_installed,
        model_id: state.as_ref().map(|s| s.model_id.clone()),
        cuda_index: state.as_ref().map(|s| s.cuda_index.clone()),
        installed_at: state.as_ref().map(|s| s.installed_at.clone()),
        venv_dir: venv_dir.to_string_lossy().to_string(),
        models_dir: models_dir.to_string_lossy().to_string(),
    })
}

fn find_nvidia_smi() -> Option<PathBuf> {
    // Check explicit Windows locations first if not in PATH, or let PATH resolve "nvidia-smi"
    let candidates = [
        PathBuf::from("nvidia-smi"),
        PathBuf::from(r"C:\Windows\System32\nvidia-smi.exe"),
        PathBuf::from(r"C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe"),
    ];
    for c in candidates {
        if c.is_absolute() {
            if c.is_file() {
                return Some(c);
            }
        } else {
            return Some(c);
        }
    }
    None
}

async fn run_nvidia_smi(args: &[&str]) -> Option<String> {
    let candidates = [
        PathBuf::from("nvidia-smi"),
        PathBuf::from(r"C:\Windows\System32\nvidia-smi.exe"),
        PathBuf::from(r"C:\Program Files\NVIDIA Corporation\NVSMI\nvidia-smi.exe"),
    ];
    for exe in candidates {
        if exe.is_absolute() && !exe.is_file() {
            continue;
        }
        let mut cmd = Command::new(&exe);
        cmd.args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::null());
        configure_hidden(&mut cmd);
        if let Ok(Ok(output)) =
            tokio::time::timeout(Duration::from_secs(10), cmd.output()).await
        {
            if output.status.success() {
                let text = String::from_utf8_lossy(&output.stdout).to_string();
                if !text.trim().is_empty() {
                    return Some(text);
                }
            }
        }
    }
    None
}

fn parse_cuda_version(smi_header: &str) -> Option<String> {
    for label in ["CUDA UMD Version:", "CUDA Version:"] {
        if let Some(idx) = smi_header.find(label) {
            let rest = smi_header[idx + label.len()..].trim_start();
            if let Some(token) = rest
                .split(|c: char| c.is_whitespace() || c == '|')
                .next()
                .map(str::trim)
                .filter(|t| !t.is_empty())
            {
                return Some(token.to_string());
            }
        }
    }
    None
}

fn parse_driver_major(driver_ver: &str) -> Option<u32> {
    driver_ver.trim().split('.').next()?.parse().ok()
}

fn parse_cuda_major_minor(cuda_ver: &str) -> Option<(u32, u32)> {
    let mut parts = cuda_ver.trim().split('.');
    let major: u32 = parts.next()?.parse().ok()?;
    let minor: u32 = parts.next().unwrap_or("0").parse().ok()?;
    Some((major, minor))
}

async fn detect_fallback_gpu_name() -> Option<String> {
    let mut cmd = Command::new("powershell");
    cmd.args([
        "-NoProfile",
        "-NonInteractive",
        "-Command",
        "(Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name) -join ', '",
    ])
    .stdin(Stdio::null())
    .stdout(Stdio::piped())
    .stderr(Stdio::null());
    configure_hidden(&mut cmd);

    if let Ok(Ok(output)) = tokio::time::timeout(Duration::from_secs(8), cmd.output()).await {
        if output.status.success() {
            let text = String::from_utf8_lossy(&output.stdout).trim().to_string();
            if !text.is_empty() {
                return Some(text);
            }
        }
    }
    None
}

pub async fn check_gpu_capability() -> GpuInfo {
    let _ = find_nvidia_smi();
    let query_out = run_nvidia_smi(&[
        "--query-gpu=name,memory.total,driver_version",
        "--format=csv,noheader,nounits",
    ])
    .await;

    let Some(csv) = query_out else {
        let fallback_name = detect_fallback_gpu_name().await;
        let reason = match &fallback_name {
            Some(name) => format!(
                "No NVIDIA CUDA GPU detected (found: {name}). VoxCPM requires an NVIDIA GPU with at least 8 GB VRAM."
            ),
            None => "No NVIDIA GPU or NVIDIA driver detected. VoxCPM requires an NVIDIA GPU with at least 8 GB VRAM.".to_string(),
        };
        return GpuInfo {
            has_nvidia_gpu: false,
            name: fallback_name,
            vram_mb: None,
            driver_version: None,
            cuda_version: None,
            meets_minimum: false,
            recommended_model: DEFAULT_VOXCPM_HALF_B_MODEL.to_string(),
            reason,
        };
    };

    // Pick the NVIDIA GPU with the largest VRAM if multiple exist
    let mut best: Option<(String, u64, String)> = None;
    for line in csv.lines() {
        let parts: Vec<&str> = line.split(',').map(|s| s.trim()).collect();
        if parts.len() >= 3 {
            let name = parts[0].to_string();
            let vram_mb = parts[1].parse::<u64>().unwrap_or(0);
            let driver = parts[2].to_string();
            if best.as_ref().map_or(true, |b| vram_mb > b.1) {
                best = Some((name, vram_mb, driver));
            }
        }
    }

    let Some((name, vram_mb, driver_version)) = best else {
        return GpuInfo {
            has_nvidia_gpu: false,
            name: None,
            vram_mb: None,
            driver_version: None,
            cuda_version: None,
            meets_minimum: false,
            recommended_model: DEFAULT_VOXCPM_HALF_B_MODEL.to_string(),
            reason: "Failed to parse GPU details from nvidia-smi.".to_string(),
        };
    };

    let cuda_version = run_nvidia_smi(&[])
        .await
        .and_then(|raw| parse_cuda_version(&raw));

    let cuda_ok = cuda_version
        .as_deref()
        .and_then(parse_cuda_major_minor)
        .map(|(maj, _)| maj >= 12)
        .unwrap_or_else(|| {
            // Fallback: NVIDIA driver >= 531 supports CUDA 12.1+
            parse_driver_major(&driver_version).is_some_and(|maj| maj >= 531)
        });

    let vram_gb = vram_mb as f64 / 1024.0;
    let recommended_model = if vram_mb >= 12288 {
        DEFAULT_VOXCPM_2B_MODEL.to_string()
    } else {
        DEFAULT_VOXCPM_HALF_B_MODEL.to_string()
    };

    let (meets_minimum, reason) = if vram_mb < MIN_VRAM_MB {
        (
            false,
            format!(
                "Detected {name} with {vram_gb:.1} GB VRAM. At least 8 GB VRAM is required for local VoxCPM."
            ),
        )
    } else if !cuda_ok {
        let cuda_str = cuda_version.as_deref().unwrap_or("unknown");
        (
            false,
            format!(
                "Detected {name} ({vram_gb:.1} GB VRAM), but driver CUDA version is {cuda_str}. Please update your NVIDIA driver to support CUDA 12.x."
            ),
        )
    } else {
        (
            true,
            format!(
                "Ready! Detected {name} ({vram_gb:.1} GB VRAM, CUDA {}).",
                cuda_version.as_deref().unwrap_or("12.x")
            ),
        )
    };

    GpuInfo {
        has_nvidia_gpu: true,
        name: Some(name),
        vram_mb: Some(vram_mb),
        driver_version: Some(driver_version),
        cuda_version,
        meets_minimum,
        recommended_model,
        reason,
    }
}

fn select_cuda_wheel_index(cuda_version: Option<&str>) -> &'static str {
    match cuda_version.and_then(parse_cuda_major_minor) {
        Some((maj, min)) if maj > 12 || (maj == 12 && min >= 6) => "cu126",
        Some((maj, min)) if maj == 12 && min >= 4 => "cu124",
        _ => "cu121",
    }
}

fn extract_uv_from_zip(zip_path: &Path, bin_dir: &Path) -> Result<PathBuf, String> {
    let file = fs::File::open(zip_path)
        .map_err(|e| format!("Failed to open downloaded uv zip: {e}"))?;
    let mut archive = zip::ZipArchive::new(file)
        .map_err(|e| format!("Failed to read uv zip archive: {e}"))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("Failed to read zip entry: {e}"))?;
        if entry.is_dir() {
            continue;
        }
        let Some(name) = Path::new(entry.name())
            .file_name()
            .and_then(|n| n.to_str())
        else {
            continue;
        };
        if name.eq_ignore_ascii_case("uv.exe") {
            let dest = bin_dir.join("uv.exe");
            let tmp_dest = bin_dir.join(".tmp-extract-uv.exe");
            let mut out = fs::File::create(&tmp_dest)
                .map_err(|e| format!("Failed to create '{}': {e}", tmp_dest.display()))?;
            io::copy(&mut entry, &mut out)
                .map_err(|e| format!("Failed to extract uv.exe: {e}"))?;
            drop(out);
            if dest.exists() {
                fs::remove_file(&dest)
                    .map_err(|e| format!("Failed to replace existing uv.exe: {e}"))?;
            }
            fs::rename(&tmp_dest, &dest).map_err(|e| {
                let _ = fs::remove_file(&tmp_dest);
                format!("Failed to install uv.exe: {e}")
            })?;
            return Ok(dest);
        }
    }
    Err("Downloaded uv zip archive did not contain uv.exe.".to_string())
}

async fn ensure_uv_installed(
    bin_dir: &Path,
    emit: &mut impl FnMut(AddinInstallEvent),
) -> Result<PathBuf, String> {
    let uv_exe = bin_dir.join("uv.exe");
    if uv_exe.is_file() {
        return Ok(uv_exe);
    }

    emit(AddinInstallEvent::Stage {
        stage: "uv".to_string(),
        message: "Downloading uv package manager…".to_string(),
        percent: Some(0),
    });

    let client = reqwest::Client::builder()
        .user_agent(USER_AGENT)
        .connect_timeout(Duration::from_secs(30))
        .timeout(Duration::from_secs(300))
        .build()
        .map_err(|e| format!("Failed to build HTTP client: {e}"))?;

    let resp = client
        .get(UV_WINDOWS_ZIP_URL)
        .send()
        .await
        .map_err(|e| format!("Failed to download uv: {e}"))?;
    if !resp.status().is_success() {
        return Err(format!(
            "Failed to download uv (HTTP {})",
            resp.status()
        ));
    }

    let total_bytes = resp.content_length().unwrap_or(0);
    let tmp_zip = bin_dir.join(".tmp-download-uv.zip");
    let mut file = tokio::fs::File::create(&tmp_zip)
        .await
        .map_err(|e| format!("Failed to create temp uv zip: {e}"))?;

    let mut downloaded: u64 = 0;
    let mut last_pct: u8 = 255;
    let mut stream = resp.bytes_stream();
    while let Some(chunk) = stream.next().await {
        let bytes = chunk.map_err(|e| format!("Network error downloading uv: {e}"))?;
        file.write_all(&bytes)
            .await
            .map_err(|e| format!("Failed writing uv zip: {e}"))?;
        downloaded += bytes.len() as u64;
        if total_bytes > 0 {
            let pct = ((downloaded as f64 / total_bytes as f64) * 100.0).min(100.0) as u8;
            if pct != last_pct {
                last_pct = pct;
                emit(AddinInstallEvent::Stage {
                    stage: "uv".to_string(),
                    message: "Downloading uv package manager…".to_string(),
                    percent: Some(pct),
                });
            }
        }
    }
    file.flush()
        .await
        .map_err(|e| format!("Failed flushing uv zip: {e}"))?;
    drop(file);

    let zip_clone = tmp_zip.clone();
    let bin_clone = bin_dir.to_path_buf();
    let extracted =
        tokio::task::spawn_blocking(move || extract_uv_from_zip(&zip_clone, &bin_clone))
            .await
            .map_err(|e| format!("uv extraction task failed: {e}"))?;
    let _ = fs::remove_file(&tmp_zip);
    extracted
}

async fn run_command_streaming(
    program: &Path,
    args: &[&str],
    envs: &[(&str, String)],
    emit: &mut impl FnMut(AddinInstallEvent),
) -> Result<(), String> {
    let mut cmd = Command::new(program);
    cmd.args(args)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .kill_on_drop(true);
    for (k, v) in envs {
        cmd.env(k, v);
    }
    configure_hidden(&mut cmd);

    let mut child = cmd
        .spawn()
        .map_err(|e| format!("Failed to start '{}': {e}", program.display()))?;

    let stdout = child.stdout.take();
    let stderr = child.stderr.take();

    let (tx, mut rx) = tokio::sync::mpsc::unbounded_channel::<String>();

    let stdout_task = stdout.map(|pipe| {
        let tx = tx.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(pipe).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let _ = tx.send(line);
            }
        })
    });

    let stderr_task = stderr.map(|pipe| {
        let tx = tx.clone();
        tokio::spawn(async move {
            let mut lines = BufReader::new(pipe).lines();
            while let Ok(Some(line)) = lines.next_line().await {
                let _ = tx.send(line);
            }
        })
    });
    drop(tx);

    let mut recent_lines: Vec<String> = Vec::new();
    while let Some(line) = rx.recv().await {
        let trimmed = line.trim();
        if !trimmed.is_empty() {
            emit(AddinInstallEvent::Log {
                line: trimmed.to_string(),
            });
            recent_lines.push(trimmed.to_string());
            if recent_lines.len() > 25 {
                recent_lines.remove(0);
            }
        }
    }

    if let Some(t) = stdout_task {
        let _ = t.await;
    }
    if let Some(t) = stderr_task {
        let _ = t.await;
    }

    let status = child
        .wait()
        .await
        .map_err(|e| format!("Failed waiting for '{}': {e}", program.display()))?;

    if !status.success() {
        let tail = recent_lines.join("\n");
        return Err(format!(
            "Command failed (exit {:?}):\n{tail}",
            status.code()
        ));
    }
    Ok(())
}

pub async fn install_voxcpm(
    app: &AppHandle,
    model_id: Option<String>,
    mut emit: impl FnMut(AddinInstallEvent),
) -> Result<VoxCpmStatus, String> {
    // 1. Check GPU requirement first
    emit(AddinInstallEvent::Stage {
        stage: "gpu".to_string(),
        message: "Checking NVIDIA GPU & VRAM…".to_string(),
        percent: Some(5),
    });

    let gpu = check_gpu_capability().await;
    if !gpu.meets_minimum {
        return Err(gpu.reason);
    }

    let chosen_model = model_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| gpu.recommended_model.clone());

    let cuda_index = select_cuda_wheel_index(gpu.cuda_version.as_deref());
    let pytorch_index_url = format!("https://download.pytorch.org/whl/{cuda_index}");

    let bin_dir = deps::bin_dir(app)?;
    let root = voxcpm_root(app)?;
    let venv_dir = voxcpm_venv_dir(app)?;
    let python_dir = voxcpm_python_dir(app)?;
    let models_dir = voxcpm_models_dir(app)?;

    fs::create_dir_all(&root)
        .map_err(|e| format!("Failed to create VoxCPM directory: {e}"))?;
    fs::create_dir_all(&python_dir)
        .map_err(|e| format!("Failed to create Python directory: {e}"))?;
    fs::create_dir_all(&models_dir)
        .map_err(|e| format!("Failed to create models directory: {e}"))?;

    // 2. Ensure uv.exe is installed
    let uv_exe = ensure_uv_installed(&bin_dir, &mut emit).await?;

    let common_envs = vec![
        (
            "UV_PYTHON_INSTALL_DIR",
            python_dir.to_string_lossy().to_string(),
        ),
        ("HF_HOME", models_dir.to_string_lossy().to_string()),
        ("HF_HUB_DISABLE_TELEMETRY", "1".to_string()),
        ("HF_HUB_DISABLE_SYMLINKS_WARNING", "1".to_string()),
        ("PYTHONUNBUFFERED", "1".to_string()),
    ];

    // 3. Create isolated Python 3.11 virtual environment
    emit(AddinInstallEvent::Stage {
        stage: "venv".to_string(),
        message: "Setting up isolated Python 3.11 environment…".to_string(),
        percent: Some(20),
    });

    let venv_str = venv_dir.to_string_lossy().to_string();
    run_command_streaming(
        &uv_exe,
        &["venv", "--python", "3.11", "--allow-existing", &venv_str],
        &common_envs,
        &mut emit,
    )
    .await?;

    let venv_python = voxcpm_python_exe(&venv_dir);
    let venv_python_str = venv_python.to_string_lossy().to_string();

    // 4. Install VoxCPM and Demucs packages first
    emit(AddinInstallEvent::Stage {
        stage: "voxcpm".to_string(),
        message: "Installing VoxCPM and Demucs packages…".to_string(),
        percent: Some(35),
    });

    run_command_streaming(
        &uv_exe,
        &[
            "pip",
            "install",
            "--python",
            &venv_python_str,
            "--upgrade",
            "voxcpm",
            "demucs",
        ],
        &common_envs,
        &mut emit,
    )
    .await?;

    // 5. Install PyTorch CUDA wheels AFTER voxcpm so PyPI's CPU wheel cannot overwrite them
    emit(AddinInstallEvent::Stage {
        stage: "pytorch".to_string(),
        message: format!("Installing PyTorch CUDA ({cuda_index}) — this is ~2.5 GB…"),
        percent: Some(55),
    });

    run_command_streaming(
        &uv_exe,
        &[
            "pip",
            "install",
            "--python",
            &venv_python_str,
            "--reinstall-package",
            "torch",
            "--reinstall-package",
            "torchaudio",
            "torch",
            "torchaudio",
            "--index-url",
            &pytorch_index_url,
        ],
        &common_envs,
        &mut emit,
    )
    .await?;

    // Verify PyTorch actually sees CUDA before downloading multi-GB model weights
    emit(AddinInstallEvent::Stage {
        stage: "verify".to_string(),
        message: "Verifying PyTorch CUDA GPU access…".to_string(),
        percent: Some(72),
    });

    run_command_streaming(
        &venv_python,
        &[
            "-c",
            "import torch; print('PyTorch:', torch.__version__, 'CUDA:', torch.version.cuda, 'Available:', torch.cuda.is_available()); assert torch.cuda.is_available(), f'PyTorch CUDA is not available (torch={torch.__version__}, cuda={torch.version.cuda})'",
        ],
        &common_envs,
        &mut emit,
    )
    .await?;

    // 6. Pre-download Hugging Face model weights
    emit(AddinInstallEvent::Stage {
        stage: "model".to_string(),
        message: format!("Downloading {chosen_model} weights — this may take several minutes…"),
        percent: Some(80),
    });

    let download_script = format!(
        "from huggingface_hub import snapshot_download; from huggingface_hub.file_download import are_symlinks_supported; are_symlinks_supported(); path = snapshot_download({chosen_model:?}, max_workers=1); print('Model cached at:', path)"
    );
    run_command_streaming(
        &venv_python,
        &["-c", &download_script],
        &common_envs,
        &mut emit,
    )
    .await?;

    save_voxcpm_state(
        app,
        &VoxCpmStateFile {
            model_id: chosen_model,
            cuda_index: cuda_index.to_string(),
            installed_at: Utc::now().to_rfc3339(),
        },
    )?;

    emit(AddinInstallEvent::Stage {
        stage: "done".to_string(),
        message: "VoxCPM is installed and ready!".to_string(),
        percent: Some(100),
    });

    get_voxcpm_status(app)
}

pub async fn uninstall_voxcpm(app: &AppHandle) -> Result<VoxCpmStatus, String> {
    let root = voxcpm_root(app)?;
    if root.exists() {
        tokio::task::spawn_blocking(move || fs::remove_dir_all(&root))
            .await
            .map_err(|e| format!("Uninstall task failed: {e}"))?
            .map_err(|e| format!("Failed to remove VoxCPM add-in folder (is it currently running?): {e}"))?;
    }
    get_voxcpm_status(app)
}

// ---------------------------------------------------------------------------
// WhisperX + PyAnnote Diarization Add-in
// ---------------------------------------------------------------------------

pub fn whisperx_root(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(addins_root(app)?.join("whisperx"))
}

pub fn whisperx_venv_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(whisperx_root(app)?.join("venv"))
}

pub fn whisperx_python_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(whisperx_root(app)?.join("python"))
}

pub fn whisperx_models_dir(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(whisperx_root(app)?.join("models"))
}

pub fn whisperx_python_exe_path(app: &AppHandle) -> Result<PathBuf, String> {
    let venv = whisperx_venv_dir(app)?;
    Ok(voxcpm_python_exe(&venv))
}

fn whisperx_state_path(app: &AppHandle) -> Result<PathBuf, String> {
    Ok(whisperx_root(app)?.join("state.json"))
}

pub fn load_whisperx_state(app: &AppHandle) -> Option<WhisperXStateFile> {
    let path = whisperx_state_path(app).ok()?;
    let raw = fs::read_to_string(path).ok()?;
    serde_json::from_str(&raw).ok()
}

fn save_whisperx_state(app: &AppHandle, state: &WhisperXStateFile) -> Result<(), String> {
    let root = whisperx_root(app)?;
    fs::create_dir_all(&root)
        .map_err(|e| format!("Failed to create WhisperX add-in directory: {e}"))?;
    let path = whisperx_state_path(app)?;
    let json = serde_json::to_string_pretty(state)
        .map_err(|e| format!("Failed to serialize WhisperX state: {e}"))?;
    fs::write(&path, json).map_err(|e| format!("Failed to write WhisperX state: {e}"))
}

pub fn get_whisperx_status(app: &AppHandle) -> Result<WhisperXStatus, String> {
    let bin = deps::bin_dir(app)?;
    let uv_exe = bin.join("uv.exe");
    let venv_dir = whisperx_venv_dir(app)?;
    let models_dir = whisperx_models_dir(app)?;
    let python_exe = whisperx_python_exe_path(app)?;
    let state = load_whisperx_state(app);

    let venv_installed = python_exe.is_file();
    let installed = venv_installed && state.is_some();

    Ok(WhisperXStatus {
        installed,
        uv_installed: uv_exe.is_file(),
        venv_installed,
        model_id: state.as_ref().map(|s| s.model_id.clone()),
        cuda_index: state.as_ref().map(|s| s.cuda_index.clone()),
        installed_at: state.map(|s| s.installed_at),
        venv_dir: venv_dir.to_string_lossy().to_string(),
        models_dir: models_dir.to_string_lossy().to_string(),
    })
}

pub async fn install_whisperx(
    app: &AppHandle,
    model_id: Option<String>,
    hf_token: Option<String>,
    mut emit: impl FnMut(AddinInstallEvent),
) -> Result<WhisperXStatus, String> {
    // 1. Check GPU requirement first
    emit(AddinInstallEvent::Stage {
        stage: "gpu".to_string(),
        message: "Checking NVIDIA GPU & VRAM…".to_string(),
        percent: Some(5),
    });

    let gpu = check_gpu_capability().await;
    if !gpu.meets_minimum {
        return Err(gpu.reason);
    }

    let chosen_model = model_id
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty())
        .unwrap_or_else(|| DEFAULT_WHISPERX_MODEL.to_string());

    let token_clean = hf_token
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let cuda_index = select_cuda_wheel_index(gpu.cuda_version.as_deref());
    let pytorch_index_url = format!("https://download.pytorch.org/whl/{cuda_index}");

    let bin_dir = deps::bin_dir(app)?;
    let root = whisperx_root(app)?;
    let venv_dir = whisperx_venv_dir(app)?;
    let python_dir = whisperx_python_dir(app)?;
    let models_dir = whisperx_models_dir(app)?;

    fs::create_dir_all(&root)
        .map_err(|e| format!("Failed to create WhisperX directory: {e}"))?;
    fs::create_dir_all(&python_dir)
        .map_err(|e| format!("Failed to create Python directory: {e}"))?;
    fs::create_dir_all(&models_dir)
        .map_err(|e| format!("Failed to create models directory: {e}"))?;

    // 2. Ensure uv.exe is installed
    let uv_exe = ensure_uv_installed(&bin_dir, &mut emit).await?;

    let mut common_envs = vec![
        (
            "UV_PYTHON_INSTALL_DIR",
            python_dir.to_string_lossy().to_string(),
        ),
        ("HF_HOME", models_dir.to_string_lossy().to_string()),
        ("TORCH_HOME", models_dir.to_string_lossy().to_string()),
        ("HF_HUB_DISABLE_TELEMETRY", "1".to_string()),
        ("HF_HUB_DISABLE_SYMLINKS_WARNING", "1".to_string()),
        ("PYTHONUNBUFFERED", "1".to_string()),
    ];
    if let Some(ref tok) = token_clean {
        common_envs.push(("HF_TOKEN", tok.clone()));
    }

    // 3. Create isolated Python 3.11 virtual environment
    emit(AddinInstallEvent::Stage {
        stage: "venv".to_string(),
        message: "Setting up isolated Python 3.11 environment…".to_string(),
        percent: Some(15),
    });

    let venv_str = venv_dir.to_string_lossy().to_string();
    run_command_streaming(
        &uv_exe,
        &["venv", "--python", "3.11", "--allow-existing", &venv_str],
        &common_envs,
        &mut emit,
    )
    .await?;

    let venv_python = voxcpm_python_exe(&venv_dir);
    let venv_python_str = venv_python.to_string_lossy().to_string();

    // 4. Install WhisperX and audio helpers
    emit(AddinInstallEvent::Stage {
        stage: "whisperx".to_string(),
        message: "Installing WhisperX, faster-whisper, and PyAnnote…".to_string(),
        percent: Some(30),
    });

    run_command_streaming(
        &uv_exe,
        &[
            "pip",
            "install",
            "--python",
            &venv_python_str,
            "--upgrade",
            "whisperx",
            "soundfile",
            "scipy",
        ],
        &common_envs,
        &mut emit,
    )
    .await?;

    // 5. Install PyTorch CUDA wheels AFTER whisperx so PyPI's CPU wheel cannot overwrite them
    emit(AddinInstallEvent::Stage {
        stage: "pytorch".to_string(),
        message: format!("Installing PyTorch CUDA ({cuda_index}) — this is ~2.5 GB…"),
        percent: Some(50),
    });

    run_command_streaming(
        &uv_exe,
        &[
            "pip",
            "install",
            "--python",
            &venv_python_str,
            "--reinstall-package",
            "torch",
            "--reinstall-package",
            "torchaudio",
            "torch",
            "torchaudio",
            "--index-url",
            &pytorch_index_url,
        ],
        &common_envs,
        &mut emit,
    )
    .await?;

    // 6. Verify PyTorch CUDA & WhisperX import
    emit(AddinInstallEvent::Stage {
        stage: "verify".to_string(),
        message: "Verifying PyTorch CUDA & WhisperX…".to_string(),
        percent: Some(68),
    });

    run_command_streaming(
        &venv_python,
        &[
            "-c",
            "import torch, whisperx; print('PyTorch:', torch.__version__, 'CUDA:', torch.version.cuda, 'Available:', torch.cuda.is_available()); assert torch.cuda.is_available(), f'PyTorch CUDA is not available (torch={torch.__version__}, cuda={torch.version.cuda})'",
        ],
        &common_envs,
        &mut emit,
    )
    .await?;

    // 7. Pre-download Whisper ASR model weights
    emit(AddinInstallEvent::Stage {
        stage: "model".to_string(),
        message: format!("Downloading Whisper {chosen_model} weights…"),
        percent: Some(78),
    });

    let whisper_dl = format!(
        "from faster_whisper import download_model; path = download_model({chosen_model:?}); print('Whisper model cached at:', path)"
    );
    run_command_streaming(
        &venv_python,
        &["-c", &whisper_dl],
        &common_envs,
        &mut emit,
    )
    .await?;

    // 8. If HF token is provided, pre-download PyAnnote speaker-diarization-3.1
    if token_clean.is_some() {
        emit(AddinInstallEvent::Stage {
            stage: "pyannote".to_string(),
            message: "Downloading PyAnnote speaker-diarization-3.1 weights…".to_string(),
            percent: Some(90),
        });

        let pyannote_dl = concat!(
            "import os; ",
            "from huggingface_hub import snapshot_download; ",
            "from huggingface_hub.file_download import are_symlinks_supported; ",
            "are_symlinks_supported(); ",
            "tok = os.environ['HF_TOKEN']; ",
            "p1 = snapshot_download('pyannote/speaker-diarization-3.1', token=tok, max_workers=1); ",
            "p2 = snapshot_download('pyannote/segmentation-3.0', token=tok, max_workers=1); ",
            "print('PyAnnote cached at:', p1, p2)"
        );
        run_command_streaming(
            &venv_python,
            &["-c", pyannote_dl],
            &common_envs,
            &mut emit,
        )
        .await
        .map_err(|e| {
            format!(
                "PyAnnote download failed. Make sure your Hugging Face token is valid and you accepted the license agreements for BOTH 'pyannote/speaker-diarization-3.1' and 'pyannote/segmentation-3.0'.\n\n{e}"
            )
        })?;
    }

    save_whisperx_state(
        app,
        &WhisperXStateFile {
            model_id: chosen_model,
            cuda_index: cuda_index.to_string(),
            installed_at: Utc::now().to_rfc3339(),
        },
    )?;

    emit(AddinInstallEvent::Stage {
        stage: "done".to_string(),
        message: "WhisperX & PyAnnote add-in is installed and ready!".to_string(),
        percent: Some(100),
    });

    get_whisperx_status(app)
}

pub async fn uninstall_whisperx(app: &AppHandle) -> Result<WhisperXStatus, String> {
    let root = whisperx_root(app)?;
    if root.exists() {
        tokio::task::spawn_blocking(move || fs::remove_dir_all(&root))
            .await
            .map_err(|e| format!("Uninstall task failed: {e}"))?
            .map_err(|e| {
                format!(
                    "Failed to remove WhisperX add-in folder (is it currently running?): {e}"
                )
            })?;
    }
    get_whisperx_status(app)
}
