use serde::Serialize;
use std::{
    collections::BTreeMap,
    fs,
    path::{Path, PathBuf},
};

#[cfg(windows)]
pub(super) fn registered_dsh() -> Option<PathBuf> {
    use winreg::{
        enums::{HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE},
        RegKey,
    };
    for hive in [HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE] {
        let Ok(parent) = RegKey::predef(hive)
            .open_subkey(r"Software\Microsoft\Windows\CurrentVersion\Uninstall")
        else {
            continue;
        };
        for name in parent.enum_keys().flatten() {
            let Ok(key) = parent.open_subkey(name) else {
                continue;
            };
            if key.get_value::<String, _>("DisplayName").as_deref().ok() != Some("DeepSeek Harness")
            {
                continue;
            }
            let Ok(location) = key.get_value::<String, _>("InstallLocation") else {
                continue;
            };
            let cli = PathBuf::from(location).join("resources/runtime/cli/bin/dsh.cmd");
            if cli.is_absolute() && cli.is_file() {
                return Some(cli);
            }
        }
    }
    None
}

#[derive(Serialize)]
pub(crate) struct Entry {
    name: String,
    description: String,
    path: PathBuf,
    kind: &'static str,
    source: &'static str,
}

fn field_value(header: &str, key: &str) -> Option<String> {
    let mut lines = header.lines();
    while let Some(line) = lines.next() {
        let Some((k, v)) = line.split_once(':') else {
            continue;
        };
        if k != key {
            continue;
        }
        let trimmed = v.trim();
        if matches!(trimmed, "|" | ">" | "|-" | ">-" | "|+" | ">+") {
            let mut collected = Vec::new();
            for next in lines.by_ref() {
                if next.trim().is_empty() {
                    if !collected.is_empty() {
                        break;
                    }
                    continue;
                }
                if !next.starts_with(' ') && !next.starts_with('\t') {
                    break;
                }
                collected.push(next.trim());
            }
            let joined = collected.join(" ");
            return (!joined.is_empty()).then_some(joined);
        }
        let unquoted = trimmed.trim_matches(['\'', '"']);
        return Some(unquoted.to_string());
    }
    None
}

fn field<'a>(header: &'a str, key: &str) -> Option<&'a str> {
    header.lines().find_map(|line| {
        let (k, v) = line.split_once(':')?;
        (k == key).then(|| v.trim().trim_matches(['\'', '"']))
    })
}

fn collect(
    map: &mut BTreeMap<String, Entry>,
    base: &Path,
    relative: &str,
    source: &'static str,
    kind: &'static str,
) {
    let dir = base.join(relative);
    if !dir.is_dir() {
        return;
    }
    let Ok(canonical) = fs::canonicalize(base) else {
        return;
    };
    let Ok(items) = fs::read_dir(dir) else { return };
    for item in items.flatten().take(1000) {
        let file = if kind == "skill" {
            item.path().join("SKILL.md")
        } else {
            item.path()
        };
        if file.extension().and_then(|e| e.to_str()) != Some("md") {
            continue;
        }
        let Ok(real) = fs::canonicalize(&file) else {
            continue;
        };
        if !real.starts_with(&canonical)
            || !real
                .metadata()
                .is_ok_and(|m| m.is_file() && m.len() <= 512 * 1024)
        {
            continue;
        }
        let Ok(text) = fs::read_to_string(&real) else {
            continue;
        };
        let header = text
            .trim_start_matches('\u{feff}')
            .strip_prefix("---")
            .and_then(|t| t.split_once("\n---"))
            .map(|(h, _)| h)
            .unwrap_or("");
        if field(header, "disable-slash-command") == Some("true")
            || field(header, "user-invocable") == Some("false")
        {
            continue;
        }
        let stem = item
            .path()
            .file_stem()
            .unwrap_or_default()
            .to_string_lossy()
            .to_string();
        let name = field(header, "name").unwrap_or(&stem);
        if name.is_empty()
            || name.len() > 100
            || !name
                .chars()
                .all(|c| c.is_alphanumeric() || "-_.".contains(c))
        {
            continue;
        }
        let description = field_value(header, "description")
            .unwrap_or_default()
            .chars()
            .take(160)
            .collect();
        map.entry(name.to_lowercase()).or_insert_with(|| Entry {
            name: name.into(),
            path: file,
            description,
            source,
            kind,
        });
    }
}

fn collect_plugin_skills(
    map: &mut BTreeMap<String, Entry>,
    base: &Path,
    relative_plugins_dir: &str,
    source: &'static str,
) {
    let plugins_dir = base.join(relative_plugins_dir);
    if !plugins_dir.is_dir() {
        return;
    }
    let Ok(items) = fs::read_dir(plugins_dir) else {
        return;
    };
    for item in items.flatten().take(200) {
        let plugin_path = item.path();
        if !plugin_path.is_dir() {
            continue;
        }
        if plugin_path.join("skills").is_dir() {
            collect(map, &plugin_path, "skills", source, "skill");
        }
    }
}

fn catalog(provider: &str, root: &Path, home: &Path) -> Vec<Entry> {
    let mut map = BTreeMap::new();
    if root.is_absolute() {
        collect(&mut map, root, ".agents/skills", "工作区", "skill");
        match provider {
            "antigravity" => {
                for dir in [".agent/skills", ".gemini/skills"] {
                    collect(&mut map, root, dir, "工作区", "skill");
                }
                for dir in [".agents/workflows", ".agent/workflows", ".agents/commands"] {
                    collect(&mut map, root, dir, "工作区", "command");
                }
            }
            "codex" => collect(&mut map, root, ".codex/skills", "工作区", "skill"),
            "deepseek" => {
                collect(&mut map, root, ".dsh/skills", "工作区", "skill");
                collect(&mut map, root, ".dsh/commands", "工作区", "command");
            }
            _ => (),
        }
    }
    match provider {
        "codex" => {
            let dir = std::env::var_os("CODEX_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(".codex"));
            collect(&mut map, &dir, "skills", "Codex", "skill");
            collect(&mut map, &dir, "skills/.system", "Codex", "skill");
            collect(&mut map, &dir, "prompts", "Codex", "command");
        }
        "antigravity" => {
            for dir in [".gemini/config/skills", ".gemini/antigravity/skills"] {
                collect(&mut map, home, dir, "Antigravity", "skill");
            }
            collect_plugin_skills(&mut map, home, ".gemini/config/plugins", "插件");
            collect(
                &mut map,
                home,
                ".gemini/antigravity/builtin/skills",
                "Antigravity 内置",
                "skill",
            );
            for dir in [
                ".gemini/config/commands",
                ".gemini/config/workflows",
                ".gemini/antigravity/global_workflows",
            ] {
                collect(&mut map, home, dir, "Antigravity", "command");
            }
        }
        "deepseek" => {
            let dir = std::env::var_os("DSH_HOME")
                .map(PathBuf::from)
                .unwrap_or_else(|| home.join(".dsh"));
            collect(&mut map, &dir, "skills", "DeepSeek", "skill");
            collect(&mut map, &dir, "commands", "DeepSeek", "command");
        }
        _ => (),
    }
    collect(&mut map, home, ".agents/skills", "个人", "skill");
    map.into_values().collect()
}

#[tauri::command]
pub(crate) async fn plugin_agent_catalog(
    provider: String,
    root: String,
) -> Result<Vec<Entry>, String> {
    if !matches!(provider.as_str(), "deepseek" | "antigravity" | "codex") {
        return Err("不支持的提供方".into());
    }
    let home = dirs::home_dir().ok_or("无法定位个人目录")?;
    tauri::async_runtime::spawn_blocking(move || catalog(&provider, Path::new(&root), &home))
        .await
        .map_err(|e| e.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn project_entries_take_precedence_and_respect_opt_out() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("project");
        for parent in [dir.path(), &root] {
            let skills = parent.join(".agents/skills");
            fs::create_dir_all(skills.join("test")).unwrap();
            fs::write(
                skills.join("test/SKILL.md"),
                "---\nname: my-skill\ndescription: Test\n---\nx",
            )
            .unwrap();
            fs::create_dir_all(skills.join("hidden")).unwrap();
            fs::write(
                skills.join("hidden/SKILL.md"),
                "---\ndisable-slash-command: true\n---\n",
            )
            .unwrap();
        }
        let entries = catalog("antigravity", &root, dir.path());
        assert_eq!(entries.len(), 1);
        assert_eq!(entries[0].name, "my-skill");
        assert_eq!(entries[0].source, "工作区");
    }

    #[test]
    fn antigravity_includes_plugin_and_builtin_skills_and_multiline_desc() {
        let dir = tempfile::tempdir().unwrap();
        let home = dir.path();
        let root = home.join("project");
        fs::create_dir_all(&root).unwrap();

        let plugin_skill = home.join(".gemini/config/plugins/demo-plugin/skills/web-guide");
        fs::create_dir_all(&plugin_skill).unwrap();
        fs::write(
            plugin_skill.join("SKILL.md"),
            "---\nname: web-guide\ndescription: |\n  Search modern web\n  best practices.\n---\nbody",
        )
        .unwrap();

        let builtin_skill = home.join(".gemini/antigravity/builtin/skills/plugin");
        fs::create_dir_all(&builtin_skill).unwrap();
        fs::write(
            builtin_skill.join("SKILL.md"),
            "---\nname: plugin\ndescription: Manage plugins.\n---\nbody",
        )
        .unwrap();

        let entries = catalog("antigravity", &root, home);
        let web = entries.iter().find(|e| e.name == "web-guide").unwrap();
        assert_eq!(web.source, "插件");
        assert_eq!(web.description, "Search modern web best practices.");

        let builtin = entries.iter().find(|e| e.name == "plugin").unwrap();
        assert_eq!(builtin.source, "Antigravity 内置");
        assert_eq!(builtin.description, "Manage plugins.");
    }
}
