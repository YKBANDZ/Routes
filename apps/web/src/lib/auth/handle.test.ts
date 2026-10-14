/**
 * Profile default tests. Run: npm test (node:test via tsx)
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { HANDLE_PATTERN, displayNameFrom, handleFrom, handleVariant, identityHints } from "./handle";

describe("handleFrom", () => {
  it("uses the email's local part, lowercased and cleaned", () => {
    assert.equal(handleFrom({ email: "Jo.Bloggs+routes@example.com", name: null }), "jo_bloggs");
    assert.equal(handleFrom({ email: "émile-zola@example.fr", name: null }), "emile_zola");
  });

  it("falls back to the name, then to 'driver'", () => {
    assert.equal(handleFrom({ email: null, name: "Ada Lovelace" }), "ada_lovelace");
    assert.equal(handleFrom({ email: null, name: null }), "driver");
    assert.equal(handleFrom({ email: "", name: "  " }), "driver");
  });

  it("always produces a valid handle", () => {
    for (const email of ["a@x.com", "__@x.com", "!!!@x.com", "averyveryveryverylongemailaddress@example.com", "x.y.z@x.com"]) {
      const handle = handleFrom({ email, name: null });
      assert.match(handle, HANDLE_PATTERN, `${email} → ${handle}`);
    }
  });
});

describe("handleVariant", () => {
  it("numbers the first retries and keeps within the length limit", () => {
    assert.equal(handleVariant("jo_bloggs", 0), "jo_bloggs");
    assert.equal(handleVariant("jo_bloggs", 1), "jo_bloggs_2");
    assert.equal(handleVariant("jo_bloggs", 3), "jo_bloggs_4");
    const long = handleVariant("averyveryveryverylongname", 1);
    assert.ok(long.length <= 24);
    assert.match(long, /_2$/);
    assert.match(handleVariant("jo", 4), /^jo_\d{4}$/);
  });
});

describe("displayNameFrom / identityHints", () => {
  it("prefers the provider name, then the email", () => {
    assert.equal(displayNameFrom({ email: "jo@example.com", name: "Jo Bloggs" }), "Jo Bloggs");
    assert.equal(displayNameFrom({ email: "jo.bloggs@example.com", name: null }), "jo.bloggs");
    assert.equal(displayNameFrom({ email: null, name: null }), "Driver");
  });

  it("reads Google and Apple metadata shapes", () => {
    assert.deepEqual(identityHints("jo@example.com", { full_name: "Jo Bloggs", avatar_url: "https://img/a.png" }), {
      email: "jo@example.com",
      name: "Jo Bloggs",
      avatar_url: "https://img/a.png",
    });
    assert.deepEqual(identityHints("jo@example.com", { name: "Jo", picture: "https://img/p.png" }), {
      email: "jo@example.com",
      name: "Jo",
      avatar_url: "https://img/p.png",
    });
    assert.deepEqual(identityHints(undefined, null), { email: null, name: null, avatar_url: null });
  });
});
