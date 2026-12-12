const { test } = require("node:test");
const assert = require("node:assert/strict");
const detection = require("../src/modules/systemGuardian/services/detection.service");
const incidentService = require("../src/modules/systemGuardian/services/incident.service");

test("Guardian drain waits for fire-and-forget incident persistence", async () => {
  const original = incidentService.createOrUpdateIncident;
  let persisted = false;
  process.env.GUARDIAN_ENABLED = "true";
  incidentService.createOrUpdateIncident = async () => {
    await new Promise((resolve) => setTimeout(resolve, 10));
    persisted = true;
  };

  try {
    const req = {
      path: "/api/test",
      originalUrl: "/api/test",
      method: "GET",
      headers: {},
      query: {},
      body: {},
      params: {},
    };
    detection.captureError({ req, err: new Error("test server error"), statusCode: 500 });
    await detection.drain();
    assert.equal(persisted, true);
  } finally {
    incidentService.createOrUpdateIncident = original;
  }
});
