import { describe, expect, it } from "vitest";
import { parseCsvText } from "./xlsxDecode";

describe("parseCsvText", () => {
  it("parses semicolon CSV with UTF-8 BOM, quoted fields, and preserves long order IDs", () => {
    const csv = `\uFEFFPedido;SKU;Valor\r\n"200000999888777666";"KIT;10";"119,90"\r\n000123456;ABC;"45,00"\r\n`;
    const sheets = parseCsvText(csv);

    expect(sheets).toHaveLength(1);
    expect(sheets[0].matrix).toEqual([
      ["Pedido", "SKU", "Valor"],
      ["200000999888777666", "KIT;10", "119,90"],
      ["000123456", "ABC", "45,00"],
    ]);
  });

  it("handles escaped double quotes and comma delimiter", () => {
    const csv = `order_id,description,amount\n123,"Caixa ""Grande""",50.00\n`;
    const sheets = parseCsvText(csv);

    expect(sheets[0].matrix[1]).toEqual(["123", 'Caixa "Grande"', "50.00"]);
  });

  it("returns empty array for blank CSV", () => {
    expect(parseCsvText("   \r\n  ")).toEqual([]);
  });
});
