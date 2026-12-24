mod addins;
mod db;
mod deps;
mod llm;
mod settings;
mod skills;
mod tools;
mod workspace;

use addins::{AddinInstallEvent, GpuInfo, VoxCpmStatus, WhisperXStatus};
use db::{ChatMessage, Conversation, Database};
use deps::{DepCheckSummary, DepSyncEvent, DepSyncSummary, DependenciesStatus};
use llm::{GenerationState, StreamChunk};
use settings::AppSettings;
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tools::ToolApprovalState;
use workspace::{WorkspaceEntry, WorkspaceListing};

#[tauri::command]
fn get_settings(app: AppHandle) -> Result<AppSettings, String> {
    settings::load_settings(&app)
}

#[tauri::command]
fn save_settings(app: AppHandle, new_settings: AppSettings) -> Result<(), String> {
    settings::save_settings(&app, &new_settings)?;
    if let Ok(dir) = workspace::ensure_workspace_dir(&app, &new_settings.workspace_path) {
        workspace::allow_workspace_asset_scope(&app, &dir);
    }
    Ok(())
}

#[tauri::command]
fn list_workspace_entries(
    app: AppHandle,
    relative_path: Option<String>,
) -> Result<WorkspaceListing, String> {
    let current_settings = settings::load_settings(&app)?;
    let workspace_root = workspace::ensure_workspace_dir(&app, &current_settings.workspace_path)?;
    workspace::allow_workspace_asset_scope(&app, &workspace_root);
    let rel = relative_path.as_deref().unwrap_or("");
    let target = workspace::resolve_safe_path(&workspace_root, rel)?;
    if !target.exists() {
        let norm = rel.trim().replace('\\', "/");
        if norm == workspace::CHATS_DIR_NAME
            || norm.starts_with(&format!("{}/", workspace::CHATS_DIR_NAME))
        {
            return Ok(WorkspaceListing {
                workspace_root: workspace_root.to_string_lossy().to_string(),
                relative_path: norm,
                entries: Vec::new(),
            });
        }
    }
    workspace::list_directory_entries(&workspace_root, rel)
}

#[tauri::command]
fn reveal_workspace_entry(app: AppHandle, relative_path: String) -> Result<(), String> {
    let current_settings = settings::load_settings(&app)?;
    let workspace_root = workspace::ensure_workspace_dir(&app, &current_settings.workspace_path)?;
    let target = workspace::resolve_safe_path(&workspace_root, &relative_path)?;
    if !target.exists() {
        return Err(format!("Path does not exist: {}", target.display()));
    }
    app.opener()
        .reveal_item_in_dir(&target)
        .map_err(|e| format!("Failed to reveal item: {e}"))
}

#[tauri::command]
fn open_workspace_entry(app: AppHandle, relative_path: String) -> Result<(), String> {
    let current_settings = settings::load_settings(&app)?;
    let workspace_root = workspace::ensure_workspace_dir(&app, &current_settings.workspace_path)?;
    let target = workspace::resolve_safe_path(&workspace_root, &relative_path)?;
    if !target.exists() {
        return Err(format!("Path does not exist: {}", target.display()));
    }
    let target_str = target.to_string_lossy().to_string();
    app.opener()
        .open_path(&target_str, None::<&str>)
        .map_err(|e| format!("Failed to open file: {e}"))
}

#[tauri::command]
fn resolve_workspace_entry(
    app: AppHandle,
    db: State<'_, Database>,
    file_ref: String,
    conversation_id: Option<String>,
) -> Result<Option<WorkspaceEntry>, String> {
    let current_settings = settings::load_settings(&app)?;
    let workspace_root = workspace::ensure_workspace_dir(&app, &current_settings.workspace_path)?;
    workspace::allow_workspace_asset_scope(&app, &workspace_root);

    let conv_dir = if let Some(cid) = conversation_id.as_deref().filter(|s| !s.trim().is_empty()) {
        db.get_conversation(cid)?
            .and_then(|c| workspace::conversation_dir_path(&workspace_root, &c.folder_name).ok())
    } else {
        None
    };

    Ok(workspace::find_workspace_entry(
        &workspace_root,
        conv_dir.as_deref(),
        &file_ref,
    ))
}

#[tauri::command]
fn get_default_workspace(app: AppHandle) -> Result<String, String> {
    let dir = workspace::default_workspace_dir(&app)?;
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
fn open_workspace(app: AppHandle, custom_path: Option<String>) -> Result<String, String> {
    let path_str = match custom_path {
        Some(p) if !p.trim().is_empty() => p,
        _ => settings::load_settings(&app)?.workspace_path,
    };
    let dir = workspace::ensure_workspace_dir(&app, &path_str)?;
    let dir_str = dir.to_string_lossy().to_string();
    app.opener()
        .open_path(&dir_str, None::<&str>)
        .map_err(|e| format!("Failed to open workspace folder: {e}"))?;
    Ok(dir_str)
}

#[tauri::command]
async fn test_connection(test_settings: AppSettings) -> Result<String, String> {
    llm::test_llm_connection(&test_settings).await
}

#[tauri::command]
async fn list_models(llm_url: String, api_key: String) -> Result<Vec<String>, String> {
    llm::list_available_models(&llm_url, &api_key).await
}

#[tauri::command]
fn get_dependencies_status(app: AppHandle) -> Result<DependenciesStatus, String> {
    deps::get_status(&app)
}

#[tauri::command]
async fn check_dependencies(app: AppHandle) -> Result<DepCheckSummary, String> {
    deps::check_dependencies(&app).await
}

#[tauri::command]
async fn sync_dependencies(
    app: AppHandle,
    on_event: Channel<DepSyncEvent>,
) -> Result<DepSyncSummary, String> {
    deps::sync_dependencies(&app, |evt| {
        let _ = on_event.send(evt);
    })
    .await
}

#[tauri::command]
async fn check_gpu_capability() -> Result<GpuInfo, String> {
    Ok(addins::check_gpu_capability().await)
}

#[tauri::command]
fn get_voxcpm_status(app: AppHandle) -> Result<VoxCpmStatus, String> {
    addins::get_voxcpm_status(&app)
}

#[tauri::command]
async fn install_voxcpm(
    app: AppHandle,
    model_id: Option<String>,
    on_event: Channel<AddinInstallEvent>,
) -> Result<VoxCpmStatus, String> {
    addins::install_voxcpm(&app, model_id, |evt| {
        let _ = on_event.send(evt);
    })
    .await
}

#[tauri::command]
async fn uninstall_voxcpm(app: AppHandle) -> Result<VoxCpmStatus, String> {
    addins::uninstall_voxcpm(&app).await
}

#[tauri::command]
fn get_whisperx_status(app: AppHandle) -> Result<WhisperXStatus, String> {
    addins::get_whisperx_status(&app)
}

#[tauri::command]
async fn install_whisperx(
    app: AppHandle,
    model_id: Option<String>,
    hf_token: Option<String>,
    on_event: Channel<AddinInstallEvent>,
) -> Result<WhisperXStatus, String> {
    addins::install_whisperx(&app, model_id, hf_token, |evt| {
        let _ = on_event.send(evt);
    })
    .await
}

#[tauri::command]
async fn uninstall_whisperx(app: AppHandle) -> Result<WhisperXStatus, String> {
    addins::uninstall_whisperx(&app).await
}

#[tauri::command]
fn list_conversations(db: State<'_, Database>) -> Result<Vec<Conversation>, String> {
    db.list_conversations()
}

#[tauri::command]
fn create_conversation(
    db: State<'_, Database>,
    title: Option<String>,
) -> Result<Conversation, String> {
    db.create_conversation(title)
}

#[tauri::command]
fn conversation_has_files(
    app: AppHandle,
    db: State<'_, Database>,
    conversation_id: String,
) -> Result<bool, String> {
    let Some(conv) = db.get_conversation(&conversation_id)? else {
        return Ok(false);
    };
    let current_settings = settings::load_settings(&app)?;
    let workspace_root = workspace::ensure_workspace_dir(&app, &current_settings.workspace_path)?;
    let conv_dir = workspace::conversation_dir_path(&workspace_root, &conv.folder_name)?;
    if !conv_dir.is_dir() {
        return Ok(false);
    }
    let mut entries = std::fs::read_dir(&conv_dir)
        .map_err(|e| format!("Failed to inspect conversation folder: {e}"))?;
    Ok(entries.next().is_some())
}

#[tauri::command]
fn open_conversation_folder(
    app: AppHandle,
    db: State<'_, Database>,
    conversation_id: String,
) -> Result<String, String> {
    let conv = db
        .get_conversation(&conversation_id)?
        .ok_or_else(|| format!("Conversation not found: {conversation_id}"))?;
    let current_settings = settings::load_settings(&app)?;
    let workspace_root = workspace::ensure_workspace_dir(&app, &current_settings.workspace_path)?;
    let conv_dir = workspace::conversation_dir_path(&workspace_root, &conv.folder_name)?;
    workspace::ensure_conversation_dir(&conv_dir)?;
    let dir_str = conv_dir.to_string_lossy().to_string();
    app.opener()
        .open_path(&dir_str, None::<&str>)
        .map_err(|e| format!("Failed to open conversation folder: {e}"))?;
    Ok(dir_str)
}

#[tauri::command]
fn delete_conversation(
    app: AppHandle,
    db: State<'_, Database>,
    conversation_id: String,
    delete_files: Option<bool>,
) -> Result<(), String> {
    let conv_folder = if delete_files.unwrap_or(false) {
        db.get_conversation(&conversation_id)?
            .map(|c| c.folder_name)
    } else {
        None
    };

    db.delete_conversation(&conversation_id)?;

    if let Some(folder_name) = conv_folder {
        let current_settings = settings::load_settings(&app)?;
        let workspace_root =
            workspace::ensure_workspace_dir(&app, &current_settings.workspace_path)?;
        let conv_dir = workspace::conversation_dir_path(&workspace_root, &folder_name)?;
        if conv_dir.exists() && conv_dir != workspace_root {
            std::fs::remove_dir_all(&conv_dir)
                .map_err(|e| format!("Chat deleted, but failed to remove chat files: {e}"))?;
        }
    }

    Ok(())
}

#[tauri::command]
fn get_messages(
    db: State<'_, Database>,
    conversation_id: String,
) -> Result<Vec<ChatMessage>, String> {
    db.get_messages(&conversation_id)
}

#[tauri::command]
fn undo_to_message(
    db: State<'_, Database>,
    conversation_id: String,
    message_id: String,
) -> Result<Vec<ChatMessage>, String> {
    db.delete_messages_from(&conversation_id, &message_id)
}

#[tauri::command]
async fn respond_tool_approval(
    approval_state: State<'_, ToolApprovalState>,
    id: String,
    approved: bool,
    allow_session: Option<bool>,
    always_allow_prefixes: Option<Vec<String>>,
) -> Result<bool, String> {
    Ok(approval_state
        .respond(
            &id,
            approved,
            allow_session.unwrap_or(false),
            always_allow_prefixes,
        )
        .await)
}

#[tauri::command]
async fn get_session_powershell_approved(
    approval_state: State<'_, ToolApprovalState>,
) -> Result<bool, String> {
    Ok(approval_state.is_session_allowed().await)
}

#[tauri::command]
async fn set_session_powershell_approved(
    approval_state: State<'_, ToolApprovalState>,
    allowed: bool,
) -> Result<(), String> {
    approval_state.set_session_allowed(allowed).await;
    Ok(())
}

#[tauri::command]
async fn stop_generation(
    gen_state: State<'_, GenerationState>,
    approval_state: State<'_, ToolApprovalState>,
) -> Result<bool, String> {
    approval_state.cancel_all().await;
    Ok(gen_state.cancel().await)
}

fn make_chat_title(prompt: &str) -> String {
    let cleaned: String = prompt.split_whitespace().collect::<Vec<_>>().join(" ");
    let mut chars = cleaned.chars();
    let truncated: String = chars.by_ref().take(48).collect();
    if chars.next().is_some() {
        format!("{truncated}…")
    } else if truncated.is_empty() {
        "New Chat".to_string()
    } else {
        truncated
    }
}

#[tauri::command]
async fn send_message(
    app: AppHandle,
    db: State<'_, Database>,
    gen_state: State<'_, GenerationState>,
    approval_state: State<'_, ToolApprovalState>,
    conversation_id: String,
    prompt: String,
    on_event: Channel<StreamChunk>,
) -> Result<ChatMessage, String> {
    let trimmed_prompt = prompt.trim();
    if trimmed_prompt.is_empty() {
        return Err("Message cannot be empty.".to_string());
    }

    let current_settings = settings::load_settings(&app)?;
    let workspace_root = workspace::ensure_workspace_dir(&app, &current_settings.workspace_path)?;
    let conv = db
        .get_conversation(&conversation_id)?
        .ok_or_else(|| format!("Conversation not found: {conversation_id}"))?;
    let conv_rel_dir = workspace::conversation_relative_dir(&conv.folder_name);
    let conv_dir = workspace::conversation_dir_path(&workspace_root, &conv.folder_name)?;
    let app_skills_dir = skills::app_skills_dir(&app)?;
    let bin_dir = deps::bin_dir(&app)?;
    let voxcpm_scripts_dir = addins::voxcpm_scripts_dir(&app).ok().filter(|p| p.is_dir());
    let voxcpm_models_dir = addins::voxcpm_models_dir(&app).ok().filter(|p| p.is_dir());
    let voxcpm_model_id = addins::load_voxcpm_state(&app).map(|s| s.model_id);
    let whisperx_python = addins::whisperx_python_exe_path(&app)
        .ok()
        .filter(|p| p.is_file());
    let whisperx_models_dir = addins::whisperx_models_dir(&app)
        .ok()
        .filter(|p| p.is_dir());
    let whisperx_model_id = addins::load_whisperx_state(&app).map(|s| s.model_id);
    let prior_history = db.get_messages(&conversation_id)?;

    if prior_history.is_empty() {
        let title = make_chat_title(trimmed_prompt);
        let _ = db.update_conversation_title(&conversation_id, &title);
    }

    db.add_message(&conversation_id, "user", trimmed_prompt)?;

    let cancel_rx = gen_state.start().await;

    let stream_result = llm::stream_chat_completion(
        &current_settings,
        &prior_history,
        trimmed_prompt,
        &workspace_root,
        &conv_dir,
        &conv_rel_dir,
        &app_skills_dir,
        &bin_dir,
        voxcpm_scripts_dir.as_deref(),
        voxcpm_models_dir.as_deref(),
        voxcpm_model_id.as_deref(),
        whisperx_python.as_deref(),
        whisperx_models_dir.as_deref(),
        whisperx_model_id.as_deref(),
        &approval_state,
        cancel_rx,
        |chunk| {
            let _ = on_event.send(chunk);
        },
    )
    .await;

    approval_state.cancel_all().await;
    gen_state.clear().await;

    match stream_result {
        Ok((full_text, cancelled)) => {
            let saved_content = if full_text.is_empty() && cancelled {
                "*Generation stopped.*".to_string()
            } else if full_text.is_empty() {
                "*Completed tool actions.*".to_string()
            } else {
                full_text
            };
            let assistant_msg = db.add_message(&conversation_id, "assistant", &saved_content)?;
            let _ = on_event.send(StreamChunk::Done {
                full_text: saved_content,
                cancelled,
            });
            Ok(assistant_msg)
        }
        Err(err) => {
            let _ = on_event.send(StreamChunk::Error {
                message: err.clone(),
            });
            Err(err)
        }
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_process::init());

    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());

    builder
        .setup(|app| {
            let database = Database::init(app.handle())
                .map_err(|e| std::io::Error::new(std::io::ErrorKind::Other, e))?;
            let _ = skills::seed_default_skills(app.handle());
            let _ = deps::bin_dir(app.handle());
            if let Ok(loaded_settings) = settings::load_settings(app.handle()) {
                if let Ok(dir) =
                    workspace::ensure_workspace_dir(app.handle(), &loaded_settings.workspace_path)
                {
                    workspace::allow_workspace_asset_scope(app.handle(), &dir);
                }
            }
            app.manage(database);
            app.manage(GenerationState::default());
            app.manage(ToolApprovalState::default());
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_settings,
            save_settings,
            get_default_workspace,
            open_workspace,
            list_workspace_entries,
            reveal_workspace_entry,
            open_workspace_entry,
            resolve_workspace_entry,
            test_connection,
            list_models,
            get_dependencies_status,
            check_dependencies,
            sync_dependencies,
            check_gpu_capability,
            get_voxcpm_status,
            install_voxcpm,
            uninstall_voxcpm,
            get_whisperx_status,
            install_whisperx,
            uninstall_whisperx,
            list_conversations,
            create_conversation,
            conversation_has_files,
            open_conversation_folder,
            delete_conversation,
            get_messages,
            undo_to_message,
            send_message,
            respond_tool_approval,
            get_session_powershell_approved,
            set_session_powershell_approved,
            stop_generation,
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
