"""Run one test function from the instructor's copy against the student's code.

python trusted_test.py <student file> <instructor file> <test function>[,<test function>...]

The student's module is loaded with input() answered and its output hidden
(15-110 files call testAll() on import). The named test function is taken
from the instructor's file, so editing tests in the handin changes nothing.
"""
import ast, builtins, contextlib, importlib.util, io, os, sys

student_path, trusted_path, test_name = sys.argv[1:4]
sys.path.insert(0, os.path.dirname(os.path.abspath(student_path)))
builtins.input = lambda *args: "test"
spec = importlib.util.spec_from_file_location("submission", student_path)
module = importlib.util.module_from_spec(spec)
with contextlib.redirect_stdout(io.StringIO()):
    try:
        spec.loader.exec_module(module)
    except BaseException as error:  # the handin's own tests failing on import is fine; its functions are defined by then
        print(f"(note: importing the handin raised {type(error).__name__})", file=sys.stderr)

tree = ast.parse(open(trusted_path).read())
functions = [n for n in tree.body if isinstance(n, ast.FunctionDef)]
test_names = test_name.split(",")
missing = [t for t in test_names if not any(f.name == t for f in functions)]
if missing:
    sys.exit(f"{', '.join(missing)} isn't in {trusted_path}")
# The test always comes from the instructor's copy; so do helpers the handin no longer defines.
trusted = [f for f in functions if f.name in test_names or f.name.lower().startswith("test") or f.name not in module.__dict__]
exec(compile(ast.Module(body=trusted, type_ignores=[]), trusted_path, "exec"), module.__dict__)
for name in test_names:
    module.__dict__[name]()
