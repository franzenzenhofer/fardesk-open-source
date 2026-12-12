# Screen fixtures

What a tmux pane (`capture-pane -p`, 120 x 50) showed while Claude Code 2.1.333 ran in plan mode (#204, round 15
row 5.1). The layout, the dialog's own words and the option lines are as captured; the plan text, the prompt and the
plan file name are made up.

- `plan-dialog.txt`: the "Ready to code?" dialog as it opens, option 1 selected.
- `plan-dialog-change-selected.txt`: after the key `3`: "Tell Claude what to change" selected, the cursor in it.
- `plan-dialog-change-typed.txt`: after typing the change: the typed words stand in place of the option's words.
- `plan-approved-write-asks.txt`: after the key `2` (approved, manual mode): the plan dialog is gone, the next
  permission dialog (Write) is open.

The question dialog (AskUserQuestion, L-2), captured the same way from Claude Code 2.1.333 with haiku in a throw-away
folder. The question ("Kettle": which tea for a morning meeting), the prompts and the folder name are made up.

- `question-dialog.txt`: one question with two options, as it opens (120 x 50), option 1 selected.
- `question-dialog-narrow.txt`: a longer question in a pane 60 columns wide: it wraps, each line starting with `│ `.
- `question-dialog-two-questions.txt`: two questions in one dialog (the second multi-select): the tab line names both.
- `question-answered.txt`: after the key `2` alone: the dialog is gone, the answer is in the transcript, the prompt is back.
- `question-escaped.txt`: after Escape: "Declined to answer Claude's questions" with the question's words, the empty prompt.
- `question-answered-permission-open.txt`: after the key `1`, Claude went on and asks for a Bash command: the answered
  question's words stand above the open permission dialog.

Dialogs taller than the terminal (#254), captured from Claude Code 2.1.334 with haiku in a throw-away folder, in a pane
of 100 x 30. The prompts, the command, the file, the plan and the question are made up; the folder in the banner is
written as `~/projects/kettle`. Claude Code cuts nothing out of a tall dialog: it draws it whole, keeps its bottom on the
screen and writes "↑ N more lines" right above the footer (N = the dialog's lines above the screen, counted from the top
rule of a permission or plan dialog, from the tab line of a question). `*-history.txt` is `capture-pane -p -S -<n>` with
the classic renderer (`"tui": "default"`): the history holds the dialog's top, the last 30 lines are the screen.
`*-fullscreen.txt` is `capture-pane -p` with the fullscreen renderer (`"tui": "fullscreen"`, alternate screen): the pane
keeps no history at all, and the dialog's top is only seen by scrolling inside Claude Code.

- `permission-tall-bash-history.txt`, `permission-tall-bash-fullscreen.txt`: a Bash command of 106 lines (a Python
  script on standard input that only prints), "↑ 92 more lines" / "↑ 91 more lines".
- `permission-tall-bash-fullscreen-2.1.341.txt`: the same command in Claude Code 2.1.341, fullscreen in a 100 x 30 pane,
  with "↑ 90 more lines" and a lowercase "esc to cancel" footer.
- `permission-tall-bash-escaped-history.txt`: the same after Escape: the dialog's top stays in the history, the screen
  shows "Interrupted" and the empty prompt.
- `permission-tall-write-history.txt`, `permission-tall-write-fullscreen.txt`: a new file of 150 lines.
- `question-tall-history.txt`, `question-tall-fullscreen.txt`: a question of about 2,000 characters.
- `permission-bypass-read-block-history.txt`: a chat started with `--permission-mode bypassPermissions` and
  `permissions.blockReadsOutsideWorkingDirectories` on still asks for a Python script on standard input (a quoted
  here-document); the dialog gives the reason "code on stdin cannot be checked against the read block". Without the
  read block the same command (also of 10,000 characters) runs without a question in bypass and in auto mode.
  `permission-bypass-read-block-inline.txt`: the same for `python3 -c "..."` ("python3 runs inline code ..."); a
  script file in the folder (`python3 make_parts.py`) runs without a question.
- `permission-tall-bash-parallel-first-fullscreen.txt`, `permission-tall-bash-parallel-second-fullscreen.txt` (#255): two
  Bash calls made in parallel, each of 62 lines. Claude Code shows one dialog at a time: the second only after the
  first was allowed, and it replaces it whole (both say "↑ 47 more lines"; only the commands' ends differ). Answering
  "No" on the first ends both.

Dialogs no request describes (#255, feature `screen-dialogs`), Claude Code 2.1.334, pane 100 x 30, in a throw-away Claude
home (logged in by token, nothing of the real home changed): `dialog-model-picker.txt` (classic) and
`dialog-model-picker-fullscreen.txt` (the picker `/model` opens: a top rule "────" or "▔▔▔▔", numbered options, one
marked "❯"; the chat's state file says "waiting", "dialog open"), `dialog-bypass-warning-fullscreen.txt` (the notice
of `--permission-mode bypassPermissions` at start, shown before the chat's state file exists; options without
numbers) and `dialog-trust-folder.txt` (the folder trust question; the folder written as /Users/dev/projects/kettle).

- `plan-tall-history.txt`: a plan of 80 lines. `plan-tall-fullscreen.txt`: the fullscreen renderer draws the plan in a
  box that scrolls on its own ("↓"), so the dialog's top stays on the screen.
