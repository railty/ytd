use std::collections::BTreeMap;
use std::fs;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager};

const MAX_SKILL_BYTES: usize = 100_000;

const BUILTIN_SKILLS: &[(&str, &str)] = &[
    ("ffmpeg", include_str!("../skills/ffmpeg/SKILL.md")),
    ("yt-dlp", include_str!("../skills/yt-dlp/SKILL.md")),
    ("voxcpm", include_str!("../skills/voxcpm/SKILL.md")),
    (
        "srt-dubbing-translate",
        include_str!("../skills/srt-dubbing-translate/SKILL.md"),
    ),
    (
        "voxcpm-video-dubbing",
        include_str!("../skills/voxcpm-video-dubbing/SKILL.md"),
    ),
    (
        "whisperx-diarize",
        include_str!("../skills/whisperx-diarize/SKILL.md"),
    ),
];

const BUILTIN_SKILL_ASSETS: &[(&str, &str, &str)] = &[
    (
        "srt-dubbing-translate",
        "scripts/clean_srt.py",
        include_str!("../skills/srt-dubbing-translate/scripts/clean_srt.py"),
    ),
    (
        "srt-dubbing-translate",
        "scripts/verify_and_build_srt.py",
        include_str!("../skills/srt-dubbing-translate/scripts/verify_and_build_srt.py"),
    ),
    (
        "voxcpm-video-dubbing",
        "scripts/dub_srt.py",
        include_str!("../skills/voxcpm-video-dubbing/scripts/dub_srt.py"),
    ),
    (
        "whisperx-diarize",
        "scripts/diarize_srt.py",
        include_str!("../skills/whisperx-diarize/scripts/diarize_srt.py"),
    ),
];

#[derive(Debug, Clone)]
pub struct SkillMeta {
    pub name: String,
    pub description: String,
    pub path: PathBuf,
    pub source: &'static str,
}

pub fn app_skills_dir(app: &AppHandle) -> Result<PathBuf, String> {
    let config_dir = app
        .path()
        .app_config_dir()
        .map_err(|e| format!("Failed to resolve app config directory: {e}"))?;
    let dir = config_dir.join("skills");
    fs::create_dir_all(&dir)
        .map_err(|e| format!("Failed to create skills directory '{}': {e}", dir.display()))?;
    Ok(dir)
}

/// Seeds built-in default skills into AppData on startup if they do not exist yet.
/// Existing files are never overwritten so user edits are preserved.
pub fn seed_default_skills(app: &AppHandle) -> Result<(), String> {
    let skills_root = app_skills_dir(app)?;
    for (name, content) in BUILTIN_SKILLS {
        let skill_dir = skills_root.join(name);
        let skill_file = skill_dir.join("SKILL.md");
        if !skill_file.exists() {
            fs::create_dir_all(&skill_dir).map_err(|e| {
                format!(
                    "Failed to create skill directory '{}': {e}",
                    skill_dir.display()
                )
            })?;
            fs::write(&skill_file, content).map_err(|e| {
                format!(
                    "Failed to seed default skill '{}': {e}",
                    skill_file.display()
                )
            })?;
        }
    }
    for (skill_name, rel_path, content) in BUILTIN_SKILL_ASSETS {
        let asset_file = skills_root.join(skill_name).join(rel_path);
        if !asset_file.exists() {
            if let Some(parent) = asset_file.parent() {
                fs::create_dir_all(parent).map_err(|e| {
                    format!(
                        "Failed to create skill asset directory '{}': {e}",
                        parent.display()
                    )
                })?;
            }
            fs::write(&asset_file, content).map_err(|e| {
                format!(
                    "Failed to seed skill asset '{}': {e}",
                    asset_file.display()
                )
            })?;
        }
    }
    Ok(())
}

fn unquote_yaml(val: &str) -> String {
    let trimmed = val.trim();
    if trimmed.len() >= 2
        && ((trimmed.starts_with('"') && trimmed.ends_with('"'))
            || (trimmed.starts_with('\'') && trimmed.ends_with('\'')))
    {
        trimmed[1..trimmed.len() - 1].to_string()
    } else {
        trimmed.to_string()
    }
}

/// Parses `name` and `description` from leading YAML frontmatter (`--- ... ---`).
fn parse_frontmatter(content: &str) -> Option<(Option<String>, Option<String>)> {
    let normalized = content.replace("\r\n", "\n");
    let mut lines = normalized.lines();
    if lines.next()?.trim() != "---" {
        return None;
    }

    let mut name: Option<String> = None;
    let mut description: Option<String> = None;
    let mut multiline_key: Option<&str> = None;
    let mut multiline_buf: Vec<String> = Vec::new();

    let flush_multiline = |key: &mut Option<&str>,
                           buf: &mut Vec<String>,
                           name: &mut Option<String>,
                           description: &mut Option<String>| {
        if let Some(k) = key.take() {
            let joined = buf.join(" ").trim().to_string();
            buf.clear();
            if !joined.is_empty() {
                match k {
                    "name" => *name = Some(joined),
                    "description" => *description = Some(joined),
                    _ => {}
                }
            }
        }
    };

    for line in lines {
        if line.trim() == "---" {
            flush_multiline(&mut multiline_key, &mut multiline_buf, &mut name, &mut description);
            return Some((name, description));
        }

        if let Some(_) = multiline_key {
            if line.starts_with(' ') || line.starts_with('\t') || line.trim().is_empty() {
                let piece = line.trim();
                if !piece.is_empty() {
                    multiline_buf.push(piece.to_string());
                }
                continue;
            } else {
                flush_multiline(&mut multiline_key, &mut multiline_buf, &mut name, &mut description);
            }
        }

        if let Some((raw_key, raw_val)) = line.split_once(':') {
            let key = raw_key.trim();
            let val = raw_val.trim();
            if matches!(key, "name" | "description") {
                if matches!(val, ">" | ">-" | "|" | "|-") {
                    multiline_key = Some(if key == "name" { "name" } else { "description" });
                    multiline_buf.clear();
                } else {
                    let parsed = unquote_yaml(val);
                    if !parsed.is_empty() {
                        if key == "name" {
                            name = Some(parsed);
                        } else {
                            description = Some(parsed);
                        }
                    }
                }
            }
        }
    }

    None
}

fn scan_skills_dir(dir: &Path, source: &'static str, map: &mut BTreeMap<String, SkillMeta>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };

    for entry in entries.flatten() {
        let path = entry.path();
        if !path.is_dir() {
            continue;
        }
        let skill_file = path.join("SKILL.md");
        if !skill_file.is_file() {
            continue;
        }
        let Ok(content) = fs::read_to_string(&skill_file) else {
            continue;
        };

        let folder_name = path
            .file_name()
            .and_then(|n| n.to_str())
            .unwrap_or("unnamed")
            .to_string();

        let (fm_name, fm_desc) = parse_frontmatter(&content).unwrap_or((None, None));
        let name = fm_name.unwrap_or(folder_name);
        let description = fm_desc.unwrap_or_else(|| "Custom agent skill.".to_string());

        let key = name.to_ascii_lowercase();
        map.insert(
            key,
            SkillMeta {
                name,
                description,
                path: skill_file,
                source,
            },
        );
    }
}

/// Discovers skills from global AppData `skills/` and workspace `.skills/`.
/// Workspace skills override global skills with the same name.
pub fn discover_skills(app_skills_dir: &Path, workspace_root: &Path) -> Vec<SkillMeta> {
    let mut map: BTreeMap<String, SkillMeta> = BTreeMap::new();
    scan_skills_dir(app_skills_dir, "global", &mut map);
    scan_skills_dir(&workspace_root.join(".skills"), "workspace", &mut map);
    map.into_values().collect()
}

pub fn load_skill_content(
    app_skills_dir: &Path,
    workspace_root: &Path,
    requested_name: &str,
) -> Result<String, String> {
    let target_key = requested_name.trim().to_ascii_lowercase();
    if target_key.is_empty() {
        return Err("Skill name cannot be empty.".to_string());
    }

    let skills = discover_skills(app_skills_dir, workspace_root);
    let Some(skill) = skills
        .iter()
        .find(|s| s.name.to_ascii_lowercase() == target_key)
    else {
        let available: Vec<&str> = skills.iter().map(|s| s.name.as_str()).collect();
        return Err(if available.is_empty() {
            format!("Skill '{requested_name}' not found. No skills are currently installed.")
        } else {
            format!(
                "Skill '{requested_name}' not found. Available skills: {}",
                available.join(", ")
            )
        });
    };

    let bytes = fs::read(&skill.path)
        .map_err(|e| format!("Failed to read skill '{}': {e}", skill.name))?;
    let truncated = bytes.len() > MAX_SKILL_BYTES;
    let slice = if truncated {
        &bytes[..MAX_SKILL_BYTES]
    } else {
        &bytes[..]
    };
    let mut text = String::from_utf8_lossy(slice).to_string();
    if truncated {
        text.push_str("\n\n[Skill content truncated at 100 KB]");
    }
    Ok(text)
}

pub fn format_skills_prompt_section(skills: &[SkillMeta]) -> String {
    if skills.is_empty() {
        return String::new();
    }

    let mut lines = vec![
        "Available Skills (call `load_skill` with the skill `name` to read its full instructions before using it):".to_string(),
    ];
    for skill in skills {
        lines.push(format!(
            "- `{}` ({}): {}",
            skill.name, skill.source, skill.description
        ));
    }
    lines.join("\n")
}
