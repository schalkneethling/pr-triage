import type { MinedPr, MinedReview } from "../src/types.ts";

export function review(overrides: Partial<MinedReview> = {}): MinedReview {
  return {
    author: "reviewer",
    authorIsBot: false,
    state: "COMMENTED",
    submittedAt: "2024-03-02T00:00:00Z",
    commitOid: "c1",
    inlineComments: 0,
    ...overrides,
  };
}

export function pr(overrides: Partial<MinedPr> = {}): MinedPr {
  return {
    number: 1,
    title: "fix: something",
    body: "",
    author: "alice",
    authorIsBot: false,
    authorAssociation: "CONTRIBUTOR",
    createdAt: "2024-03-01T00:00:00Z",
    mergedAt: "2024-03-05T00:00:00Z",
    baseRefOid: "base",
    headRefOid: "head",
    mergeCommitOid: "merge1",
    reviews: [],
    ...overrides,
  };
}

export const SAMPLE_DIFF = `diff --git a/lib/rules/no-foo.js b/lib/rules/no-foo.js
index 111..222 100644
--- a/lib/rules/no-foo.js
+++ b/lib/rules/no-foo.js
@@ -1,3 +1,4 @@
 const a = 1;
-const b = 2;
+const b = 3;
+const c = 4;
diff --git a/tests/lib/rules/no-foo.js b/tests/lib/rules/no-foo.js
new file mode 100644
index 000..333
--- /dev/null
+++ b/tests/lib/rules/no-foo.js
@@ -0,0 +1,2 @@
+test("a");
+test("b");
diff --git a/docs/old.md b/docs/new.md
similarity index 90%
rename from docs/old.md
rename to docs/new.md
index 444..555 100644
--- a/docs/old.md
+++ b/docs/new.md
@@ -1 +1 @@
-old
+new
`;
