# Where things live on each machine

The repos do not have to sit in the same parent folder. Agents and docs that point at a sibling repo (for example the interview log in `career-agent`) must look here instead of assuming a relative path like `../career-agent`.

**Moving to a Mac:** the old paths below are the Windows machine's and are wrong there. Find the real ones with `bash docs/handoff/find-repos.sh` from the career-agent repo (it matches repos by GitHub address), then fill the table.

**If you are the agent setting up a new machine:** fill in the "New machine" column with the real absolute paths after cloning, and do the same in `career-agent/docs/project-paths.md` (the master registry). Commit both.

This repo is public, so the Mac paths are written with `~` and carry no username.

| Repo | GitHub | Branch to work on | Old machine (Windows) | New machine |
|---|---|---|---|---|
| lease-management-ai (this repo) | `MitvaVirvadiya/lease-management-ai` (public) | `claude/agents-app` | `d:\Developer\lease-management-ai` | `~/Developer/Code/AI-projects/lease-management-ai` |
| career-agent (interview log, handoff, skills) | `MitvaVirvadiya/career-agent` (private) | `claude/project-kit-skills` | `d:\Developer\career-agent` | `~/Developer/Code/career-agent` |

Files in the career-agent repo that this project writes to after every module:
`interviews/project_dev_log.md` (decisions, mistakes, interview angles), `interviews/qa_log.md`, `interviews/lessons.md`, `03_skill_gap_and_builds.md`, `logs/audit.md`, `docs/handoff/LATEST.md`.
