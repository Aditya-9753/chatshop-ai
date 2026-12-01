/**
 * Unit Tests: response.handler.js
 * Tests every static method of the ResponseHandler class.
 */
const ResponseHandler = require("../../../src/utils/response.handler");

// Minimal mock of Express res object
function mockRes() {
  const res = {};
  res.status = jest.fn().mockReturnValue(res);
  res.json = jest.fn().mockReturnValue(res);
  return res;
}

describe("ResponseHandler", () => {
  describe("success()", () => {
    it("sends 200 with success: true", () => {
      const res = mockRes();
      ResponseHandler.success(res, { id: 1 }, "Done");
      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        message: "Done",
        data: { id: 1 },
      });
    });

    it("uses custom status code when provided", () => {
      const res = mockRes();
      ResponseHandler.success(res, null, "OK", 202);
      expect(res.status).toHaveBeenCalledWith(202);
    });

    it("defaults message to 'Success'", () => {
      const res = mockRes();
      ResponseHandler.success(res, null);
      expect(res.json.mock.calls[0][0].message).toBe("Success");
    });
  });

  describe("error()", () => {
    it("sends 500 with success: false by default", () => {
      const res = mockRes();
      ResponseHandler.error(res, "Something broke");
      expect(res.status).toHaveBeenCalledWith(500);
      expect(res.json).toHaveBeenCalledWith({
        success: false,
        message: "Something broke",
      });
    });

    it("includes errors array when provided", () => {
      const res = mockRes();
      const errs = [{ msg: "bad" }];
      ResponseHandler.error(res, "Fail", 400, errs);
      const body = res.json.mock.calls[0][0];
      expect(body.errors).toEqual(errs);
    });

    it("does not include errors key when errors is null", () => {
      const res = mockRes();
      ResponseHandler.error(res, "Fail", 400, null);
      const body = res.json.mock.calls[0][0];
      expect(body).not.toHaveProperty("errors");
    });
  });

  describe("created()", () => {
    it("sends 201", () => {
      const res = mockRes();
      ResponseHandler.created(res, { name: "Widget" }, "Created");
      expect(res.status).toHaveBeenCalledWith(201);
      expect(res.json.mock.calls[0][0].success).toBe(true);
    });
  });

  describe("notFound()", () => {
    it("sends 404", () => {
      const res = mockRes();
      ResponseHandler.notFound(res, "Not here");
      expect(res.status).toHaveBeenCalledWith(404);
      expect(res.json.mock.calls[0][0].success).toBe(false);
    });
  });

  describe("unauthorized()", () => {
    it("sends 401", () => {
      const res = mockRes();
      ResponseHandler.unauthorized(res, "No token");
      expect(res.status).toHaveBeenCalledWith(401);
    });
  });

  describe("forbidden()", () => {
    it("sends 403", () => {
      const res = mockRes();
      ResponseHandler.forbidden(res, "Nope");
      expect(res.status).toHaveBeenCalledWith(403);
    });
  });

  describe("badRequest()", () => {
    it("sends 400", () => {
      const res = mockRes();
      ResponseHandler.badRequest(res, "Invalid input");
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json.mock.calls[0][0].success).toBe(false);
    });
  });

  describe("validationError()", () => {
    it("uses the first error's msg as the message", () => {
      const res = mockRes();
      const errs = [{ msg: "Name is required" }, { msg: "Email invalid" }];
      ResponseHandler.validationError(res, errs);
      expect(res.json.mock.calls[0][0].message).toBe("Name is required");
    });

    it("falls back to 'Validation failed' when errors array is empty", () => {
      const res = mockRes();
      ResponseHandler.validationError(res, []);
      expect(res.json.mock.calls[0][0].message).toBe("Validation failed");
    });
  });

  describe("paginated()", () => {
    it("sends 200 with pagination metadata", () => {
      const res = mockRes();
      const data = [{ id: 1 }];
      ResponseHandler.paginated(res, data, {
        currentPage: 2,
        totalPages: 5,
        total: 100,
        limit: 20,
      });
      expect(res.status).toHaveBeenCalledWith(200);
      const body = res.json.mock.calls[0][0];
      expect(body.pagination.currentPage).toBe(2);
      expect(body.pagination.totalPages).toBe(5);
      expect(body.pagination.total).toBe(100);
    });
  });
});
