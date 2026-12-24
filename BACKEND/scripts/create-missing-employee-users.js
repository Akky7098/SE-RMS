"use strict";

const mongoose = require("mongoose");
const bcrypt = require("bcryptjs");

const connectDB = require("../src/config/db");

const { User } = require("../src/user/user.model");
const { Employee } = require("../src/employee/employee.model");

// Initial password requested by management.
const INITIAL_PASSWORD = "SE123456";
const SALT_ROUNDS = 12;

// Dry-run is the default. --apply is required for database writes.
const APPLY_CHANGES = process.argv.includes("--apply");

// Production writes also require explicit database-name confirmation.
const DB_CONFIRMATION = process.argv
  .find((arg) => arg.startsWith("--confirm-db="))
  ?.split("=")[1];

const stats = {
  eligible: 0,
  created: 0,
  existingSkipped: 0,
  mappingsRepaired: 0,
  alreadyMatched: 0,
  missingEmail: 0,
  duplicateEmail: 0,
  conflicts: 0,
  failed: 0,
};

const normalizeEmail = (email) =>
  String(email || "").trim().toLowerCase();

/**
 * Official email has priority.
 * Personal email is used only when official email is unavailable.
 */
const getEmployeeLoginEmail = (employee) => {
  const officialEmail = normalizeEmail(employee.officialEmail);

  if (officialEmail) {
    return officialEmail;
  }

  return normalizeEmail(employee.personalEmail);
};

const sameId = (first, second) =>
  Boolean(first && second) &&
  String(first) === String(second);

const isEmptyReference = (value) =>
  value === null || value === undefined;

const log = (message) => console.log(message);

const getEmployeeUser = async (employee) => {
  if (!employee.user) {
    return null;
  }

  return User.findById(employee.user)
    .select("_id email employee status role")
    .lean();
};

const getUserByEmail = async (email) => {
  return User.findOne({ email })
    .select("_id email employee status role")
    .lean();
};

/**
 * Repair an existing user's missing employee mapping.
 * Existing password, email, role and status are untouched.
 */
const reconcileExistingUser = async (employee, user) => {
  const employeeId = employee._id;
  const userId = user._id;

  if (
    user.employee &&
    !sameId(user.employee, employeeId)
  ) {
    throw new Error(
      "User.employee already points to another employee"
    );
  }

  if (
    employee.user &&
    !sameId(employee.user, userId)
  ) {
    throw new Error(
      "Employee.user already points to another user"
    );
  }

  const userAlreadyLinked = sameId(
    user.employee,
    employeeId
  );

  const employeeAlreadyLinked = sameId(
    employee.user,
    userId
  );

  if (userAlreadyLinked && employeeAlreadyLinked) {
    log(
      `[MATCHED] ${employee.employeeCode}: Both references already match`
    );

    stats.alreadyMatched++;
    stats.existingSkipped++;
    return;
  }

  if (!APPLY_CHANGES) {
    log(
      `[DRY RUN - REPAIR] ${employee.employeeCode}: ` +
      "Existing account found; mapping can be repaired"
    );

    stats.mappingsRepaired++;
    stats.existingSkipped++;
    return;
  }

  let userReferenceChanged = false;
  let employeeReferenceChanged = false;

  try {
    // Repair User -> Employee.
    if (!userAlreadyLinked) {
      const userUpdate = await User.updateOne(
        {
          _id: userId,
          employee: { $in: [null] },
        },
        {
          $set: {
            employee: employeeId,
          },
        }
      );

      if (userUpdate.modifiedCount !== 1) {
        throw new Error(
          "Could not safely update User.employee"
        );
      }

      userReferenceChanged = true;
    }

    // Repair Employee -> User.
    if (!employeeAlreadyLinked) {
      const employeeUpdate = await Employee.updateOne(
        {
          _id: employeeId,
          user: { $in: [null] },
          status: "ACTIVE",
          archived: { $ne: true },
        },
        {
          $set: {
            user: userId,
          },
        }
      );

      if (employeeUpdate.modifiedCount !== 1) {
        throw new Error(
          "Could not safely update Employee.user"
        );
      }

      employeeReferenceChanged = true;
    }

    // Verify both database references.
    const [verifiedUser, verifiedEmployee] =
      await Promise.all([
        User.findById(userId)
          .select("employee")
          .lean(),

        Employee.findById(employeeId)
          .select("user")
          .lean(),
      ]);

    if (
      !verifiedUser ||
      !verifiedEmployee ||
      !sameId(verifiedUser.employee, employeeId) ||
      !sameId(verifiedEmployee.user, userId)
    ) {
      throw new Error(
        "Two-way mapping verification failed"
      );
    }

    log(
      `[REPAIRED] ${employee.employeeCode}: Both references now match`
    );

    stats.mappingsRepaired++;
    stats.existingSkipped++;
  } catch (error) {
    // Roll back only references changed by this iteration.
    if (employeeReferenceChanged) {
      await Employee.updateOne(
        {
          _id: employeeId,
          user: userId,
        },
        {
          $unset: { user: "" },
        }
      ).catch((rollbackError) => {
        console.error(
          "[ROLLBACK ERROR] Employee:",
          rollbackError.message
        );
      });
    }

    if (userReferenceChanged) {
      await User.updateOne(
        {
          _id: userId,
          employee: employeeId,
        },
        {
          $unset: { employee: "" },
        }
      ).catch((rollbackError) => {
        console.error(
          "[ROLLBACK ERROR] User:",
          rollbackError.message
        );
      });
    }

    throw error;
  }
};

/**
 * Create a new User for an employee who does not
 * already have an account.
 */
const createEmployeeUser = async (
  employee,
  passwordHash,
  email
) => {
  let createdUserId = null;
  let employeeReferenceChanged = false;

  try {
    if (!APPLY_CHANGES) {
      const emailSource = normalizeEmail(employee.officialEmail)
        ? "OFFICIAL"
        : "PERSONAL FALLBACK";

      log(
        `[DRY RUN - CREATE] ${employee.employeeCode} | ` +
        `${employee.fullName} | ${email} | ${emailSource}`
      );

      stats.created++;
      return;
    }

    const user = await User.create({
      displayName: employee.fullName.trim(),
      email,
      passwordHash,

      role: "EMPLOYEE",
      systemRole: "STANDARD_USER",
      status: "ACTIVE",

      authProviders: ["local"],
      emailVerified: false,

      employee: employee._id,
    });

    createdUserId = user._id;

    // Link Employee -> User only when currently empty.
    const employeeUpdate = await Employee.updateOne(
      {
        _id: employee._id,
        user: { $in: [null] },
        status: "ACTIVE",
        archived: { $ne: true },
      },
      {
        $set: {
          user: user._id,
        },
      }
    );

    if (employeeUpdate.modifiedCount !== 1) {
      throw new Error(
        "Employee linking failed"
      );
    }

    employeeReferenceChanged = true;

    // Verify both directions.
    const [verifiedUser, verifiedEmployee] =
      await Promise.all([
        User.findById(user._id)
          .select("employee")
          .lean(),

        Employee.findById(employee._id)
          .select("user")
          .lean(),
      ]);

    if (
      !verifiedUser ||
      !verifiedEmployee ||
      !sameId(verifiedUser.employee, employee._id) ||
      !sameId(verifiedEmployee.user, user._id)
    ) {
      throw new Error(
        "New account mapping verification failed"
      );
    }

    log(
      `[CREATED] ${employee.employeeCode}: Account created and both references verified`
    );

    stats.created++;
  } catch (error) {
    // Roll back only records created or changed by this iteration.
    if (employeeReferenceChanged && createdUserId) {
      await Employee.updateOne(
        {
          _id: employee._id,
          user: createdUserId,
        },
        {
          $unset: { user: "" },
        }
      ).catch((rollbackError) => {
        console.error(
          "[ROLLBACK ERROR] Employee:",
          rollbackError.message
        );
      });
    }

    if (createdUserId) {
      await User.deleteOne({
        _id: createdUserId,
        employee: employee._id,
      }).catch((rollbackError) => {
        console.error(
          "[ROLLBACK ERROR] User:",
          rollbackError.message
        );
      });
    }

    throw error;
  }
};

/**
 * Main execution.
 */
const run = async () => {
  try {
    log("\n==========================================");
    log("EMPLOYEE USER ACCOUNT PROVISIONING");
    log("==========================================");

    log(
      `Execution mode: ${
        APPLY_CHANGES ? "APPLY" : "DRY RUN"
      }`
    );

    await connectDB();

    const databaseName = mongoose.connection.name;

    log(`[DB] Connected database: ${databaseName}`);

    // Prevent accidental writes to an unconfirmed database.
    if (
      APPLY_CHANGES &&
      DB_CONFIRMATION !== databaseName
    ) {
      throw new Error(
        "Database confirmation missing or incorrect. " +
        "Use --confirm-db=<exact database name> with --apply."
      );
    }

    // Include active, non-archived employees with either email.
    const employees = await Employee.find({
      status: "ACTIVE",
      archived: { $ne: true },

      $or: [
        {
          officialEmail: {
            $type: "string",
            $regex: /\S/,
          },
        },
        {
          personalEmail: {
            $type: "string",
            $regex: /\S/,
          },
        },
      ],
    })
      .select(
        "_id employeeCode fullName officialEmail personalEmail user status archived"
      )
      .lean();

    stats.eligible = employees.length;

    log(
      `[INFO] Eligible employees: ${employees.length}`
    );

    // Identify duplicate selected login emails.
    const emailCounts = new Map();

    for (const employee of employees) {
      const email = getEmployeeLoginEmail(employee);

      if (email) {
        emailCounts.set(
          email,
          (emailCounts.get(email) || 0) + 1
        );
      }
    }

    // Hash once with the same bcrypt algorithm and cost
    // as the existing authentication utility.
    const passwordHash = await bcrypt.hash(
      INITIAL_PASSWORD,
      SALT_ROUNDS
    );

    for (const employee of employees) {
      try {
        const email = getEmployeeLoginEmail(employee);

        if (!employee.fullName?.trim()) {
          log(
            `[SKIP] ${employee.employeeCode}: Missing employee name`
          );

          stats.failed++;
          continue;
        }

        if (!email) {
          log(
            `[SKIP] ${employee.employeeCode}: No usable email`
          );

          stats.missingEmail++;
          continue;
        }

        if (emailCounts.get(email) > 1) {
          log(
            `[CONFLICT] ${employee.employeeCode}: Duplicate employee login email ${email}`
          );

          stats.duplicateEmail++;
          stats.conflicts++;
          continue;
        }

        // Find existing user through email.
        const userByEmail = await getUserByEmail(email);

        // Find existing user through Employee.user.
        const userByEmployeeReference =
          await getEmployeeUser(employee);

        // Never guess when references identify different users.
        if (
          userByEmail &&
          userByEmployeeReference &&
          !sameId(
            userByEmail._id,
            userByEmployeeReference._id
          )
        ) {
          throw new Error(
            "Email and Employee.user identify different users"
          );
        }

        const existingUser =
          userByEmail || userByEmployeeReference;

        if (existingUser) {
          // Do not overwrite existing login credentials.
          if (
            normalizeEmail(existingUser.email) !== email
          ) {
            throw new Error(
              "Existing user has a different email; manual review required"
            );
          }

          await reconcileExistingUser(
            employee,
            existingUser
          );

          continue;
        }

        // A non-empty but broken Employee.user reference
        // must not be silently overwritten.
        if (!isEmptyReference(employee.user)) {
          throw new Error(
            "Employee.user references a missing account"
          );
        }

        // Create account for employee without a user.
        await createEmployeeUser(
          employee,
          passwordHash,
          email
        );
      } catch (error) {
        log(
          `[REVIEW REQUIRED] ${employee.employeeCode}: ${error.message}`
        );

        stats.failed++;

        if (error.code === 11000) {
          log(
            "[INFO] Duplicate key detected. Check for an existing account or concurrent operation."
          );
        }
      }
    }

    log("\n==========================================");
    log("PROVISIONING SUMMARY");
    log("==========================================");

    log(`Eligible employees : ${stats.eligible}`);
    log(`Created / To create: ${stats.created}`);
    log(`Existing skipped   : ${stats.existingSkipped}`);
    log(`Mappings repaired  : ${stats.mappingsRepaired}`);
    log(`Already matched    : ${stats.alreadyMatched}`);
    log(`Missing email      : ${stats.missingEmail}`);
    log(`Duplicate emails   : ${stats.duplicateEmail}`);
    log(`Conflicts          : ${stats.conflicts}`);
    log(`Failed             : ${stats.failed}`);

    log("==========================================");

    if (!APPLY_CHANGES) {
      log("\nDRY RUN COMPLETE.");
      log("No database records were modified.");
      log("Review the results before applying changes.");
    } else {
      log("\nEXECUTION COMPLETE.");
      log("Review conflicts and failures before closing.");
    }

    if (stats.failed > 0 || stats.conflicts > 0) {
      process.exitCode = 1;
    }
  } catch (error) {
    console.error(
      "\n[FATAL] Provisioning stopped:",
      error.message
    );

    process.exitCode = 1;
  } finally {
    if (mongoose.connection.readyState !== 0) {
      await mongoose.connection.close();
      log("[DB] MongoDB connection closed");
    }
  }
};

run();
