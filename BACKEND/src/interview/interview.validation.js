const mongoose = require("mongoose");

const ApiError = require("../utils/ApiError");

const {
  INTERVIEW_MODES,
} = require("./interview.model");

const {
  RECOMMENDATIONS,
  FINAL_DECISIONS,
} = require("./interviewEvaluation.model");

const OFFICE_LOCATIONS = [
  "DELHI",
  "SONIPAT",
];

/* =========================================================
   HELPERS
========================================================= */

const cleanString = (value) => {
  if (
    value === undefined ||
    value === null
  ) {
    return "";
  }

  return String(value).trim();
};

const requireObjectId = (
  value,
  message
) => {
  if (
    !mongoose.Types.ObjectId.isValid(value)
  ) {
    throw new ApiError(
      400,
      message
    );
  }

  return value;
};

/* =========================================================
   SCHEDULE TIMESTAMP VALIDATION

   Supports valid past, present and future dates.

   Rejects missing values, invalid dates, impossible
   calendar dates and timezone-ambiguous timestamps.
========================================================= */

const parseInterviewScheduledAt = (value) => {
  if (
    value instanceof Date &&
    Number.isFinite(value.getTime())
  ) {
    return new Date(
      value.getTime()
    );
  }

  const match =
    typeof value === "string" &&
    value.match(
      /^(\d{4})-(\d{2})-(\d{2})T([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d)(?:\.\d{1,3})?)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/
    );

  if (!match) {
    throw new ApiError(
      400,
      "Invalid interview date and time"
    );
  }

  const year = Number(match[1]);

  const month = Number(match[2]);

  const day = Number(match[3]);

  const leap =
    year % 4 === 0 &&
    (
      year % 100 !== 0 ||
      year % 400 === 0
    );

  const monthDays = [
    31,
    leap ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];

  if (
    year < 1 ||
    month < 1 ||
    month > 12 ||
    day < 1 ||
    day > monthDays[month - 1]
  ) {
    throw new ApiError(
      400,
      "Invalid interview calendar date"
    );
  }

  const parsed = new Date(value);

  if (
    !Number.isFinite(
      parsed.getTime()
    )
  ) {
    throw new ApiError(
      400,
      "Invalid interview date and time"
    );
  }

  return parsed;
};

/* =========================================================
   INDIA DATE/TIME

   Input:
     Date: YYYY-MM-DD
     Time: HH:mm

   Converted into a valid Date using IST.
========================================================= */

const createIndiaDateTime = (
  date,
  time
) => {
  const cleanDate = cleanString(date);

  const cleanTime = cleanString(time);

  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(
      cleanDate
    )
  ) {
    throw new ApiError(
      400,
      "Interview date must be YYYY-MM-DD"
    );
  }

  if (
    !/^([01]\d|2[0-3]):[0-5]\d$/.test(
      cleanTime
    )
  ) {
    throw new ApiError(
      400,
      "Interview time must be HH:mm"
    );
  }

  /*
   * Indian Standard Time: UTC+05:30.
   * Historical interview dates are permitted.
   */

  return parseInterviewScheduledAt(
    `${cleanDate}T${cleanTime}:00+05:30`
  );
};

/* =========================================================
   SCHEDULE
========================================================= */

const validateScheduleInterview = (
  body = {}
) => {
  const mode = cleanString(
    body.mode
  ).toUpperCase();

  const officeLocation = cleanString(
    body.officeLocation
  ).toUpperCase();

  const roundNumber = Number(
    body.roundNumber
  );

  const durationMinutes =
    body.durationMinutes === undefined
      ? 30
      : Number(body.durationMinutes);

  if (
    !Number.isInteger(roundNumber) ||
    roundNumber < 1 ||
    roundNumber > 10
  ) {
    throw new ApiError(
      400,
      "Valid interview round number is required"
    );
  }

  if (
    !INTERVIEW_MODES.includes(mode)
  ) {
    throw new ApiError(
      400,
      "Invalid interview mode"
    );
  }

  if (
    mode === "IN_PERSON" &&
    !OFFICE_LOCATIONS.includes(
      officeLocation
    )
  ) {
    throw new ApiError(
      400,
      "Please select Delhi or Sonipat office"
    );
  }

  if (
    mode === "ONLINE" &&
    !cleanString(body.meetingLink)
  ) {
    throw new ApiError(
      400,
      "Meeting link is required for online interview"
    );
  }

  if (
    !Number.isFinite(durationMinutes) ||
    durationMinutes < 10 ||
    durationMinutes > 480
  ) {
    throw new ApiError(
      400,
      "Interview duration must be between 10 and 480 minutes"
    );
  }

  requireObjectId(
    body.interviewer,
    "Valid interviewer is required"
  );

  const scheduledAt = createIndiaDateTime(
    body.interviewDate,
    body.interviewTime
  );

  return {
    roundNumber,

    roundName: cleanString(
      body.roundName
    ),

    mode,

    officeLocation:
      mode === "IN_PERSON"
        ? officeLocation
        : "",

    meetingLink:
      mode === "ONLINE"
        ? cleanString(
            body.meetingLink
          )
        : "",

    scheduledAt,

    durationMinutes,

    interviewer:
      body.interviewer,

    remarks: cleanString(
      body.remarks
    ),
  };
};

/* =========================================================
   RESCHEDULE

   Accept valid past, present and future dates.
========================================================= */

const validateRescheduleInterview = (
  body = {}
) => {
  const scheduledAt = createIndiaDateTime(
    body.interviewDate,
    body.interviewTime
  );

  const interviewer =
    body.interviewer
      ? requireObjectId(
          body.interviewer,
          "Invalid interviewer"
        )
      : null;

  return {
    scheduledAt,

    interviewer,

    remarks: cleanString(
      body.remarks
    ),
  };
};

/* =========================================================
   EVALUATION
========================================================= */

const validateEvaluation = (
  body = {}
) => {
  const ratingFields = [
    "technicalSkills",
    "relevantExperience",
    "communication",
    "problemSolving",
    "roleFit",
    "professionalism",
    "overallRating",
  ];

  const data = {};

  for (const field of ratingFields) {
    const value = Number(
      body[field]
    );

    if (
      !Number.isFinite(value) ||
      value < 1 ||
      value > 5
    ) {
      throw new ApiError(
        400,
        `${field} rating must be between 1 and 5`
      );
    }

    data[field] = value;
  }

  const recommendation = cleanString(
    body.recommendation
  ).toUpperCase();

  const finalDecision = cleanString(
    body.finalDecision
  ).toUpperCase();

  if (
    !RECOMMENDATIONS.includes(
      recommendation
    )
  ) {
    throw new ApiError(
      400,
      "Invalid interview recommendation"
    );
  }

  if (
    !FINAL_DECISIONS.includes(
      finalDecision
    )
  ) {
    throw new ApiError(
      400,
      "Invalid final interview decision"
    );
  }

  return {
    ...data,

    recommendation,

    finalDecision,

    strengths: cleanString(
      body.strengths
    ),

    concerns: cleanString(
      body.concerns
    ),

    remarks: cleanString(
      body.remarks
    ),
  };
};

/* =========================================================
   EXPORT
========================================================= */

module.exports = {
  validateScheduleInterview,
  validateRescheduleInterview,
  validateEvaluation,
  createIndiaDateTime,
  parseInterviewScheduledAt,
};