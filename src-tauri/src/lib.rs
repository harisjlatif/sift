//! The native core: GitHub credentials, HTTP to the GitHub API, and the local store.
//!
//! The webview never sees the token. It asks this side to make GitHub requests
//! and to read and write the local SQLite key-value store.

use std::process::Command;
use std::sync::Mutex;

use rusqlite::{params, Connection};
use serde::Serialize;
use serde_json::Value;
use tauri::{Manager, State};

const API_BASE: &str = "https://api.github.com";

struct AppState {
    db: Mutex<Connection>,
    token: Mutex<Option<String>>,
    http: reqwest::Client,
}

#[derive(Serialize)]
struct GhResponse {
    status: u16,
    body: Value,
}

/// Read a GitHub token from `GITHUB_TOKEN`, or from the GitHub CLI.
fn read_token() -> Result<String, String> {
    if let Ok(token) = std::env::var("GITHUB_TOKEN") {
        if !token.trim().is_empty() {
            return Ok(token.trim().to_string());
        }
    }
    // An app started from Finder gets a minimal PATH, so add the usual gh locations.
    let path = format!(
        "{}:/opt/homebrew/bin:/usr/local/bin:/usr/bin",
        std::env::var("PATH").unwrap_or_default()
    );
    let output = Command::new("gh")
        .args(["auth", "token", "--hostname", "github.com"])
        .env("PATH", path)
        .output()
        .map_err(|e| format!("Could not run the GitHub CLI (gh): {e}"))?;
    if !output.status.success() {
        return Err(format!(
            "gh auth token failed: {}. Run `gh auth login` first.",
            String::from_utf8_lossy(&output.stderr).trim()
        ));
    }
    let token = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if token.is_empty() {
        return Err("gh returned an empty token. Run `gh auth login` first.".into());
    }
    Ok(token)
}

fn token(state: &AppState) -> Result<String, String> {
    let mut cached = state.token.lock().map_err(|e| e.to_string())?;
    if let Some(token) = cached.as_ref() {
        return Ok(token.clone());
    }
    let token = read_token()?;
    *cached = Some(token.clone());
    Ok(token)
}

/// Make one request to the GitHub REST API. `path` starts with `/`.
#[tauri::command]
async fn gh_request(
    state: State<'_, AppState>,
    method: String,
    path: String,
    body: Option<Value>,
    accept: Option<String>,
) -> Result<GhResponse, String> {
    if !path.starts_with('/') {
        return Err("path must start with /".into());
    }
    let method = reqwest::Method::from_bytes(method.to_uppercase().as_bytes())
        .map_err(|e| e.to_string())?;
    let token = token(&state)?;

    let mut request = state
        .http
        .request(method, format!("{API_BASE}{path}"))
        .bearer_auth(token)
        .header(
            "Accept",
            accept.unwrap_or_else(|| "application/vnd.github+json".into()),
        )
        .header("X-GitHub-Api-Version", "2022-11-28");
    if let Some(body) = body {
        request = request.json(&body);
    }

    let response = request.send().await.map_err(|e| format!("network: {e}"))?;
    let status = response.status().as_u16();
    if status == 401 {
        // The token may have been rotated; read it again on the next request.
        if let Ok(mut cached) = state.token.lock() {
            *cached = None;
        }
    }
    let text = response.text().await.map_err(|e| format!("network: {e}"))?;
    let body = if text.is_empty() {
        Value::Null
    } else {
        serde_json::from_str(&text).unwrap_or(Value::String(text))
    };
    Ok(GhResponse { status, body })
}

#[tauri::command]
fn store_get(state: State<'_, AppState>, key: String) -> Result<Option<Value>, String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    let mut stmt = db
        .prepare_cached("SELECT value FROM kv WHERE key = ?1")
        .map_err(|e| e.to_string())?;
    let mut rows = stmt.query(params![key]).map_err(|e| e.to_string())?;
    match rows.next().map_err(|e| e.to_string())? {
        Some(row) => {
            let text: String = row.get(0).map_err(|e| e.to_string())?;
            serde_json::from_str(&text).map(Some).map_err(|e| e.to_string())
        }
        None => Ok(None),
    }
}

#[tauri::command]
fn store_set(state: State<'_, AppState>, key: String, value: Value) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.execute(
        "INSERT INTO kv (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value.to_string()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
fn store_delete(state: State<'_, AppState>, key: String) -> Result<(), String> {
    let db = state.db.lock().map_err(|e| e.to_string())?;
    db.execute("DELETE FROM kv WHERE key = ?1", params![key])
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn open_db(app: &tauri::App) -> Result<Connection, Box<dyn std::error::Error>> {
    let dir = app.path().app_data_dir()?;
    std::fs::create_dir_all(&dir)?;
    let db = Connection::open(dir.join("sift.db"))?;
    db.execute_batch(
        "PRAGMA journal_mode = WAL;
         CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);",
    )?;
    Ok(db)
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let db = open_db(app)?;
            let http = reqwest::Client::builder().user_agent("sift-desktop").build()?;
            app.manage(AppState {
                db: Mutex::new(db),
                token: Mutex::new(None),
                http,
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            gh_request,
            store_get,
            store_set,
            store_delete
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
