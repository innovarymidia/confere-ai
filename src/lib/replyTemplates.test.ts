import { describe, expect, it } from "vitest";
import { matchDeterministicSupportReply } from "./replyTemplates";

const baseItem = {
  order_id: "200000999888",
  sku: "KIT-10",
  error_type: "frete" as const,
  expected_amount: 19.9,
  charged_amount: 42.5,
  recoverable_amount: 22.6,
};

describe("matchDeterministicSupportReply", () => {
  it("matches freight weight objection and preserves exact values", () => {
    const reply = matchDeterministicSupportReply({
      platform: "mercadolivre",
      item: baseItem,
      supportResponse: "O valor foi cobrado conforme o peso cubado aferido na transportadora.",
    });

    expect(reply).not.toBeNull();
    expect(reply).toContain("#200000999888");
    expect(reply).toContain("KIT-10");
    expect(reply).toContain("Mercado Livre");
    expect(reply).toContain("19,90");
    expect(reply).toContain("42,50");
    expect(reply).toContain("22,60");
  });

  it("matches commission objection", () => {
    const reply = matchDeterministicSupportReply({
      platform: "shopee",
      item: { ...baseItem, error_type: "comissao" },
      supportResponse: "A taxa de comissao esta correta para sua categoria.",
    });
    expect(reply).not.toBeNull();
    expect(reply).toContain("Shopee");
  });

  it("matches return objection", () => {
    const reply = matchDeterministicSupportReply({
      platform: "amazon",
      item: { ...baseItem, error_type: "devolucao" },
      supportResponse: "Na politica de devolucao o frete reverso foi descontado.",
    });
    expect(reply).not.toBeNull();
    expect(reply).toContain("Amazon");
  });

  it("matches generic rejection fallback", () => {
    const reply = matchDeterministicSupportReply({
      platform: "mercadolivre",
      item: baseItem,
      supportResponse: "O sistema lancou automatico e nao e possivel alterar.",
    });
    expect(reply).not.toBeNull();
    expect(reply).toContain("escalonamento");
  });

  it("returns null for novel/unrecognized objections so AI handles them", () => {
    const reply = matchDeterministicSupportReply({
      platform: "mercadolivre",
      item: baseItem,
      supportResponse: "Precisamos confirmar se a nota fiscal foi anexada antes das 14h de ontem.",
    });
    expect(reply).toBeNull();
  });
});
