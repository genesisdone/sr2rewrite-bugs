"""Looks after the bug reports. GitHub runs it for new reports, for comments, and once a day.

A comment that starts with one of these commands changes the bug:

    /claim            you work on it
    /unclaim          you give it back
    /fixed NOTE       you fixed it, somebody should test
    /works            tested, the bug is gone          (reporter or maintainer)
    /broken           tested, or it came back          (reporter or maintainer)
    /metoo            it happens to you as well
    /duplicate #12    same as another report           (maintainer)
    /close REASON     not a bug, or will not be fixed  (maintainer)
"""
import datetime
import json
import os
import re
import urllib.error
import urllib.request
from pathlib import Path

OPTIONS = json.loads((Path(__file__).resolve().parent.parent / "options.json").read_text(encoding="utf8"))
STALE_DAYS = 21
TESTING = "needs testing"
CONFIRMED = "confirmed"
MAINTAINER = {"OWNER", "MEMBER", "COLLABORATOR"}
COMMANDS = {"claim", "unclaim", "fixed", "works", "broken", "metoo", "duplicate", "close"}


class GitHub:
    """The few GitHub calls the bot needs, for one repository."""

    def __init__(self, repo, token):
        self.base = f"https://api.github.com/repos/{repo}/"
        self.token = token

    def call(self, method, path, data=None):
        request = urllib.request.Request(
            self.base + path,
            None if data is None else json.dumps(data).encode(),
            {
                "Authorization": "Bearer " + self.token,
                "Accept": "application/vnd.github+json",
                "User-Agent": "sr2rewrite-bugs",
            },
            method=method,
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            text = response.read()
        return json.loads(text) if text else None

    def issue(self, number):
        return self.call("GET", f"issues/{number}")

    def open_issues(self):
        found, page = [], 1
        while True:
            batch = self.call("GET", f"issues?state=open&per_page=100&page={page}")
            found += [issue for issue in batch if "pull_request" not in issue]
            if len(batch) < 100:
                return found
            page += 1

    def update(self, number, **fields):
        return self.call("PATCH", f"issues/{number}", fields)

    def say(self, number, text):
        self.call("POST", f"issues/{number}/comments", {"body": text})

    def add_labels(self, number, labels):
        self.call("POST", f"issues/{number}/labels", {"labels": labels})

    def remove_label(self, number, label):
        try:
            self.call("DELETE", f"issues/{number}/labels/{urllib.request.quote(label)}")
        except urllib.error.HTTPError as error:
            if error.code != 404:  # 404: the label is already gone
                raise


def answers(body):
    """The filled-in fields of a report: {'Area': 'Vehicles', ...}."""
    fields = {}
    for part in re.split(r"^### ", (body or "").replace("\r\n", "\n"), flags=re.M)[1:]:
        heading, _, value = part.partition("\n")
        fields.setdefault(heading.strip(), value.strip())
    return fields


def report_labels(body):
    """Labels for a new report, taken from its fields."""
    fields = answers(body)
    labels = ["bug"]
    if fields.get("Area") in OPTIONS["areas"]:
        labels.append("area: " + fields["Area"])
    for key, text in OPTIONS["severities"].items():
        if fields.get("How bad is it") == text:
            labels.append("severity: " + key)
    return labels


def command_in(text):
    """The command a comment starts with and what follows it on that line, or None."""
    match = re.match(r"\s*/([a-z]+)\b[ \t]*([^\r\n]*)", text or "", re.I)
    if match and match[1].lower() in COMMANDS:
        return match[1].lower(), match[2].strip()
    return None


def same(a, b):
    return a.lower() == b.lower()


def run_command(github, issue, comment):
    found = command_in(comment["body"])
    if not found:
        return
    command, rest = found
    number = issue["number"]
    user = comment["user"]["login"]
    reporter = issue["user"]["login"]
    holders = [person["login"] for person in issue["assignees"]]
    is_open = issue["state"] == "open"
    testing = TESTING in {label["name"] for label in issue["labels"]}
    maintainer = comment["author_association"] in MAINTAINER
    holds = any(same(user, holder) for holder in holders)
    names = " and ".join("@" + holder for holder in holders)

    def say(text):
        github.say(number, text)

    if command == "claim":
        if not is_open:
            say("This bug is closed. If it is back, the reporter or a maintainer can write `/broken`.")
        elif holds:
            say(f"@{user} you already have this one.")
        elif holders:
            say(f"{names} already works on this. Please pick another bug.")
        else:
            updated = github.update(number, assignees=[user])
            if not any(same(user, person["login"]) for person in updated["assignees"]):
                say(f"GitHub did not let me assign @{user}. A maintainer has to do it by hand.")
                return
            say(
                f"It is yours, @{user}. Write `/fixed` and how or in which commit when it is done, "
                f"or `/unclaim` to give it back. After {STALE_DAYS} days without news it becomes free again."
            )

    elif command == "unclaim":
        if not holders:
            say("Nobody holds this bug.")
        elif not (holds or maintainer):
            say(f"Only {names} or a maintainer can give this back.")
        else:
            github.update(number, assignees=[])
            if testing:
                github.remove_label(number, TESTING)
            say("This bug is free again. Write `/claim` to take it.")

    elif command == "fixed":
        if not is_open:
            say("This bug is already closed.")
        elif not (holds or maintainer):
            say("Please write `/claim` first. Only the person who works on a bug, or a maintainer, can mark it fixed.")
        else:
            if not holders:
                github.update(number, assignees=[user])
            github.add_labels(number, [TESTING])
            say(
                f"Marked as fixed and waiting for a test. @{reporter}, please try a version with this fix, "
                "then write `/works` or `/broken`."
            )

    elif command == "works":
        if not (is_open and testing):
            say("Nothing to test here: this bug is not marked as fixed." if is_open else "This bug is already closed.")
        elif not (same(user, reporter) or maintainer):
            say(f"Thanks for testing. @{reporter} or a maintainer has to confirm it with `/works` as well.")
        else:
            github.remove_label(number, TESTING)
            github.update(number, state="closed", state_reason="completed")
            say("Tested and fixed. If it comes back, write `/broken`.")

    elif command == "broken":
        if is_open and not testing:
            say("This bug is already open.")
        elif not (same(user, reporter) or maintainer):
            say(f"Thanks for testing. @{reporter} or a maintainer has to confirm it with `/broken` as well.")
        else:
            if testing:
                github.remove_label(number, TESTING)
            if not is_open:
                github.update(number, state="open")
            say("Open again." + (f" {names}, it is still yours." if holders else " Write `/claim` to take it."))

    elif command == "metoo":
        if same(user, reporter):
            say("You reported this one, so somebody else has to confirm it.")
        elif not is_open:
            say("This bug is closed. If you still see it, say in which version, or send a new report.")
        else:
            github.add_labels(number, [CONFIRMED])

    elif command == "duplicate":
        match = re.match(r"#?(\d+)", rest)
        if not maintainer:
            say("Only a maintainer can close a report as a duplicate.")
        elif not match or int(match[1]) == number:
            say("Write the number of the other report, for example `/duplicate #12`.")
        else:
            github.add_labels(number, ["duplicate"])
            github.update(number, state="closed", state_reason="not_planned")
            say(f"Same bug as #{match[1]}. Please follow that one.")

    elif command == "close":
        if not maintainer:
            say("Only a maintainer can close a report this way.")
        else:
            github.update(number, state="closed", state_reason="not_planned")


def free_stale(github, today):
    """Frees claimed bugs that nobody touched for three weeks. Fixes that wait for a test stay."""
    for issue in github.open_issues():
        testing = TESTING in {label["name"] for label in issue["labels"]}
        age = (today - datetime.date.fromisoformat(issue["updated_at"][:10])).days
        if not issue["assignees"] or testing or age < STALE_DAYS:
            continue
        names = " ".join("@" + person["login"] for person in issue["assignees"])
        github.update(issue["number"], assignees=[])
        github.say(
            issue["number"],
            f"{names} no news here for {STALE_DAYS} days, so this bug is free again. "
            "Write `/claim` if you are still on it.",
        )


def handle(github, event_name, event):
    if event_name in ("schedule", "workflow_dispatch"):
        free_stale(github, datetime.datetime.now(datetime.timezone.utc).date())
        return
    if "pull_request" in event["issue"]:
        return
    number = event["issue"]["number"]
    if event_name == "issues" and event["action"] == "opened":
        github.add_labels(number, report_labels(event["issue"]["body"]))
    elif event_name == "issues" and event["action"] == "closed":
        github.remove_label(number, TESTING)
    elif event_name == "issue_comment" and event["comment"]["user"]["type"] != "Bot":
        # Read again: the bug may have changed while this run waited.
        if command_in(event["comment"]["body"]):
            run_command(github, github.issue(number), event["comment"])


if __name__ == "__main__":
    handle(
        GitHub(os.environ["GITHUB_REPOSITORY"], os.environ["GH_TOKEN"]),
        os.environ["GITHUB_EVENT_NAME"],
        json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text(encoding="utf8")),
    )
