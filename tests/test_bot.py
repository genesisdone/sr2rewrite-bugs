import datetime
import json
import re
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT / "tools"))
import bot


class FakeGitHub:
    """Holds one bug and changes it as GitHub would."""

    def __init__(self, **fields):
        self.bug = {
            "number": 7, "state": "open", "state_reason": None, "user": {"login": "rita"},
            "assignees": [], "labels": [], "updated_at": "2026-12-01T00:00:00Z", **fields,
        }
        self.said = []

    def issue(self, number):
        return self.bug

    def open_issues(self):
        return [self.bug]

    def update(self, number, **fields):
        if "assignees" in fields:
            fields["assignees"] = [{"login": name} for name in fields["assignees"]]
        self.bug.update(fields)
        return self.bug

    def say(self, number, text):
        self.said.append(text)

    def add_labels(self, number, labels):
        self.bug["labels"] += [{"name": name} for name in labels]

    def remove_label(self, number, label):
        self.bug["labels"] = [item for item in self.bug["labels"] if item["name"] != label]

    def labels(self):
        return {item["name"] for item in self.bug["labels"]}

    def holders(self):
        return [item["login"] for item in self.bug["assignees"]]

    def comment(self, user, text, role="NONE", kind="User"):
        bot.handle(self, "issue_comment", {
            "action": "created", "issue": {"number": 7},
            "comment": {"body": text, "user": {"login": user, "type": kind}, "author_association": role},
        })


class Commands(unittest.TestCase):
    def test_whole_life_of_a_bug(self):
        g = FakeGitHub()
        g.comment("cody", "/claim")
        self.assertEqual(g.holders(), ["cody"])
        g.comment("cody", "/fixed in 422bf118e")
        self.assertIn(bot.TESTING, g.labels())
        self.assertIn("@rita", g.said[-1])
        g.comment("Rita", "/works")
        self.assertEqual((g.bug["state"], g.bug["state_reason"]), ("closed", "completed"))
        self.assertNotIn(bot.TESTING, g.labels())
        g.comment("rita", "/broken")
        self.assertEqual((g.bug["state"], g.holders()), ("open", ["cody"]))

    def test_second_claim_is_refused(self):
        g = FakeGitHub()
        g.comment("cody", "/claim")
        g.comment("dora", "/claim")
        self.assertEqual(g.holders(), ["cody"])
        self.assertIn("already works on this", g.said[-1])

    def test_strangers_cannot_change_a_claimed_bug(self):
        g = FakeGitHub()
        g.comment("cody", "/claim")
        for text in ("/unclaim", "/fixed", "/close", "/duplicate #3"):
            g.comment("dora", text)
        self.assertEqual((g.holders(), g.bug["state"], g.labels()), (["cody"], "open", set()))
        g.comment("cody", "/fixed")
        for text in ("/works", "/broken"):
            g.comment("dora", text)
        self.assertEqual((g.bug["state"], g.labels()), ("open", {bot.TESTING}))

    def test_failed_test_goes_back_to_the_fixer(self):
        g = FakeGitHub()
        g.comment("cody", "/claim")
        g.comment("cody", "/fixed")
        g.comment("rita", "/broken")
        self.assertEqual((g.holders(), g.labels()), (["cody"], set()))

    def test_unclaim(self):
        g = FakeGitHub()
        g.comment("cody", "/claim")
        g.comment("cody", "/unclaim")
        self.assertEqual(g.holders(), [])

    def test_maintainer(self):
        g = FakeGitHub()
        g.comment("boss", "/fixed", "OWNER")
        self.assertEqual((g.holders(), g.labels()), (["boss"], {bot.TESTING}))
        g = FakeGitHub()
        g.comment("boss", "/duplicate 7", "OWNER")
        self.assertEqual(g.bug["state"], "open")
        g.comment("boss", "/duplicate #3", "OWNER")
        self.assertEqual((g.bug["state_reason"], g.labels()), ("not_planned", {"duplicate"}))
        g = FakeGitHub()
        g.comment("boss", "/close works as in the original", "OWNER")
        self.assertEqual(g.bug["state_reason"], "not_planned")

    def test_metoo(self):
        g = FakeGitHub()
        g.comment("rita", "/metoo")
        self.assertEqual(g.labels(), set())
        g.comment("dora", "/metoo")
        self.assertEqual(g.labels(), {bot.CONFIRMED})

    def test_what_is_not_a_command(self):
        g = FakeGitHub()
        for text in ("I would /claim this", "/usr/bin/claim", "/claimed", "", "thanks"):
            g.comment("dora", text)
        g.comment("github-actions[bot]", "/claim", kind="Bot")
        self.assertEqual((g.holders(), g.said), ([], []))

    def test_stale_claims(self):
        late = datetime.date(2026, 12, 22)
        held = [{"login": "cody"}]
        g = FakeGitHub(assignees=held)
        bot.free_stale(g, datetime.date(2026, 12, 21))
        self.assertEqual(g.holders(), ["cody"])
        bot.free_stale(g, late)
        self.assertEqual(g.holders(), [])
        g = FakeGitHub(assignees=held, labels=[{"name": bot.TESTING}])
        bot.free_stale(g, late)
        self.assertEqual(g.holders(), ["cody"])


class Reports(unittest.TestCase):
    def test_labels(self):
        body = "### What happens\r\n\r\nIt drives off\r\n\r\n### Area\r\n\r\nVehicles\r\n\r\n### How bad is it\r\n\r\nCrash or freeze\r\n"
        self.assertEqual(bot.report_labels(body), ["bug", "area: Vehicles", "severity: crash"])
        self.assertEqual(bot.report_labels("free text"), ["bug"])
        self.assertEqual(bot.report_labels(None), ["bug"])
        self.assertEqual(bot.report_labels("### Area\n\nMade up"), ["bug"])

    def test_both_forms_ask_the_same(self):
        form = (ROOT / ".github/ISSUE_TEMPLATE/bug.yml").read_text(encoding="utf8")
        on_github = re.findall(r"^      label: (.+)$", form, re.M)
        page = (ROOT / "app.js").read_text(encoding="utf8")
        on_page = re.findall(r"^  \{ id: '\w+', heading: '([^']+)'", page, re.M)
        self.assertEqual(on_github, on_page)
        options = [json.loads(x) for x in re.findall(r'^        - (".+")$', form, re.M)]
        o = bot.OPTIONS
        self.assertEqual(options, o["areas"] + list(o["severities"].values()) + o["original"] + o["often"])


if __name__ == "__main__":
    unittest.main()
