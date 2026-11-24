const { test } = require("node:test");
const assert = require("node:assert/strict");
const jwt = require("jsonwebtoken");

// Isolate configuration from deployment credentials and local dotenv files.
const envPath = require.resolve("../config/env");
require.cache[envPath] = { id: envPath, filename: envPath, loaded: true, exports: {
  jwtAccessSecret: "test-access-secret",
  jwtRefreshSecret: "test-refresh-secret",
  jwtAccessExpiresIn: "7d",
  refreshTokenDays: 7,
  cookieName: "test-refresh",
  cookieSecure: true,
  cookieSameSite: "none",
} };
const { signAccessToken, signRefreshToken } = require("./jwt");
const { setRefreshCookie } = require("./cookies");

test("access and refresh tokens last seven days and expire afterwards", () => {
  for (const [token, secret] of [
    [signAccessToken({ _id: "user1", role: "EMPLOYEE" }), "test-access-secret"],
    [signRefreshToken("user1", "session1"), "test-refresh-secret"],
  ]) {
    const payload = jwt.verify(token, secret);
    assert.equal(payload.exp - payload.iat, 7 * 86400);
    for (const elapsed of [5 * 60, 15 * 60, 7 * 86400 - 1]) {
      assert.equal(jwt.verify(token, secret, { clockTimestamp: payload.iat + elapsed }).sub, "user1");
    }
    assert.throws(() => jwt.verify(token, secret, { clockTimestamp: payload.exp }), /expired/);
  }
});

test("refresh cookie persists for seven days with production cookie flags", () => {
  setRefreshCookie({ cookie(name, value, options) {
    assert.equal(name, "test-refresh");
    assert.equal(value, "token");
    assert.equal(options.maxAge, 7 * 86400 * 1000);
    assert.equal(options.httpOnly, true);
    assert.equal(options.secure, true);
    assert.equal(options.sameSite, "none");
  } }, "token");
});
