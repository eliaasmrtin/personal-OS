"use client";

import { useState } from "react";
import { Modal } from "@/components/ui/Modal";
import { ASSET_CATEGORIES, TICKER_PRESETS } from "@/lib/finance-catalog";
import type { AssetCategory, PortfolioPosition, PortfolioPositionInput } from "@/lib/types";

interface PositionModalProps {
  open: boolean;
  initial: PortfolioPosition | null;
  prefill?: { ticker: string; name: string } | null;
  onClose: () => void;
  onSave: (input: PortfolioPositionInput) => Promise<void>;
}

function PositionForm({
  initial,
  prefill,
  onClose,
  onSave,
}: Omit<PositionModalProps, "open">) {
  const [ticker, setTicker] = useState(initial?.ticker ?? prefill?.ticker ?? "");
  const [name, setName] = useState(initial?.name ?? prefill?.name ?? "");
  const [category, setCategory] = useState<AssetCategory>(initial?.category ?? "vanguard_all_cap");
  const [shares, setShares] = useState(initial ? String(initial.shares) : "");
  const [avgPrice, setAvgPrice] = useState(initial ? String(initial.avgBuyPriceEur) : "");
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleanTicker = ticker.trim().toUpperCase();
    const numShares = Number(shares.replace(",", "."));
    const numAvg = Number(avgPrice.replace(",", "."));
    if (!cleanTicker || !Number.isFinite(numShares) || numShares < 0 || saving) return;

    setSaving(true);
    try {
      await onSave({
        ticker: cleanTicker,
        name: name.trim() || cleanTicker,
        category,
        shares: numShares,
        avgBuyPriceEur: Number.isFinite(numAvg) && numAvg >= 0 ? numAvg : 0,
      });
      onClose();
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      {!initial && (
        <div className="space-y-1.5">
          <span className="block text-[11.5px] font-medium text-label-3">
            Atajos habituales (o escribe cualquier ticker abajo)
          </span>
          <div className="flex flex-wrap gap-1.5">
            {TICKER_PRESETS.map((preset) => (
              <button
                key={preset.ticker}
                type="button"
                onClick={() => {
                  setTicker(preset.ticker);
                  setName(preset.name);
                  setCategory(preset.category);
                }}
                className="rounded-md bg-surface hover:bg-elevated-2 border border-white/[0.08] px-2 py-1 text-[11px] font-mono text-label-2 hover:text-label transition-colors"
              >
                {preset.ticker}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Ticker (Yahoo Finance)</span>
          <input
            type="text"
            required
            autoFocus
            value={ticker}
            onChange={(e) => setTicker(e.target.value.toUpperCase())}
            placeholder="Ej. VWCE.DE, QQQ, GLD…"
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] font-mono text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Categoría</span>
          <select
            value={category}
            onChange={(e) => setCategory(e.target.value as AssetCategory)}
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] text-label focus:outline-none focus:border-accent"
          >
            {ASSET_CATEGORIES.map((c) => (
              <option key={c.id} value={c.id} className="bg-elevated text-label">
                {c.label}
              </option>
            ))}
          </select>
        </label>
      </div>

      <label className="block space-y-1.5">
        <span className="text-[12px] font-medium text-label-2">Nombre del activo</span>
        <input
          type="text"
          required
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="Ej. Vanguard FTSE All-World UCITS"
          className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
        />
      </label>

      <div className="grid grid-cols-2 gap-3">
        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Participaciones</span>
          <input
            type="number"
            step="any"
            min="0"
            required
            value={shares}
            onChange={(e) => setShares(e.target.value)}
            placeholder="0.00"
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] font-mono text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
          />
        </label>

        <label className="block space-y-1.5">
          <span className="text-[12px] font-medium text-label-2">Precio medio compra (€)</span>
          <input
            type="number"
            step="any"
            min="0"
            required
            value={avgPrice}
            onChange={(e) => setAvgPrice(e.target.value)}
            placeholder="0.00"
            className="w-full rounded-lg bg-surface border border-white/[0.09] px-3 py-2 text-[13.5px] font-mono text-label placeholder:text-label-3 focus:outline-none focus:border-accent"
          />
        </label>
      </div>

      <div className="flex justify-end gap-2 pt-2">
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-3.5 py-1.5 text-[13px] font-medium text-label-2 hover:text-label hover:bg-white/[0.06]"
        >
          Cancelar
        </button>
        <button
          type="submit"
          disabled={!ticker.trim() || saving}
          className="rounded-lg bg-accent hover:bg-accent-hover disabled:opacity-50 px-3.5 py-1.5 text-[13px] font-medium text-white transition-colors"
        >
          {saving ? "Guardando…" : initial ? "Guardar cambios" : "Añadir posición"}
        </button>
      </div>
    </form>
  );
}

export function PositionModal({ open, initial, prefill, onClose, onSave }: PositionModalProps) {
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={initial ? "Editar posición" : "Añadir posición a cartera"}
      subtitle="Las cotizaciones en USD o GBP se convierten automáticamente a EUR."
    >
      {open && (
        <PositionForm
          key={`${initial?.id ?? "new"}-${prefill?.ticker ?? ""}`}
          initial={initial}
          prefill={prefill}
          onClose={onClose}
          onSave={onSave}
        />
      )}
    </Modal>
  );
}
