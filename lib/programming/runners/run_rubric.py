"""Grade one repository with a rubric grader (MLiP style), inside a Tango job.

The job directory holds grader.zip|grader.tar (the stored grader bundle, a
Python package with assignments/<id>/config.yaml), run_spec.json, an optional
.env (ANTHROPIC_API_KEY) and handin/submission-link.txt (the learner's link:
a GitHub repo, or a /commit/<sha> link). Clones the repo, runs the grader's
own `grade_submission`, and reports each check with the grader's explanation.

Adapts the grader to what's available, without editing its checks:
- a config pointing at a LiteLLM proxy with no proxy key falls back to the
  Anthropic API with RUBRIC_MODEL (default claude-sonnet-5-6);
- litellm.drop_params, since current Claude models reject temperature=0.
Scoring is the grader's own: a check counts only if it passed and isn't
flagged for staff review.

Prints a readable log, then `CSLEARN_RESULT {json}`, then `{"scores": ...}`.
"""
import json, os, re, subprocess, sys, tarfile, zipfile

spec = json.load(open("run_spec.json"))
assignment = re.search(r"--assignment\s+(\S+)", " ".join(c["run"] for c in spec.get("commands") or []))
assignment = assignment.group(1) if assignment else None

def finish(tests, note=None):
    if note:
        print(note)
    print("CSLEARN_RESULT " + json.dumps({"tests": tests, "note": note}))
    print(json.dumps({"scores": {t["name"]: t["score"] for t in tests}}))
    sys.exit(0)

os.makedirs("grader", exist_ok=True)
if os.path.exists("grader.zip"):
    zipfile.ZipFile("grader.zip").extractall("grader")
elif os.path.exists("grader.tar"):
    with tarfile.open("grader.tar") as archive:
        archive.extractall("grader", filter="data")
if os.path.exists(".env"):
    os.replace(".env", "grader/.env")
if not assignment:
    finish([], "The run spec doesn't say which assignment to grade (--assignment).")

# The learner's repository, at the linked commit if there is one.
link = open("handin/submission-link.txt").read().strip()
match = re.match(r"(https://github\.com/[^/\s]+/[^/\s#?]+?)(?:\.git)?(?:/(?:commit|tree)/([0-9a-fA-F]{7,40}|[^/\s#?]+))?/?(?:[#?].*)?$", link)
if not match:
    finish([], f"{link} isn't a GitHub repository link.")
repo_url, ref = match.group(1) + ".git", match.group(2)
clone = subprocess.run(["git", "clone", "--quiet", repo_url, "submission"], capture_output=True, text=True, env={**os.environ, "GIT_TERMINAL_PROMPT": "0"})
if clone.returncode != 0:
    finish([], f"Couldn't clone {repo_url} (is it public?): {clone.stderr.strip()[-300:]}")
if ref:
    checkout = subprocess.run(["git", "-C", "submission", "checkout", "--quiet", ref], capture_output=True, text=True)
    if checkout.returncode != 0:
        finish([], f"Couldn't check out {ref}: {checkout.stderr.strip()[-300:]}")

# The grader package's root: where assignments/<id>/config.yaml is (the bundle may be nested in a folder).
root = next((r for r, _, _ in os.walk("grader") if os.path.exists(os.path.join(r, "assignments", assignment, "config.yaml"))), None)
if not root:
    finish([], f"assignments/{assignment}/config.yaml isn't in the grader bundle.")
if os.path.exists("grader/.env") and root != "grader":
    os.replace("grader/.env", os.path.join(root, ".env"))
submission = os.path.abspath("submission")
os.chdir(root)
sys.path.insert(0, os.getcwd())
env = {}
if os.path.exists(".env"):
    for line in open(".env"):
        if "=" in line:
            k, v = line.strip().split("=", 1)
            env[k] = v
            os.environ.setdefault(k, v)

import yaml  # noqa: E402

config = yaml.safe_load(open("config.yaml")) or {}
model = config.get("model") or {}
if model.get("proxy_mode", True) and not (os.environ.get("LITELLM_API_KEY") or os.environ.get("LLM_API_KEY")):
    if not os.environ.get("ANTHROPIC_API_KEY"):
        finish([], "The grader needs an AI model: no proxy key and no ANTHROPIC_API_KEY.")
    model.update({"name": "anthropic/" + os.environ.get("RUBRIC_MODEL", "claude-sonnet-5-6"), "proxy_mode": False})
    config["model"] = model
    yaml.safe_dump(config, open("config.yaml", "w"), sort_keys=False)
    print(f"Using {model['name']} through the Anthropic API (the grader's proxy isn't available).")

import litellm  # noqa: E402

litellm.drop_params = True
import autograder.main as grader_main  # noqa: E402

captured = {}
original = grader_main.grade_submission
def capture(*args, **kwargs):
    result = original(*args, **kwargs)
    captured.update(result)
    return result
grader_main.grade_submission = capture
sys.argv = ["autograder", "--assignment", assignment, "--repo-path", submission]
try:
    grader_main.main()
except SystemExit as exit_:
    if exit_.code:
        print(f"(grader exited with {exit_.code})")

tests = []
for check in yaml.safe_load(open(f"assignments/{assignment}/config.yaml")).get("checks", []):
    if not check.get("enabled", True):
        continue
    r = captured.get(check["id"]) or {}
    flagged = bool(r.get("needs_review"))
    passed = bool(r.get("passed")) and not flagged
    status = "PASS" if passed else ("REVIEW" if flagged else "FAIL")
    tests.append({
        "name": check["id"],
        "score": check["points"] if passed else 0,
        "maxScore": check["points"],
        "output": f"{status}: {r.get('explanation') or r.get('error') or 'not run'}",
    })
finish(tests, f"Grader error: {captured['_error']}" if captured.get("_error") else None)
