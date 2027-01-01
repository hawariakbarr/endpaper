import { describe, expect, it, vi } from "vitest";
import {
  ANNOTATION_PALETTE,
  READER_THEMES,
  acquireUnloadShim,
  formatFileSize,
  getAnnotationStyle,
  hexToRgba
} from "@/components/reader/reader-constants";

describe("reader-constants helpers & unload shim", () => {
  it("converts hex colors to rgba and adapts annotation fill/blend for paper vs night", () => {
    expect(hexToRgba("#F2C14E", "0.34")).toBe("rgba(242, 193, 78, 0.34)");
    expect(hexToRgba("invalid", "0.5")).toBe("invalid");

    const paperStyle = getAnnotationStyle("cobalt", "paper");
    expect(paperStyle.mixBlendMode).toBe("multiply");
    expect(paperStyle.fillRgba).toContain("rgba(");

    const nightStyle = getAnnotationStyle("cobalt", "night");
    expect(nightStyle.mixBlendMode).toBe("screen");
    expect(nightStyle.fill).not.toBe(paperStyle.fill);

    expect(ANNOTATION_PALETTE).toHaveLength(5);
    expect(Object.keys(READER_THEMES)).toEqual(["paper", "sepia", "night"]);
  });

  it("formats ebook file sizes cleanly in KB and MB", () => {
    expect(formatFileSize(undefined)).toBe("");
    expect(formatFileSize(0)).toBe("");
    expect(formatFileSize(512)).toBe("1 KB");
    expect(formatFileSize(256 * 1024)).toBe("256 KB");
    expect(formatFileSize(3.5 * 1024 * 1024)).toBe("3.5 MB");
  });

  it("redirects legacy unload listeners to pagehide and restores addEventListener with ref counting", () => {
    const added: Array<{ type: string; listener: EventListenerOrEventListenerObject }> = [];
    const removed: Array<{ type: string; listener: EventListenerOrEventListenerObject }> = [];
    const origAdd = vi.fn(
      (type: string, listener: EventListenerOrEventListenerObject) => {
        added.push({ type, listener });
      }
    );
    const origRemove = vi.fn(
      (type: string, listener: EventListenerOrEventListenerObject) => {
        removed.push({ type, listener });
      }
    );

    const fakeWindow = {
      addEventListener: origAdd,
      removeEventListener: origRemove
    };
    const prevWindow = globalThis.window;
    Object.defineProperty(globalThis, "window", {
      value: fakeWindow,
      configurable: true,
      writable: true
    });

    try {
      const shim1 = acquireUnloadShim();
      const shim2 = acquireUnloadShim();

      const listener = () => {};
      window.addEventListener("unload", listener);
      window.addEventListener("resize", listener);

      expect(added[0].type).toBe("pagehide");
      expect(added[1].type).toBe("resize");

      // Releasing only shim1 keeps shim active until shim2 releases
      shim1.release();
      window.addEventListener("unload", listener);
      expect(added[2].type).toBe("pagehide");

      shim2.cleanupCapturedListeners();
      expect(removed).toEqual([
        { type: "pagehide", listener },
        { type: "pagehide", listener }
      ]);

      shim2.release();
      // Idempotent double release must not throw or underflow
      shim2.release();
      window.addEventListener("unload", listener);
      expect(added[3].type).toBe("unload");
    } finally {
      Object.defineProperty(globalThis, "window", {
        value: prevWindow,
        configurable: true,
        writable: true
      });
    }
  });
});
