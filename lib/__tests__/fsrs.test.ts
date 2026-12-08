import { describe, expect, it } from "vitest";
import {
  forgettingCurve,
  isCardDue,
  previewFSRSRatings,
  scheduleFSRS,
} from "@/lib/fsrs";

const NOW = new Date("2026-06-15T12:00:00.000Z");

const NEW_CARD = {
  dueAt: NOW.toISOString(),
  stability: 0,
  difficulty: 0,
  reps: 0,
  lapses: 0,
  state: "new" as const,
  lastReview: null,
};

describe("FSRS-5 scheduler", () => {
  it("calcula forgettingCurve correctamente y controla valores inválidos", () => {
    expect(forgettingCurve(0, 10)).toBeCloseTo(1, 6);
    // R(S, S) = (1 + 19/81)^(-0.5) = (100/81)^(-0.5) = 0.9
    expect(forgettingCurve(10, 10)).toBeCloseTo(0.9, 6);
    expect(forgettingCurve(5, 0)).toBe(0);
    expect(forgettingCurve(Number.NaN, 5)).toBe(0);
  });

  it("programa una tarjeta nueva según los 4 ratings", () => {
    const again = scheduleFSRS(NEW_CARD, 1, NOW);
    const hard = scheduleFSRS(NEW_CARD, 2, NOW);
    const good = scheduleFSRS(NEW_CARD, 3, NOW);
    const easy = scheduleFSRS(NEW_CARD, 4, NOW);

    expect(again.card.state).toBe("learning");
    expect(again.intervalLabel).toBe("1 min");
    expect(hard.card.state).toBe("learning");
    expect(hard.intervalLabel).toBe("6 min");
    expect(good.card.state).toBe("learning");
    expect(good.intervalLabel).toBe("10 min");

    expect(easy.card.state).toBe("review");
    expect(easy.intervalDays).toBeGreaterThanOrEqual(1);
    expect(easy.card.reps).toBe(1);
  });

  it("pasa de learning a review al responder Bien yEasy", () => {
    const learningCard = scheduleFSRS(NEW_CARD, 3, NOW).card;
    const after10Min = new Date(NOW.getTime() + 10 * 60 * 1000);
    const graduated = scheduleFSRS(learningCard, 3, after10Min);
    expect(graduated.card.state).toBe("review");
    expect(graduated.intervalDays).toBeGreaterThanOrEqual(1);
  });

  it("mantiene orden monotónico de intervalos en review y cuenta lapses en Otra vez", () => {
    const reviewCard = {
      dueAt: NOW.toISOString(),
      stability: 8,
      difficulty: 5,
      reps: 3,
      lapses: 0,
      state: "review" as const,
      lastReview: new Date(NOW.getTime() - 8 * 86_400_000).toISOString(),
    };

    const preview = previewFSRSRatings(reviewCard, NOW);
    expect(preview[1].card.state).toBe("relearning");
    expect(preview[1].card.lapses).toBe(1);
    expect(preview[2].intervalDays).toBeLessThanOrEqual(preview[3].intervalDays);
    expect(preview[3].intervalDays).toBeLessThan(preview[4].intervalDays);
    expect(preview[4].card.stability).toBeGreaterThan(reviewCard.stability);
  });

  it("isCardDue detecta nuevas, vencidas, futuras y archivadas", () => {
    expect(
      isCardDue({ dueAt: "2099-01-01T00:00:00.000Z", state: "new", archived: false }, NOW),
    ).toBe(true);
    expect(
      isCardDue({ dueAt: "2020-01-01T00:00:00.000Z", state: "review", archived: true }, NOW),
    ).toBe(false);
    expect(
      isCardDue({ dueAt: "2026-06-15T12:00:00.000Z", state: "review", archived: false }, NOW),
    ).toBe(true);
    expect(
      isCardDue({ dueAt: "2026-06-15T13:00:00.000Z", state: "review", archived: false }, NOW),
    ).toBe(false);
    expect(
      isCardDue({ dueAt: "invalid-date", state: "review", archived: false }, NOW),
    ).toBe(true);
  });
});
