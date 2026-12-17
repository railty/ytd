use crate::{skills, workspace};
use futures::StreamExt;
use rig_core::completion::ToolDefinition;
use rig_core::message::ToolName;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::path::Path;
use std::process::Stdio;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWriteExt};
use tokio::process::Command;
use tokio::sync::{Mutex, mpsc, oneshot};
use tokio::time::Instant;

const MAX_READ_BYTES: usize = 200_000;
const MAX_DOWNLOAD_BYTES: usize = 100 * 1024 * 1024; // 100 MB
const MAX_SHELL_OUTPUT_CHARS: usize = 24_000;

#[derive(Debug, Clone)]
pub struct ToolProgressUpdate {
    pub percent: Option<f64>,
    pub label: Option<String>,
    pub eta_secs: Option<u64>,
}

pub struct ToolContext<'a> {
    pub workspace_root: &'a Path,
    pub conversation_dir: &'a Path,
    pub app_skills_dir: &'a Path,
    pub bin_dir: &'a Path,
    pub voxcpm_scripts_dir: Option<&'a Path>,
    pub voxcpm_models_dir: Option<&'a Path>,
    pub voxcpm_model_id: Option<&'a str>,
    pub whisperx_python: Option<&'a Path>,
    pub whisperx_models_dir: Option<&'a Path>,
    pub whisperx_model_id: Option<&'a str>,
    pub hf_token: Option<&'a str>,
    pub powershell_timeout_secs: u64,
}

#[derive(Default)]
pub struct ToolApprovalState {
    pending: Mutex<HashMap<String, oneshot::Sender<bool>>>,
    session_allow_all: Mutex<bool>,
    extra_allowlist: Mutex<Vec<String>>,
}

impl ToolApprovalState {
    pub async fn register(&self, id: String) -> oneshot::Receiver<bool> {
        let (tx, rx) = oneshot::channel();
        let mut guard = self.pending.lock().await;
        guard.insert(id, tx);
        rx
    }

    pub async fn respond(
        &self,
        id: &str,
        approved: bool,
        allow_session: bool,
        always_allow_prefixes: Option<Vec<String>>,
    ) -> bool {
        if approved && allow_session {
            let mut session = self.session_allow_all.lock().await;
            *session = true;
        }
        if approved {
            if let Some(prefixes) = always_allow_prefixes {
                let mut extra = self.extra_allowlist.lock().await;
                for prefix in prefixes {
                    let trimmed = prefix.trim().to_string();
                    if !trimmed.is_empty()
                        && !extra.iter().any(|e| e.eq_ignore_ascii_case(&trimmed))
                    {
                        extra.push(trimmed);
                    }
                }
            }
        }
        let mut guard = self.pending.lock().await;
        if let Some(tx) = guard.remove(id) {
            let _ = tx.send(approved);
            true
        } else {
            false
        }
    }

    pub async fn is_allowlisted_with_extra(
        &self,
        command: &str,
        base_allowlist: &[String],
    ) -> bool {
        let extra = self.extra_allowlist.lock().await;
        if extra.is_empty() {
            return is_command_allowlisted(command, base_allowlist);
        }
        let mut combined = Vec::with_capacity(base_allowlist.len() + extra.len());
        combined.extend_from_slice(base_allowlist);
        combined.extend_from_slice(&extra);
        is_command_allowlisted(command, &combined)
    }

    pub async fn has_extra_allowlist(&self) -> bool {
        !self.extra_allowlist.lock().await.is_empty()
    }

    pub async fn is_session_allowed(&self) -> bool {
        *self.session_allow_all.lock().await
    }

    pub async fn set_session_allowed(&self, allowed: bool) {
        let mut session = self.session_allow_all.lock().await;
        *session = allowed;
    }

    pub async fn cancel_all(&self) {
        let mut guard = self.pending.lock().await;
        for (_, tx) in guard.drain() {
            let _ = tx.send(false);
        }
    }
}

/// Splits a PowerShell pipeline on `|` outside single/double quotes.
/// Returns `None` if quotes are unclosed or any stage is empty.
fn split_pipeline_stages(command: &str) -> Option<Vec<&str>> {
    let mut stages = Vec::new();
    let mut in_single = false;
    let mut in_double = false;
    let mut start = 0usize;

    for (idx, ch) in command.char_indices() {
        match ch {
            '\'' if !in_double => in_single = !in_single,
            '"' if !in_single => in_double = !in_double,
            '|' if !in_single && !in_double => {
                let seg = command[start..idx].trim();
                if seg.is_empty() {
                    return None;
                }
                stages.push(seg);
                start = idx + 1;
            }
            _ => {}
        }
    }

    if in_single || in_double {
        return None;
    }

    let last = command[start..].trim();
    if last.is_empty() {
        return None;
    }
    stages.push(last);
    Some(stages)
}

fn is_single_stage_allowlisted(stage: &str, allowlist: &[String]) -> bool {
    let lower_cmd = stage.trim().to_ascii_lowercase();
    if lower_cmd.is_empty() {
        return false;
    }
    for entry in allowlist {
        let prefix = entry.trim().to_ascii_lowercase();
        if prefix.is_empty() {
            continue;
        }
        if lower_cmd == prefix {
            return true;
        }
        if let Some(rest) = lower_cmd.strip_prefix(&prefix) {
            if rest.starts_with(char::is_whitespace) {
                return true;
            }
        }
    }
    false
}

/// Checks if a PowerShell command (or every stage of a `|` pipeline) matches a
/// user-configured safe prefix allowlist. Blocks command chaining, redirection,
/// subexpressions, and multiline scripts so destructive commands can never bypass it.
pub fn is_command_allowlisted(command: &str, allowlist: &[String]) -> bool {
    let trimmed = command.trim();
    if trimmed.is_empty() {
        return false;
    }

    const DISALLOWED_TOKENS: [&str; 10] = [";", "||", "&", ">", "<", "`", "$(", "\n", "\r", "%{"];
    if DISALLOWED_TOKENS.iter().any(|tok| trimmed.contains(tok)) {
        return false;
    }

    let Some(stages) = split_pipeline_stages(trimmed) else {
        return false;
    };

    stages
        .iter()
        .all(|stage| is_single_stage_allowlisted(stage, allowlist))
}

fn tool_def(name: &str, description: &str, parameters: Value) -> Arc<ToolDefinition> {
    let tool_name = ToolName::new(name).expect("valid static tool name");
    Arc::new(ToolDefinition::new(tool_name, description, parameters))
}

pub fn workspace_tool_definitions() -> Vec<Arc<ToolDefinition>> {
    vec![
        tool_def(
            "list_directory",
            "List files and subdirectories. Defaults to the current conversation folder ('.'). Set scope='workspace' or prefix path with 'workspace:/' to browse the workspace root or other conversation folders.",
            json!({
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path inside the current conversation folder (default: '.'), or a 'workspace:/...' path to read from another folder in the workspace."
                    },
                    "scope": {
                        "type": "string",
                        "enum": ["conversation", "workspace"],
                        "description": "Optional scope: 'conversation' (default) lists inside the current chat folder; 'workspace' lists relative to the workspace root."
                    }
                },
                "required": []
            }),
        ),
        tool_def(
            "read_file",
            "Read the UTF-8 text contents of a file. Defaults to the current conversation folder, and can also read files from other folders in the workspace using scope='workspace' or a 'workspace:/...' path.",
            json!({
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path to the file inside the current conversation folder, or 'workspace:/...' to read from elsewhere in the workspace."
                    },
                    "scope": {
                        "type": "string",
                        "enum": ["conversation", "workspace"],
                        "description": "Optional scope: 'conversation' (default) or 'workspace' to resolve relative to the workspace root."
                    },
                    "start_line": {
                        "type": "integer",
                        "description": "Optional 1-based start line to read from."
                    },
                    "end_line": {
                        "type": "integer",
                        "description": "Optional 1-based inclusive end line to read to."
                    }
                },
                "required": ["path"]
            }),
        ),
        tool_def(
            "write_file",
            "Create or overwrite a text file strictly inside the current conversation folder. Parent directories inside the conversation folder are created automatically.",
            json!({
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path to the file inside the current conversation folder."
                    },
                    "content": {
                        "type": "string",
                        "description": "The full text content to write to the file."
                    }
                },
                "required": ["path", "content"]
            }),
        ),
        tool_def(
            "delete_file",
            "Delete a file or empty directory strictly inside the current conversation folder.",
            json!({
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path to the file or empty directory inside the current conversation folder."
                    }
                },
                "required": ["path"]
            }),
        ),
        tool_def(
            "download_file",
            "Download a file from an http:// or https:// URL and save it to a relative path strictly inside the current conversation folder.",
            json!({
                "type": "object",
                "properties": {
                    "url": {
                        "type": "string",
                        "description": "The http:// or https:// URL to download."
                    },
                    "path": {
                        "type": "string",
                        "description": "Relative destination file path inside the current conversation folder (e.g. 'report.pdf')."
                    }
                },
                "required": ["url", "path"]
            }),
        ),
        tool_def(
            "run_powershell",
            "Run a PowerShell command with the working directory set to the current conversation folder. Write all outputs to the current folder ('.'); read-only inputs from other chats/workspace folders can be referenced via $env:YTD_WORKSPACE_DIR or relative '../' paths. Requires user confirmation unless allowlisted.",
            json!({
                "type": "object",
                "properties": {
                    "command": {
                        "type": "string",
                        "description": "The PowerShell command to execute inside the current conversation folder."
                    }
                },
                "required": ["command"]
            }),
        ),
        tool_def(
            "generate_speech",
            "Generate a spoken audio (.wav) file inside the current conversation folder from text using the local VoxCPM add-in (must be installed in Settings -> Add-ins). Supports voice design (optional 'control' description) and voice cloning ('reference_audio' + optional 'reference_text'). 'reference_audio' may be in the current conversation folder or elsewhere in the workspace via 'workspace:/...'.",
            json!({
                "type": "object",
                "properties": {
                    "text": {
                        "type": "string",
                        "description": "The text to synthesize into speech."
                    },
                    "output_path": {
                        "type": "string",
                        "description": "Relative output .wav path inside the current conversation folder (e.g. 'narration.wav')."
                    },
                    "control": {
                        "type": "string",
                        "description": "Optional voice style/design description (e.g. 'warm calm female narrator')."
                    },
                    "reference_audio": {
                        "type": "string",
                        "description": "Optional relative path to a reference audio file in the current conversation folder (or 'workspace:/...' for another folder in the workspace) for voice cloning."
                    },
                    "reference_text": {
                        "type": "string",
                        "description": "Optional transcript of reference_audio to improve voice cloning accuracy."
                    }
                },
                "required": ["text", "output_path"]
            }),
        ),
        tool_def(
            "load_skill",
            "Load the full Markdown instructions (SKILL.md) for an available skill by name. Call this before using a skill listed in Available Skills.",
            json!({
                "type": "object",
                "properties": {
                    "name": {
                        "type": "string",
                        "description": "The exact name of the skill to load (e.g. 'ffmpeg')."
                    }
                },
                "required": ["name"]
            }),
        ),
    ]
}

fn get_str<'a>(args: &'a Map<String, Value>, key: &str) -> Result<&'a str, String> {
    args.get(key)
        .and_then(Value::as_str)
        .ok_or_else(|| format!("Missing required string argument '{key}'"))
}

fn build_augmented_path(bin_dir: &Path, extra_dir: Option<&Path>) -> std::ffi::OsString {
    let mut paths = vec![bin_dir.to_path_buf()];
    if let Some(extra) = extra_dir {
        if extra.is_dir() {
            paths.push(extra.to_path_buf());
        }
    }
    if let Some(existing) = std::env::var_os("PATH") {
        paths.extend(std::env::split_paths(&existing));
    }
    std::env::join_paths(paths).unwrap_or_else(|_| bin_dir.as_os_str().to_os_string())
}

fn parse_hms_seconds(token: &str) -> Option<f64> {
    let clean = token.trim().trim_end_matches([',', ';', ')']);
    let mut parts = clean.split(':');
    let h: f64 = parts.next()?.parse().ok()?;
    let m: f64 = parts.next()?.parse().ok()?;
    let s: f64 = parts.next()?.parse().ok()?;
    if parts.next().is_some() || h < 0.0 || m < 0.0 || s < 0.0 {
        return None;
    }
    Some(h * 3600.0 + m * 60.0 + s)
}

fn parse_ffmpeg_duration(line: &str) -> Option<f64> {
    let idx = line.find("Duration:")?;
    let rest = line[idx + "Duration:".len()..].trim_start();
    let token = rest.split([',', ' ']).next()?;
    parse_hms_seconds(token)
}

fn parse_ffmpeg_time(line: &str) -> Option<(f64, String)> {
    let idx = line.find("time=")?;
    let rest = &line[idx + "time=".len()..];
    let token = rest.split_whitespace().next()?;
    let secs = parse_hms_seconds(token)?;
    let short = token.split('.').next().unwrap_or(token).to_string();
    Some((secs, short))
}

fn parse_clock_seconds(token: &str) -> Option<u64> {
    let clean = token.trim().trim_end_matches([',', ';', ')', ']']);
    if clean.is_empty() || clean.contains('?') {
        return None;
    }
    let parts: Vec<&str> = clean.split(':').collect();
    match parts.as_slice() {
        [m, s] => {
            let mins: u64 = m.parse().ok()?;
            let secs: f64 = s.parse().ok()?;
            if secs.is_finite() && secs >= 0.0 {
                Some(mins.saturating_mul(60).saturating_add(secs.round() as u64))
            } else {
                None
            }
        }
        [h, m, s] => {
            let hours: u64 = h.parse().ok()?;
            let mins: u64 = m.parse().ok()?;
            let secs: f64 = s.parse().ok()?;
            if secs.is_finite() && secs >= 0.0 {
                Some(
                    hours
                        .saturating_mul(3600)
                        .saturating_add(mins.saturating_mul(60))
                        .saturating_add(secs.round() as u64),
                )
            } else {
                None
            }
        }
        _ => None,
    }
}

fn parse_ytd_progress(line: &str) -> Option<ToolProgressUpdate> {
    let rest = line.trim().strip_prefix("[YTD_PROGRESS]")?.trim();
    let mut parts = rest.splitn(3, '|');
    let pct_tok = parts.next()?.trim();
    let eta_tok = parts.next()?.trim();
    let label_tok = parts.next().map(str::trim).filter(|s| !s.is_empty());

    let percent = if pct_tok.is_empty() || pct_tok == "-" {
        None
    } else {
        pct_tok
            .parse::<f64>()
            .ok()
            .filter(|v| v.is_finite())
            .map(|v| v.clamp(0.0, 100.0))
    };

    let eta_secs = if eta_tok.is_empty() || eta_tok == "-" {
        None
    } else {
        eta_tok.parse::<u64>().ok()
    };

    Some(ToolProgressUpdate {
        percent,
        label: label_tok.map(str::to_string),
        eta_secs,
    })
}

fn parse_tqdm_progress(line: &str) -> Option<ToolProgressUpdate> {
    let trimmed = line.trim();
    let bar_idx = trimmed.find("%|")?;
    let before = trimmed[..bar_idx].trim_end();
    let num_start = before
        .rfind(|c: char| !(c.is_ascii_digit() || c == '.'))
        .map(|i| i + 1)
        .unwrap_or(0);
    let pct: f64 = before[num_start..].parse().ok()?;
    if !pct.is_finite() {
        return None;
    }

    let prefix = before[..num_start]
        .trim()
        .trim_end_matches(':')
        .trim();
    let label = if !prefix.is_empty() && prefix.len() <= 60 {
        Some(format!("{prefix}…"))
    } else {
        None
    };

    // tqdm suffix looks like: [00:32<00:39, 3.85seconds/s]
    let after_bar = &trimmed[bar_idx + 2..];
    let eta_secs = after_bar.rfind('[').and_then(|bracket_idx| {
        let inside = &after_bar[bracket_idx + 1..];
        let lt_idx = inside.find('<')?;
        let eta_part = &inside[lt_idx + 1..];
        let token = eta_part.split([',', ']', ' ']).next()?;
        parse_clock_seconds(token)
    });

    Some(ToolProgressUpdate {
        percent: Some(pct.clamp(0.0, 100.0)),
        label,
        eta_secs,
    })
}

fn parse_ytdlp_download(line: &str) -> Option<(f64, Option<u64>)> {
    let trimmed = line.trim();
    if !trimmed.starts_with("[download]") {
        return None;
    }
    let after = trimmed["[download]".len()..].trim_start();
    let pct_idx = after.find('%')?;
    let num_str = after[..pct_idx].trim();
    let val: f64 = num_str.parse().ok()?;
    if !val.is_finite() {
        return None;
    }
    let eta_secs = after.find("ETA ").and_then(|eta_idx| {
        let token = after[eta_idx + 4..].split_whitespace().next()?;
        parse_clock_seconds(token)
    });
    Some((val.clamp(0.0, 100.0), eta_secs))
}

fn parse_progress_from_line(
    line: &str,
    ffmpeg_duration_secs: &mut Option<f64>,
) -> Option<ToolProgressUpdate> {
    let trimmed = line.trim();
    if trimmed.is_empty() {
        return None;
    }

    if let Some(update) = parse_ytd_progress(trimmed) {
        return Some(update);
    }

    if let Some((pct, eta_secs)) = parse_ytdlp_download(trimmed) {
        return Some(ToolProgressUpdate {
            percent: Some(pct),
            label: Some("Downloading…".to_string()),
            eta_secs,
        });
    }

    if trimmed.starts_with("[download] Destination:") {
        return Some(ToolProgressUpdate {
            percent: Some(0.0),
            label: Some("Downloading…".to_string()),
            eta_secs: None,
        });
    }
    if trimmed.starts_with("[ExtractAudio]") {
        return Some(ToolProgressUpdate {
            percent: None,
            label: Some("Extracting audio…".to_string()),
            eta_secs: None,
        });
    }
    if trimmed.starts_with("[Merger]") {
        return Some(ToolProgressUpdate {
            percent: None,
            label: Some("Merging video & audio…".to_string()),
            eta_secs: None,
        });
    }
    if trimmed.starts_with("[SubtitlesConvertor]") || trimmed.starts_with("[EmbedSubtitle]") {
        return Some(ToolProgressUpdate {
            percent: None,
            label: Some("Processing subtitles…".to_string()),
            eta_secs: None,
        });
    }
    if trimmed.starts_with("[Metadata]") || trimmed.starts_with("[EmbedThumbnail]") {
        return Some(ToolProgressUpdate {
            percent: None,
            label: Some("Embedding metadata…".to_string()),
            eta_secs: None,
        });
    }

    if let Some(dur) = parse_ffmpeg_duration(trimmed) {
        if dur > 0.0 {
            *ffmpeg_duration_secs = Some(dur);
        }
    }

    if let Some((cur, short_time)) = parse_ffmpeg_time(trimmed) {
        if let Some(dur) = *ffmpeg_duration_secs {
            if dur > 0.0 {
                let pct = ((cur / dur) * 100.0).clamp(0.0, 100.0);
                return Some(ToolProgressUpdate {
                    percent: Some(pct),
                    label: Some("Processing media…".to_string()),
                    eta_secs: None,
                });
            }
        }
        return Some(ToolProgressUpdate {
            percent: None,
            label: Some(format!("Processing media ({short_time})…")),
            eta_secs: None,
        });
    }

    if let Some(update) = parse_tqdm_progress(trimmed) {
        return Some(update);
    }

    None
}

fn is_intermediate_progress_line(line: &str) -> bool {
    let trimmed = line.trim();
    if trimmed.starts_with("[YTD_PROGRESS]") {
        return true;
    }
    if let Some((pct, _)) = parse_ytdlp_download(trimmed) {
        return pct < 100.0;
    }
    if let Some(update) = parse_tqdm_progress(trimmed) {
        return update.percent.map_or(false, |p| p < 100.0);
    }
    false
}

async fn read_stream_with_progress<R: AsyncRead + Unpin>(
    mut reader: R,
    progress_tx: Option<mpsc::UnboundedSender<ToolProgressUpdate>>,
    ffmpeg_duration: Arc<Mutex<Option<f64>>>,
    last_activity_ms: Arc<AtomicU64>,
    started: Instant,
) -> String {
    let mut buf = [0u8; 4096];
    let mut pending = Vec::<u8>::new();
    let mut collected = String::new();
    let mut last_sent: Option<(Option<i32>, Option<u64>, Option<String>)> = None;

    let mut process_line = async |raw_line: &[u8]| {
        let line = String::from_utf8_lossy(raw_line);
        if let Some(ref tx) = progress_tx {
            let mut dur = ffmpeg_duration.lock().await;
            if let Some(update) = parse_progress_from_line(&line, &mut dur) {
                let key = (
                    update.percent.map(|p| p.round() as i32),
                    update.eta_secs,
                    update.label.clone(),
                );
                if last_sent.as_ref() != Some(&key) {
                    last_sent = Some(key);
                    let _ = tx.send(update);
                }
            }
        }
        if !is_intermediate_progress_line(&line) {
            if !collected.is_empty() {
                collected.push('\n');
            }
            collected.push_str(line.trim_end());
        }
    };

    loop {
        match reader.read(&mut buf).await {
            Ok(0) => break,
            Ok(n) => {
                last_activity_ms.store(started.elapsed().as_millis() as u64, Ordering::Relaxed);
                for &b in &buf[..n] {
                    if b == b'\n' || b == b'\r' {
                        if !pending.is_empty() {
                            process_line(&pending).await;
                            pending.clear();
                        }
                    } else {
                        pending.push(b);
                    }
                }
            }
            Err(_) => break,
        }
    }

    if !pending.is_empty() {
        process_line(&pending).await;
    }

    collected
}

async fn run_with_inactivity_timeout<F, T>(
    fut: F,
    last_activity_ms: Arc<AtomicU64>,
    started: Instant,
    inactivity_timeout_secs: u64,
    timeout_err: String,
) -> Result<T, String>
where
    F: std::future::Future<Output = Result<T, String>>,
{
    let timeout_ms = inactivity_timeout_secs.saturating_mul(1000);
    let stall_fut = async {
        loop {
            tokio::time::sleep(Duration::from_secs(2)).await;
            let elapsed_ms = started.elapsed().as_millis() as u64;
            let last_ms = last_activity_ms.load(Ordering::Relaxed);
            if elapsed_ms.saturating_sub(last_ms) >= timeout_ms {
                break;
            }
        }
    };

    tokio::select! {
        res = fut => res,
        _ = stall_fut => Err(timeout_err),
    }
}

fn strip_simple_tags(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut in_tag = false;
    for ch in input.chars() {
        match ch {
            '<' => in_tag = true,
            '>' => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out
}

/// Compacts `.srt` / `.vtt` subtitle files by removing cue numbers, inline tags,
/// and consecutive duplicate lines (very common in YouTube auto-captions), while
/// preserving periodic `[HH:MM:SS]` timestamps for reference.
fn compact_subtitle_transcript(raw: &str) -> Option<String> {
    let mut out_lines: Vec<String> = Vec::new();
    let mut last_text = String::new();
    let mut last_emitted_ts_secs: Option<f64> = None;
    let mut current_ts: Option<(f64, String)> = None;

    for raw_line in raw.lines() {
        let trimmed = raw_line.trim().trim_start_matches('\u{feff}');
        if trimmed.is_empty() {
            continue;
        }
        // Skip VTT headers & numeric SRT cue indices
        if trimmed == "WEBVTT"
            || trimmed.starts_with("Kind:")
            || trimmed.starts_with("Language:")
            || trimmed.chars().all(|c| c.is_ascii_digit())
        {
            continue;
        }
        // Detect timestamp lines: `00:00:01,429 --> 00:00:05,829` or `00:00:01.429 --> ...`
        if trimmed.contains("-->") {
            if let Some(start_token) = trimmed.split("-->").next() {
                let normalized = start_token.trim().replace(',', ".");
                if let Some(secs) = parse_hms_seconds(&normalized) {
                    let short = normalized.split('.').next().unwrap_or(&normalized).to_string();
                    current_ts = Some((secs, short));
                }
            }
            continue;
        }

        let cleaned = strip_simple_tags(trimmed);
        let collapsed = cleaned.split_whitespace().collect::<Vec<_>>().join(" ");
        if collapsed.is_empty() {
            continue;
        }

        // Skip exact duplicates or lines already included at the end of the previous line
        if collapsed == last_text || last_text.ends_with(&collapsed) {
            continue;
        }
        // If the new line extends the previous line, replace the last emitted line
        if !last_text.is_empty() && collapsed.starts_with(&last_text) {
            if let Some(prev) = out_lines.last_mut() {
                if let Some(prefix_end) = prev.find("] ") {
                    let prefix = prev[..prefix_end + 2].to_string();
                    *prev = format!("{prefix}{collapsed}");
                } else {
                    *prev = collapsed.clone();
                }
                last_text = collapsed;
                continue;
            }
        }

        let ts_prefix = match (&current_ts, last_emitted_ts_secs) {
            (Some((secs, short)), None) => {
                last_emitted_ts_secs = Some(*secs);
                format!("[{short}] ")
            }
            (Some((secs, short)), Some(prev_secs)) if *secs - prev_secs >= 15.0 => {
                last_emitted_ts_secs = Some(*secs);
                format!("[{short}] ")
            }
            _ => String::new(),
        };

        out_lines.push(format!("{ts_prefix}{collapsed}"));
        last_text = collapsed;
    }

    if out_lines.is_empty() {
        None
    } else {
        Some(out_lines.join("\n"))
    }
}

pub async fn execute_workspace_tool(
    name: &str,
    args: &Map<String, Value>,
    ctx: &ToolContext<'_>,
    progress_tx: Option<mpsc::UnboundedSender<ToolProgressUpdate>>,
) -> Result<String, String> {
    let workspace_root = ctx.workspace_root;
    let conv_dir = ctx.conversation_dir;
    match name {
        "list_directory" => {
            let rel = args.get("path").and_then(Value::as_str).unwrap_or(".");
            let scope = args.get("scope").and_then(Value::as_str);
            let target =
                workspace::resolve_read_path(workspace_root, conv_dir, rel, scope, true)?;
            if !target.exists() {
                if target == conv_dir {
                    return Ok(
                        "Current conversation folder is empty (no files created in this chat yet)."
                            .to_string(),
                    );
                }
                return Err(format!("Directory does not exist: '{rel}'"));
            }
            if !target.is_dir() {
                return Err(format!("Path is not a directory: '{rel}'"));
            }

            let mut entries = tokio::fs::read_dir(&target)
                .await
                .map_err(|e| format!("Failed to read directory '{rel}': {e}"))?;

            let mut items: Vec<String> = Vec::new();
            while let Some(entry) = entries
                .next_entry()
                .await
                .map_err(|e| format!("Failed to iterate directory '{rel}': {e}"))?
            {
                let file_name = entry.file_name().to_string_lossy().to_string();
                let meta = entry.metadata().await.ok();
                if let Some(m) = meta {
                    if m.is_dir() {
                        items.push(format!("[DIR]  {file_name}/"));
                    } else {
                        items.push(format!("[FILE] {file_name} ({} bytes)", m.len()));
                    }
                } else {
                    items.push(file_name);
                }
            }
            items.sort();
            if items.is_empty() {
                Ok(format!("Directory '{rel}' is empty."))
            } else {
                Ok(items.join("\n"))
            }
        }

        "read_file" => {
            let rel = get_str(args, "path")?;
            let scope = args.get("scope").and_then(Value::as_str);
            let target =
                workspace::resolve_read_path(workspace_root, conv_dir, rel, scope, true)?;
            if !target.exists() {
                return Err(format!("File does not exist: '{rel}'"));
            }
            if !target.is_file() {
                return Err(format!("Path is not a file: '{rel}'"));
            }

            let bytes = tokio::fs::read(&target)
                .await
                .map_err(|e| format!("Failed to read file '{rel}': {e}"))?;

            let truncated = bytes.len() > MAX_READ_BYTES;
            let slice = if truncated {
                &bytes[..MAX_READ_BYTES]
            } else {
                &bytes[..]
            };
            let text = String::from_utf8_lossy(slice).to_string();

            let start_line = args.get("start_line").and_then(Value::as_u64);
            let end_line = args.get("end_line").and_then(Value::as_u64);

            let ext = target
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.to_ascii_lowercase())
                .unwrap_or_default();

            let mut output = if start_line.is_some() || end_line.is_some() {
                let start = start_line.unwrap_or(1).max(1) as usize;
                let end = end_line.map(|e| e as usize);
                text.lines()
                    .enumerate()
                    .filter(|(idx, _)| {
                        let line_no = idx + 1;
                        line_no >= start && end.map_or(true, |e| line_no <= e)
                    })
                    .map(|(idx, line)| format!("{}: {line}", idx + 1))
                    .collect::<Vec<_>>()
                    .join("\n")
            } else if matches!(ext.as_str(), "srt" | "vtt") {
                if let Some(compacted) = compact_subtitle_transcript(&text) {
                    format!(
                        "[Compacted subtitle transcript ({} bytes -> {} bytes); pass start_line/end_line if you need raw SRT lines]\n\n{compacted}",
                        text.len(),
                        compacted.len()
                    )
                } else {
                    text
                }
            } else {
                text
            };

            if truncated {
                output.push_str("\n\n[Truncated at 200 KB]");
            }
            Ok(output)
        }

        "write_file" => {
            let rel = get_str(args, "path")?;
            let content = get_str(args, "content")?;
            let target = workspace::resolve_write_path(conv_dir, rel)?;
            workspace::ensure_conversation_dir(conv_dir)?;

            if let Some(parent) = target.parent() {
                tokio::fs::create_dir_all(parent)
                    .await
                    .map_err(|e| format!("Failed to create parent directories for '{rel}': {e}"))?;
            }

            tokio::fs::write(&target, content.as_bytes())
                .await
                .map_err(|e| format!("Failed to write file '{rel}': {e}"))?;

            Ok(format!(
                "Successfully wrote {} bytes to '{rel}'.",
                content.len()
            ))
        }

        "delete_file" => {
            let rel = get_str(args, "path")?;
            let target = workspace::resolve_write_path(conv_dir, rel)?;
            if target == conv_dir {
                return Err("Refusing to delete the conversation root directory.".to_string());
            }
            if !target.exists() {
                return Err(format!("Path does not exist: '{rel}'"));
            }

            if target.is_dir() {
                tokio::fs::remove_dir(&target)
                    .await
                    .map_err(|e| format!("Failed to remove directory '{rel}': {e}"))?;
                Ok(format!("Deleted empty directory '{rel}'."))
            } else {
                tokio::fs::remove_file(&target)
                    .await
                    .map_err(|e| format!("Failed to delete file '{rel}': {e}"))?;
                Ok(format!("Deleted file '{rel}'."))
            }
        }

        "download_file" => {
            let url = get_str(args, "url")?.trim();
            let rel = get_str(args, "path")?;
            if !(url.starts_with("http://") || url.starts_with("https://")) {
                return Err("Only http:// and https:// URLs are allowed.".to_string());
            }

            let target = workspace::resolve_write_path(conv_dir, rel)?;
            workspace::ensure_conversation_dir(conv_dir)?;
            if let Some(parent) = target.parent() {
                tokio::fs::create_dir_all(parent)
                    .await
                    .map_err(|e| format!("Failed to create parent directories for '{rel}': {e}"))?;
            }

            let client = reqwest::Client::builder()
                .timeout(Duration::from_secs(120))
                .build()
                .map_err(|e| format!("Failed to build HTTP client: {e}"))?;

            let resp = client
                .get(url)
                .send()
                .await
                .map_err(|e| format!("Failed to download '{url}': {e}"))?;

            if !resp.status().is_success() {
                return Err(format!(
                    "Download failed with HTTP status {} for '{url}'",
                    resp.status()
                ));
            }

            let content_length = resp.content_length();
            let mut file = tokio::fs::File::create(&target)
                .await
                .map_err(|e| format!("Failed to create destination file '{rel}': {e}"))?;

            let mut total: usize = 0;
            let mut last_pct: i32 = -1;
            let dl_started = Instant::now();
            let mut stream = resp.bytes_stream();
            while let Some(chunk) = stream.next().await {
                let bytes = chunk.map_err(|e| format!("Error reading download stream: {e}"))?;
                total += bytes.len();
                if total > MAX_DOWNLOAD_BYTES {
                    drop(file);
                    let _ = tokio::fs::remove_file(&target).await;
                    return Err("Download aborted: file exceeded 100 MB limit.".to_string());
                }
                file.write_all(&bytes)
                    .await
                    .map_err(|e| format!("Failed writing downloaded bytes to '{rel}': {e}"))?;
                if let (Some(tx), Some(expected)) = (&progress_tx, content_length) {
                    if expected > 0 {
                        let pct = ((total as f64 / expected as f64) * 100.0).clamp(0.0, 100.0);
                        let rounded = pct.round() as i32;
                        if rounded != last_pct {
                            last_pct = rounded;
                            let elapsed = dl_started.elapsed().as_secs_f64();
                            let eta_secs = if elapsed >= 1.0 && total > 0 && (total as u64) < expected {
                                let remaining = (expected as f64) - (total as f64);
                                let rate = (total as f64) / elapsed;
                                if rate > 0.0 {
                                    Some((remaining / rate).round() as u64)
                                } else {
                                    None
                                }
                            } else {
                                None
                            };
                            let _ = tx.send(ToolProgressUpdate {
                                percent: Some(pct),
                                label: Some("Downloading file…".to_string()),
                                eta_secs,
                            });
                        }
                    }
                }
            }
            file.flush()
                .await
                .map_err(|e| format!("Failed flushing '{rel}': {e}"))?;

            Ok(format!("Downloaded {total} bytes from '{url}' to '{rel}'."))
        }

        "run_powershell" => {
            let command = get_str(args, "command")?;
            let timeout_secs = ctx.powershell_timeout_secs.clamp(5, 3600);
            let augmented_path = build_augmented_path(ctx.bin_dir, ctx.voxcpm_scripts_dir);
            workspace::ensure_conversation_dir(conv_dir)?;
            let mut cmd = Command::new("powershell");
            cmd.args(["-NoProfile", "-NonInteractive", "-Command", command])
                .current_dir(conv_dir)
                .env("PATH", augmented_path)
                .env("YTD_BIN_DIR", ctx.bin_dir)
                .env("YTD_SKILLS_DIR", ctx.app_skills_dir)
                .env("YTD_WORKSPACE_DIR", workspace_root)
                .env("YTD_CHAT_DIR", conv_dir)
                .env("PYTHONUNBUFFERED", "1")
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true);
            if let Some(models_dir) = ctx.voxcpm_models_dir {
                cmd.env("HF_HOME", models_dir);
            }
            if let Some(model_id) = ctx.voxcpm_model_id {
                cmd.env("YTD_VOXCPM_MODEL", model_id);
            }
            if let Some(wx_py) = ctx.whisperx_python {
                cmd.env("YTD_WHISPERX_PYTHON", wx_py);
            }
            if let Some(wx_models) = ctx.whisperx_models_dir {
                cmd.env("YTD_WHISPERX_MODELS_DIR", wx_models);
            }
            if let Some(wx_model) = ctx.whisperx_model_id {
                cmd.env("YTD_WHISPERX_MODEL", wx_model);
            }
            if let Some(tok) = ctx.hf_token {
                if !tok.trim().is_empty() {
                    cmd.env("HF_TOKEN", tok.trim());
                }
            }
            #[cfg(target_os = "windows")]
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
            let mut child = cmd
                .spawn()
                .map_err(|e| format!("Failed to execute PowerShell: {e}"))?;

            let stdout_pipe = child
                .stdout
                .take()
                .ok_or_else(|| "Failed to capture PowerShell stdout.".to_string())?;
            let stderr_pipe = child
                .stderr
                .take()
                .ok_or_else(|| "Failed to capture PowerShell stderr.".to_string())?;

            let ffmpeg_duration = Arc::new(Mutex::new(None));
            let started = Instant::now();
            let last_activity_ms = Arc::new(AtomicU64::new(0));
            let stdout_fut = read_stream_with_progress(
                stdout_pipe,
                progress_tx.clone(),
                ffmpeg_duration.clone(),
                last_activity_ms.clone(),
                started,
            );
            let stderr_fut = read_stream_with_progress(
                stderr_pipe,
                progress_tx,
                ffmpeg_duration,
                last_activity_ms.clone(),
                started,
            );

            let run_fut = async {
                let (stdout, stderr, status_res) =
                    tokio::join!(stdout_fut, stderr_fut, child.wait());
                let status =
                    status_res.map_err(|e| format!("Failed waiting for PowerShell: {e}"))?;
                Ok::<_, String>((stdout, stderr, status))
            };

            let (stdout, stderr, status) = run_with_inactivity_timeout(
                run_fut,
                last_activity_ms,
                started,
                timeout_secs,
                format!("PowerShell command timed out after {timeout_secs} seconds of inactivity."),
            )
            .await?;

            let code = status.code().unwrap_or(-1);

            let mut result = format!("Exit code: {code}");
            if !stdout.trim().is_empty() {
                result.push_str("\n\n--- STDOUT ---\n");
                result.push_str(stdout.trim_end());
            }
            if !stderr.trim().is_empty() {
                result.push_str("\n\n--- STDERR ---\n");
                result.push_str(stderr.trim_end());
            }

            if result.chars().count() > MAX_SHELL_OUTPUT_CHARS {
                let truncated: String = result.chars().take(MAX_SHELL_OUTPUT_CHARS).collect();
                result = format!("{truncated}\n\n[Output truncated]");
            }

            Ok(result)
        }

        "generate_speech" => {
            let text = get_str(args, "text")?.trim();
            if text.is_empty() {
                return Err("Argument 'text' cannot be empty.".to_string());
            }
            let output_rel = get_str(args, "output_path")?.trim();
            let control = args
                .get("control")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let ref_audio_rel = args
                .get("reference_audio")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());
            let ref_text = args
                .get("reference_text")
                .and_then(Value::as_str)
                .map(str::trim)
                .filter(|s| !s.is_empty());

            let Some(scripts_dir) = ctx.voxcpm_scripts_dir else {
                return Err(
                    "VoxCPM add-in is not installed. Please ask the user to open Settings -> Add-ins and install VoxCPM first."
                        .to_string(),
                );
            };
            #[cfg(target_os = "windows")]
            let voxcpm_exe = scripts_dir.join("voxcpm.exe");
            #[cfg(not(target_os = "windows"))]
            let voxcpm_exe = scripts_dir.join("voxcpm");

            if !voxcpm_exe.is_file() {
                return Err(
                    "VoxCPM add-in is not installed. Please ask the user to open Settings -> Add-ins and install VoxCPM first."
                        .to_string(),
                );
            }

            let out_target = workspace::resolve_write_path(conv_dir, output_rel)?;
            workspace::ensure_conversation_dir(conv_dir)?;
            if let Some(parent) = out_target.parent() {
                tokio::fs::create_dir_all(parent)
                    .await
                    .map_err(|e| format!("Failed to create output directory for '{output_rel}': {e}"))?;
            }

            let mut cli_args: Vec<String> = Vec::new();
            if let Some(ref_rel) = ref_audio_rel {
                let ref_target =
                    workspace::resolve_read_path(workspace_root, conv_dir, ref_rel, None, true)?;
                if !ref_target.is_file() {
                    return Err(format!("Reference audio file does not exist: '{ref_rel}'"));
                }
                cli_args.push("clone".to_string());
                cli_args.push("--text".to_string());
                cli_args.push(text.to_string());
                cli_args.push("--prompt-audio".to_string());
                cli_args.push(ref_target.to_string_lossy().to_string());
                if let Some(rt) = ref_text {
                    cli_args.push("--prompt-text".to_string());
                    cli_args.push(rt.to_string());
                }
                if let Some(ctrl) = control {
                    cli_args.push("--control".to_string());
                    cli_args.push(ctrl.to_string());
                }
            } else {
                cli_args.push("design".to_string());
                cli_args.push("--text".to_string());
                cli_args.push(text.to_string());
                if let Some(ctrl) = control {
                    cli_args.push("--control".to_string());
                    cli_args.push(ctrl.to_string());
                }
            }

            if let Some(model_id) = ctx.voxcpm_model_id {
                if !model_id.trim().is_empty() {
                    cli_args.push("--hf-model-id".to_string());
                    cli_args.push(model_id.to_string());
                }
            }
            cli_args.push("--output".to_string());
            cli_args.push(out_target.to_string_lossy().to_string());
            cli_args.push("--device".to_string());
            cli_args.push("cuda".to_string());
            cli_args.push("--no-optimize".to_string());

            if let Some(ref tx) = progress_tx {
                let _ = tx.send(ToolProgressUpdate {
                    percent: None,
                    label: Some("Generating speech with VoxCPM…".to_string()),
                    eta_secs: None,
                });
            }

            let augmented_path = build_augmented_path(ctx.bin_dir, ctx.voxcpm_scripts_dir);
            let timeout_secs = ctx.powershell_timeout_secs.max(600).clamp(60, 3600);

            let mut cmd = Command::new(&voxcpm_exe);
            cmd.args(&cli_args)
                .current_dir(conv_dir)
                .env("PATH", augmented_path)
                .env("PYTHONUNBUFFERED", "1")
                .env("HF_HUB_DISABLE_TELEMETRY", "1")
                .stdin(Stdio::null())
                .stdout(Stdio::piped())
                .stderr(Stdio::piped())
                .kill_on_drop(true);
            if let Some(models_dir) = ctx.voxcpm_models_dir {
                cmd.env("HF_HOME", models_dir);
            }
            #[cfg(target_os = "windows")]
            cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW

            let mut child = cmd
                .spawn()
                .map_err(|e| format!("Failed to start VoxCPM: {e}"))?;

            let stdout_pipe = child
                .stdout
                .take()
                .ok_or_else(|| "Failed to capture VoxCPM stdout.".to_string())?;
            let stderr_pipe = child
                .stderr
                .take()
                .ok_or_else(|| "Failed to capture VoxCPM stderr.".to_string())?;

            let dummy_dur = Arc::new(Mutex::new(None));
            let started = Instant::now();
            let last_activity_ms = Arc::new(AtomicU64::new(0));
            let stdout_fut = read_stream_with_progress(
                stdout_pipe,
                progress_tx.clone(),
                dummy_dur.clone(),
                last_activity_ms.clone(),
                started,
            );
            let stderr_fut = read_stream_with_progress(
                stderr_pipe,
                progress_tx,
                dummy_dur,
                last_activity_ms.clone(),
                started,
            );

            let run_fut = async {
                let (stdout, stderr, status_res) =
                    tokio::join!(stdout_fut, stderr_fut, child.wait());
                let status =
                    status_res.map_err(|e| format!("Failed waiting for VoxCPM: {e}"))?;
                Ok::<_, String>((stdout, stderr, status))
            };

            let (stdout, stderr, status) = run_with_inactivity_timeout(
                run_fut,
                last_activity_ms,
                started,
                timeout_secs,
                format!("VoxCPM speech generation timed out after {timeout_secs} seconds of inactivity."),
            )
            .await?;

            if !status.success() {
                let code = status.code().unwrap_or(-1);
                let mut err_msg = format!("VoxCPM exited with code {code}.");
                if !stderr.trim().is_empty() {
                    err_msg.push_str("\n\n--- STDERR ---\n");
                    err_msg.push_str(stderr.trim_end());
                }
                if !stdout.trim().is_empty() {
                    err_msg.push_str("\n\n--- STDOUT ---\n");
                    err_msg.push_str(stdout.trim_end());
                }
                if err_msg.chars().count() > MAX_SHELL_OUTPUT_CHARS {
                    let truncated: String = err_msg.chars().take(MAX_SHELL_OUTPUT_CHARS).collect();
                    err_msg = format!("{truncated}\n\n[Output truncated]");
                }
                return Err(err_msg);
            }

            let size_bytes = tokio::fs::metadata(&out_target)
                .await
                .map(|m| m.len())
                .unwrap_or(0);
            Ok(format!(
                "Generated speech audio at '{output_rel}' ({size_bytes} bytes)."
            ))
        }

        "load_skill" => {
            let skill_name = get_str(args, "name")?;
            skills::load_skill_content(ctx.app_skills_dir, workspace_root, skill_name)
        }

        other => Err(format!("Unknown tool: '{other}'")),
    }
}
