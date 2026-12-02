use crate::{skills, workspace};
use futures::StreamExt;
use rig_core::completion::ToolDefinition;
use rig_core::message::ToolName;
use serde_json::{Map, Value, json};
use std::collections::HashMap;
use std::path::Path;
use std::sync::Arc;
use std::time::Duration;
use tokio::io::AsyncWriteExt;
use tokio::process::Command;
use tokio::sync::{Mutex, oneshot};

const MAX_READ_BYTES: usize = 200_000;
const MAX_DOWNLOAD_BYTES: usize = 100 * 1024 * 1024; // 100 MB
const MAX_SHELL_OUTPUT_CHARS: usize = 24_000;

pub struct ToolContext<'a> {
    pub workspace_root: &'a Path,
    pub app_skills_dir: &'a Path,
    pub bin_dir: &'a Path,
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
            "List files and subdirectories inside a relative path in the user's workspace folder. Use '.' or '' for the workspace root.",
            json!({
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path inside the workspace (default: '.')."
                    }
                },
                "required": []
            }),
        ),
        tool_def(
            "read_file",
            "Read the UTF-8 text contents of a file inside the user's workspace folder.",
            json!({
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path to the file inside the workspace."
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
            "Create or overwrite a text file inside the user's workspace folder. Parent directories inside the workspace are created automatically.",
            json!({
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path to the file inside the workspace."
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
            "Delete a file or empty directory inside the user's workspace folder.",
            json!({
                "type": "object",
                "properties": {
                    "path": {
                        "type": "string",
                        "description": "Relative path to the file or empty directory inside the workspace."
                    }
                },
                "required": ["path"]
            }),
        ),
        tool_def(
            "download_file",
            "Download a file from an http:// or https:// URL and save it to a relative path inside the user's workspace folder.",
            json!({
                "type": "object",
                "properties": {
                    "url": {
                        "type": "string",
                        "description": "The http:// or https:// URL to download."
                    },
                    "path": {
                        "type": "string",
                        "description": "Relative destination file path inside the workspace (e.g. 'downloads/report.pdf')."
                    }
                },
                "required": ["url", "path"]
            }),
        ),
        tool_def(
            "run_powershell",
            "Run a PowerShell command with the working directory set to the user's workspace folder. Requires user confirmation before running.",
            json!({
                "type": "object",
                "properties": {
                    "command": {
                        "type": "string",
                        "description": "The PowerShell command to execute inside the workspace folder."
                    }
                },
                "required": ["command"]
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

fn build_augmented_path(bin_dir: &Path) -> std::ffi::OsString {
    let mut paths = vec![bin_dir.to_path_buf()];
    if let Some(existing) = std::env::var_os("PATH") {
        paths.extend(std::env::split_paths(&existing));
    }
    std::env::join_paths(paths).unwrap_or_else(|_| bin_dir.as_os_str().to_os_string())
}

pub async fn execute_workspace_tool(
    name: &str,
    args: &Map<String, Value>,
    ctx: &ToolContext<'_>,
) -> Result<String, String> {
    let workspace_root = ctx.workspace_root;
    match name {
        "list_directory" => {
            let rel = args.get("path").and_then(Value::as_str).unwrap_or(".");
            let target = workspace::resolve_safe_path(workspace_root, rel)?;
            if !target.exists() {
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
            let target = workspace::resolve_safe_path(workspace_root, rel)?;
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
            let target = workspace::resolve_safe_path(workspace_root, rel)?;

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
            let target = workspace::resolve_safe_path(workspace_root, rel)?;
            if target == workspace_root {
                return Err("Refusing to delete the workspace root directory.".to_string());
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

            let target = workspace::resolve_safe_path(workspace_root, rel)?;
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

            let mut file = tokio::fs::File::create(&target)
                .await
                .map_err(|e| format!("Failed to create destination file '{rel}': {e}"))?;

            let mut total: usize = 0;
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
            }
            file.flush()
                .await
                .map_err(|e| format!("Failed flushing '{rel}': {e}"))?;

            Ok(format!("Downloaded {total} bytes from '{url}' to '{rel}'."))
        }

        "run_powershell" => {
            let command = get_str(args, "command")?;
            let timeout_secs = ctx.powershell_timeout_secs.clamp(5, 3600);
            let augmented_path = build_augmented_path(ctx.bin_dir);
            let child = Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", command])
                .current_dir(workspace_root)
                .env("PATH", augmented_path)
                .env("YTD_BIN_DIR", ctx.bin_dir)
                .output();

            let output = tokio::time::timeout(Duration::from_secs(timeout_secs), child)
                .await
                .map_err(|_| {
                    format!("PowerShell command timed out after {timeout_secs} seconds.")
                })?
                .map_err(|e| format!("Failed to execute PowerShell: {e}"))?;

            let stdout = String::from_utf8_lossy(&output.stdout);
            let stderr = String::from_utf8_lossy(&output.stderr);
            let code = output.status.code().unwrap_or(-1);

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

        "load_skill" => {
            let skill_name = get_str(args, "name")?;
            skills::load_skill_content(ctx.app_skills_dir, workspace_root, skill_name)
        }

        other => Err(format!("Unknown tool: '{other}'")),
    }
}
