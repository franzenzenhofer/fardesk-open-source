// Runs the built Swift tests of a package in several processes side by side. Every process runs its own tests one after
// the other (`--no-parallel`: most suites start a real daemon), so the machine carries as many of them as there are shards.
//   node scripts/lib/swift-shards.mjs <package folder> <shards> <work folder> [seconds file]
// The tests must be built. Whole suites are packed by the seconds they took last time (the seconds file, written again
// after a green run), so the shards end at about the same time. The first shard takes every test the others do not name,
// and the run fails when fewer tests ran than the package lists: no test can be left out.
// The processes run the built test program the way SwiftPM does, without SwiftPM: `swift test --skip-build` opens the
// package's one build database first, and two of them at the same moment ended one with "database is locked" (2026-12-23).
// Each process writes its coverage profile into <work folder>/profiles (LLVM_PROFILE_FILE; merged by swift-coverage.sh).
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

/** What a test without a known time counts, in seconds. */
const UNKNOWN_TEST_SECONDS = 0.05;
const FAILURE_LINES = 40;

const [packageDir, shardArgument, workDir, secondsFile] = process.argv.slice(2);
const shardCount = Number(shardArgument);
if (workDir === undefined || !Number.isInteger(shardCount) || shardCount < 1) {
  console.error("usage: swift-shards.mjs <package folder> <shards> <work folder> [seconds file]");
  process.exit(2);
}

/** The tests of the built package, as `<module>.<suite>/<test>` or `<module>.<test>`. */
function listTests() {
  const { status, stdout, stderr } = spawnSync("swift", ["test", "list", "--skip-build"], { cwd: packageDir, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
  if (status !== 0) throw new Error(`swift test list failed:\n${stderr}`);
  return stdout.split("\n").filter((line) => /^\w+\./.test(line));
}

const ask = (command, ...args) => execFileSync(command, args, { cwd: packageDir, encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();

/** What SwiftPM itself starts for the tests of a built package: its testing helper, the test bundle, and Xcode's test libraries. */
function testProgram() {
  const products = ask("swift", "build", "--show-bin-path");
  const bundle = readdirSync(products).find((name) => name.endsWith("PackageTests.xctest"));
  if (bundle === undefined) throw new Error(`no built tests in ${products}`);
  const binary = join(products, bundle, "Contents", "MacOS", basename(bundle, ".xctest"));
  const helper = join(dirname(dirname(ask("xcrun", "--find", "swift"))), "libexec/swift/pm/swiftpm-testing-helper");
  const libraries = join(ask("xcode-select", "-p"), "Platforms/MacOSX.platform/Developer");
  const frameworks = ["Frameworks", "PrivateFrameworks"].map((name) => join(libraries, "Library", name)).join(":");
  return {
    helper,
    args: ["--test-bundle-path", binary, "--no-parallel", binary, "--testing-library", "swift-testing"],
    env: { ...process.env, DYLD_FRAMEWORK_PATH: frameworks, DYLD_LIBRARY_PATH: join(libraries, "usr/lib") },
  };
}

const suiteOf = (test) => test.split("/")[0];

function countBySuite(tests) {
  const counts = new Map();
  for (const test of tests) counts.set(suiteOf(test), (counts.get(suiteOf(test)) ?? 0) + 1);
  return counts;
}

const knownSeconds = () => (secondsFile !== undefined && existsSync(secondsFile) ? JSON.parse(readFileSync(secondsFile, "utf8")) : {});

/** The suites in `shardCount` groups of about the same length: the longest first, each into the group that is shortest now. */
function pack(counts) {
  const seconds = knownSeconds();
  const cost = ([suite, tests]) => seconds[suite.split(".")[1]] ?? tests * UNKNOWN_TEST_SECONDS;
  const groups = Array.from({ length: shardCount }, () => ({ suites: [], seconds: 0 }));
  for (const entry of [...counts].sort((a, b) => cost(b) - cost(a))) {
    const shortest = groups.reduce((best, group) => (group.seconds < best.seconds ? group : best));
    shortest.suites.push(entry[0]);
    shortest.seconds += cost(entry);
  }
  return groups;
}

const pattern = (suites) => `^(${suites.map((suite) => suite.replace(/[^\w]/g, "\\$&")).join("|")})(/|\\(|$)`;

/** The arguments that pick a shard's tests: the first one is "all but those the others name". */
function selection(groups, index) {
  if (groups.length === 1) return [];
  if (index === 0) return ["--skip", pattern(groups.slice(1).flatMap(({ suites }) => suites))];
  return ["--filter", pattern(groups[index].suites)];
}

function runShard(program, groups, index) {
  const log = join(workDir, `shard-${index}.log`);
  const out = openSync(log, "w");
  const env = { ...program.env, LLVM_PROFILE_FILE: join(workDir, "profiles", `shard-${index}-%m-%p.profraw`) };
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(program.helper, [...program.args, ...selection(groups, index)], { cwd: packageDir, env, stdio: ["ignore", out, out] });
    child.on("error", (error) => { console.error(`cannot start ${program.helper}: ${error.message}`); });
    child.on("close", (code) => {
      closeSync(out);
      resolve({ index, code, text: readFileSync(log, "utf8"), seconds: Math.round((Date.now() - started) / 1000) });
    });
  });
}

const testsRun = (text) => [...text.matchAll(/^. Test run with (\d+) tests? /gmu)].reduce((sum, match) => sum + Number(match[1]), 0);

function suiteSeconds(texts) {
  const found = {};
  for (const match of texts.join("\n").matchAll(/^. Suite "?([^"\n]+?)"? passed after ([\d.]+) seconds/gmu)) found[match[1]] = Number(match[2]);
  return found;
}

function report({ index, code, text, seconds }) {
  console.log(`-- Swift shard ${index + 1} of ${shardCount}: ${testsRun(text)} tests, ${seconds} s (exit ${code})`);
  if (code === 0) return;
  const failures = text.split("\n").filter((line) => /^✘|error:/.test(line)).slice(0, FAILURE_LINES);
  console.log(failures.length > 0 ? failures.join("\n") : text.slice(-4000));
}

mkdirSync(join(workDir, "profiles"), { recursive: true });
const tests = listTests();
const groups = pack(countBySuite(tests));
const program = testProgram();
console.log(`== ${tests.length} Swift tests in ${shardCount} processes side by side; logs in ${workDir} ==`);
const results = await Promise.all(groups.map((_, index) => runShard(program, groups, index)));
results.forEach(report);
const ran = results.reduce((sum, { text }) => sum + testsRun(text), 0);
if (results.some(({ code }) => code !== 0)) process.exit(1);
if (ran !== tests.length) {
  console.error(`FAIL: the package lists ${tests.length} tests, but ${ran} ran`);
  process.exit(1);
}
if (secondsFile !== undefined) writeFileSync(secondsFile, `${JSON.stringify(suiteSeconds(results.map(({ text }) => text)), null, 1)}\n`);
console.log(`OK: all ${ran} Swift tests passed`);
