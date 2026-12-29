"""Grade one handin with a stored run spec, inside a Tango (Autolab) job.

The job directory holds grader.zip|grader.tar (the stored grader bundle),
run_spec.json, helpers/ (platform helper scripts) and handin/ (the files the
learner submitted). Does what any engine does with a run spec: unpack the
grader into grader/, copy helpers into grader/.cslearn/, run setup, copy the
handin to submissionDestination, then run each command; a command earns its
points when it exits 0.

Prints a readable log, then one line `CSLEARN_RESULT {json}` for the platform,
then Autolab's own `{"scores": {...}}` line last.
"""
import json, os, shutil, subprocess, tarfile, zipfile

TAIL_LINES = 8

spec = json.load(open("run_spec.json"))
os.makedirs("grader", exist_ok=True)
if os.path.exists("grader.zip"):
    zipfile.ZipFile("grader.zip").extractall("grader")
elif os.path.exists("grader.tar"):
    with tarfile.open("grader.tar") as archive:
        archive.extractall("grader", filter="data")
os.makedirs("grader/.cslearn", exist_ok=True)
for helper in spec.get("helpers") or []:
    shutil.copy(os.path.join("helpers", helper), os.path.join("grader/.cslearn", helper))
os.chdir("grader")

for command in spec.get("setup") or []:
    print(f"setup: {command}")
    setup = subprocess.run(command, shell=True, capture_output=True, text=True)
    if setup.returncode != 0:
        print(f"  (setup exited {setup.returncode}: {(setup.stdout + setup.stderr).strip()[-300:]})")

# The handin goes where the run spec says: onto a file path for one file, else into a folder.
handin = [os.path.relpath(os.path.join(root, f), "../handin") for root, _, files in os.walk("../handin") for f in files]
destination = spec.get("submissionDestination") or "."
for path in handin:
    if len(handin) == 1 and os.path.splitext(destination)[1]:
        target = destination
    else:
        target = os.path.join(destination, path)
    os.makedirs(os.path.dirname(target) or ".", exist_ok=True)
    shutil.copy(os.path.join("../handin", path), target)

timeout = spec.get("timeoutSeconds") or 300
tests, scores = [], {}
for command in spec.get("commands") or []:
    try:
        run = subprocess.run(command["run"], shell=True, capture_output=True, text=True, stdin=subprocess.DEVNULL, timeout=timeout)
        output, passed = (run.stdout + run.stderr).strip(), run.returncode == 0
    except subprocess.TimeoutExpired:
        output, passed = f"timed out after {timeout}s", False
    points = command.get("points")
    earned = (points or 0) if passed else 0
    tail = "\n".join(output.splitlines()[-TAIL_LINES:])
    print(f"{'PASS' if passed else 'FAIL'} {command['name']} ({earned}/{points})")
    if tail and not passed:
        print("   " + tail.replace("\n", "\n   "))
    tests.append({"name": command["name"], "score": earned, "maxScore": points, "output": tail or ("passed" if passed else "failed")})
    scores[command["name"]] = earned

print("CSLEARN_RESULT " + json.dumps({"tests": tests}))
print(json.dumps({"scores": scores}))
