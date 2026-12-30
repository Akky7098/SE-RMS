"use strict";

const fs = require("fs/promises");
const os = require("os");
const path = require("path");
const { execFile } = require("child_process");
const { promisify } = require("util");

const sharp = require("sharp");

const execFileAsync = promisify(execFile);

const CONFIG = Object.freeze({
  MAX_FILE_BYTES: 10 * 1024 * 1024,
  MAX_PAGES: 12,
  MAX_TEXT_LENGTH: 150000,
  MIN_TEXT_LENGTH: 40,
  MAX_CONCURRENT: 1,
  MAX_IMAGE_PIXELS: 20000000,
  DPI: 250,
  COMMAND_TIMEOUT: 15000,
  TOTAL_TIMEOUT: 90000,

  OCR_LANGUAGE:
    process.env.RESUME_OCR_LANGUAGE || "eng",

  OCR_ENABLED:
    process.env.RESUME_OCR_ENABLED === "true",
});

let activeJobs = 0;

const createError = (message, statusCode, code) => {
  const error = new Error(message);

  error.statusCode = statusCode;
  error.code = code;

  return error;
};

const cleanText = (value = "") =>
  String(value)
    .replace(/\u0000/g, "")
    .replace(/\u00a0/g, " ")
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n[ \t]+/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();

const hasReadableText = (value) => {
  const text = cleanText(value);

  const letters =
    text.match(/\p{L}/gu) || [];

  const words =
    text.match(/[\p{L}]{2,}/gu) || [];

  return (
    text.length >= CONFIG.MIN_TEXT_LENGTH &&
    letters.length >= 20 &&
    words.length >= 5
  );
};

const runCommand = async (
  command,
  args,
  deadline
) => {
  const remaining = deadline - Date.now();

  if (remaining <= 0) {
    throw createError(
      "Resume processing timed out. Please try a clearer or shorter PDF.",
      422,
      "RESUME_TIMEOUT"
    );
  }

  try {
    const result = await execFileAsync(
      command,
      args,
      {
        timeout: Math.min(
          remaining,
          CONFIG.COMMAND_TIMEOUT
        ),

        maxBuffer: 2 * 1024 * 1024,

        windowsHide: true,

        killSignal: "SIGKILL",

        env: {
          ...process.env,
          LC_ALL: "C",
          OMP_THREAD_LIMIT: "1",
        },
      }
    );

    return result.stdout || "";
  } catch (error) {
    if (error.code === "ENOENT") {
      throw createError(
        "Resume OCR is temporarily unavailable. Please contact the administrator.",
        503,
        "RESUME_OCR_UNAVAILABLE"
      );
    }

    if (error.killed) {
      throw createError(
        "Resume processing timed out. Please upload a clearer PDF.",
        422,
        "RESUME_TIMEOUT"
      );
    }

    throw createError(
      "Unable to process this resume PDF. Please verify that it is readable and not password protected.",
      422,
      "RESUME_PROCESSING_FAILED"
    );
  }
};

const validatePdf = async (filePath) => {
  const absolutePath = path.resolve(filePath);

  const stats = await fs.stat(absolutePath);

  if (
    !stats.isFile() ||
    stats.size === 0 ||
    stats.size > CONFIG.MAX_FILE_BYTES
  ) {
    throw createError(
      "Resume must be a valid PDF under 10 MB.",
      400,
      "INVALID_RESUME_SIZE"
    );
  }

  const handle = await fs.open(
    absolutePath,
    "r"
  );

  try {
    const header = Buffer.alloc(1024);

    const { bytesRead } = await handle.read(
      header,
      0,
      header.length,
      0
    );

    if (
      !header
        .subarray(0, bytesRead)
        .includes(Buffer.from("%PDF-"))
    ) {
      throw createError(
        "The uploaded file is not a valid PDF.",
        400,
        "INVALID_RESUME_PDF"
      );
    }
  } finally {
    await handle.close();
  }

  return absolutePath;
};

/* =========================================================
   EXISTING DIGITAL PDF EXTRACTION
========================================================= */

const extractLegacyText = async (filePath) => {
  const buffer = await fs.readFile(filePath);

  const pdfModule = require("pdf-parse");

  const parser =
    typeof pdfModule === "function"
      ? pdfModule
      : pdfModule?.default;

  if (typeof parser !== "function") {
    throw new Error(
      "Installed pdf-parse version is not compatible"
    );
  }

  const result = await parser(buffer);

  return cleanText(result?.text || "");
};

/* =========================================================
   PDF INFORMATION
========================================================= */

const getPdfInformation = async (
  filePath,
  deadline
) => {
  const output = await runCommand(
    "pdfinfo",
    [filePath],
    deadline
  );

  const match = output.match(
    /^Pages:\s+(\d+)/m
  );

  const pages = Number(match?.[1] || 0);

  if (!Number.isInteger(pages) || pages < 1) {
    throw createError(
      "Unable to identify resume PDF pages.",
      422,
      "INVALID_PDF_PAGES"
    );
  }

  if (pages > CONFIG.MAX_PAGES) {
    throw createError(
      `Resume PDF cannot exceed ${CONFIG.MAX_PAGES} pages.`,
      422,
      "RESUME_PAGE_LIMIT"
    );
  }

  return { pages };
};

/* =========================================================
   PAGE-WISE DIGITAL TEXT EXTRACTION
========================================================= */

const extractPageText = async (
  filePath,
  pageNumber,
  deadline
) => {
  const text = await runCommand(
    "pdftotext",
    [
      "-f",
      String(pageNumber),

      "-l",
      String(pageNumber),

      "-layout",

      "-enc",
      "UTF-8",

      "-nopgbrk",

      filePath,
      "-",
    ],
    deadline
  );

  return cleanText(text);
};

/* =========================================================
   PDF PAGE TO IMAGE
========================================================= */

const renderPdfPage = async (
  filePath,
  pageNumber,
  temporaryDirectory,
  deadline
) => {
  const prefix = path.join(
    temporaryDirectory,
    `page-${pageNumber}`
  );

  await runCommand(
    "pdftoppm",
    [
      "-f",
      String(pageNumber),

      "-l",
      String(pageNumber),

      "-r",
      String(CONFIG.DPI),

      "-scale-to",
      "3500",

      "-gray",
      "-png",
      "-singlefile",

      filePath,
      prefix,
    ],
    deadline
  );

  return `${prefix}.png`;
};

/* =========================================================
   IMAGE PREPROCESSING
========================================================= */

const enhanceImage = async (
  inputPath,
  outputPath
) => {
  await sharp(inputPath, {
    limitInputPixels: CONFIG.MAX_IMAGE_PIXELS,
    failOn: "error",
  })
    .rotate()
    .flatten({
      background: "#ffffff",
    })
    .grayscale()
    .normalise()
    .sharpen()
    .resize({
      width: 2800,
      height: 3500,
      fit: "inside",
      withoutEnlargement: true,
    })
    .png()
    .toFile(outputPath);

  return outputPath;
};

/* =========================================================
   OCR RECOGNITION
========================================================= */

const recognizeImage = async (
  imagePath,
  deadline,
  pageSegmentationMode = 3
) => {
  const text = await runCommand(
    "tesseract",
    [
      imagePath,
      "stdout",

      "-l",
      CONFIG.OCR_LANGUAGE,

      "--oem",
      "1",

      "--psm",
      String(pageSegmentationMode),
    ],
    deadline
  );

  return cleanText(text);
};

const textQualityScore = (value) => {
  const text = cleanText(value);

  const letters =
    text.match(/\p{L}/gu) || [];

  const words =
    text.match(/[\p{L}]{2,}/gu) || [];

  return letters.length + words.length * 3;
};

/* =========================================================
   OCR A SINGLE PDF PAGE
========================================================= */

const extractScannedPage = async (
  filePath,
  pageNumber,
  temporaryDirectory,
  deadline
) => {
  const originalImage = await renderPdfPage(
    filePath,
    pageNumber,
    temporaryDirectory,
    deadline
  );

  const enhancedImage = path.join(
    temporaryDirectory,
    `enhanced-${pageNumber}.png`
  );

  try {
    await enhanceImage(
      originalImage,
      enhancedImage
    );

    let bestText = await recognizeImage(
      enhancedImage,
      deadline,
      3
    );

    /*
     * Retry sparse or poorly recognized pages
     * using a different segmentation mode.
     */

    if (
      !hasReadableText(bestText) &&
      deadline - Date.now() > 5000
    ) {
      const alternativeText =
        await recognizeImage(
          enhancedImage,
          deadline,
          11
        );

      if (
        textQualityScore(alternativeText) >
        textQualityScore(bestText)
      ) {
        bestText = alternativeText;
      }
    }

    return bestText;
  } finally {
    await Promise.allSettled([
      fs.rm(originalImage, { force: true }),
      fs.rm(enhancedImage, { force: true }),
    ]);
  }
};

/* =========================================================
   MAIN PRODUCTION EXTRACTOR
========================================================= */

const extractResumeText = async (filePath) => {
  const absolutePath = await validatePdf(
    filePath
  );

  /*
   * Feature flag preserves existing production
   * behavior until OCR is explicitly enabled.
   */

  if (!CONFIG.OCR_ENABLED) {
    const text = await extractLegacyText(
      absolutePath
    );

    return text.slice(
      0,
      CONFIG.MAX_TEXT_LENGTH
    );
  }

  /*
   * Prevent multiple expensive OCR operations
   * from overloading the ERP backend.
   */

  if (activeJobs >= CONFIG.MAX_CONCURRENT) {
    throw createError(
      "Another resume is being processed. Please retry shortly.",
      503,
      "RESUME_PARSER_BUSY"
    );
  }

  activeJobs += 1;

  let temporaryDirectory = null;

  const deadline =
    Date.now() + CONFIG.TOTAL_TIMEOUT;

  try {
    const { pages } = await getPdfInformation(
      absolutePath,
      deadline
    );

    const pageResults = [];

    for (
      let pageNumber = 1;
      pageNumber <= pages;
      pageNumber += 1
    ) {
      let text = await extractPageText(
        absolutePath,
        pageNumber,
        deadline
      );

      /*
       * OCR only pages without sufficient
       * embedded text.
       */

      if (!hasReadableText(text)) {
        if (!temporaryDirectory) {
          temporaryDirectory =
            await fs.mkdtemp(
              path.join(
                os.tmpdir(),
                "se-rms-resume-"
              )
            );
        }

        const ocrText =
          await extractScannedPage(
            absolutePath,
            pageNumber,
            temporaryDirectory,
            deadline
          );

        if (
          textQualityScore(ocrText) >
          textQualityScore(text)
        ) {
          text = ocrText;
        }
      }

      if (text) {
        pageResults.push(text);
      }
    }

    const finalText = cleanText(
      pageResults.join("\n\n")
    ).slice(
      0,
      CONFIG.MAX_TEXT_LENGTH
    );

    if (!hasReadableText(finalText)) {
      throw createError(
        "No readable resume text could be extracted. Please upload a clearer scan or digital PDF.",
        422,
        "RESUME_TEXT_NOT_READABLE"
      );
    }

    return finalText;
  } finally {
    try {
      if (temporaryDirectory) {
        await fs.rm(
          temporaryDirectory,
          {
            recursive: true,
            force: true,
          }
        );
      }
    } finally {
      activeJobs -= 1;
    }
  }
};

module.exports = {
  extractResumeText,
};