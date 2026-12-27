from __future__ import annotations

import importlib.util
from pathlib import Path
from typing import Any, Dict, List, Optional


class PluginHookRunner:
    """Loads and invokes Python `hook.py` modules for enabled Pagella plugins."""

    def __init__(self, enabled_plugins: Optional[List[Dict[str, Any]]] = None) -> None:
        self._plugins: List[Dict[str, Any]] = []
        for idx, item in enumerate(enabled_plugins or []):
            hook_path_raw = item.get("hook_path") or item.get("pythonHookPath") or ""
            if not hook_path_raw:
                continue
            hook_path = Path(hook_path_raw)
            if not hook_path.is_file():
                continue
            plugin_id = str(item.get("id") or f"plugin_{idx}")
            mod_name = f"pagella_plugin_{idx}_{plugin_id.replace('-', '_')}"
            try:
                spec = importlib.util.spec_from_file_location(mod_name, str(hook_path))
                if spec is None or spec.loader is None:
                    continue
                module = importlib.util.module_from_spec(spec)
                spec.loader.exec_module(module)
                self._plugins.append(
                    {
                        "id": plugin_id,
                        "dir": str(hook_path.parent),
                        "settings": item.get("settings") or {},
                        "module": module,
                    }
                )
            except Exception as exc:
                raise RuntimeError(f"插件 [{plugin_id}] 的 hook.py 加载失败: {exc}") from exc

    def _make_ctx(self, plugin: Dict[str, Any], base_ctx: Dict[str, Any]) -> Dict[str, Any]:
        ctx = dict(base_ctx)
        ctx["plugin_id"] = plugin["id"]
        ctx["plugin_dir"] = plugin["dir"]
        ctx["plugin_settings"] = plugin["settings"]
        return ctx

    def run_text_hook(
        self,
        hook_name: str,
        text: str,
        rules: Dict[str, Any],
        base_ctx: Dict[str, Any],
    ) -> str:
        current = text
        for p in self._plugins:
            fn = getattr(p["module"], hook_name, None)
            if not callable(fn):
                continue
            try:
                res = fn(current, rules, self._make_ctx(p, base_ctx))
                if isinstance(res, str):
                    current = res
            except Exception as exc:
                raise RuntimeError(f"插件 [{p['id']}] 执行 {hook_name} 出错: {exc}") from exc
        return current

    def run_pandoc_args_hook(
        self,
        cmd: List[str],
        rules: Dict[str, Any],
        base_ctx: Dict[str, Any],
    ) -> List[str]:
        """Allow plugins to append or adjust Pandoc CLI arguments (e.g. --lua-filter, --csl, --bibliography)."""
        current = list(cmd)
        for p in self._plugins:
            fn = getattr(p["module"], "modify_pandoc_args", None)
            if not callable(fn):
                continue
            try:
                res = fn(list(current), rules, self._make_ctx(p, base_ctx))
                if isinstance(res, list) and all(isinstance(x, str) for x in res) and res:
                    current = res
            except Exception as exc:
                raise RuntimeError(f"插件 [{p['id']}] 执行 modify_pandoc_args 出错: {exc}") from exc
        return current

    def run_after_docx_build(
        self,
        docx_path: Path,
        rules: Dict[str, Any],
        base_ctx: Dict[str, Any],
    ) -> None:
        hooks = [
            (p, getattr(p["module"], "after_docx_build", None))
            for p in self._plugins
            if callable(getattr(p["module"], "after_docx_build", None))
        ]
        if not hooks:
            return
        from docx import Document

        doc = Document(str(docx_path))
        for p, fn in hooks:
            try:
                fn(doc, rules, self._make_ctx(p, base_ctx))
            except Exception as exc:
                raise RuntimeError(f"插件 [{p['id']}] 执行 after_docx_build 出错: {exc}") from exc
        doc.save(str(docx_path))
