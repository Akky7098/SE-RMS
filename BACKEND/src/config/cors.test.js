const { test } = require("node:test");
const assert = require("node:assert/strict");
const express = require("express");
const cors = require("cors");
const { createCorsOptions } = require("./cors");

test("login preflight allows production and localhost frontends with credentials", async () => {
  const app = express();
  app.use(cors(createCorsOptions()));
  app.use((err, req, res, next) => res.status(err.statusCode || 500).json({ message: err.message }));
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  try {
    for (const origin of ["https://www.erp1.sandeepedgetech.com", "https://nuvanata.io", "http://localhost:3000", "https://localhost:3000", "http://localhost:5173", "http://127.0.0.1:3000", "http://[::1]:3000", "https://www.nuvanata.io", "https://erp1.sandeepedgetech.com"]) {
      const response = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/auth/login`, {
        method: "OPTIONS",
        headers: { Origin: origin, "Access-Control-Request-Method": "POST", "Access-Control-Request-Headers": "content-type,authorization" },
      });
      assert.equal(response.status, 204);
      assert.equal(response.headers.get("access-control-allow-origin"), origin);
      assert.equal(response.headers.get("access-control-allow-credentials"), "true");
      assert.match(response.headers.get("access-control-allow-headers"), /Authorization/);
    }
    const rejected = await fetch(`http://127.0.0.1:${server.address().port}/api/v1/auth/login`, {
      method: "OPTIONS",
      headers: { Origin: "https://www.erp1.sandeepedgetech.com.attacker.example", "Access-Control-Request-Method": "POST" },
    });
    assert.equal(rejected.status, 403);
    assert.equal(rejected.headers.get("access-control-allow-origin"), null);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
});

test("requests without an Origin remain allowed", () => {
  createCorsOptions().origin(undefined, (error, allowed) => {
    assert.equal(error, null);
    assert.equal(allowed, true);
  });
});

 test("arbitrary domains and deceptive localhost suffixes remain blocked", () => {
  for (const origin of ["https://localhost.attacker.example", "https://nuvanata.io.attacker.example", "null", "file://localhost"]) {
    createCorsOptions().origin(origin, error => assert.equal(error.statusCode, 403));
  }
});
