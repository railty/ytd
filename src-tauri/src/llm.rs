use crate::db::ChatMessage;
use crate::settings::AppSettings;
use crate::tools::{self, ToolApprovalState};
use futures::StreamExt;
use rig_core::completion::{
    AssistantContent, AssistantMessage, CompletionRequest, Message,
};
use rig_core::message::{ToolCall, ToolResult, ToolResultContent};
use rig_core::providers::openai::OpenAIConfig;
use rig_core::streaming::{Item, StreamEvent};
use serde::Serialize;
use std::path::Path;
use std::sync::Arc;
use tokio::sync::{Mutex, oneshot};
use uuid::Uuid;

const MAX_TOOL_ROUNDS: usize = 12;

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

fn build_openai_client(
    settings: &AppSettings,
) -> Result<rig_core::providers::openai::OpenAI, String> {
    let base_url = settings.llm_url.trim().trim_end_matches('/');
    if base_url.is_empty() {
        return Err("LLM URL is empty. Please configure it in Settings.".to_string());
    }

    let model_name = settings.model_name.trim();
    if model_name.is_empty() {
        return Err("Model name is empty. Please configure it in Settings.".to_string());
    }

    let api_key = if settings.api_key.trim().is_empty() {
        "no-key".to_string()
    } else {
        settings.api_key.trim().to_string()
    };

    Ok(OpenAIConfig::new(api_key).with_base_url(base_url).client())
}

fn build_system_prompt(settings: &AppSettings, workspace_root: &Path) -> String {
    let base = settings.system_prompt.trim();
    let ws = workspace_root.display();
    let workspace_note = format!(
        "You have workspace tools (`list_directory`, `read_file`, `write_file`, `delete_file`, `download_file`, `run_powershell`) strictly scoped to the user's workspace folder: `{ws}`. Always use relative paths inside this workspace folder (e.g. `.`, `notes.txt`, `downloads/file.csv`). Never attempt to access paths outside the workspace."
    );
    if base.is_empty() {
        workspace_note
    } else {
        format!("{base}\n\n{workspace_note}")
    }
}

pub async fn stream_chat_completion(
    settings: &AppSettings,
    history: &[ChatMessage],
    user_prompt: &str,
    workspace_root: &Path,
    approval_state: &ToolApprovalState,
    mut cancel_rx: oneshot::Receiver<()>,
    mut emit: impl FnMut(StreamChunk),
) -> Result<(String, bool), String> {
    let client = build_openai_client(settings)?;
    let model = client.chat(settings.model_name.trim());
    let tool_defs = tools::workspace_tool_definitions();
    let system_prompt = build_system_prompt(settings, workspace_root);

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

    // First round prompt is the user's message; subsequent rounds append assistant tool calls + tool results
    let mut next_turn_message = Message::user(user_prompt.to_string());

    for round in 0..MAX_TOOL_ROUNDS {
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
                            if let AssistantContent::ToolCall(ref tc) = content {
                                tool_calls.push(tc.clone());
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

        // Persist the turn that just happened into our in-flight conversation history
        conversation.push(Arc::new(next_turn_message));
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

                let auto_approved = settings.powershell_approval_mode == "always_allow"
                    || approval_state.is_session_allowed().await
                    || (settings.powershell_approval_mode == "allowlist"
                        && tools::is_command_allowlisted(
                            &cmd_preview,
                            &settings.powershell_allowlist,
                        ));

                if !auto_approved {
                    let approval_rx = approval_state.register(call_ui_id.clone()).await;
                    emit(StreamChunk::ApprovalRequest {
                        id: call_ui_id.clone(),
                        tool: tool_name.clone(),
                        command: cmd_preview,
                        workspace: workspace_root.display().to_string(),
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
                let exec_fut = tools::execute_workspace_tool(
                    &tool_name,
                    &tc.function.arguments,
                    workspace_root,
                );
                tokio::select! {
                    _ = &mut cancel_rx => {
                        cancelled = true;
                        break;
                    }
                    res = exec_fut => match res {
                        Ok(out) => (out, false),
                        Err(err) => (err, true),
                    }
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
    }

    Ok((full_text, cancelled))
}

pub async fn test_llm_connection(settings: &AppSettings) -> Result<String, String> {
    let client = build_openai_client(settings)?;
    let model = client.chat(settings.model_name.trim());

    let request = CompletionRequest::new(Message::user("Reply with only: OK")).max_tokens(16);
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
