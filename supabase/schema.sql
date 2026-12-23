-- 1. EXTENSÕES NECESSÁRIAS
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";

-- 2. TABELA DE PERFIS E ASSINATURAS (PROFILES)
CREATE TABLE IF NOT EXISTS public.profiles (
  id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  email TEXT UNIQUE NOT NULL,
  full_name TEXT,
  cpf_cnpj TEXT,
  whatsapp TEXT,
  asaas_customer_id TEXT UNIQUE,
  asaas_subscription_id TEXT,
  subscription_status TEXT NOT NULL DEFAULT 'free', -- 'free' | 'active' | 'overdue' | 'canceled'
  plan_id TEXT NOT NULL DEFAULT 'free', -- 'free' | 'pro' | 'escala'
  is_pro BOOLEAN NOT NULL DEFAULT FALSE,
  pro_expires_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Migração idempotente para bancos já existentes
ALTER TABLE public.profiles
  ADD COLUMN IF NOT EXISTS plan_id TEXT NOT NULL DEFAULT 'free';

-- Trigger para criar automaticamente o profile quando um usuário for criado no Auth
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER AS $$
BEGIN
  INSERT INTO public.profiles (id, email, full_name)
  VALUES (
    NEW.id,
    NEW.email,
    COALESCE(NEW.raw_user_meta_data->>'full_name', '')
  )
  ON CONFLICT (id) DO NOTHING;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- 3. TABELA DE AUDITORIAS (CABEÇALHO E RESUMO)
CREATE TABLE IF NOT EXISTS public.audits (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID REFERENCES public.profiles(id) ON DELETE SET NULL, -- NULL enquanto for teste anônimo
  claim_token UUID NOT NULL DEFAULT uuid_generate_v4(),
  platform TEXT NOT NULL CHECK (platform IN ('mercadolivre', 'shopee', 'amazon')),
  total_orders_analyzed INTEGER NOT NULL DEFAULT 0,
  total_divergent_orders INTEGER NOT NULL DEFAULT 0,
  total_recoverable NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  frete_recoverable NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  comissao_recoverable NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  devolucao_recoverable NUMERIC(12, 2) NOT NULL DEFAULT 0.00,
  -- Array apenas com os valores R$ dos itens 3..N para renderizar o blur sem vazar SKU/Pedido
  blurred_preview_amounts JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.audits
  ADD COLUMN IF NOT EXISTS claim_token UUID NOT NULL DEFAULT uuid_generate_v4();

CREATE INDEX IF NOT EXISTS idx_audits_user_id ON public.audits(user_id);
CREATE INDEX IF NOT EXISTS idx_audits_user_created_at ON public.audits(user_id, created_at DESC) WHERE user_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_audits_anon_created_at ON public.audits(created_at) WHERE user_id IS NULL;

-- 4. TABELA DE ITENS DIVERGENTES (DADOS SENSÍVEIS)
CREATE TABLE IF NOT EXISTS public.audit_items (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  audit_id UUID NOT NULL REFERENCES public.audits(id) ON DELETE CASCADE,
  row_rank INTEGER NOT NULL, -- Ordenado de 1 a N pelo maior valor recuperável
  order_id TEXT NOT NULL,
  sku TEXT NOT NULL,
  error_type TEXT NOT NULL CHECK (error_type IN ('frete', 'comissao', 'devolucao')),
  expected_amount NUMERIC(10, 2) NOT NULL,
  charged_amount NUMERIC(10, 2) NOT NULL,
  recoverable_amount NUMERIC(10, 2) NOT NULL,
  dispute_text TEXT NOT NULL,
  is_contested BOOLEAN NOT NULL DEFAULT FALSE,
  is_refunded BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_items_audit_rank ON public.audit_items(audit_id, row_rank);
CREATE INDEX IF NOT EXISTS idx_audit_items_audit_error_rank ON public.audit_items(audit_id, error_type, row_rank);

-- 5. FUNÇÃO AUXILIAR PARA CHECAR SE O USUÁRIO LOGADO É PRO
CREATE OR REPLACE FUNCTION public.is_user_pro()
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = auth.uid()
      AND is_pro = TRUE
      AND (pro_expires_at IS NULL OR pro_expires_at > NOW())
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

-- 6. HABILITAR ROW LEVEL SECURITY (RLS)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_items ENABLE ROW LEVEL SECURITY;

-- POLÍTICAS: PROFILES
DROP POLICY IF EXISTS "Users can view own profile" ON public.profiles;
CREATE POLICY "Users can view own profile"
  ON public.profiles FOR SELECT
  USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update own basic info" ON public.profiles;
CREATE POLICY "Users can update own basic info"
  ON public.profiles FOR UPDATE
  USING (auth.uid() = id)
  WITH CHECK (
    auth.uid() = id
    AND is_pro = (SELECT is_pro FROM public.profiles WHERE id = auth.uid())
  );

-- TRIGGER DE SEGURANÇA: Impede que clientes autenticados alterem campos privilegiados ou identificadores diretamente
CREATE OR REPLACE FUNCTION public.protect_profile_privileged_fields()
RETURNS TRIGGER AS $$
BEGIN
  IF auth.role() = 'authenticated' THEN
    IF NEW.is_pro IS DISTINCT FROM OLD.is_pro
       OR NEW.plan_id IS DISTINCT FROM OLD.plan_id
       OR NEW.subscription_status IS DISTINCT FROM OLD.subscription_status
       OR NEW.pro_expires_at IS DISTINCT FROM OLD.pro_expires_at
       OR NEW.asaas_customer_id IS DISTINCT FROM OLD.asaas_customer_id
       OR NEW.asaas_subscription_id IS DISTINCT FROM OLD.asaas_subscription_id
       OR NEW.email IS DISTINCT FROM OLD.email
       OR NEW.cpf_cnpj IS DISTINCT FROM OLD.cpf_cnpj THEN
      RAISE EXCEPTION 'Não autorizado a alterar campos protegidos diretamente.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_protect_profile_fields ON public.profiles;
CREATE TRIGGER trg_protect_profile_fields
  BEFORE UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.protect_profile_privileged_fields();

-- POLÍTICAS: AUDITS
-- Bloqueia INSERT direto do navegador: criação de auditorias ocorre exclusivamente via Edge Function run-audit (service_role)
DROP POLICY IF EXISTS "Anyone can create an audit" ON public.audits;

-- Bloqueia listagem global via API pública: apenas o dono autenticado pode fazer SELECT direto
DROP POLICY IF EXISTS "Anyone with audit UUID can view summary" ON public.audits;
DROP POLICY IF EXISTS "Users can view own audits" ON public.audits;
CREATE POLICY "Users can view own audits"
  ON public.audits FOR SELECT
  USING (auth.uid() IS NOT NULL AND user_id = auth.uid());

-- Remove UPDATE direto em audits: reivindicação ocorre apenas via RPC com claim_token
DROP POLICY IF EXISTS "Users can claim anonymous audit" ON public.audits;

CREATE OR REPLACE FUNCTION public.claim_anonymous_audit(p_audit_id UUID, p_claim_token UUID)
RETURNS BOOLEAN AS $$
DECLARE
  v_updated INTEGER;
BEGIN
  IF auth.uid() IS NULL THEN
    RETURN FALSE;
  END IF;

  UPDATE public.audits
  SET user_id = auth.uid()
  WHERE id = p_audit_id
    AND user_id IS NULL
    AND claim_token = p_claim_token;

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.claim_anonymous_audit(UUID, UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.claim_anonymous_audit(UUID, UUID) TO authenticated;

DROP POLICY IF EXISTS "Users can delete own audits" ON public.audits;
CREATE POLICY "Users can delete own audits"
  ON public.audits FOR DELETE
  USING (user_id = auth.uid());

-- Função auxiliar SECURITY DEFINER para validar inserção de itens mesmo com SELECT bloqueado para anônimos
CREATE OR REPLACE FUNCTION public.can_insert_audit_items(p_audit_id UUID)
RETURNS BOOLEAN AS $$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM public.audits a
    WHERE a.id = p_audit_id
      AND (a.user_id IS NULL OR a.user_id = auth.uid())
      AND a.created_at >= (NOW() - INTERVAL '30 minutes')
  );
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

-- POLÍTICAS: AUDIT_ITEMS (BLOQUEIO ANTI-BURLA E ANTI-TAMPERING)
-- Bloqueia INSERT direto do navegador: itens são calculados e inseridos apenas server-side (Edge Function run-audit)
DROP POLICY IF EXISTS "Anyone can insert audit items" ON public.audit_items;

-- Bloqueia listagem global via API pública: apenas o dono autenticado pode fazer SELECT direto
DROP POLICY IF EXISTS "Free sees top 2 items, Pro sees all" ON public.audit_items;
DROP POLICY IF EXISTS "Users can view own audit items" ON public.audit_items;
CREATE POLICY "Users can view own audit items"
  ON public.audit_items FOR SELECT
  USING (
    auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1 FROM public.audits a
      WHERE a.id = audit_items.audit_id
        AND a.user_id = auth.uid()
    )
    AND (row_rank <= 2 OR public.is_user_pro() = TRUE)
  );

-- RPCs seguras por UUID exato: permitem consultar 1 auditoria anônima ou própria sem jamais permitir listagem global
CREATE OR REPLACE FUNCTION public.get_audit_summary(p_audit_id UUID)
RETURNS SETOF public.audits AS $$
BEGIN
  RETURN QUERY
  SELECT a.*
  FROM public.audits a
  WHERE a.id = p_audit_id
    AND (a.user_id IS NULL OR a.user_id = auth.uid())
  LIMIT 1;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

CREATE OR REPLACE FUNCTION public.get_audit_items(p_audit_id UUID)
RETURNS SETOF public.audit_items AS $$
DECLARE
  v_is_pro BOOLEAN := FALSE;
BEGIN
  IF auth.uid() IS NOT NULL THEN
    v_is_pro := public.is_user_pro();
  END IF;

  RETURN QUERY
  SELECT i.*
  FROM public.audit_items i
  INNER JOIN public.audits a ON a.id = i.audit_id
  WHERE i.audit_id = p_audit_id
    AND (a.user_id IS NULL OR a.user_id = auth.uid())
    AND (i.row_rank <= 2 OR v_is_pro = TRUE)
  ORDER BY i.row_rank ASC;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER STABLE SET search_path = public;

GRANT EXECUTE ON FUNCTION public.get_audit_summary(UUID) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_audit_items(UUID) TO anon, authenticated;

DROP POLICY IF EXISTS "Pro users can update item status" ON public.audit_items;
CREATE POLICY "Pro users can update item status"
  ON public.audit_items FOR UPDATE
  USING (
    auth.uid() IS NOT NULL
    AND public.is_user_pro() = TRUE
    AND EXISTS (
      SELECT 1 FROM public.audits a
      WHERE a.id = audit_items.audit_id
        AND a.user_id = auth.uid()
    )
  );

-- Trigger anti-tampering em audit_items: usuário autenticado só pode alterar is_contested e is_refunded
CREATE OR REPLACE FUNCTION public.protect_audit_item_fields()
RETURNS TRIGGER AS $$
BEGIN
  IF auth.role() = 'authenticated' THEN
    IF NEW.audit_id IS DISTINCT FROM OLD.audit_id
       OR NEW.row_rank IS DISTINCT FROM OLD.row_rank
       OR NEW.order_id IS DISTINCT FROM OLD.order_id
       OR NEW.sku IS DISTINCT FROM OLD.sku
       OR NEW.error_type IS DISTINCT FROM OLD.error_type
       OR NEW.expected_amount IS DISTINCT FROM OLD.expected_amount
       OR NEW.charged_amount IS DISTINCT FROM OLD.charged_amount
       OR NEW.recoverable_amount IS DISTINCT FROM OLD.recoverable_amount
       OR NEW.dispute_text IS DISTINCT FROM OLD.dispute_text THEN
      RAISE EXCEPTION 'Apenas status de contestação e reembolso podem ser alterados.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

DROP TRIGGER IF EXISTS trg_protect_audit_item_fields ON public.audit_items;
CREATE TRIGGER trg_protect_audit_item_fields
  BEFORE UPDATE ON public.audit_items
  FOR EACH ROW EXECUTE FUNCTION public.protect_audit_item_fields();

-- RPC atômica para salvar auditoria + itens sem deixar registros órfãos
CREATE OR REPLACE FUNCTION public.save_audit_with_items(p_audit JSONB, p_items JSONB)
RETURNS TABLE(id UUID, claim_token UUID) AS $$
DECLARE
  v_user_id UUID := COALESCE(auth.uid(), NULLIF(p_audit->>'user_id', '')::UUID);
  v_audit_id UUID;
  v_claim_token UUID;
BEGIN
  INSERT INTO public.audits (
    user_id,
    platform,
    total_orders_analyzed,
    total_divergent_orders,
    total_recoverable,
    frete_recoverable,
    comissao_recoverable,
    devolucao_recoverable,
    blurred_preview_amounts
  )
  VALUES (
    v_user_id,
    p_audit->>'platform',
    COALESCE((p_audit->>'total_orders_analyzed')::INTEGER, 0),
    COALESCE((p_audit->>'total_divergent_orders')::INTEGER, 0),
    COALESCE((p_audit->>'total_recoverable')::NUMERIC(12, 2), 0.00),
    COALESCE((p_audit->>'frete_recoverable')::NUMERIC(12, 2), 0.00),
    COALESCE((p_audit->>'comissao_recoverable')::NUMERIC(12, 2), 0.00),
    COALESCE((p_audit->>'devolucao_recoverable')::NUMERIC(12, 2), 0.00),
    COALESCE(p_audit->'blurred_preview_amounts', '[]'::jsonb)
  )
  RETURNING audits.id, audits.claim_token INTO v_audit_id, v_claim_token;

  IF p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' AND jsonb_array_length(p_items) > 0 THEN
    INSERT INTO public.audit_items (
      audit_id,
      row_rank,
      order_id,
      sku,
      error_type,
      expected_amount,
      charged_amount,
      recoverable_amount,
      dispute_text
    )
    SELECT
      v_audit_id,
      (item->>'row_rank')::INTEGER,
      item->>'order_id',
      item->>'sku',
      item->>'error_type',
      (item->>'expected_amount')::NUMERIC(10, 2),
      (item->>'charged_amount')::NUMERIC(10, 2),
      (item->>'recoverable_amount')::NUMERIC(10, 2),
      item->>'dispute_text'
    FROM jsonb_array_elements(p_items) AS item;
  END IF;

  RETURN QUERY SELECT v_audit_id, v_claim_token;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.save_audit_with_items(JSONB, JSONB) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.save_audit_with_items(JSONB, JSONB) TO service_role;

-- Tabelas de suporte server-side (idempotência de webhooks Asaas e rate-limit de IA)
CREATE TABLE IF NOT EXISTS public.asaas_processed_events (
  event_key TEXT PRIMARY KEY,
  payment_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
ALTER TABLE public.asaas_processed_events ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS public.ai_rate_limits (
  rate_key TEXT NOT NULL,
  window_start TIMESTAMPTZ NOT NULL,
  request_count INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (rate_key, window_start)
);
ALTER TABLE public.ai_rate_limits ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION public.check_ai_rate_limit(
  p_rate_key TEXT,
  p_max_requests INTEGER DEFAULT 15,
  p_window_seconds INTEGER DEFAULT 600
)
RETURNS BOOLEAN AS $$
DECLARE
  v_bucket TIMESTAMPTZ;
  v_count INTEGER;
BEGIN
  v_bucket := to_timestamp(floor(extract(epoch FROM NOW()) / p_window_seconds) * p_window_seconds);

  INSERT INTO public.ai_rate_limits (rate_key, window_start, request_count)
  VALUES (p_rate_key, v_bucket, 1)
  ON CONFLICT (rate_key, window_start)
  DO UPDATE SET request_count = public.ai_rate_limits.request_count + 1
  RETURNING request_count INTO v_count;

  RETURN v_count <= p_max_requests;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

CREATE INDEX IF NOT EXISTS idx_ai_rate_limits_window_start ON public.ai_rate_limits(window_start);

-- Limpeza assíncrona (cron) das janelas antigas de rate-limit sem lock síncrono na escrita
CREATE OR REPLACE FUNCTION public.purge_old_rate_limits()
RETURNS INTEGER AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  WITH deleted AS (
    DELETE FROM public.ai_rate_limits
    WHERE window_start < (NOW() - INTERVAL '24 hours')
    RETURNING 1
  )
  SELECT count(*) INTO deleted_count FROM deleted;

  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.purge_old_rate_limits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_old_rate_limits() TO service_role;

REVOKE ALL ON FUNCTION public.check_ai_rate_limit(TEXT, INTEGER, INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.check_ai_rate_limit(TEXT, INTEGER, INTEGER) TO service_role;

-- 7. ATIVAR REALTIME NA TABELA PROFILES (idempotente)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'profiles'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.profiles;
  END IF;
END $$;

-- 8. POLÍTICA DE EXCLUSÃO DE PERFIL: bloqueia DELETE direto no profile para evitar estado órfão;
-- a exclusão completa ocorre via Edge Function delete-account (que cancela assinatura Asaas antes).
DROP POLICY IF EXISTS "Users can delete own profile" ON public.profiles;

-- 9. FUNÇÃO RPC: Exclusão de Conta (invocada pela Edge Function delete-account via service_role)
CREATE OR REPLACE FUNCTION public.delete_user_account_by_id(p_user_id UUID)
RETURNS VOID AS $$
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'Usuário inválido.';
  END IF;

  -- 1. Exclui todas as auditorias e itens do usuário (audit_items possui ON DELETE CASCADE)
  DELETE FROM public.audits WHERE user_id = p_user_id;

  -- 2. Exclui o perfil do usuário
  DELETE FROM public.profiles WHERE id = p_user_id;

  -- 3. Exclui a conta no auth.users
  DELETE FROM auth.users WHERE id = p_user_id;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

REVOKE ALL ON FUNCTION public.delete_user_account_by_id(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_user_account_by_id(UUID) TO service_role;

-- Revoga execução direta da RPC antiga por clientes para garantir cancelamento prévio no Asaas
DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_proc p
    JOIN pg_namespace n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public' AND p.proname = 'delete_user_account' AND p.pronargs = 0
  ) THEN
    EXECUTE 'REVOKE ALL ON FUNCTION public.delete_user_account() FROM PUBLIC, anon, authenticated';
  END IF;
END $$;

-- 10. POLÍTICA DE RETENÇÃO: Purgar auditorias anônimas abandonadas após 90 dias (Art. 16 da LGPD)
CREATE OR REPLACE FUNCTION public.purge_anonymous_audits()
RETURNS INTEGER AS $$
DECLARE
  deleted_count INTEGER;
BEGIN
  WITH deleted AS (
    DELETE FROM public.audits
    WHERE user_id IS NULL
      AND created_at < (NOW() - INTERVAL '90 days')
    RETURNING id
  )
  SELECT count(*) INTO deleted_count FROM deleted;

  RETURN deleted_count;
END;
$$ LANGUAGE plpgsql SECURITY DEFINER SET search_path = public;

-- Restringe execução da purga apenas ao service_role (cron/backend)
REVOKE ALL ON FUNCTION public.purge_anonymous_audits() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.purge_anonymous_audits() TO service_role;

-- 11. ASSINATURAS DE NOTIFICAÇÕES WEB PUSH (Android + iOS 16.4+ standalone)
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  endpoint TEXT NOT NULL UNIQUE,
  p256dh TEXT NOT NULL,
  auth TEXT NOT NULL,
  user_agent TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_id ON public.push_subscriptions(user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Users can view own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can view own push subscriptions"
  ON public.push_subscriptions FOR SELECT
  USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can insert own push subscriptions"
  ON public.push_subscriptions FOR INSERT
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can update own push subscriptions"
  ON public.push_subscriptions FOR UPDATE
  USING (auth.uid() = user_id)
  WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can delete own push subscriptions"
  ON public.push_subscriptions FOR DELETE
  USING (auth.uid() = user_id);

-- 12. CACHE DE MAPEAMENTO DE COLUNAS (evita chamadas repetidas de IA para o mesmo formato de planilha)
CREATE TABLE IF NOT EXISTS public.column_mapping_cache (
  header_hash TEXT PRIMARY KEY,
  platform TEXT NOT NULL CHECK (platform IN ('mercadolivre', 'shopee', 'amazon')),
  headers_signature TEXT NOT NULL,
  mapping JSONB NOT NULL,
  hit_count INTEGER NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.column_mapping_cache ENABLE ROW LEVEL SECURITY;
