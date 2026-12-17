use crate::db::ChatMessage;
use crate::settings::AppSettings;
use crate::skills;
use crate::tools::{self, ToolApprovalState, ToolContext};
use futures::StreamExt;
use rig_core::Model;
use rig_core::completion::{
    AssistantContent, AssistantMessage, CompletionRequest, CompletionResponse, Message,
};
use rig_core::error::ProviderError;
use rig_core::message::{ToolCall, ToolResult, ToolResultContent};
use rig_core::operation::Completion;
use rig_core::providers::deepseek;
use rig_core::providers::gemini::{GeminiConfig, completion::GenerateContent};
use rig_core::providers::openai::{OpenAIConfig, wire::Chat as OpenAIChat};
use rig_core::streaming::{Item, StreamEvent, Streamed};
use serde::Serialize;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::{Mutex, mpsc, oneshot};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "event", content = "data", rename_all = "camelCase")]
pub enum StreamChunk {
    Delta {
        text: String,
    },
    ToolCall {
        id: String,
        name: String,
        arguments: String,
    },
    ToolProgress {
        id: String,
        name: String,
        percent: Option<f64>,
        label: Option<String>,
        #[serde(rename = "etaSecs")]
        eta_secs: Option<u64>,
    },
    ToolResult {
        id: String,
        name: String,
        output: String,
        #[serde(rename = "isError")]
        is_error: bool,
    },
    ApprovalRequest {
        id: String,
        tool: String,
        command: String,
        workspace: String,
    },
    Done {
        #[serde(rename = "fullText")]
        full_text: String,
        cancelled: bool,
    },
    Error {
        message: String,
    },
}

#[derive(Default)]
pub struct GenerationState {
    cancel_tx: Mutex<Option<oneshot::Sender<()>>>,
}

impl GenerationState {
    pub async fn start(&self) -> oneshot::Receiver<()> {
        let (tx, rx) = oneshot::channel();
        let mut guard = self.cancel_tx.lock().await;
        if let Some(prev) = guard.take() {
            let _ = prev.send(());
        }
        *guard = Some(tx);
        rx
    }

    pub async fn cancel(&self) -> bool {
        let mut guard = self.cancel_tx.lock().await;
        if let Some(tx) = guard.take() {
            let _ = tx.send(());
            true
        } else {
            false
        }
    }

    pub async fn clear(&self) {
        let mut guard = self.cancel_tx.lock().await;
        *guard = None;
    }
}

enum ChatModel {
    OpenAI(Model<OpenAIChat>),
    Gemini(Model<GenerateContent>),
}

impl ChatModel {
    fn stream(&self, request: CompletionRequest) -> Result<Streamed<Completion>, ProviderError> {
        match self {
            ChatModel::OpenAI(model) => model.stream(request),
            ChatModel::Gemini(model) => model.stream(request),
        }
    }

    async fn call(&self, request: CompletionRequest) -> Result<CompletionResponse, ProviderError> {
        match self {
            ChatModel::OpenAI(model) => model.call(request).await,
            ChatModel::Gemini(model) => model.call(request).await,
        }
    }
}

fn is_gemini_url(url: &str) -> bool {
    url.to_ascii_lowercase()
        .contains("generativelanguage.googleapis.com")
}

fn is_deepseek_url(url: &str) -> bool {
    url.to_ascii_lowercase().contains("api.deepseek.com")
}

fn normalize_gemini_base_url(url: &str) -> String {
    let mut base = url.trim().trim_end_matches('/').to_string();
    for suffix in ["/openai", "/v1beta", "/v1"] {
        if base.len() >= suffix.len()
            && base[base.len() - suffix.len()..].eq_ignore_ascii_case(suffix)
        {
            base.truncate(base.len() - suffix.len());
            base = base.trim_end_matches('/').to_string();
        }
    }
    base
}

fn normalize_gemini_model_name(model_name: &str) -> &str {
    let trimmed = model_name.trim();
    trimmed
        .strip_prefix("models/")
        .or_else(|| trimmed.strip_prefix("MODELS/"))
        .unwrap_or(trimmed)
}

fn build_chat_model(settings: &AppSettings) -> Result<ChatModel, String> {
    let base_url = settings.llm_url.trim().trim_end_matches('/');
    if base_url.is_empty() {
        return Err("LLM URL is empty. Please configure it in Settings.".to_string());
    }

    let model_name = settings.model_name.trim();
    if model_name.is_empty() {
        return Err("Model name is empty. Please configure it in Settings.".to_string());
    }

    if is_gemini_url(base_url) {
        let api_key = settings.api_key.trim();
        if api_key.is_empty() {
            return Err(
                "API key is empty. Please configure your Gemini API key in Settings.".to_string(),
            );
        }
        let gemini_base = normalize_gemini_base_url(base_url);
        let gemini_model = normalize_gemini_model_name(model_name);
        let client = GeminiConfig::new(api_key.to_string())
            .with_base_url(gemini_base)
            .client();
        return Ok(ChatModel::Gemini(client.completion(gemini_model)));
    }

    if is_deepseek_url(base_url) {
        let api_key = settings.api_key.trim();
        if api_key.is_empty() {
            return Err(
                "API key is empty. Please configure your DeepSeek API key in Settings.".to_string(),
            );
        }
        let client = deepseek::new(api_key.to_string());
        return Ok(ChatModel::OpenAI(client.chat(model_name)));
    }

    let api_key = if settings.api_key.trim().is_empty() {
        "no-key".to_string()
    } else {
        settings.api_key.trim().to_string()
    };

    let client = OpenAIConfig::new(api_key).with_base_url(base_url).client();
    Ok(ChatModel::OpenAI(client.chat(model_name)))
}

const CORE_APP_PROMPT: &str = "You are YTD AI, a focused assistant for video/audio downloading, media processing, and local speech generation (yt-dlp, ffmpeg, and optional VoxCPM text-to-speech). Only answer questions and perform tasks related to downloading, inspecting, converting, editing, summarizing (via subtitles/transcripts), generating speech/voiceovers, or managing audio/video media (such as yt-dlp, ffmpeg, ffprobe, VoxCPM, subtitles, playlists, and workspace media files). Do not answer any questions not related to audio/video downloading, transforming, or speech generation; politely decline off-topic requests and remind the user what you can help with.";

fn build_system_prompt(
    settings: &AppSettings,
    workspace_root: &Path,
    conversation_dir: &Path,
    conversation_rel_dir: &str,
    app_skills_dir: &Path,
) -> String {
    let ws = workspace_root.display();
    let chat_dir = conversation_dir.display();
    let workspace_note = format!(
        "You have workspace tools (`list_directory`, `read_file`, `write_file`, `delete_file`, `download_file`, `run_powershell`, `generate_speech`, `load_skill`).\n\
         - **Current conversation folder (read/write)**: `{chat_dir}` (relative to workspace: `{conversation_rel_dir}`). All new downloads, scripts, subtitles, speech audio, and processed media MUST be written here using relative paths (e.g. `video.mp4`, `narration.wav`). `run_powershell` starts with this folder as its working directory.\n\
         - **Workspace root (read-only reference)**: `{ws}`. You may read or reference existing files from other conversation folders or the workspace root using `scope: \"workspace\"` or a `workspace:/...` path in `list_directory`, `read_file`, and `generate_speech` (`reference_audio`), or by reading from `$env:YTD_WORKSPACE_DIR` / relative `../` paths in `run_powershell` — but NEVER write, modify, or delete files outside the current conversation folder.\n\
         - Never attempt to access paths outside the workspace. When using `run_powershell`, prefer a single-line command per tool call rather than multi-line `if/else` blocks or `;`-chained scripts so safe commands can be allowlisted cleanly."
    );

    let discovered = skills::discover_skills(app_skills_dir, workspace_root);
    let skills_section = skills::format_skills_prompt_section(&discovered);

    let custom = settings.system_prompt.trim();
    let custom_section = if custom.is_empty() || custom == "You are a helpful AI assistant." {
        String::new()
    } else {
        format!("Additional user preferences (must still stay within the video downloading and media processing scope):\n{custom}")
    };

    let mut sections: Vec<&str> = vec![CORE_APP_PROMPT, &workspace_note];
    if !skills_section.is_empty() {
        sections.push(&skills_section);
    }
    if !custom_section.is_empty() {
        sections.push(&custom_section);
    }
    sections.join("\n\n")
}

pub async fn stream_chat_completion(
    settings: &AppSettings,
    history: &[ChatMessage],
    user_prompt: &str,
    workspace_root: &Path,
    conversation_dir: &Path,
    conversation_rel_dir: &str,
    app_skills_dir: &Path,
    bin_dir: &Path,
    voxcpm_scripts_dir: Option<&Path>,
    voxcpm_models_dir: Option<&Path>,
    voxcpm_model_id: Option<&str>,
    whisperx_python: Option<&Path>,
    whisperx_models_dir: Option<&Path>,
    whisperx_model_id: Option<&str>,
    approval_state: &ToolApprovalState,
    mut cancel_rx: oneshot::Receiver<()>,
    mut emit: impl FnMut(StreamChunk),
) -> Result<(String, bool), String> {
    let model = build_chat_model(settings)?;
    let tool_defs = tools::workspace_tool_definitions();
    let system_prompt = build_system_prompt(
        settings,
        workspace_root,
        conversation_dir,
        conversation_rel_dir,
        app_skills_dir,
    );
    let tool_ctx = ToolContext {
        workspace_root,
        conversation_dir,
        app_skills_dir,
        bin_dir,
        voxcpm_scripts_dir,
        voxcpm_models_dir,
        voxcpm_model_id,
        whisperx_python,
        whisperx_models_dir,
        whisperx_model_id,
        hf_token: (!settings.hf_token.trim().is_empty()).then_some(settings.hf_token.as_str()),
        powershell_timeout_secs: settings.powershell_timeout_secs,
    };

    let mut conversation: Vec<Arc<Message>> = Vec::with_capacity(history.len() + 4);
    conversation.push(Arc::new(Message::system(system_prompt)));

    for msg in history {
        if msg.content.trim().is_empty() {
            continue;
        }
        match msg.role.as_str() {
            "user" => conversation.push(Arc::new(Message::user(msg.content.clone()))),
            "assistant" => conversation.push(Arc::new(Message::assistant(msg.content.clone()))),
            _ => {}
        }
    }

    let mut full_text = String::new();
    let mut cancelled = false;
    let mut ran_any_tool = false;
    let mut pending_tool_results = false;
    let max_tool_rounds = settings.max_tool_rounds.clamp(1, 100);

    // First round prompt is the user's message; subsequent rounds append assistant tool calls + tool results
    let mut next_turn_message = Message::user(user_prompt.to_string());

    for round in 0..max_tool_rounds {
        pending_tool_results = false;
        let mut request = CompletionRequest::new(next_turn_message.clone());
        if !conversation.is_empty() {
            request = request.messages(conversation.clone());
        }
        request = request.tools(tool_defs.clone());

        let mut stream = model
            .stream(request)
            .map_err(|e| format!("Failed to start LLM stream: {e}"))?;

        let mut round_text = String::new();
        let mut assistant_blocks: Vec<AssistantContent> = Vec::new();
        let mut tool_calls: Vec<ToolCall> = Vec::new();

        if round > 0 && !full_text.is_empty() && !full_text.ends_with("\n\n") {
            let sep = if full_text.ends_with('\n') { "\n" } else { "\n\n" };
            full_text.push_str(sep);
            emit(StreamChunk::Delta {
                text: sep.to_string(),
            });
        }

        loop {
            tokio::select! {
                _ = &mut cancel_rx => {
                    cancelled = true;
                    break;
                }
                next_item = stream.next() => {
                    match next_item {
                        Some(Ok(Item::Event(StreamEvent::Text { text, .. }))) => {
                            if !text.is_empty() {
                                round_text.push_str(&text);
                                full_text.push_str(&text);
                                emit(StreamChunk::Delta { text });
                            }
                        }
                        Some(Ok(Item::Event(StreamEvent::End { content, .. }))) => {
                            match content {
                                AssistantContent::ToolCall(ref tc) => {
                                    tool_calls.push(tc.clone());
                                }
                                AssistantContent::Text(ref t) if round_text.is_empty() && !t.text.is_empty() => {
                                    round_text.push_str(&t.text);
                                    full_text.push_str(&t.text);
                                    emit(StreamChunk::Delta { text: t.text.clone() });
                                }
                                _ => {}
                            }
                            assistant_blocks.push(content);
                        }
                        Some(Ok(_)) => {}
                        Some(Err(e)) => {
                            return Err(format!("LLM stream error: {e}"));
                        }
                        None => break,
                    }
                }
            }
        }

        if cancelled || tool_calls.is_empty() {
            break;
        }

        ran_any_tool = true;

        // Persist the turn that just happened into our in-flight conversation history
        conversation.push(Arc::new(next_turn_message.clone()));
        if assistant_blocks.is_empty() && !round_text.is_empty() {
            assistant_blocks.push(AssistantContent::text(round_text));
        }
        conversation.push(Arc::new(Message::Assistant(AssistantMessage::new(
            assistant_blocks,
        ))));

        // Execute each requested tool call
        let mut tool_results: Vec<ToolResult> = Vec::with_capacity(tool_calls.len());

        for tc in tool_calls {
            let call_ui_id = Uuid::new_v4().to_string();
            let tool_name = tc.function.name.as_str().to_string();
            let args_json =
                serde_json::to_string_pretty(&tc.function.arguments).unwrap_or_else(|_| "{}".into());

            emit(StreamChunk::ToolCall {
                id: call_ui_id.clone(),
                name: tool_name.clone(),
                arguments: args_json,
            });

            // PowerShell approval policy check: always_allow | session_allow | allowlist | ask
            let mut approved = true;
            if tool_name == "run_powershell" {
                let cmd_preview = tc
                    .function
                    .arguments
                    .get("command")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();

                let allowlist_enabled = settings.powershell_approval_mode == "allowlist"
                    || approval_state.has_extra_allowlist().await;
                let auto_approved = settings.powershell_approval_mode == "always_allow"
                    || approval_state.is_session_allowed().await
                    || (allowlist_enabled
                        && approval_state
                            .is_allowlisted_with_extra(
                                &cmd_preview,
                                &settings.powershell_allowlist,
                            )
                            .await);

                if !auto_approved {
                    let approval_rx = approval_state.register(call_ui_id.clone()).await;
                    emit(StreamChunk::ApprovalRequest {
                        id: call_ui_id.clone(),
                        tool: tool_name.clone(),
                        command: cmd_preview,
                        workspace: conversation_dir.display().to_string(),
                    });

                    tokio::select! {
                        _ = &mut cancel_rx => {
                            cancelled = true;
                            approved = false;
                        }
                        res = approval_rx => {
                            approved = res.unwrap_or(false);
                        }
                    }

                    if cancelled {
                        break;
                    }
                }
            }

            let (output, is_error) = if !approved {
                (
                    "User denied execution of this PowerShell command.".to_string(),
                    true,
                )
            } else {
                let (progress_tx, mut progress_rx) = mpsc::unbounded_channel();
                let exec_fut = tools::execute_workspace_tool(
                    &tool_name,
                    &tc.function.arguments,
                    &tool_ctx,
                    Some(progress_tx),
                );
                tokio::pin!(exec_fut);

                let exec_result = loop {
                    tokio::select! {
                        _ = &mut cancel_rx => {
                            cancelled = true;
                            break None;
                        }
                        maybe_progress = progress_rx.recv() => {
                            if let Some(update) = maybe_progress {
                                emit(StreamChunk::ToolProgress {
                                    id: call_ui_id.clone(),
                                    name: tool_name.clone(),
                                    percent: update.percent,
                                    label: update.label,
                                    eta_secs: update.eta_secs,
                                });
                            }
                        }
                        res = &mut exec_fut => {
                            while let Ok(update) = progress_rx.try_recv() {
                                emit(StreamChunk::ToolProgress {
                                    id: call_ui_id.clone(),
                                    name: tool_name.clone(),
                                    percent: update.percent,
                                    label: update.label,
                                    eta_secs: update.eta_secs,
                                });
                            }
                            break Some(res);
                        }
                    }
                };

                match exec_result {
                    Some(Ok(out)) => (out, false),
                    Some(Err(err)) => (err, true),
                    None => break,
                }
            };

            emit(StreamChunk::ToolResult {
                id: call_ui_id,
                name: tool_name,
                output: output.clone(),
                is_error,
            });

            tool_results.push(ToolResult {
                call: tc.id,
                name: tc.function.name,
                content: vec![ToolResultContent::text(output)],
                is_error,
            });
        }

        if cancelled {
            break;
        }

        next_turn_message = Message::tool_results(tool_results);
        pending_tool_results = true;
    }

    // If tool rounds exhausted or the model finished tool calls with empty text,
    // run one final no-tools turn so the user always receives a written summary/response.
    if !cancelled && ran_any_tool && (pending_tool_results || full_text.trim().is_empty()) {
        if pending_tool_results {
            conversation.push(Arc::new(next_turn_message));
        }

        let final_turn_message = if pending_tool_results {
            Message::user(
                "Tool calling is now disabled because the maximum tool rounds limit was reached. Do NOT write or simulate any tool calls. Summarize what was completed so far, any errors encountered, and what remains to be done."
                    .to_string(),
            )
        } else {
            Message::user(
                "Please provide a clear final response to the user based on the tool results above. Do NOT write or simulate any tool calls."
                    .to_string(),
            )
        };

        let mut request = CompletionRequest::new(final_turn_message);
        if !conversation.is_empty() {
            request = request.messages(conversation);
        }

        let mut stream = model
            .stream(request)
            .map_err(|e| format!("Failed to start final LLM stream: {e}"))?;

        let mut round_text = String::new();
        loop {
            tokio::select! {
                _ = &mut cancel_rx => {
                    cancelled = true;
                    break;
                }
                next_item = stream.next() => {
                    match next_item {
                        Some(Ok(Item::Event(StreamEvent::Text { text, .. }))) => {
                            if !text.is_empty() {
                                round_text.push_str(&text);
                                full_text.push_str(&text);
                                emit(StreamChunk::Delta { text });
                            }
                        }
                        Some(Ok(Item::Event(StreamEvent::End { content, .. }))) => {
                            if let AssistantContent::Text(ref t) = content {
                                if round_text.is_empty() && !t.text.is_empty() {
                                    round_text.push_str(&t.text);
                                    full_text.push_str(&t.text);
                                    emit(StreamChunk::Delta { text: t.text.clone() });
                                }
                            }
                        }
                        Some(Ok(_)) => {}
                        Some(Err(e)) => {
                            return Err(format!("LLM stream error: {e}"));
                        }
                        None => break,
                    }
                }
            }
        }
    }

    Ok((full_text, cancelled))
}

pub async fn test_llm_connection(settings: &AppSettings) -> Result<String, String> {
    let model = build_chat_model(settings)?;

    let request = CompletionRequest::new(Message::user("Reply with only: OK"));
    let response = model
        .call(request)
        .await
        .map_err(|e| format!("Connection test failed: {e}"))?;

    let reply = response.text();
    let preview = reply.trim();
    if preview.is_empty() {
        Ok("Connected successfully (model responded).".to_string())
    } else {
        Ok(format!(
            "Connected successfully! Model replied: \"{preview}\""
        ))
    }
}

pub async fn list_available_models(llm_url: &str, api_key: &str) -> Result<Vec<String>, String> {
    let base_url = llm_url.trim().trim_end_matches('/');
    if base_url.is_empty() {
        return Err("LLM Base URL is empty. Please enter a URL first.".to_string());
    }

    let gemini = is_gemini_url(base_url);
    let trimmed_key = api_key.trim();
    if gemini && trimmed_key.is_empty() {
        return Err("API key is required to list Google Gemini models.".to_string());
    }

    let url = if gemini {
        let root = normalize_gemini_base_url(base_url);
        format!("{root}/v1beta/models?pageSize=1000")
    } else {
        format!("{base_url}/models")
    };

    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(15))
        .build()
        .map_err(|e| format!("Failed to create HTTP client: {e}"))?;

    let mut req = client.get(&url).header("Accept", "application/json");
    if gemini {
        req = req.header("x-goog-api-key", trimmed_key);
    } else if !trimmed_key.is_empty() {
        req = req.bearer_auth(trimmed_key);
    }

    let resp = req
        .send()
        .await
        .map_err(|e| format!("Failed to query {url}: {e}"))?;

    let status = resp.status();
    let body = resp
        .text()
        .await
        .map_err(|e| format!("Failed to read response from {url}: {e}"))?;

    if !status.is_success() {
        let snippet: String = body.trim().chars().take(200).collect();
        if snippet.is_empty() {
            return Err(format!("API returned HTTP {status} from {url}."));
        }
        return Err(format!("API returned HTTP {status}: {snippet}"));
    }

    let json: serde_json::Value = serde_json::from_str(&body)
        .map_err(|e| format!("Invalid JSON response from {url}: {e}"))?;

    let mut models: Vec<String> = Vec::new();
    let items = json
        .get("data")
        .and_then(|v| v.as_array())
        .or_else(|| json.get("models").and_then(|v| v.as_array()))
        .or_else(|| json.as_array());

    if let Some(arr) = items {
        for item in arr {
            let id = item
                .as_str()
                .or_else(|| item.get("id").and_then(|v| v.as_str()))
                .or_else(|| item.get("name").and_then(|v| v.as_str()));
            if let Some(id_str) = id {
                let cleaned = if gemini {
                    normalize_gemini_model_name(id_str)
                } else {
                    id_str.trim()
                };
                if !cleaned.is_empty() {
                    models.push(cleaned.to_string());
                }
            }
        }
    }

    models.sort_by(|a, b| a.to_lowercase().cmp(&b.to_lowercase()).then_with(|| a.cmp(b)));
    models.dedup();

    if models.is_empty() {
        return Err(format!("No models were returned by {url}."));
    }

    Ok(models)
}
