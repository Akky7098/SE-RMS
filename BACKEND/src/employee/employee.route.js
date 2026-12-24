const express =
  require(
    "express"
  );

const {
  authenticate,
} =
  require(
    "../middleware/auth.middleware"
  );

const {
  requirePermission,
} =
  require(
    "../middleware/permission.middleware"
  );

const {
  createEmployee,
  listEmployees,
  getOrganization,
  getEmployeeMeta,
  getEmployee,
  updateEmployee,
  exitEmployee,
  getDirectReports,
  getReportingTree,
  linkUser,
} =
  require(
    "./employee.controller"
  );

const router =
  express.Router();

/* =========================================================
   AUTH
========================================================= */

router.use(
  authenticate
);

const bank = require('./employee.bank');
const master = require('./employee.master.http');
router.get('/:id/salary-structure.pdf', requirePermission('EMPLOYEE', 'UPDATE'), bank.guard, require('./employee.salary-pdf').download);
router.get('/:id/master-details', requirePermission('EMPLOYEE', 'UPDATE'), bank.guard, master.details);
router.put('/:id/master-details', requirePermission('EMPLOYEE', 'UPDATE'), bank.guard, master.details);
router.get('/:id/bank-details', requirePermission('EMPLOYEE', 'UPDATE'), bank.guard, bank.details);
router.put('/:id/bank-details', requirePermission('EMPLOYEE', 'UPDATE'), bank.guard, bank.details);
router.post('/import-bank', requirePermission('EMPLOYEE', 'UPDATE'), bank.guard, (req, res, next) => {
  require('./employee.import').upload(req, res, error => {
    if (error) return res.status(400).json({ success: false, message: error.message });
    bank.importBank(req, res, next);
  });
});

// Import never updates existing employees or provisions login accounts.
const employeeImport = require('./employee.import');
router.post('/import', requirePermission('EMPLOYEE', 'CREATE'), (req, res, next) => {
  employeeImport.upload(req, res, error => {
    if (error) return res.status(400).json({ success: false, message: error.message });
    employeeImport.handle(req, res, next);
  });
});

/* =========================================================
   META
========================================================= */

router.get(
  "/meta",

  requirePermission(
    "EMPLOYEE",
    "VIEW"
  ),

  getEmployeeMeta
);

/* =========================================================
   ORGANIZATION
========================================================= */

router.get(
  "/organization",

  requirePermission(
    "EMPLOYEE",
    "VIEW"
  ),

  getOrganization
);

/* =========================================================
   LIST
========================================================= */

router.get(
  "/",

  requirePermission(
    "EMPLOYEE",
    "VIEW"
  ),

  listEmployees
);

/* =========================================================
   CREATE

   Existing/legacy employee creation still works through
   this endpoint.

   Recruitment onboarding normally uses:
   /employee-onboarding/:id/create-employee
========================================================= */

router.post(
  "/",

  requirePermission(
    "EMPLOYEE",
    "CREATE"
  ),

  createEmployee
);

/* =========================================================
   DIRECT REPORTS
========================================================= */

router.get(
  "/:id/direct-reports",

  requirePermission(
    "EMPLOYEE",
    "VIEW"
  ),

  getDirectReports
);

/* =========================================================
   REPORTING TREE
========================================================= */

router.get(
  "/:id/reporting-tree",

  requirePermission(
    "EMPLOYEE",
    "VIEW"
  ),

  getReportingTree
);

/* =========================================================
   LINK USER
========================================================= */

router.patch(
  "/:id/link-user",

  requirePermission(
    "EMPLOYEE",
    "UPDATE"
  ),

  linkUser
);

/* =========================================================
   EXIT
========================================================= */

router.patch(
  "/:id/exit",

  requirePermission(
    "EMPLOYEE",
    "UPDATE"
  ),

  exitEmployee
);

/* =========================================================
   DETAIL
========================================================= */

router.get(
  "/:id",

  requirePermission(
    "EMPLOYEE",
    "VIEW"
  ),

  getEmployee
);

/* =========================================================
   UPDATE
========================================================= */

router.patch(
  "/:id",

  requirePermission(
    "EMPLOYEE",
    "UPDATE"
  ),

  updateEmployee
);

/* =========================================================
   EXPORT
========================================================= */

module.exports =
  router;
