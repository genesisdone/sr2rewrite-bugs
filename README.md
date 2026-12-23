# SR2 rewrite bugs

Bug reports for the Saints Row 2 rewrite.

**[Open the bug list](https://genesisdone.github.io/sr2rewrite-bugs/)**: report a bug, see what is known, claim one, test a fix.

This repository has no game code and no game files. Please keep it so: never attach files from the game to a report.

## How it works

Every bug is an [issue](https://github.com/genesisdone/sr2rewrite-bugs/issues). The page reads them from GitHub, and a small bot changes them when somebody writes a command as a comment.

| Command | What it does | Who |
|---|---|---|
| `/claim` | You work on it | Everybody |
| `/unclaim` | You give it back | Holder, maintainers |
| `/fixed in 1a2b3c4` | Fixed, waits for a test | Holder, maintainers |
| `/works` | Tested, the bug is gone | Reporter, maintainers |
| `/broken` | Still there, or it came back | Reporter, maintainers |
| `/metoo` | It happens to you as well | Everybody but the reporter |
| `/duplicate #12` | Closes it as the same as number 12 | Maintainers |
| `/close reason` | Closes it: not a bug, or it will stay | Maintainers |

A claim ends after 21 days without news. Maintainers are the owner and the collaborators of this repository.

## Files

- `index.html`, `style.css`, `app.js`: the page
- `options.json`: areas and severities, used by the page and the bot. Change `.github/ISSUE_TEMPLATE/bug.yml` with it.
- `tools/bot.py`: the bot, run by `.github/workflows/bot.yml`
- `tests/`: `python -m unittest discover -s tests`. On localhost the page shows the made-up bugs in `tests/demo.json`.
