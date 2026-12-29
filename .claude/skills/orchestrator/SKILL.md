---
name: orchestrator
description: "How to run a roadmap step or other large Tidemark task: plan, ask the owner's product decisions up front, decide inline or subagents, write a contract, brief subagents (models, reports) and integrate their parts. Use at the start of every roadmap step and of other work that spans several packages or parts."
---

# Orchestrating a task

## Plan

Read enough to split the work, ask the owner only the product decisions (batched, up front), briefly state the plan, then build.

Decide inline or subagents in the plan and say which in one line, e.g. "Subagents: check pipeline (Opus), UI pieces (Sonnet); the rest inline" or "Inline: mostly changes to existing screens".

- **Subagents** when at least two parts can be built at the same time once the contract is written, and each is substantial (a new Go package with its tests, new tables with their endpoints, a new page). The owner has asked for this, so it needs no extra permission.
- **Inline** when the work mostly changes existing code, when each part waits for the one before, or when a part is quicker to do than to brief.
- **If both apply** (substantial new parts in work that mostly changes existing code), use subagents for the new parts and do the rest inline.

## With subagents

- **Contracts first.** Write the Go signatures, JSON shapes and schema to one file in the scratchpad that every brief points to, so parts can run in parallel. Dependent parts (wiring, integration) come after.
- **Need-to-know briefs:** the agent's own files, the contract, the relevant CLAUDE.md gotchas, no commits, no verify runs (GitHub quota), and "if the contract must change, stop and put the question at the top of your report".
- **Short reports:** files changed outside the brief, decisions beyond it, anything in scope left undone or failing, open questions, the test result in one line. Not a restatement of the brief.
- **Model per agent** (set `model`): **Opus** for contract-heavy or tricky parts (Go pipeline, new state logic); **Sonnet** for parts that follow existing patterns (new `ui/` pieces, tests, styleguide entries).
- Answer agents' questions with SendMessage when they're within agreed decisions; take real product choices to the owner.
- **The main session integrates:** re-runs all tests, verifies visually (integration screenshots catch cross-part bugs that per-part tests miss), then finishes the task as CLAUDE.md describes (Done means, Branch → PR).
