import path from "node:path";
import { defineConfig } from "@playwright/test";

export const E2E_EMAIL_CAPTURE_FILE = path.join(
  process.cwd(),
  ".data",
  "e2e-email-capture.jsonl"
);

export default defineConfig({
  testDir: "./tests/e2e",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 90_000,
  expect: {
    timeout: 15_000
  },
  reporter: [["list"]],
  use: {
    baseURL: process.env.VERIFY_BASE_URL || "http://127.0.0.1:3015",
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure"
  },
  projects: [
    {
      name: "desktop-chromium",
      use: {
        browserName: "chromium",
        viewport: { width: 1280, height: 800 }
      },
      testMatch: /.*\.spec\.ts$/
    },
    {
      name: "samsung-s23-chromium",
      use: {
        browserName: "chromium",
        viewport: { width: 360, height: 780 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true
      },
      testMatch: /(multi-user-auth|orientation-rotation|cross-device|categorization-and-discovery|ebook-download-progress|pen-to-text-webkit|kindle-mode|s23-reader-toolbar|reader-highlights-and-notes|birthday-story-studio|word-search-dictionary|reading-wrap-up|shelf-styles)\.spec\.ts$/
    },
    {
      name: "iphone-webkit",
      use: {
        browserName: "webkit",
        viewport: { width: 390, height: 844 },
        deviceScaleFactor: 3,
        isMobile: true,
        hasTouch: true
      },
      testMatch: /(multi-user-auth|orientation-rotation|cross-device|categorization-and-discovery|ebook-download-progress|pen-to-text-webkit|kindle-mode|s23-reader-toolbar|reader-highlights-and-notes|birthday-story-studio|word-search-dictionary|reading-wrap-up|shelf-styles)\.spec\.ts$/
    },
    {
      name: "ipad-portrait-webkit",
      use: {
        browserName: "webkit",
        viewport: { width: 768, height: 1024 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true
      },
      testMatch: /(multi-user-auth|orientation-rotation|cross-device|categorization-and-discovery|ebook-download-progress|pen-to-text-webkit|kindle-mode|s23-reader-toolbar|reader-highlights-and-notes|birthday-story-studio|word-search-dictionary|reading-wrap-up|shelf-styles)\.spec\.ts$/
    },
    {
      name: "ipad-landscape-webkit",
      use: {
        browserName: "webkit",
        viewport: { width: 1024, height: 768 },
        deviceScaleFactor: 2,
        isMobile: true,
        hasTouch: true
      },
      testMatch: /(multi-user-auth|orientation-rotation|cross-device|categorization-and-discovery|ebook-download-progress|pen-to-text-webkit|kindle-mode|s23-reader-toolbar|reader-highlights-and-notes|birthday-story-studio|word-search-dictionary|reading-wrap-up|shelf-styles)\.spec\.ts$/
    }
  ],
  ...(process.env.VERIFY_BASE_URL
    ? {}
    : {
        webServer: {
          command: "npm run start -- -p 3015",
          url: "http://127.0.0.1:3015/api/auth",
          reuseExistingServer: false,
          timeout: 60_000,
          env: {
            APP_URL: "http://127.0.0.1:3015",
            EMAIL_CAPTURE_FILE: E2E_EMAIL_CAPTURE_FILE,
            RESEND_API_KEY: "",
            EMAIL_FROM: "",
            SMTP_HOST: ""
          }
        }
      })
});
