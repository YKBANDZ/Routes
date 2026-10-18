import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { safeNext } from "./redirect";

describe("safeNext", () => {
  it("keeps same-site paths", () => {
    assert.equal(safeNext("/me"), "/me");
    assert.equal(safeNext("/drive/7c9e6679-7425-40de-944b-e07fc1f90ae7?sim=1"), "/drive/7c9e6679-7425-40de-944b-e07fc1f90ae7?sim=1");
  });

  it("refuses anything that could leave the site", () => {
    assert.equal(safeNext("https://evil.example"), "/");
    assert.equal(safeNext("//evil.example"), "/");
    assert.equal(safeNext("/\\evil.example"), "/");
    assert.equal(safeNext("javascript:alert(1)"), "/");
    assert.equal(safeNext("/me\nSet-Cookie: x"), "/");
    assert.equal(safeNext(null), "/");
    assert.equal(safeNext("", "/me"), "/me");
  });
});
