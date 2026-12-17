use chrono::Utc;
use rusqlite::{Connection, params};
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;
use std::sync::Mutex;
use tauri::{AppHandle, Manager};
use uuid::Uuid;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    pub id: String,
    pub title: String,
    pub folder_name: String,
    pub created_at: String,
    pub updated_at: String,
}

pub fn generate_folder_name(created_at_iso: &str, id: &str) -> String {
    let date_part: String = created_at_iso
        .chars()
        .take(10)
        .filter(|c| c.is_ascii_digit() || *c == '-')
        .collect();
    let date_prefix = if date_part.len() == 10 {
        date_part
    } else {
        Utc::now().format("%Y-%m-%d").to_string()
    };
    let short_id: String = id
        .chars()
        .filter(|c| c.is_ascii_alphanumeric())
        .take(8)
        .collect::<String>()
        .to_ascii_lowercase();
    let suffix = if short_id.is_empty() {
        Uuid::new_v4().simple().to_string()[..8].to_string()
    } else {
        short_id
    };
    format!("{date_prefix}_{suffix}")
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ChatMessage {
    pub id: String,
    pub conversation_id: String,
    pub role: String,
    pub content: String,
    pub created_at: String,
}

pub struct Database {
    conn: Mutex<Connection>,
}

impl Database {
    pub fn init(app: &AppHandle) -> Result<Self, String> {
        let data_dir: PathBuf = app
            .path()
            .app_data_dir()
            .map_err(|e| format!("Failed to resolve app data directory: {e}"))?;
        fs::create_dir_all(&data_dir)
            .map_err(|e| format!("Failed to create app data directory: {e}"))?;

        let db_path = data_dir.join("ytd_ai.db");
        let conn = Connection::open(&db_path)
            .map_err(|e| format!("Failed to open SQLite database: {e}"))?;

        conn.execute_batch(
            "PRAGMA foreign_keys = ON;
             CREATE TABLE IF NOT EXISTS conversations (
                 id TEXT PRIMARY KEY,
                 title TEXT NOT NULL,
                 folder_name TEXT NOT NULL DEFAULT '',
                 created_at TEXT NOT NULL,
                 updated_at TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS messages (
                 id TEXT PRIMARY KEY,
                 conversation_id TEXT NOT NULL,
                 role TEXT NOT NULL,
                 content TEXT NOT NULL,
                 created_at TEXT NOT NULL,
                 FOREIGN KEY (conversation_id) REFERENCES conversations(id) ON DELETE CASCADE
             );
             CREATE INDEX IF NOT EXISTS idx_messages_conversation_created
                 ON messages(conversation_id, created_at);",
        )
        .map_err(|e| format!("Failed to initialize database schema: {e}"))?;

        // Migrate existing databases that predate the folder_name column.
        let has_folder_name = {
            let mut stmt = conn
                .prepare("PRAGMA table_info(conversations)")
                .map_err(|e| format!("Failed to inspect conversations schema: {e}"))?;
            let cols = stmt
                .query_map([], |row| row.get::<_, String>(1))
                .map_err(|e| format!("Failed to read conversations schema: {e}"))?;
            let mut found = false;
            for col in cols.flatten() {
                if col == "folder_name" {
                    found = true;
                    break;
                }
            }
            found
        };

        if !has_folder_name {
            conn.execute(
                "ALTER TABLE conversations ADD COLUMN folder_name TEXT NOT NULL DEFAULT ''",
                [],
            )
            .map_err(|e| format!("Failed to add folder_name column: {e}"))?;
        }

        // Backfill immutable folder names for any existing conversations missing one.
        let missing_rows: Vec<(String, String)> = {
            let mut stmt = conn
                .prepare("SELECT id, created_at FROM conversations WHERE folder_name = '' OR folder_name IS NULL")
                .map_err(|e| format!("Failed to query conversations missing folder_name: {e}"))?;
            let rows = stmt
                .query_map([], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))
                .map_err(|e| format!("Failed to iterate conversations missing folder_name: {e}"))?;
            rows.flatten().collect()
        };
        for (id, created_at) in missing_rows {
            let folder_name = generate_folder_name(&created_at, &id);
            conn.execute(
                "UPDATE conversations SET folder_name = ?1 WHERE id = ?2",
                params![folder_name, id],
            )
            .map_err(|e| format!("Failed to backfill folder_name for conversation '{id}': {e}"))?;
        }

        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn list_conversations(&self) -> Result<Vec<Conversation>, String> {
        let conn = self.conn.lock().map_err(|e| format!("DB lock error: {e}"))?;
        let mut stmt = conn
            .prepare(
                "SELECT id, title, folder_name, created_at, updated_at
                 FROM conversations
                 ORDER BY updated_at DESC",
            )
            .map_err(|e| format!("Query prepare error: {e}"))?;

        let rows = stmt
            .query_map([], |row| {
                Ok(Conversation {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    folder_name: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                })
            })
            .map_err(|e| format!("Query execution error: {e}"))?;

        let mut list = Vec::new();
        for row in rows {
            list.push(row.map_err(|e| format!("Row read error: {e}"))?);
        }
        Ok(list)
    }

    pub fn get_conversation(&self, conversation_id: &str) -> Result<Option<Conversation>, String> {
        let conn = self.conn.lock().map_err(|e| format!("DB lock error: {e}"))?;
        let mut stmt = conn
            .prepare(
                "SELECT id, title, folder_name, created_at, updated_at
                 FROM conversations
                 WHERE id = ?1",
            )
            .map_err(|e| format!("Query prepare error: {e}"))?;

        let mut rows = stmt
            .query_map(params![conversation_id], |row| {
                Ok(Conversation {
                    id: row.get(0)?,
                    title: row.get(1)?,
                    folder_name: row.get(2)?,
                    created_at: row.get(3)?,
                    updated_at: row.get(4)?,
                })
            })
            .map_err(|e| format!("Query execution error: {e}"))?;

        match rows.next() {
            Some(row) => Ok(Some(row.map_err(|e| format!("Row read error: {e}"))?)),
            None => Ok(None),
        }
    }

    pub fn create_conversation(&self, title: Option<String>) -> Result<Conversation, String> {
        let conn = self.conn.lock().map_err(|e| format!("DB lock error: {e}"))?;
        let now = Utc::now().to_rfc3339();
        let id = Uuid::new_v4().to_string();
        let folder_name = generate_folder_name(&now, &id);
        let conv = Conversation {
            id,
            title: title
                .filter(|t| !t.trim().is_empty())
                .unwrap_or_else(|| "New Chat".to_string()),
            folder_name,
            created_at: now.clone(),
            updated_at: now,
        };

        conn.execute(
            "INSERT INTO conversations (id, title, folder_name, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![conv.id, conv.title, conv.folder_name, conv.created_at, conv.updated_at],
        )
        .map_err(|e| format!("Failed to create conversation: {e}"))?;

        Ok(conv)
    }

    pub fn delete_conversation(&self, conversation_id: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| format!("DB lock error: {e}"))?;
        conn.execute(
            "DELETE FROM conversations WHERE id = ?1",
            params![conversation_id],
        )
        .map_err(|e| format!("Failed to delete conversation: {e}"))?;
        Ok(())
    }

    pub fn update_conversation_title(
        &self,
        conversation_id: &str,
        title: &str,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| format!("DB lock error: {e}"))?;
        let now = Utc::now().to_rfc3339();
        conn.execute(
            "UPDATE conversations SET title = ?1, updated_at = ?2 WHERE id = ?3",
            params![title, now, conversation_id],
        )
        .map_err(|e| format!("Failed to update conversation title: {e}"))?;
        Ok(())
    }

    pub fn get_messages(&self, conversation_id: &str) -> Result<Vec<ChatMessage>, String> {
        let conn = self.conn.lock().map_err(|e| format!("DB lock error: {e}"))?;
        let mut stmt = conn
            .prepare(
                "SELECT id, conversation_id, role, content, created_at
                 FROM messages
                 WHERE conversation_id = ?1
                 ORDER BY created_at ASC",
            )
            .map_err(|e| format!("Query prepare error: {e}"))?;

        let rows = stmt
            .query_map(params![conversation_id], |row| {
                Ok(ChatMessage {
                    id: row.get(0)?,
                    conversation_id: row.get(1)?,
                    role: row.get(2)?,
                    content: row.get(3)?,
                    created_at: row.get(4)?,
                })
            })
            .map_err(|e| format!("Query execution error: {e}"))?;

        let mut list = Vec::new();
        for row in rows {
            list.push(row.map_err(|e| format!("Row read error: {e}"))?);
        }
        Ok(list)
    }

    pub fn add_message(
        &self,
        conversation_id: &str,
        role: &str,
        content: &str,
    ) -> Result<ChatMessage, String> {
        let conn = self.conn.lock().map_err(|e| format!("DB lock error: {e}"))?;
        let now = Utc::now().to_rfc3339();
        let msg = ChatMessage {
            id: Uuid::new_v4().to_string(),
            conversation_id: conversation_id.to_string(),
            role: role.to_string(),
            content: content.to_string(),
            created_at: now.clone(),
        };

        conn.execute(
            "INSERT INTO messages (id, conversation_id, role, content, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5)",
            params![msg.id, msg.conversation_id, msg.role, msg.content, msg.created_at],
        )
        .map_err(|e| format!("Failed to insert message: {e}"))?;

        conn.execute(
            "UPDATE conversations SET updated_at = ?1 WHERE id = ?2",
            params![now, conversation_id],
        )
        .map_err(|e| format!("Failed to touch conversation updated_at: {e}"))?;

        Ok(msg)
    }

    pub fn delete_messages_from(
        &self,
        conversation_id: &str,
        message_id: &str,
    ) -> Result<Vec<ChatMessage>, String> {
        let conn = self.conn.lock().map_err(|e| format!("DB lock error: {e}"))?;

        let (target_created_at, target_rowid): (String, i64) = conn
            .query_row(
                "SELECT created_at, rowid FROM messages WHERE id = ?1 AND conversation_id = ?2",
                params![message_id, conversation_id],
                |row| Ok((row.get(0)?, row.get(1)?)),
            )
            .map_err(|e| format!("Target message not found: {e}"))?;

        conn.execute(
            "DELETE FROM messages
             WHERE conversation_id = ?1
               AND (created_at > ?2 OR (created_at = ?2 AND rowid >= ?3))",
            params![conversation_id, target_created_at, target_rowid],
        )
        .map_err(|e| format!("Failed to delete messages: {e}"))?;

        let remaining_count: i64 = conn
            .query_row(
                "SELECT COUNT(*) FROM messages WHERE conversation_id = ?1",
                params![conversation_id],
                |row| row.get(0),
            )
            .map_err(|e| format!("Failed to count remaining messages: {e}"))?;

        let now = Utc::now().to_rfc3339();
        if remaining_count == 0 {
            conn.execute(
                "UPDATE conversations SET title = ?1, updated_at = ?2 WHERE id = ?3",
                params!["New Chat", now, conversation_id],
            )
            .map_err(|e| format!("Failed to reset conversation title: {e}"))?;
        } else {
            conn.execute(
                "UPDATE conversations SET updated_at = ?1 WHERE id = ?2",
                params![now, conversation_id],
            )
            .map_err(|e| format!("Failed to update conversation timestamp: {e}"))?;
        }

        let mut stmt = conn
            .prepare(
                "SELECT id, conversation_id, role, content, created_at
                 FROM messages
                 WHERE conversation_id = ?1
                 ORDER BY created_at ASC",
            )
            .map_err(|e| format!("Query prepare error: {e}"))?;

        let rows = stmt
            .query_map(params![conversation_id], |row| {
                Ok(ChatMessage {
                    id: row.get(0)?,
                    conversation_id: row.get(1)?,
                    role: row.get(2)?,
                    content: row.get(3)?,
                    created_at: row.get(4)?,
                })
            })
            .map_err(|e| format!("Query execution error: {e}"))?;

        let mut list = Vec::new();
        for row in rows {
            list.push(row.map_err(|e| format!("Row read error: {e}"))?);
        }
        Ok(list)
    }
}
