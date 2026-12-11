import { describe, it, expect, beforeEach } from "vitest";
import { translateAuthError } from "./supabaseClient";
import {
  saveLocalAudit,
  listLocalAudits,
  getLocalAudit,
  getLocalAuditItems,
  deleteLocalAudit,
  clearAllLocalAudits,
  type LocalAuditSummary,
} from "./localAuditStorage";

class MemoryStorage implements Storage {
  private store = new Map<string, string>();
  get length() {
    return this.store.size;
  }
  clear() {
    this.store.clear();
  }
  getItem(key: string) {
    return this.store.get(key) ?? null;
  }
  key(index: number) {
    return Array.from(this.store.keys())[index] ?? null;
  }
  removeItem(key: string) {
    this.store.delete(key);
  }
  setItem(key: string, value: string) {
    this.store.set(key, value);
  }
}

describe("translateAuthError", () => {
  it("retorna mensagem amigável quando Supabase não está configurado", () => {
    const msg = translateAuthError(new TypeError("Failed to fetch"), false);
    expect(msg).not.toContain("Failed to fetch");
    expect(msg).toContain("indisponível");
  });

  it("traduz erro de rede Failed to fetch para português", () => {
    const msg = translateAuthError(new TypeError("Failed to fetch"), true);
    expect(msg).not.toContain("Failed to fetch");
    expect(msg).toContain("conectar ao servidor");
  });

  it("traduz Invalid login credentials para português", () => {
    const msg = translateAuthError(new Error("Invalid login credentials"), true);
    expect(msg).toContain("E-mail ou senha inválidos");
  });

  it("traduz rate limit para português", () => {
    const msg = translateAuthError(new Error("For security purposes, you can only request this once"), true);
    expect(msg).toContain("Muitas tentativas");
  });
});

describe("localAuditStorage", () => {
  beforeEach(() => {
    Object.defineProperty(globalThis, "localStorage", {
      value: new MemoryStorage(),
      configurable: true,
    });
    Object.defineProperty(globalThis, "sessionStorage", {
      value: new MemoryStorage(),
      configurable: true,
    });
  });

  const makeAudit = (id: string, createdAt: string): LocalAuditSummary => ({
    id,
    user_id: null,
    platform: "amazon",
    total_orders_analyzed: 8,
    total_divergent_orders: 4,
    total_recoverable: 120.5,
    frete_recoverable: 80,
    comissao_recoverable: 20.5,
    devolucao_recoverable: 20,
    blurred_preview_amounts: [20, 10],
    created_at: createdAt,
    file_name: `extrato-${id}.csv`,
    is_sample: false,
  });

  it("persiste auditorias em localStorage e lista ordenadas da mais recente para a mais antiga", () => {
    saveLocalAudit(makeAudit("old-1", "2026-12-09T10:50:00.000Z"), [{ id: "i1" }]);
    saveLocalAudit(makeAudit("new-2", "2026-12-09T10:55:00.000Z"), [{ id: "i2" }]);
    saveLocalAudit(makeAudit("mid-3", "2026-12-09T10:52:00.000Z"), [{ id: "i3" }]);

    const listed = listLocalAudits();
    expect(listed.map((a) => a.id)).toEqual(["new-2", "mid-3", "old-1"]);
    expect(getLocalAudit("new-2")?.file_name).toBe("extrato-new-2.csv");
    expect(getLocalAuditItems<{ id: string }>("new-2")).toEqual([{ id: "i2" }]);
  });

  it("exclui auditoria, itens e referência de último relatório", () => {
    saveLocalAudit(makeAudit("to-delete", "2026-12-09T10:50:00.000Z"), [{ id: "i1" }]);
    expect(localStorage.getItem("last_audit_id")).toBe("to-delete");

    deleteLocalAudit("to-delete");

    expect(getLocalAudit("to-delete")).toBeNull();
    expect(getLocalAuditItems("to-delete")).toBeNull();
    expect(listLocalAudits()).toHaveLength(0);
    expect(localStorage.getItem("last_audit_id")).toBeNull();
  });

  it("limita o histórico local em 20 auditorias (LRU) e limpa tudo no logout", () => {
    for (let i = 1; i <= 25; i++) {
      const ts = new Date(Date.UTC(2026, 11, 1, 0, i)).toISOString();
      const ok = saveLocalAudit({ ...makeAudit(`a-${i}`, ts), claim_token: `tok-${i}` });
      expect(ok).toBe(true);
    }

    const listed = listLocalAudits();
    expect(listed).toHaveLength(20);
    expect(listed[0].id).toBe("a-25");
    expect(listed[0].claim_token).toBe("tok-25");
    expect(getLocalAudit("a-1")).toBeNull();

    clearAllLocalAudits();
    expect(listLocalAudits()).toHaveLength(0);
    expect(localStorage.getItem("last_audit_id")).toBeNull();
  });

  it("retorna false quando localStorage lança erro de quota", () => {
    Object.defineProperty(globalThis, "localStorage", {
      value: {
        length: 0,
        clear: () => {},
        getItem: () => null,
        key: () => null,
        removeItem: () => {},
        setItem: () => {
          throw new DOMException("Quota exceeded", "QuotaExceededError");
        },
      },
      configurable: true,
    });

    const saved = saveLocalAudit(makeAudit("quota-fail", "2026-12-09T10:50:00.000Z"));
    expect(saved).toBe(false);
  });
});
