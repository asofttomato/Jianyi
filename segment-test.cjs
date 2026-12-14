const assert = require("node:assert/strict");
const m = { exports: {} };
new Function(
  "module",
  "exports",
  require("esbuild").buildSync({
    entryPoints: ["src/pairs.ts"],
    bundle: true,
    write: false,
    format: "cjs",
  }).outputFiles[0].text,
)(m, m.exports);
function check(en, zh, mode, count, merged = false) {
  const result = m.exports.matchPairs(en, zh, mode, "en");
  assert.equal(result.pairs.length, count);
  assert.equal(result.merged, merged);
  for (const [key, text] of Object.entries({ en, zh })) {
    assert.equal(
      result.pairs
        .map((p) => text.slice(p[key].start, p[key].end))
        .join("")
        .replace(/\s/g, ""),
      text.replace(/\s/g, ""),
    );
  }
}
for (const mode of ["para", "sentence", "smart"]) {
  check(
    "Dr. Green arrived. The ship left.",
    "格林博士到了。船开了。",
    mode,
    mode === "para" ? 1 : 2,
  );
  check(
    "A train arrived. We went home. The sun set.",
    "火车抵达后我们回家了。太阳落山了。",
    mode,
    1,
    mode !== "para",
  );
  check(
    "As the last rays of sunlight disappeared, the boats returned to the port.",
    "当落日的最后一抹余晖消失时，渔船纷纷返回港口。",
    mode,
    mode === "smart" ? 2 : 1,
  );
  check(
    "As the last rays of sunlight disappeared, the boats returned to the port.",
    "渔船在落日最后一抹余晖消失时纷纷返回港口。",
    mode,
    1,
  );
  check(
    "The price is $2,400. It rose by 1.2%.",
    "售价为 2,400 美元。上涨了 1.2%。",
    mode,
    mode === "para" ? 1 : 2,
  );
}
console.log("PARAGRAPH, SENTENCE AND SMART BREAKS PASSED");
