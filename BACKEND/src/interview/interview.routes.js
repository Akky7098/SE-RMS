const express =
  require("express");

const router =
  express.Router();

const interviewController =
  require(
    "./interview.controller"
  );

const {
  uploadInterviewEvaluationAttachment,
} =
  require(
    "./interviewEvaluationUpload.middleware"
  );

const {
  authenticate,
} =
  require(
    "../middleware/auth.middleware"
  );

const ApiError = require("../utils/ApiError");
const { canManageInterview } = require("./interview.service");

// Match the existing Recruitment route's management roles and
// respect explicit RECRUITMENT create access for HR members.
const requireInterviewSchedulingAccess = async (req, res, next) => {
  try {
    if (await canManageInterview(req.user)) {
      return next();
    }

    return next(new ApiError(403, "You do not have permission to schedule interviews"));
  } catch (error) {
    return next(error);
  }
};

/* =========================================================
   AUTH
========================================================= */

router.use(
  authenticate
);

/* =========================================================
   META
========================================================= */

router.get(
  "/meta",

  requireInterviewSchedulingAccess,

  interviewController
    .getMeta
);

/* =========================================================
   LIST
========================================================= */

router.get(
  "/",

  interviewController
    .list
);

/* =========================================================
   SCHEDULE
========================================================= */

router.post(
  "/candidate/:candidateId",

  requireInterviewSchedulingAccess,

  interviewController
    .schedule
);

/* =========================================================
   EVALUATION DOCUMENT — TEMP UPLOAD

   IMPORTANT:
   Must appear before /:interviewId route.
========================================================= */

router.post(
  "/:interviewId/evaluation/attachment",

  uploadInterviewEvaluationAttachment,

  interviewController
    .uploadEvaluationAttachment
);

/* =========================================================
   TEMP ATTACHMENT PREVIEW
========================================================= */

router.get(
  "/:interviewId/evaluation/attachment/temp/:storedName",

  interviewController
    .openTemporaryEvaluationAttachment
);

/* =========================================================
   REMOVE TEMP ATTACHMENT
========================================================= */

router.delete(
  "/:interviewId/evaluation/attachment",

  interviewController
    .removeEvaluationAttachment
);

/* =========================================================
   PERMANENT ATTACHMENT
========================================================= */

router.get(
  "/:interviewId/evaluation/attachment",

  interviewController
    .openEvaluationAttachment
);

/* =========================================================
   GET EVALUATION
========================================================= */

router.get(
  "/:interviewId/evaluation",

  interviewController
    .getEvaluation
);

/* =========================================================
   COMPLETE EVALUATION
========================================================= */

router.post(
  "/:interviewId/evaluation",

  interviewController
    .submitEvaluation
);

/* =========================================================
   DETAIL
========================================================= */

router.get(
  "/:interviewId",

  interviewController
    .detail
);

/* =========================================================
   RESCHEDULE
========================================================= */

router.patch(
  "/:interviewId/reschedule",

  interviewController
    .reschedule
);

/* =========================================================
   CANCEL
========================================================= */

router.patch(
  "/:interviewId/cancel",

  interviewController
    .cancel
);

/* =========================================================
   CHECK-IN
========================================================= */

router.post(
  "/:interviewId/check-in",

  interviewController
    .checkIn
);

module.exports =
  router;