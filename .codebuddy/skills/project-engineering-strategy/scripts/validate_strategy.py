#!/usr/bin/env python3
"""Deterministic structural checks for the PES skill package."""

from __future__ import annotations

import re
import sys
from pathlib import Path


PACKAGE = Path(__file__).resolve().parents[1]
SKILL = PACKAGE / "SKILL.md"
REFERENCES = PACKAGE / "references"


def fail(errors: list[str], message: str) -> None:
    errors.append(message)


def check_frontmatter(text: str, errors: list[str]) -> None:
    match = re.match(r"\A---\n(.*?)\n---\n", text, re.DOTALL)
    if not match:
        fail(errors, "SKILL.md must start with YAML frontmatter")
        return
    frontmatter = match.group(1)
    if not re.search(r"^name:\s*project-engineering-strategy\s*$", frontmatter, re.MULTILINE):
        fail(errors, "frontmatter name must be project-engineering-strategy")
    description = re.search(r"^description:\s*(.+)$", frontmatter, re.MULTILINE)
    if not description or not description.group(1).strip().startswith("Use when"):
        fail(errors, "frontmatter description must start with 'Use when'")
    unexpected = [
        line.split(":", 1)[0]
        for line in frontmatter.splitlines()
        if ":" in line and line.split(":", 1)[0] not in {"name", "description"}
    ]
    if unexpected:
        fail(errors, f"frontmatter has unsupported keys: {', '.join(unexpected)}")


def check_links(markdown: Path, errors: list[str]) -> None:
    text = markdown.read_text(encoding="utf-8")
    for target in re.findall(r"\[[^\]]*\]\(([^)]+)\)", text):
        clean = target.split("#", 1)[0].strip().strip("<>")
        if not clean or re.match(r"^[a-z]+://", clean, re.IGNORECASE) or clean.startswith("#"):
            continue
        if not (markdown.parent / clean).resolve().exists():
            fail(errors, f"broken relative link in {markdown.relative_to(PACKAGE)}: {target}")


def main() -> int:
    errors: list[str] = []
    skill_text = SKILL.read_text(encoding="utf-8")
    design_standard = REFERENCES / "SOFTWARE_DESIGN_SPECIFICATION_STANDARD.md"
    design_text = design_standard.read_text(encoding="utf-8")
    repo_root = PACKAGE.parent
    repo_readme = repo_root / "README.md"
    is_source_checkout = (repo_root / ".git").exists() and (repo_root / "CONTRIBUTING.md").exists()
    all_markdown = [
        *([repo_readme] if is_source_checkout and repo_readme.exists() else []),
        SKILL,
        *sorted(REFERENCES.glob("*.md")),
    ]
    corpus = "\n".join(path.read_text(encoding="utf-8") for path in all_markdown)

    check_frontmatter(skill_text, errors)
    if len(skill_text.splitlines()) > 500:
        fail(errors, f"SKILL.md is {len(skill_text.splitlines())} lines; maximum is 500")

    for reference in sorted(REFERENCES.glob("*.md")):
        if f"references/{reference.name}" not in skill_text:
            fail(errors, f"SKILL.md does not route directly to references/{reference.name}")

    forbidden = {
        "implicit main push policy": r"Default to working, committing, and pushing on `main`",
        "GitHub-only WBS authority": r"GitHub Issues \+ sub-issues.*WBS source of truth",
        "hard-coded GitHub WBS fact": r"WBS 结构：GitHub",
        "implicit acceptance push": r"默认直接提交并推送|without waiting for another user reminder",
        "private release script": r"publish_skill_release\.ps1|verify_skill_public_state\.ps1|PUBLIC_REPO|CANONICAL_REPO",
        "unconditional eight-domain taxonomy": r"正式文档根默认采用以下八类",
        "stale release export title": r"版本发布与对外导出",
        "unsupported standards compatibility claim": r"标准兼容型本地研发文种体系",
        "full validation every round": r"每轮至少完成以下验证链",
        "full evidence package every round": r"每轮有实际改动时，默认创建或更新",
        "acceptance annotation as sole source": r"人工验收通过与否的正式事实源是活跃验收方法|人工验收结论：活跃验收方法中的用户",
        "worktree as invalid intermediate only": r"worktree.*只承接内部开发中间态",
        "language-specific code-form rule": r"TypeScript code forms",
        "duplicated Chapter 6 field list in router": r"Start Chapter 6 with Chinese design name",
    }
    for label, pattern in forbidden.items():
        if re.search(pattern, corpus, re.IGNORECASE):
            fail(errors, f"forbidden legacy rule remains: {label}")

    required_concepts = {
        "authority boundary": "验收不授予远端变更权限",
        "WBS resolver": "已采用的层级任务系统",
        "worktree delivery": "不得复制未提交变更",
        "requirement/design boundary": "需求规格定义必须实现什么",
        "locale-aware design name mapping": "项目可读设计名称",
        "design-code object kind mapping": "对象类型",
        "repository-relative code location": "仓库相对路径",
        "scaled evidence": "L0",
        "core taxonomy": "七个核心文档域",
        "optional visual extension": "可选视觉扩展",
        "standard claim boundary": "standard-informed",
    }
    for label, phrase in required_concepts.items():
        if phrase not in corpus:
            fail(errors, f"required governance concept missing: {label} ({phrase})")

    required_skill_concepts = {
        "software design reference gate": "read the software-design standard completely before drafting",
        "optional Chapter 6 code mapping gate": "When Chapter 6 is retained",
        "design-code audit evidence gate": "drafting or assessing design-to-code claims",
    }
    for label, phrase in required_skill_concepts.items():
        if phrase not in skill_text:
            fail(errors, f"required SKILL.md concept missing: {label} ({phrase})")

    required_design_concepts = {
        "stable design element identity": "设计元素 ID",
        "Delta existing code mapping": "现有符号 / 路径",
        "Delta target code mapping": "目标符号 / 路径",
        "Delta migration stopping line": "迁移停止线",
        "Delta in-place change semantics": "existing and target symbols or paths may be the same",
        "locale-aware design naming": "项目可读设计名称",
        "open code-form vocabulary": "其他实际代码形态",
    }
    for label, phrase in required_design_concepts.items():
        if phrase not in design_text:
            fail(errors, f"required software-design concept missing: {label} ({phrase})")

    if is_source_checkout and repo_readme.exists() and "As-Built design" not in repo_readme.read_text(encoding="utf-8"):
        fail(errors, "README.md lacks an As-Built code-mapping example")

    for markdown in all_markdown:
        check_links(markdown, errors)

    if errors:
        print("PES validation failed:")
        for error in errors:
            print(f"- {error}")
        return 1

    print(f"PES validation passed: {len(all_markdown)} Markdown files checked")
    return 0


if __name__ == "__main__":
    sys.exit(main())
