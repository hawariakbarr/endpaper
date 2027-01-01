"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Books,
  Check,
  Slideshow,
  SquaresFour,
  Stack
} from "@phosphor-icons/react";
import type { ShelfStyle } from "@/types/library";
import { SHELF_STYLES } from "@/lib/shelf-styles";

interface ShelfStyleSwitcherProps {
  activeStyle: ShelfStyle;
  onSelectStyle: (style: ShelfStyle) => void;
}

function ShelfStyleIcon({
  styleId,
  size = 14
}: {
  styleId: ShelfStyle;
  size?: number;
}) {
  switch (styleId) {
    case "carousel":
      return <Slideshow size={size} weight="regular" />;
    case "bookcase":
      return <Books size={size} weight="regular" />;
    case "ledge":
      return <SquaresFour size={size} weight="regular" />;
    case "stacks":
      return <Stack size={size} weight="regular" />;
  }
}

export function ShelfStyleSwitcher({
  activeStyle,
  onSelectStyle
}: ShelfStyleSwitcherProps) {
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [popoverPos, setPopoverPos] = useState<{
    top: number;
    right: number;
  } | null>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const popoverRef = useRef<HTMLDivElement>(null);

  const activeMeta =
    SHELF_STYLES.find((s) => s.id === activeStyle) ?? SHELF_STYLES[0];

  useEffect(() => {
    if (!popoverOpen) return;

    const updatePos = () => {
      const btn = triggerRef.current;
      if (!btn) return;
      const rect = btn.getBoundingClientRect();
      setPopoverPos({
        top: Math.round(rect.bottom + 8),
        right: Math.max(12, Math.round(window.innerWidth - rect.right))
      });
    };

    updatePos();

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (
        target &&
        (triggerRef.current?.contains(target) ||
          popoverRef.current?.contains(target))
      ) {
        return;
      }
      setPopoverOpen(false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPopoverOpen(false);
    };

    window.addEventListener("resize", updatePos);
    window.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("resize", updatePos);
      window.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [popoverOpen]);

  return (
    <div className="shelf-style-switcher shrink-0">
      {/* Desktop & tablet (>= 640px): compact 4-icon segmented pill */}
      <div
        role="group"
        aria-label="Shelf style"
        className="hidden items-center gap-0.5 sm:inline-flex"
      >
        {SHELF_STYLES.map((item) => {
          const isActive = item.id === activeStyle;
          return (
            <button
              key={item.id}
              type="button"
              data-testid={`shelf-style-${item.id}`}
              aria-label={`Shelf style: ${item.label}`}
              aria-pressed={isActive}
              title={item.label}
              onClick={() => onSelectStyle(item.id)}
              className={`shelf-style-btn ${isActive ? "is-active" : ""}`}
            >
              <ShelfStyleIcon styleId={item.id} size={14} />
            </button>
          );
        })}
      </div>

      {/* Narrow phones (< 640px): single compact trigger + popover */}
      <div className="sm:hidden">
        <button
          ref={triggerRef}
          type="button"
          data-testid="shelf-style-trigger"
          aria-label={`Shelf style: ${activeMeta.label}`}
          aria-expanded={popoverOpen}
          aria-haspopup="menu"
          title={`Shelf style: ${activeMeta.label}`}
          onClick={() => setPopoverOpen((v) => !v)}
          className={`shelf-style-btn ${popoverOpen ? "is-active" : ""}`}
        >
          <ShelfStyleIcon styleId={activeStyle} size={14} />
        </button>

        {popoverOpen &&
          popoverPos &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              ref={popoverRef}
              role="menu"
              aria-label="Choose shelf style"
              data-testid="shelf-style-popover"
              className="stationery-card motion-popover fixed z-[70] w-56 p-1.5"
              style={{ top: popoverPos.top, right: popoverPos.right }}
            >
              <div className="px-2.5 pt-1 pb-1.5">
                <span className="lbl text-[10px] text-[var(--muted)]">
                  SHELF STYLE
                </span>
              </div>
              {SHELF_STYLES.map((item) => {
                const isActive = item.id === activeStyle;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="menuitemradio"
                    aria-checked={isActive}
                    data-testid={`shelf-style-option-${item.id}`}
                    onClick={() => {
                      onSelectStyle(item.id);
                      setPopoverOpen(false);
                    }}
                    className={`flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition-colors ${
                      isActive
                        ? "bg-[var(--cobalt-soft)] text-[var(--cobalt)]"
                        : "text-[var(--ink)] hover:bg-[var(--surface)]"
                    }`}
                  >
                    <span className="shrink-0">
                      <ShelfStyleIcon styleId={item.id} size={15} />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-xs font-medium leading-tight">
                        {item.label}
                      </span>
                      <span className="block truncate text-[10.5px] text-[var(--muted)]">
                        {item.description}
                      </span>
                    </span>
                    {isActive && (
                      <Check size={13} weight="bold" className="shrink-0" />
                    )}
                  </button>
                );
              })}
            </div>,
            document.body
          )}
      </div>
    </div>
  );
}
