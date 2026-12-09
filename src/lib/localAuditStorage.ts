export type StoredAuditPlatform = "mercadolivre" | "shopee" | "amazon";

export interface LocalAuditSummary {
  id: string;
  user_id: string | null;
  platform: StoredAuditPlatform;
  total_orders_analyzed: number;
  total_divergent_orders: number;
  total_recoverable: number;
  frete_recoverable: number;
  comissao_recoverable: number;
  devolucao_recoverable: number;
  blurred_preview_amounts: number[];
  created_at: string;
  file_name?: string;
  is_sample?: boolean;
}

const AUDIT_PREFIX = "audit_";
const AUDIT_ITEMS_PREFIX = "audit_items_";
const LAST_AUDIT_KEY = "last_audit_id";

function getStorages(): Storage[] {
  const list: Storage[] = [];
  try {
    if (typeof localStorage !== "undefined") list.push(localStorage);
  } catch {
    // ignore
  }
  try {
    if (typeof sessionStorage !== "undefined") list.push(sessionStorage);
  } catch {
    // ignore
  }
  return list;
}

export function saveLocalAudit(
  summary: LocalAuditSummary,
  previewItems?: unknown[]
): void {
  const payload: LocalAuditSummary = {
    ...summary,
    created_at: summary.created_at || new Date().toISOString(),
  };

  try {
    localStorage.setItem(`${AUDIT_PREFIX}${payload.id}`, JSON.stringify(payload));
    if (previewItems) {
      localStorage.setItem(
        `${AUDIT_ITEMS_PREFIX}${payload.id}`,
        JSON.stringify(previewItems)
      );
    } else {
      localStorage.removeItem(`${AUDIT_ITEMS_PREFIX}${payload.id}`);
    }
    localStorage.setItem(LAST_AUDIT_KEY, payload.id);
  } catch {
    // Quota or private-mode error: fallback silently
  }
}

export function getLocalAudit(auditId: string): LocalAuditSummary | null {
  for (const storage of getStorages()) {
    try {
      const raw = storage.getItem(`${AUDIT_PREFIX}${auditId}`);
      if (raw) {
        const parsed = JSON.parse(raw) as LocalAuditSummary;
        if (parsed?.id) return parsed;
      }
    } catch {
      // ignore malformed entry
    }
  }
  return null;
}

export function getLocalAuditItems<T>(auditId: string): T[] | null {
  for (const storage of getStorages()) {
    try {
      const raw = storage.getItem(`${AUDIT_ITEMS_PREFIX}${auditId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed as T[];
      }
    } catch {
      // ignore malformed entry
    }
  }
  return null;
}

export function listLocalAudits(): LocalAuditSummary[] {
  const byId = new Map<string, LocalAuditSummary>();

  for (const storage of getStorages()) {
    try {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (
          key &&
          key.startsWith(AUDIT_PREFIX) &&
          !key.startsWith(AUDIT_ITEMS_PREFIX)
        ) {
          const raw = storage.getItem(key);
          if (!raw) continue;
          const parsed = JSON.parse(raw) as Partial<LocalAuditSummary>;
          if (parsed?.id && !byId.has(parsed.id)) {
            byId.set(parsed.id, {
              id: parsed.id,
              user_id: parsed.user_id ?? null,
              platform: parsed.platform || "mercadolivre",
              total_orders_analyzed: parsed.total_orders_analyzed || 0,
              total_divergent_orders: parsed.total_divergent_orders || 0,
              total_recoverable: parsed.total_recoverable || 0,
              frete_recoverable: parsed.frete_recoverable || 0,
              comissao_recoverable: parsed.comissao_recoverable || 0,
              devolucao_recoverable: parsed.devolucao_recoverable || 0,
              blurred_preview_amounts: Array.isArray(parsed.blurred_preview_amounts)
                ? parsed.blurred_preview_amounts
                : [],
              created_at: parsed.created_at || new Date(0).toISOString(),
              file_name: parsed.file_name,
              is_sample: parsed.is_sample,
            });
          }
        }
      }
    } catch {
      // ignore storage read error
    }
  }

  return Array.from(byId.values()).sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export function deleteLocalAudit(auditId: string): void {
  for (const storage of getStorages()) {
    try {
      storage.removeItem(`${AUDIT_PREFIX}${auditId}`);
      storage.removeItem(`${AUDIT_ITEMS_PREFIX}${auditId}`);
      if (storage.getItem(LAST_AUDIT_KEY) === auditId) {
        storage.removeItem(LAST_AUDIT_KEY);
      }
    } catch {
      // ignore
    }
  }
}

export function setLastAuditId(auditId: string): void {
  try {
    localStorage.setItem(LAST_AUDIT_KEY, auditId);
  } catch {
    // ignore
  }
}
