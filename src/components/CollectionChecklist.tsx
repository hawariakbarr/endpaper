"use client";

import { useState } from "react";
import { Check, Plus } from "@phosphor-icons/react";
import type { Collection } from "@/types/library";
import {
  COLLECTION_DOT_SWATCHES,
  DEFAULT_COLLECTION_COLOR
} from "@/lib/categorization";

interface CollectionChecklistProps {
  collections: Collection[];
  selectedIds: string[];
  onToggle: (collectionId: string) => void;
  onCreateCollection: (input: {
    name: string;
    color?: string;
  }) => Promise<Collection>;
  compact?: boolean;
}

export function CollectionChecklist({
  collections,
  selectedIds,
  onToggle,
  onCreateCollection,
  compact = false
}: CollectionChecklistProps) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [color, setColor] = useState<string>(COLLECTION_DOT_SWATCHES[0].hex);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const selectedSet = new Set(selectedIds);

  const handleCreate = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    setSaving(true);
    setError(null);
    try {
      const created = await onCreateCollection({ name: trimmed, color });
      setName("");
      setCreating(false);
      onToggle(created.id);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Could not create collection."
      );
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <span className="lbl block text-[var(--muted)]">COLLECTIONS</span>
        <button
          type="button"
          onClick={() => {
            setCreating((v) => !v);
            setError(null);
          }}
          className="lbl inline-flex items-center gap-1 text-[10.5px] text-[var(--cobalt)] hover:underline"
        >
          <Plus size={11} weight="bold" />
          New Collection
        </button>
      </div>

      {collections.length > 0 ? (
        <div
          className={`grid gap-1.5 ${
            compact ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1 sm:grid-cols-2"
          }`}
        >
          {collections.map((col) => {
            const active = selectedSet.has(col.id);
            return (
              <button
                key={col.id}
                type="button"
                role="checkbox"
                aria-checked={active}
                onClick={() => onToggle(col.id)}
                className={`flex min-h-[44px] items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-sm transition-colors sm:min-h-[38px] sm:py-1.5 ${
                  active
                    ? "border-[var(--ink)] bg-[var(--surface)] text-[var(--ink)]"
                    : "border-[var(--hairline)] bg-[var(--sheet)] text-[var(--muted)] hover:border-[var(--rule)] hover:text-[var(--ink)]"
                }`}
              >
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-2 w-2 shrink-0 rounded-full"
                    style={{
                      backgroundColor: col.color || DEFAULT_COLLECTION_COLOR
                    }}
                    aria-hidden="true"
                  />
                  <span className="truncate">{col.name}</span>
                </span>
                <span
                  className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border ${
                    active
                      ? "border-[var(--ink)] bg-[var(--ink)] text-[var(--sheet)]"
                      : "border-[var(--rule)]"
                  }`}
                  aria-hidden="true"
                >
                  {active && <Check size={10} weight="bold" />}
                </span>
              </button>
            );
          })}
        </div>
      ) : (
        !creating && (
          <p className="text-xs text-[var(--muted)]">
            No collections yet. Create one to add this book to a Collection.
          </p>
        )
      )}

      {creating && (
        <div className="space-y-2 rounded-xl border border-[var(--hairline)] bg-[var(--surface)] p-3">
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  void handleCreate();
                }
              }}
              placeholder="Collection name..."
              maxLength={60}
              className="h-11 flex-1 rounded-lg border border-[var(--rule)] bg-[var(--sheet)] px-2.5 text-sm text-[var(--ink)] sm:h-9"
            />
            <button
              type="button"
              disabled={saving || !name.trim()}
              onClick={() => void handleCreate()}
              className="lbl box-btn box-btn-solid h-11 px-4 sm:h-9 sm:px-3.5"
            >
              {saving ? "Adding..." : "Add"}
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-0.5">
            {COLLECTION_DOT_SWATCHES.map((sw) => (
              <button
                key={sw.hex}
                type="button"
                aria-label={sw.name}
                title={sw.name}
                onClick={() => setColor(sw.hex)}
                className="flex h-10 w-10 items-center justify-center rounded-full sm:h-7 sm:w-7"
              >
                <span
                  className={`h-5 w-5 rounded-full border ${
                    color === sw.hex
                      ? "border-[var(--ink)] ring-1 ring-[var(--ink)] ring-offset-1"
                      : "border-transparent opacity-80 hover:opacity-100"
                  }`}
                  style={{ backgroundColor: sw.hex }}
                />
              </button>
            ))}
          </div>
          {error && (
            <p role="alert" className="text-xs text-[var(--danger)]">
              {error}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
