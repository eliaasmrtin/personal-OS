"use client";

import { useState } from "react";
import { Plus, RotateCcw, Trash2 } from "lucide-react";
import { Modal } from "@/components/ui/Modal";
import {
  BRIEFING_CATEGORIES,
  DEFAULT_BRIEFING_FEEDS,
  DEFAULT_BRIEFING_PREFERENCES,
} from "@/lib/briefing-catalog";
import type {
  BriefingCategory,
  BriefingFeedSource,
  BriefingPreferences,
  BriefingPreferencesInput,
} from "@/lib/types";
import { cn, uid } from "@/lib/utils";

interface BriefingSettingsModalProps {
  open: boolean;
  initial: BriefingPreferences;
  onClose: () => void;
  onSave: (prefs: BriefingPreferencesInput, regenerate: boolean) => Promise<void>;
}

export function BriefingSettingsModal({
  open,
  initial,
  onClose,
  onSave,
}: BriefingSettingsModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Fuentes y temas del Briefing"
      subtitle="Activa áreas de interés, desactiva medios o añade tus propios feeds RSS."
      maxWidthClass="max-w-xl"
    >
      {open && (
        <BriefingSettingsForm
          key={initial.updatedAt}
          initial={initial}
          onClose={onClose}
          onSave={onSave}
        />
      )}
    </Modal>
  );
}

function BriefingSettingsForm({
  initial,
  onClose,
  onSave,
}: {
  initial: BriefingPreferences;
  onClose: () => void;
  onSave: (prefs: BriefingPreferencesInput, regenerate: boolean) => Promise<void>;
}) {
  const [enabledCategories, setEnabledCategories] = useState<BriefingCategory[]>(
    initial.enabledCategories,
  );
  const [disabledFeedIds, setDisabledFeedIds] = useState<string[]>(
    initial.disabledFeedIds,
  );
  const [customFeeds, setCustomFeeds] = useState<BriefingFeedSource[]>(
    initial.customFeeds,
  );

  const [newName, setNewName] = useState("");
  const [newUrl, setNewUrl] = useState("");
  const [newCat, setNewCat] = useState<BriefingCategory>("Tecnología");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function toggleCategory(cat: BriefingCategory) {
    setEnabledCategories((prev) => {
      if (prev.includes(cat)) {
        if (prev.length <= 1) {
          setError("Mantén al menos una categoría activa.");
          return prev;
        }
        setError(null);
        return prev.filter((c) => c !== cat);
      }
      setError(null);
      return [...prev, cat];
    });
  }

  function toggleBuiltInFeed(feedId: string) {
    setDisabledFeedIds((prev) =>
      prev.includes(feedId) ? prev.filter((id) => id !== feedId) : [...prev, feedId],
    );
  }

  function handleAddCustomFeed() {
    const name = newName.trim();
    const rawUrl = newUrl.trim();
    if (!name) {
      setError("Indica un nombre para la fuente.");
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      setError("La URL del feed RSS no es válida.");
      return;
    }
    if (parsed.protocol !== "https:") {
      setError("La URL del feed RSS debe usar protocolo seguro https://.");
      return;
    }
    const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
    const m172 = host.match(/^172\.(\d+)\./);
    const isPrivate172 = Boolean(m172 && Number(m172[1]) >= 16 && Number(m172[1]) <= 31);
    if (
      host === "localhost" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local") ||
      host.endsWith(".internal") ||
      host === "::1" ||
      /^127\.|^10\.|^192\.168\.|^0\.|^169\.254\./.test(host) ||
      isPrivate172
    ) {
      setError("No se permiten direcciones locales o privadas en feeds RSS.");
      return;
    }

    setError(null);
    setCustomFeeds((prev) => [
      ...prev,
      {
        id: `custom-${uid()}`,
        name,
        url: parsed.toString(),
        category: newCat,
        builtIn: false,
        enabled: true,
      },
    ]);
    if (!enabledCategories.includes(newCat)) {
      setEnabledCategories((prev) => [...prev, newCat]);
    }
    setNewName("");
    setNewUrl("");
  }

  async function submit(regenerate: boolean) {
    setSaving(true);
    setError(null);
    try {
      await onSave(
        {
          enabledCategories,
          disabledFeedIds,
          customFeeds,
        },
        regenerate,
      );
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : "No se pudieron guardar los ajustes.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5 max-h-[75vh] overflow-y-auto pr-1">
      {/* Categorías */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
            Categorías activas
          </span>
          <button
            type="button"
            onClick={() => {
              setEnabledCategories(DEFAULT_BRIEFING_PREFERENCES.enabledCategories);
              setDisabledFeedIds([]);
              setError(null);
            }}
            className="inline-flex items-center gap-1 text-[11px] text-label-3 hover:text-label transition-colors"
          >
            <RotateCcw className="w-3 h-3" />
            <span>Restablecer</span>
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {BRIEFING_CATEGORIES.map((cat) => {
            const active = enabledCategories.includes(cat.id);
            return (
              <button
                key={cat.id}
                type="button"
                onClick={() => toggleCategory(cat.id)}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-medium border transition-colors",
                  active
                    ? "bg-white/[0.08] border-white/[0.16] text-label"
                    : "bg-surface border-white/[0.06] text-label-3 hover:text-label-2",
                )}
              >
                <span
                  className="w-2 h-2 rounded-full shrink-0"
                  style={{ backgroundColor: active ? cat.color : "rgb(255 255 255 / 0.2)" }}
                />
                <span>{cat.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Fuentes integradas */}
      <div className="space-y-2">
        <div className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
          Fuentes RSS abiertas
        </div>
        <div className="rounded-lg bg-surface border border-white/[0.07] divide-y divide-white/[0.05] max-h-52 overflow-y-auto">
          {DEFAULT_BRIEFING_FEEDS.map((feed) => {
            const catActive = enabledCategories.includes(feed.category);
            const checked = !disabledFeedIds.includes(feed.id);
            return (
              <label
                key={feed.id}
                className={cn(
                  "flex items-center justify-between gap-3 px-3 py-2 text-[12.5px] cursor-pointer hover:bg-white/[0.03] transition-colors",
                  !catActive && "opacity-45",
                )}
              >
                <div className="min-w-0">
                  <div className="font-medium text-label truncate">{feed.name}</div>
                  <div className="text-[11px] font-mono text-label-3 truncate">{feed.category}</div>
                </div>
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={() => toggleBuiltInFeed(feed.id)}
                  className="accent-accent w-4 h-4 rounded shrink-0 cursor-pointer"
                />
              </label>
            );
          })}
        </div>
      </div>

      {/* Feeds personalizados */}
      <div className="space-y-2.5">
        <div className="text-[11px] font-mono uppercase tracking-[0.1em] text-label-3">
          Tus feeds RSS personalizados
        </div>

        {customFeeds.length > 0 && (
          <div className="rounded-lg bg-surface border border-white/[0.07] divide-y divide-white/[0.05]">
            {customFeeds.map((feed) => (
              <div
                key={feed.id}
                className="flex items-center justify-between gap-3 px-3 py-2 text-[12.5px]"
              >
                <div className="min-w-0 flex-1">
                  <div className="font-medium text-label truncate">
                    {feed.name}{" "}
                    <span className="text-[11px] font-mono text-label-3">· {feed.category}</span>
                  </div>
                  <div className="text-[11px] font-mono text-label-3 truncate">{feed.url}</div>
                </div>
                <button
                  type="button"
                  onClick={() =>
                    setCustomFeeds((prev) => prev.filter((f) => f.id !== feed.id))
                  }
                  aria-label={`Eliminar ${feed.name}`}
                  className="rounded-md p-1.5 text-label-3 hover:text-sys-red hover:bg-white/[0.06] transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-[1fr_1.4fr_auto] gap-2">
          <input
            type="text"
            value={newName}
            onChange={(e) => setNewName(e.target.value)}
            placeholder="Nombre (ej. Nautilus)"
            className="rounded-lg bg-surface border border-white/[0.08] px-3 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-white/[0.22]"
          />
          <input
            type="url"
            value={newUrl}
            onChange={(e) => setNewUrl(e.target.value)}
            placeholder="https://ejemplo.com/rss.xml"
            className="rounded-lg bg-surface border border-white/[0.08] px-3 py-1.5 text-[12.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-white/[0.22]"
          />
          <select
            value={newCat}
            onChange={(e) => setNewCat(e.target.value as BriefingCategory)}
            aria-label="Categoría del feed"
            className="rounded-lg bg-surface border border-white/[0.08] px-2.5 py-1.5 text-[12.5px] text-label focus:outline-none focus:border-white/[0.22]"
          >
            {BRIEFING_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id} className="bg-elevated text-label">
                {c.label}
              </option>
            ))}
          </select>
        </div>

        <button
          type="button"
          onClick={handleAddCustomFeed}
          className="inline-flex items-center gap-1.5 rounded-lg bg-surface hover:bg-elevated-2 border border-white/[0.08] px-3 py-1.5 text-[12px] font-medium text-label-2 hover:text-label transition-colors"
        >
          <Plus className="w-3.5 h-3.5" />
          <span>Añadir feed RSS</span>
        </button>
      </div>

      {error && (
        <div className="rounded-lg bg-sys-red/10 border border-sys-red/25 px-3 py-2 text-[12px] text-sys-red">
          {error}
        </div>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-white/[0.06]">
        <button
          type="button"
          onClick={onClose}
          disabled={saving}
          className="rounded-lg px-3.5 py-1.5 text-[13px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06]"
        >
          Cancelar
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void submit(false)}
          className="rounded-lg bg-surface hover:bg-elevated-2 border border-white/[0.09] px-3.5 py-1.5 text-[13px] font-medium text-label transition-colors disabled:opacity-50"
        >
          Guardar
        </button>
        <button
          type="button"
          disabled={saving}
          onClick={() => void submit(true)}
          className="rounded-lg bg-accent hover:bg-accent-hover px-3.5 py-1.5 text-[13px] font-medium text-white transition-colors disabled:opacity-50"
        >
          {saving ? "Guardando…" : "Guardar y regenerar"}
        </button>
      </div>
    </div>
  );
}
